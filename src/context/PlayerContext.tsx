import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { recordBeatPlay } from '../api/client';
import type { Beat } from '../types/store';

export type RepeatMode = 'off' | 'all' | 'one';
export type VisualizerMode = 'waveform' | 'spectrum' | 'circular' | 'minimal';

const VOLUME_STORAGE_KEY = 'miray_player_volume_v1';
const MUTED_STORAGE_KEY = 'miray_player_muted_v1';
const RECENT_STORAGE_KEY = 'miray_recently_played_v1';
const VIZ_MODE_STORAGE_KEY = 'miray_visualizer_mode_v1';
const DEFAULT_VOLUME = 0.75;

function readInitialVolume(): number {
  try {
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
    // Explicitly guard null / empty string because Number(null) === 0!
    if (raw === null || raw.trim() === '') return DEFAULT_VOLUME;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_VOLUME;
}

function readInitialMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function readInitialVizMode(): VisualizerMode {
  try {
    const raw = localStorage.getItem(VIZ_MODE_STORAGE_KEY);
    if (raw === 'waveform' || raw === 'spectrum' || raw === 'circular' || raw === 'minimal') {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'spectrum';
}

interface PlayerContextValue {
  currentBeat: Beat | null;
  queue: Beat[];
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  isLooping: boolean;
  recentlyPlayedIds: string[];
  queueOpen: boolean;
  fullscreenOpen: boolean;
  visualizerMode: VisualizerMode;
  analyserNode: AnalyserNode | null;
  setVisualizerMode: (mode: VisualizerMode) => void;
  setQueueOpen: (open: boolean) => void;
  setFullscreenOpen: (open: boolean) => void;
  playBeat: (beat: Beat, nextQueue?: Beat[], startRatio?: number) => void;
  togglePlay: () => void;
  seekTo: (ratio: number) => void;
  seekBy: (deltaSeconds: number) => void;
  next: () => void;
  prev: () => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeatMode: () => void;
  toggleLoop: () => void;
  removeFromQueue: (beatId: string) => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export const PlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const analyserFailedRef = useRef(false);
  const recordedPlaysRef = useRef<Set<string>>(new Set());
  const pendingSeekRatioRef = useRef<number | null>(null);

  const [currentBeat, setCurrentBeat] = useState<Beat | null>(null);
  const [queue, setQueue] = useState<Beat[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const [volume, setVolumeState] = useState<number>(readInitialVolume);
  const [isMuted, setIsMuted] = useState<boolean>(readInitialMuted);
  const lastNonZeroVolumeRef = useRef<number>(volume > 0 ? volume : DEFAULT_VOLUME);

  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('all');
  const [queueOpen, setQueueOpen] = useState(false);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [visualizerMode, setVisualizerModeState] = useState<VisualizerMode>(readInitialVizMode);
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);

  const [recentlyPlayedIds, setRecentlyPlayedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === 'string');
      }
    } catch {
      // ignore
    }
    return [];
  });

  const currentBeatRef = useRef<Beat | null>(null);
  const queueRef = useRef<Beat[]>([]);
  const repeatModeRef = useRef<RepeatMode>('all');
  const isShuffleRef = useRef(false);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(isMuted);

  useEffect(() => {
    currentBeatRef.current = currentBeat;
  }, [currentBeat]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    repeatModeRef.current = repeatMode;
    if (audioRef.current) {
      audioRef.current.loop = repeatMode === 'one';
    }
  }, [repeatMode]);

  useEffect(() => {
    isShuffleRef.current = isShuffle;
  }, [isShuffle]);

  useEffect(() => {
    volumeRef.current = volume;
    if (volume > 0) {
      lastNonZeroVolumeRef.current = volume;
    }
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(volume));
    } catch {
      // ignore
    }
    if (audioRef.current) {
      audioRef.current.volume = volume;
    }
  }, [volume]);

  useEffect(() => {
    mutedRef.current = isMuted;
    try {
      localStorage.setItem(MUTED_STORAGE_KEY, String(isMuted));
    } catch {
      // ignore
    }
    if (audioRef.current) {
      audioRef.current.muted = isMuted;
    }
  }, [isMuted]);

  const setVisualizerMode = useCallback((mode: VisualizerMode) => {
    setVisualizerModeState(mode);
    try {
      localStorage.setItem(VIZ_MODE_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
  }, []);

  /**
   * Lazily initializes a single Web Audio AnalyserNode on first user-triggered play.
   * Never creates duplicate AudioContexts; falls back gracefully if CORS or browser blocks it.
   */
  const ensureAudioAnalyser = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || analyserFailedRef.current) return;
    if (analyserRef.current) {
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;

      source.connect(analyser);
      analyser.connect(ctx.destination);

      audioCtxRef.current = ctx;
      sourceNodeRef.current = source;
      analyserRef.current = analyser;
      setAnalyserNode(analyser);

      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    } catch {
      analyserFailedRef.current = true;
      setAnalyserNode(null);
    }
  }, []);

  const pushRecentlyPlayed = useCallback((beatId: string) => {
    setRecentlyPlayedIds((prev) => {
      const nextList = [beatId, ...prev.filter((id) => id !== beatId)].slice(0, 12);
      try {
        localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(nextList));
      } catch {
        // ignore
      }
      return nextList;
    });
  }, []);

  const playBeat = useCallback(
    (beat: Beat, nextQueue?: Beat[], startRatio?: number) => {
      const audio = audioRef.current;
      if (!audio) return;

      if (nextQueue && nextQueue.length > 0) {
        setQueue(nextQueue);
      } else if (queueRef.current.length === 0) {
        setQueue([beat]);
      }

      const isSameBeat = currentBeatRef.current?.id === beat.id;
      if (isSameBeat) {
        if (typeof startRatio === 'number' && Number.isFinite(startRatio)) {
          const total =
            Number.isFinite(audio.duration) && audio.duration > 0
              ? audio.duration
              : beat.duration || 0;
          if (total > 0) {
            const clamped = Math.max(0, Math.min(1, startRatio));
            audio.currentTime = clamped * total;
            setCurrentTime(audio.currentTime);
          }
          if (audio.paused) {
            ensureAudioAnalyser();
            audio.play().catch(() => {});
          }
          return;
        }

        if (audio.paused) {
          ensureAudioAnalyser();
          audio.play().catch(() => {});
        } else {
          audio.pause();
        }
        return;
      }

      currentBeatRef.current = beat;
      setCurrentBeat(beat);
      setCurrentTime(0);
      setDuration(beat.duration || 0);
      pendingSeekRatioRef.current =
        typeof startRatio === 'number' && Number.isFinite(startRatio)
          ? Math.max(0, Math.min(1, startRatio))
          : null;

      // Enable anonymous CORS for same-origin/CORS-friendly Supabase audio so AnalyserNode works cleanly
      const isSameOrigin =
        beat.audioUrl.startsWith('/') || beat.audioUrl.startsWith(window.location.origin);
      if (isSameOrigin) {
        audio.crossOrigin = 'anonymous';
      } else {
        audio.crossOrigin = 'anonymous';
      }

      audio.volume = volumeRef.current;
      audio.muted = mutedRef.current;
      audio.src = beat.audioUrl;
      audio.currentTime = 0;

      ensureAudioAnalyser();
      audio.play().catch(() => {
        // Fallback if remote storage blocks CORS anonymous header
        if (audio.crossOrigin) {
          audio.removeAttribute('crossorigin');
          audio.src = beat.audioUrl;
          audio.play().catch(() => {});
        }
      });

      pushRecentlyPlayed(beat.id);

      if (!recordedPlaysRef.current.has(beat.id)) {
        recordedPlaysRef.current.add(beat.id);
        recordBeatPlay(beat.id).catch(() => {});
      }
    },
    [pushRecentlyPlayed, ensureAudioAnalyser]
  );

  const next = useCallback(
    (fromEnded = false) => {
      const list = queueRef.current;
      const curr = currentBeatRef.current;
      if (!curr || list.length === 0) return;

      if (isShuffleRef.current && list.length > 1) {
        const candidates = list.filter((b) => b.id !== curr.id);
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        if (pick) playBeat(pick);
        return;
      }

      const idx = list.findIndex((b) => b.id === curr.id);
      if (fromEnded && repeatModeRef.current === 'off' && idx >= list.length - 1) {
        setIsPlaying(false);
        return;
      }

      const nextBeat = list[(idx + 1) % list.length];
      if (nextBeat) {
        playBeat(nextBeat);
      }
    },
    [playBeat]
  );

  const prev = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const list = queueRef.current;
    const curr = currentBeatRef.current;
    if (!curr || list.length === 0) return;
    const idx = list.findIndex((b) => b.id === curr.id);
    const prevIdx = (idx - 1 + list.length) % list.length;
    const prevBeat = list[prevIdx];
    if (prevBeat) {
      playBeat(prevBeat);
    }
  }, [playBeat]);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.volume = volumeRef.current;
    audio.muted = mutedRef.current;
    audioRef.current = audio;

    const onTimeUpdate = () => setCurrentTime(audio.currentTime || 0);
    const onLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
        if (pendingSeekRatioRef.current !== null) {
          audio.currentTime = pendingSeekRatioRef.current * audio.duration;
          setCurrentTime(audio.currentTime);
          pendingSeekRatioRef.current = null;
        }
      }
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onEnded = () => {
      if (repeatModeRef.current === 'one') return;
      next(true);
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.pause();
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
        sourceNodeRef.current = null;
        analyserRef.current = null;
      }
    };
  }, [next]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentBeatRef.current) return;
    if (audio.paused) {
      ensureAudioAnalyser();
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [ensureAudioAnalyser]);

  const seekTo = useCallback((ratio: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    const total =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : currentBeatRef.current?.duration || 0;
    if (total > 0) {
      audio.currentTime = clamped * total;
      setCurrentTime(audio.currentTime);
    }
  }, []);

  const seekBy = useCallback((deltaSeconds: number) => {
    const audio = audioRef.current;
    if (!audio || !currentBeatRef.current) return;
    const total =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : currentBeatRef.current.duration || 0;
    if (total <= 0) return;
    const nextTime = Math.max(0, Math.min(total, (audio.currentTime || 0) + deltaSeconds));
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  }, []);

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, Math.round(vol * 100) / 100));
    setVolumeState(clamped);
    if (clamped > 0 && mutedRef.current) {
      setIsMuted(false);
    }
    if (audioRef.current) {
      audioRef.current.volume = clamped;
      if (clamped > 0) audioRef.current.muted = false;
    }
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prevMuted) => {
      const nextMuted = !prevMuted;
      if (!nextMuted && volumeRef.current === 0) {
        const restored = lastNonZeroVolumeRef.current > 0 ? lastNonZeroVolumeRef.current : DEFAULT_VOLUME;
        setVolumeState(restored);
        if (audioRef.current) audioRef.current.volume = restored;
      }
      if (audioRef.current) {
        audioRef.current.muted = nextMuted;
      }
      return nextMuted;
    });
  }, []);

  const toggleShuffle = useCallback(() => {
    setIsShuffle((prev) => !prev);
  }, []);

  const cycleRepeatMode = useCallback(() => {
    setRepeatMode((prev) => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  }, []);

  const toggleLoop = useCallback(() => {
    setRepeatMode((prev) => (prev === 'one' ? 'all' : 'one'));
  }, []);

  const removeFromQueue = useCallback((beatId: string) => {
    setQueue((prev) => prev.filter((b) => b.id !== beatId || b.id === currentBeatRef.current?.id));
  }, []);

  const reorderQueue = useCallback((fromIndex: number, toIndex: number) => {
    setQueue((prev) => {
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex >= prev.length ||
        fromIndex === toIndex
      ) {
        return prev;
      }
      const nextList = [...prev];
      const [moved] = nextList.splice(fromIndex, 1);
      nextList.splice(toIndex, 0, moved);
      return nextList;
    });
  }, []);

  // Media Session API integration
  useEffect(() => {
    if (!currentBeat || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentBeat.title,
        artist: currentBeat.producer || 'MIRAY',
        album: 'MIRAY STORE',
        artwork: currentBeat.coverUrl ? [{ src: currentBeat.coverUrl, sizes: '512x512' }] : [],
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => togglePlay());
      navigator.mediaSession.setActionHandler('pause', () => togglePlay());
      navigator.mediaSession.setActionHandler('previoustrack', () => prev());
      navigator.mediaSession.setActionHandler('nexttrack', () => next(false));
    } catch {
      // ignore unsupported browsers
    }
  }, [currentBeat, isPlaying, togglePlay, prev, next]);

  // Keyboard hotkeys (ignored when typing in inputs/textareas/selects)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() || '';
      const isTyping =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        setQueueOpen(false);
        setFullscreenOpen(false);
        return;
      }
      if (isTyping) return;
      if (!currentBeatRef.current) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekBy(5);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekBy(-5);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setVolume(Math.min(1, volumeRef.current + 0.08));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setVolume(Math.max(0, volumeRef.current - 0.08));
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, seekBy, setVolume, toggleMute]);

  return (
    <PlayerContext.Provider
      value={{
        currentBeat,
        queue,
        isPlaying,
        currentTime,
        duration,
        volume,
        isMuted,
        isShuffle,
        repeatMode,
        isLooping: repeatMode === 'one',
        recentlyPlayedIds,
        queueOpen,
        fullscreenOpen,
        visualizerMode,
        analyserNode,
        setVisualizerMode,
        setQueueOpen,
        setFullscreenOpen,
        playBeat,
        togglePlay,
        seekTo,
        seekBy,
        next: () => next(false),
        prev,
        setVolume,
        toggleMute,
        toggleShuffle,
        cycleRepeatMode,
        toggleLoop,
        removeFromQueue,
        reorderQueue,
      }}
    >
      {children}
    </PlayerContext.Provider>
  );
};

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used within PlayerProvider');
  return ctx;
}
