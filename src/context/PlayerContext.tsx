import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { recordBeatPlay } from '../api/client';
import type { Beat } from '../types/store';

export type RepeatMode = 'off' | 'all' | 'one';

const VOLUME_STORAGE_KEY = 'miray_player_volume_v1';
const RECENT_STORAGE_KEY = 'miray_recently_played_v1';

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
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export const PlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const recordedPlaysRef = useRef<Set<string>>(new Set());
  const pendingSeekRatioRef = useRef<number | null>(null);

  const [currentBeat, setCurrentBeat] = useState<Beat | null>(null);
  const [queue, setQueue] = useState<Beat[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(VOLUME_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 0 && saved <= 1) return saved;
    } catch {
      // ignore
    }
    return 0.85;
  });
  const [isMuted, setIsMuted] = useState(false);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('all');
  const [queueOpen, setQueueOpen] = useState(false);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);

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
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(volume));
    } catch {
      // ignore
    }
  }, [volume]);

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
            audio.play().catch(() => {});
          }
          return;
        }

        if (audio.paused) {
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

      audio.src = beat.audioUrl;
      audio.currentTime = 0;
      audio.play().catch(() => {});

      pushRecentlyPlayed(beat.id);

      if (!recordedPlaysRef.current.has(beat.id)) {
        recordedPlaysRef.current.add(beat.id);
        recordBeatPlay(beat.id).catch(() => {});
      }
    },
    [pushRecentlyPlayed]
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
    };
  }, [next]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentBeatRef.current) return;
    if (audio.paused) {
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, []);

  const seekTo = useCallback((ratio: number) => {
    const audio = audioRef.current;
    if (!audio || !currentBeatRef.current) return;
    const total =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : currentBeatRef.current.duration || 0;
    if (total <= 0) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    audio.currentTime = clamped * total;
    setCurrentTime(audio.currentTime);
  }, []);

  const seekBy = useCallback((deltaSeconds: number) => {
    const audio = audioRef.current;
    if (!audio || !currentBeatRef.current) return;
    const total =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : currentBeatRef.current.duration || 0;
    const target = Math.max(0, Math.min(total, audio.currentTime + deltaSeconds));
    audio.currentTime = target;
    setCurrentTime(target);
  }, []);

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, Number(vol.toFixed(2))));
    setVolumeState(clamped);
    if (audioRef.current) {
      audioRef.current.volume = clamped;
      if (clamped > 0 && audioRef.current.muted) {
        audioRef.current.muted = false;
        setIsMuted(false);
      }
    }
  }, []);

  const toggleMute = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = !audio.muted;
    setIsMuted(audio.muted);
  }, []);

  const toggleShuffle = useCallback(() => {
    setIsShuffle((prevVal) => !prevVal);
  }, []);

  const cycleRepeatMode = useCallback(() => {
    setRepeatMode((prevMode) =>
      prevMode === 'off' ? 'all' : prevMode === 'all' ? 'one' : 'off'
    );
  }, []);

  const toggleLoop = useCallback(() => {
    setRepeatMode((prevMode) => (prevMode === 'one' ? 'all' : 'one'));
  }, []);

  const removeFromQueue = useCallback((beatId: string) => {
    setQueue((prevList) => prevList.filter((b) => b.id !== beatId));
  }, []);

  // Media Session API integration (hardware keys, lock screen & OS media overlay)
  useEffect(() => {
    if (!('mediaSession' in navigator) || !currentBeat) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentBeat.title,
        artist: currentBeat.producer || 'MIRAY',
        album: `${currentBeat.genre} • ${currentBeat.bpm} BPM • ${currentBeat.musicalKey}`,
        artwork: currentBeat.coverUrl
          ? [{ src: currentBeat.coverUrl, sizes: '512x512', type: 'image/svg+xml' }]
          : [],
      });
      navigator.mediaSession.setActionHandler('play', () => audioRef.current?.play().catch(() => {}));
      navigator.mediaSession.setActionHandler('pause', () => audioRef.current?.pause());
      navigator.mediaSession.setActionHandler('previoustrack', prev);
      navigator.mediaSession.setActionHandler('nexttrack', () => next(false));
      navigator.mediaSession.setActionHandler('seekbackward', () => seekBy(-10));
      navigator.mediaSession.setActionHandler('seekforward', () => seekBy(10));
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number' && audioRef.current) {
          audioRef.current.currentTime = details.seekTime;
          setCurrentTime(details.seekTime);
        }
      });
    } catch {
      // ignore unsupported MediaSession handlers
    }
  }, [currentBeat, next, prev, seekBy]);

  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      // ignore
    }
  }, [isPlaying]);

  // Global keyboard shortcuts (never interfere with text inputs)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isInput =
        tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        if (fullscreenOpen) setFullscreenOpen(false);
        if (queueOpen) setQueueOpen(false);
        return;
      }

      if (isInput || !currentBeatRef.current) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        seekBy(-5);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        seekBy(5);
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        setVolume(Math.min(1, volumeRef.current + 0.05));
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        setVolume(Math.max(0, volumeRef.current - 0.05));
      } else if (e.code === 'KeyM' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        toggleMute();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [fullscreenOpen, queueOpen, seekBy, setVolume, toggleMute, togglePlay]);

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
