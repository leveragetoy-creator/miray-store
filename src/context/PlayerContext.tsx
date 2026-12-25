import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { recordBeatListen, recordBeatPlay } from '../api/client';
import type { Beat } from '../types/store';
import {
  applyMuteToggle,
  applyUserVolumeChange,
  readStoredVolumeState,
  writeStoredVolumeState,
  type StoredVolumeState,
} from '../utils/volumeStorage';

export type RepeatMode = 'off' | 'all' | 'one';
export type VisualizerMode = 'waveform' | 'spectrum' | 'circular' | 'minimal';
export type QuickPreviewSeconds = 0 | 15 | 30 | 45;

const RECENT_STORAGE_KEY = 'miray_recently_played_v1';
const VIZ_MODE_STORAGE_KEY = 'miray_visualizer_mode_v1';
const QUICK_PREVIEW_KEY = 'miray_quick_preview_sec_v1';
const QUEUE_STORAGE_KEY = 'miray_player_queue_v1';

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

function readInitialQuickPreview(): QuickPreviewSeconds {
  try {
    const raw = Number(localStorage.getItem(QUICK_PREVIEW_KEY));
    if (raw === 15 || raw === 30 || raw === 45) return raw;
  } catch {
    // ignore
  }
  return 0;
}

function readInitialQueue(): Beat[] {
  try {
    const raw = sessionStorage.getItem(QUEUE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((b) => b && typeof b.id === 'string');
    }
  } catch {
    // ignore
  }
  return [];
}

export function getBeatDropTime(beat: Beat | null | undefined): number | null {
  if (!beat) return null;
  if (typeof beat.dropTime === 'number' && Number.isFinite(beat.dropTime) && beat.dropTime > 0) {
    return beat.dropTime;
  }
  const dropMarker = (beat.markers || []).find((m) => m.type === 'drop' && m.time > 0);
  if (dropMarker) return dropMarker.time;
  return null;
}

export function getBeatPreviewStartTime(beat: Beat | null | undefined): number {
  if (!beat) return 0;
  const drop = getBeatDropTime(beat);
  if (drop !== null) return drop;
  if (
    typeof beat.previewStart === 'number' &&
    Number.isFinite(beat.previewStart) &&
    beat.previewStart > 0
  ) {
    return beat.previewStart;
  }
  return 0;
}

function isAudioUrlCorsSafe(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('/') || url.startsWith('blob:') || url.startsWith('data:')) return true;
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.origin === window.location.origin) return true;
    // Supabase public storage buckets send Access-Control-Allow-Origin: *
    if (parsed.hostname.endsWith('.supabase.co')) return true;
    return false;
  } catch {
    return false;
  }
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
  quickPreviewSeconds: QuickPreviewSeconds;
  quickPreviewActive: boolean;
  quickPreviewRemaining: number;
  setQuickPreviewSeconds: (sec: QuickPreviewSeconds) => void;
  toggleQuickPreview: (preferredSec?: 15 | 30 | 45) => void;
  exitQuickPreviewToFull: () => void;
  setVisualizerMode: (mode: VisualizerMode) => void;
  setQueueOpen: (open: boolean) => void;
  setFullscreenOpen: (open: boolean) => void;
  playBeat: (beat: Beat, nextQueue?: Beat[], startRatio?: number) => void;
  playBeatAtSeconds: (beat: Beat, seconds: number, nextQueue?: Beat[]) => void;
  playFromDrop: (beat: Beat, nextQueue?: Beat[]) => void;
  playAll: (beats: Beat[], startIndex?: number) => void;
  addToQueue: (beat: Beat) => void;
  playNextInQueue: (beat: Beat) => void;
  clearQueue: () => void;
  togglePlay: () => void;
  seekTo: (ratio: number) => void;
  seekToSeconds: (seconds: number) => void;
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
  const pendingSeekSecondsRef = useRef<number | null>(null);

  // Listen-time analytics tracking (real seconds listened per beat)
  const listenSessionRef = useRef<{ beatId: string; startedAt: number; maxSeconds: number; completed: boolean } | null>(null);

  const [currentBeat, setCurrentBeat] = useState<Beat | null>(null);
  const [queue, setQueue] = useState<Beat[]>(readInitialQueue);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

function getSafeLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

  const [volState, setVolState] = useState<StoredVolumeState>(() =>
    readStoredVolumeState(getSafeLocalStorage())
  );
  const volume = volState.volume;
  const isMuted = volState.muted;

  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('all');
  const [queueOpen, setQueueOpen] = useState(false);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [visualizerMode, setVisualizerModeState] = useState<VisualizerMode>(readInitialVizMode);
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);

  // Quick Preview Mode
  const [quickPreviewSeconds, setQuickPreviewSecondsState] =
    useState<QuickPreviewSeconds>(readInitialQuickPreview);
  const [quickPreviewActive, setQuickPreviewActive] = useState(false);
  const [quickPreviewRemaining, setQuickPreviewRemaining] = useState(0);
  const previewStartTimeRef = useRef<number>(0);
  const previewFadeFactorRef = useRef<number>(1);
  const quickPreviewActiveRef = useRef(false);
  const quickPreviewSecondsRef = useRef<QuickPreviewSeconds>(quickPreviewSeconds);
  const previewAdvancingRef = useRef(false);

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
  const queueRef = useRef<Beat[]>(queue);
  const repeatModeRef = useRef<RepeatMode>('all');
  const isShuffleRef = useRef(false);
  const volStateRef = useRef<StoredVolumeState>(volState);

  useEffect(() => {
    currentBeatRef.current = currentBeat;
  }, [currentBeat]);

  useEffect(() => {
    queueRef.current = queue;
    try {
      sessionStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue.slice(0, 200)));
    } catch {
      // ignore
    }
  }, [queue]);

  useEffect(() => {
    repeatModeRef.current = repeatMode;
    if (audioRef.current) {
      audioRef.current.loop = repeatMode === 'one' && !quickPreviewActiveRef.current;
    }
  }, [repeatMode]);

  useEffect(() => {
    isShuffleRef.current = isShuffle;
  }, [isShuffle]);

  useEffect(() => {
    quickPreviewActiveRef.current = quickPreviewActive;
    if (audioRef.current) {
      audioRef.current.loop = repeatModeRef.current === 'one' && !quickPreviewActive;
    }
    if (!quickPreviewActive) {
      previewFadeFactorRef.current = 1;
      if (audioRef.current) {
        audioRef.current.volume = volStateRef.current.volume;
      }
    }
  }, [quickPreviewActive]);

  useEffect(() => {
    quickPreviewSecondsRef.current = quickPreviewSeconds;
    try {
      localStorage.setItem(QUICK_PREVIEW_KEY, String(quickPreviewSeconds));
    } catch {
      // ignore
    }
  }, [quickPreviewSeconds]);

  // Persist & apply volume/mute cleanly without ever resetting to 0 accidentally
  useEffect(() => {
    volStateRef.current = volState;
    writeStoredVolumeState(getSafeLocalStorage(), volState);
    if (audioRef.current) {
      const targetVol = Math.max(
        0,
        Math.min(1, volState.volume * previewFadeFactorRef.current)
      );
      audioRef.current.volume = targetVol;
      audioRef.current.muted = volState.muted;
    }
  }, [volState]);

  const flushListenSession = useCallback(() => {
    const sess = listenSessionRef.current;
    if (!sess) return;
    const elapsed = Math.min(600, Math.round(sess.maxSeconds));
    if (elapsed >= 3) {
      recordBeatListen(sess.beatId, elapsed, sess.completed).catch(() => {});
    }
    listenSessionRef.current = null;
  }, []);

  const setVisualizerMode = useCallback((mode: VisualizerMode) => {
    setVisualizerModeState(mode);
    try {
      localStorage.setItem(VIZ_MODE_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
  }, []);

  /**
   * Lazily initializes a single Web Audio AnalyserNode ONLY when audio URL is CORS-safe.
   * Never attaches a tainted cross-origin media element (which would mute output),
   * never creates duplicate AudioContexts, and never throws uncaught errors.
   */
  const ensureAudioAnalyser = useCallback((audioUrl?: string) => {
    const audio = audioRef.current;
    if (!audio || analyserFailedRef.current) return;
    if (audioUrl && !isAudioUrlCorsSafe(audioUrl)) return;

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
      const nextList = [beatId, ...prev.filter((id) => id !== beatId)].slice(0, 16);
      try {
        localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(nextList));
      } catch {
        // ignore
      }
      return nextList;
    });
  }, []);

  const startPlaybackInternal = useCallback(
    (
      beat: Beat,
      opts: {
        nextQueue?: Beat[];
        startRatio?: number;
        startSeconds?: number;
        forcePlay?: boolean;
      } = {}
    ) => {
      const audio = audioRef.current;
      if (!audio) return;

      const { nextQueue, startRatio, startSeconds, forcePlay = false } = opts;

      if (nextQueue && nextQueue.length > 0) {
        setQueue(nextQueue);
      } else if (queueRef.current.length === 0) {
        setQueue([beat]);
      } else if (!queueRef.current.some((b) => b.id === beat.id)) {
        setQueue((prev) => [beat, ...prev]);
      }

      const isSameBeat = currentBeatRef.current?.id === beat.id;
      const effectiveStartSeconds =
        typeof startSeconds === 'number' && Number.isFinite(startSeconds)
          ? Math.max(0, startSeconds)
          : quickPreviewActiveRef.current
          ? getBeatPreviewStartTime(beat)
          : null;

      if (isSameBeat) {
        const total =
          Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : beat.duration || 0;

        if (typeof startRatio === 'number' && Number.isFinite(startRatio) && total > 0) {
          const clamped = Math.max(0, Math.min(1, startRatio));
          audio.currentTime = clamped * total;
          setCurrentTime(audio.currentTime);
          if (audio.paused) {
            ensureAudioAnalyser(beat.audioUrl);
            audio.play().catch(() => {});
          }
          return;
        }

        if (typeof startSeconds === 'number' && Number.isFinite(startSeconds)) {
          const target = total > 0 ? Math.min(Math.max(0, startSeconds), Math.max(0, total - 0.5)) : Math.max(0, startSeconds);
          audio.currentTime = target;
          setCurrentTime(target);
          if (audio.paused || forcePlay) {
            ensureAudioAnalyser(beat.audioUrl);
            audio.play().catch(() => {});
          }
          return;
        }

        if (audio.paused || forcePlay) {
          ensureAudioAnalyser(beat.audioUrl);
          audio.play().catch(() => {});
        } else {
          audio.pause();
        }
        return;
      }

      // Switching to a new beat: flush previous listen stats
      flushListenSession();
      previewFadeFactorRef.current = 1;
      previewAdvancingRef.current = false;

      currentBeatRef.current = beat;
      setCurrentBeat(beat);
      const initialStart = effectiveStartSeconds ?? 0;
      previewStartTimeRef.current = initialStart;
      setCurrentTime(initialStart);
      setDuration(beat.duration || 0);
      if (quickPreviewActiveRef.current && quickPreviewSecondsRef.current > 0) {
        setQuickPreviewRemaining(quickPreviewSecondsRef.current);
      }

      pendingSeekRatioRef.current =
        typeof startRatio === 'number' && Number.isFinite(startRatio)
          ? Math.max(0, Math.min(1, startRatio))
          : null;
      pendingSeekSecondsRef.current = effectiveStartSeconds;

      const corsSafe = isAudioUrlCorsSafe(beat.audioUrl);
      if (corsSafe) {
        audio.crossOrigin = 'anonymous';
      } else {
        audio.removeAttribute('crossorigin');
      }

      // Always re-apply authoritative volume & muted state on track switch
      audio.volume = volStateRef.current.volume;
      audio.muted = volStateRef.current.muted;
      audio.src = beat.audioUrl;
      audio.currentTime = 0;

      if (corsSafe) {
        ensureAudioAnalyser(beat.audioUrl);
      }
      audio.play().catch(() => {
        // Only fall back to non-CORS if we haven't bound MediaElementSourceNode
        if (!sourceNodeRef.current && audio.crossOrigin) {
          audio.removeAttribute('crossorigin');
          audio.src = beat.audioUrl;
          audio.volume = volStateRef.current.volume;
          audio.muted = volStateRef.current.muted;
          audio.play().catch(() => {});
        }
      });

      listenSessionRef.current = {
        beatId: beat.id,
        startedAt: Date.now(),
        maxSeconds: 0,
        completed: false,
      };

      pushRecentlyPlayed(beat.id);

      // Play count is recorded strictly on the audio 'playing' event (actual audio start — never on error or pause/resume)
    },
    [pushRecentlyPlayed, ensureAudioAnalyser, flushListenSession]
  );

  const playBeat = useCallback(
    (beat: Beat, nextQueue?: Beat[], startRatio?: number) => {
      startPlaybackInternal(beat, { nextQueue, startRatio });
    },
    [startPlaybackInternal]
  );

  const playBeatAtSeconds = useCallback(
    (beat: Beat, seconds: number, nextQueue?: Beat[]) => {
      startPlaybackInternal(beat, { nextQueue, startSeconds: seconds, forcePlay: true });
    },
    [startPlaybackInternal]
  );

  const playFromDrop = useCallback(
    (beat: Beat, nextQueue?: Beat[]) => {
      const drop = getBeatDropTime(beat);
      if (drop === null) {
        startPlaybackInternal(beat, { nextQueue, forcePlay: true });
        return;
      }
      startPlaybackInternal(beat, { nextQueue, startSeconds: drop, forcePlay: true });
    },
    [startPlaybackInternal]
  );

  const playAll = useCallback(
    (beats: Beat[], startIndex = 0) => {
      if (!beats || beats.length === 0) return;
      const safeIdx = Math.max(0, Math.min(beats.length - 1, startIndex));
      startPlaybackInternal(beats[safeIdx], { nextQueue: beats, forcePlay: true });
    },
    [startPlaybackInternal]
  );

  const addToQueue = useCallback((beat: Beat) => {
    setQueue((prev) => {
      if (prev.some((b) => b.id === beat.id)) return prev;
      return [...prev, beat];
    });
  }, []);

  const playNextInQueue = useCallback((beat: Beat) => {
    setQueue((prev) => {
      const currId = currentBeatRef.current?.id;
      const filtered = prev.filter((b) => b.id !== beat.id);
      if (!currId) return [beat, ...filtered];
      const currIdx = filtered.findIndex((b) => b.id === currId);
      if (currIdx === -1) return [beat, ...filtered];
      const nextList = [...filtered];
      nextList.splice(currIdx + 1, 0, beat);
      return nextList;
    });
  }, []);

  const clearQueue = useCallback(() => {
    const curr = currentBeatRef.current;
    setQueue(curr ? [curr] : []);
  }, []);

  const next = useCallback(
    (fromEnded = false) => {
      const list = queueRef.current;
      const curr = currentBeatRef.current;
      if (!curr || list.length === 0) return;

      if (isShuffleRef.current && list.length > 1) {
        const candidates = list.filter((b) => b.id !== curr.id);
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        if (pick) startPlaybackInternal(pick, { forcePlay: true });
        return;
      }

      const idx = list.findIndex((b) => b.id === curr.id);
      if (fromEnded && repeatModeRef.current === 'off' && idx >= list.length - 1) {
        setIsPlaying(false);
        return;
      }

      const nextBeat = list[(idx + 1) % list.length];
      if (nextBeat) {
        startPlaybackInternal(nextBeat, { forcePlay: true });
      }
    },
    [startPlaybackInternal]
  );

  const prev = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3 && !quickPreviewActiveRef.current) {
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
      startPlaybackInternal(prevBeat, { forcePlay: true });
    }
  }, [startPlaybackInternal]);

  const setQuickPreviewSeconds = useCallback((sec: QuickPreviewSeconds) => {
    setQuickPreviewSecondsState(sec);
    if (sec === 0) {
      setQuickPreviewActive(false);
      setQuickPreviewRemaining(0);
    } else {
      setQuickPreviewActive(true);
      setQuickPreviewRemaining(sec);
      const curr = currentBeatRef.current;
      const audio = audioRef.current;
      if (curr && audio) {
        const start = getBeatPreviewStartTime(curr);
        previewStartTimeRef.current = start;
        if (audio.readyState >= 1) {
          audio.currentTime = Math.min(start, Math.max(0, (audio.duration || curr.duration) - 2));
        }
      }
    }
  }, []);

  const toggleQuickPreview = useCallback(
    (preferredSec: 15 | 30 | 45 = 30) => {
      if (quickPreviewActiveRef.current) {
        setQuickPreviewActive(false);
        setQuickPreviewRemaining(0);
      } else {
        const dur: 15 | 30 | 45 =
          quickPreviewSecondsRef.current === 15 ||
          quickPreviewSecondsRef.current === 30 ||
          quickPreviewSecondsRef.current === 45
            ? quickPreviewSecondsRef.current
            : preferredSec;
        setQuickPreviewSecondsState(dur);
        setQuickPreviewActive(true);
        setQuickPreviewRemaining(dur);
        const curr = currentBeatRef.current;
        if (curr) {
          const start = getBeatPreviewStartTime(curr);
          previewStartTimeRef.current = start;
          playBeatAtSeconds(curr, start);
        }
      }
    },
    [playBeatAtSeconds]
  );

  const exitQuickPreviewToFull = useCallback(() => {
    setQuickPreviewActive(false);
    setQuickPreviewRemaining(0);
    previewFadeFactorRef.current = 1;
    const audio = audioRef.current;
    if (audio) {
      audio.volume = volStateRef.current.volume;
      audio.currentTime = 0;
      setCurrentTime(0);
      if (audio.paused && currentBeatRef.current) {
        audio.play().catch(() => {});
      }
    }
  }, []);

  const nextRef = useRef(next);
  useEffect(() => {
    nextRef.current = next;
  }, [next]);

  // Mount SINGLE persistent HTMLAudioElement ONCE (never recreated on re-render!)
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'none';
    audio.volume = volStateRef.current.volume;
    audio.muted = volStateRef.current.muted;
    audioRef.current = audio;

    const onTimeUpdate = () => {
      const tNow = audio.currentTime || 0;
      setCurrentTime(tNow);

      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : currentBeatRef.current?.duration || 0;
      if (listenSessionRef.current && currentBeatRef.current?.id === listenSessionRef.current.beatId) {
        if (tNow > listenSessionRef.current.maxSeconds) {
          listenSessionRef.current.maxSeconds = tNow;
        }
        if (dur > 10 && tNow / dur >= 0.85) {
          listenSessionRef.current.completed = true;
        }
      }

      // Quick Preview countdown + smooth 2s fade-out + auto-advance
      if (quickPreviewActiveRef.current && quickPreviewSecondsRef.current > 0 && !audio.paused) {
        const elapsed = Math.max(0, tNow - previewStartTimeRef.current);
        const limit = quickPreviewSecondsRef.current;
        const remaining = Math.max(0, limit - elapsed);
        setQuickPreviewRemaining(Math.ceil(remaining));

        if (remaining <= 2 && remaining > 0) {
          previewFadeFactorRef.current = Math.max(0.08, remaining / 2);
          audio.volume = Math.max(0, Math.min(1, volStateRef.current.volume * previewFadeFactorRef.current));
        } else if (remaining > 2 && previewFadeFactorRef.current !== 1) {
          previewFadeFactorRef.current = 1;
          audio.volume = volStateRef.current.volume;
        }

        if (remaining <= 0.08 && !previewAdvancingRef.current) {
          previewAdvancingRef.current = true;
          previewFadeFactorRef.current = 1;
          audio.volume = volStateRef.current.volume;
          nextRef.current(false);
        }
      }
    };

    const onLoadedMetadata = () => {
      // Keep audio.volume synced after browser loads new track metadata
      audio.volume = Math.max(0, Math.min(1, volStateRef.current.volume * previewFadeFactorRef.current));
      audio.muted = volStateRef.current.muted;
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
        if (pendingSeekSecondsRef.current !== null) {
          const target = Math.min(
            Math.max(0, pendingSeekSecondsRef.current),
            Math.max(0, audio.duration - 0.5)
          );
          audio.currentTime = target;
          previewStartTimeRef.current = target;
          setCurrentTime(target);
          pendingSeekSecondsRef.current = null;
          pendingSeekRatioRef.current = null;
        } else if (pendingSeekRatioRef.current !== null) {
          audio.currentTime = pendingSeekRatioRef.current * audio.duration;
          setCurrentTime(audio.currentTime);
          pendingSeekRatioRef.current = null;
        }
      }
    };

    const onPlay = () => {
      audio.volume = Math.max(0, Math.min(1, volStateRef.current.volume * previewFadeFactorRef.current));
      audio.muted = volStateRef.current.muted;
      setIsPlaying(true);
    };
    const onPlaying = () => {
      const curr = currentBeatRef.current;
      if (curr && !recordedPlaysRef.current.has(curr.id)) {
        recordedPlaysRef.current.add(curr.id);
        recordBeatPlay(curr.id).catch(() => {});
      }
    };
    const onPause = () => setIsPlaying(false);
    const onEnded = () => {
      if (listenSessionRef.current) {
        listenSessionRef.current.completed = true;
      }
      if (repeatModeRef.current === 'one' && !quickPreviewActiveRef.current) return;
      nextRef.current(true);
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);

    const onBeforeUnload = () => flushListenSession();
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      flushListenSession();
      window.removeEventListener('beforeunload', onBeforeUnload);
      audio.pause();
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
        sourceNodeRef.current = null;
        analyserRef.current = null;
      }
    };
  }, [flushListenSession]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentBeatRef.current) return;
    if (audio.paused) {
      ensureAudioAnalyser(currentBeatRef.current.audioUrl);
      audio.volume = volStateRef.current.volume;
      audio.muted = volStateRef.current.muted;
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

  const seekToSeconds = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const total =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : currentBeatRef.current?.duration || 0;
    const clamped = total > 0 ? Math.max(0, Math.min(total, seconds)) : Math.max(0, seconds);
    audio.currentTime = clamped;
    setCurrentTime(clamped);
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
    setVolState((prev) => {
      const nextState = applyUserVolumeChange(prev, vol);
      if (audioRef.current) {
        audioRef.current.volume = nextState.volume * previewFadeFactorRef.current;
        audioRef.current.muted = nextState.muted;
      }
      return nextState;
    });
  }, []);

  const toggleMute = useCallback(() => {
    setVolState((prev) => {
      const nextState = applyMuteToggle(prev);
      if (audioRef.current) {
        audioRef.current.volume = nextState.volume * previewFadeFactorRef.current;
        audioRef.current.muted = nextState.muted;
      }
      return nextState;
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
      const artwork: MediaImage[] = [];
      if (currentBeat.coverThumbUrl) {
        artwork.push({ src: currentBeat.coverThumbUrl, sizes: '200x200', type: 'image/webp' });
      }
      if (currentBeat.coverUrl) {
        artwork.push({ src: currentBeat.coverUrl, sizes: '624x624', type: 'image/webp' });
      }
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentBeat.title,
        artist: currentBeat.producer || 'MIRAY',
        album: 'MIRAY STORE',
        artwork,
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
      // The topmost modal owns Escape and keyboard navigation.
      if (e.defaultPrevented || document.querySelector('dialog[open], [aria-modal="true"]')) return;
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
      if (e.code === 'Space' && target?.closest('button,a,[role="button"],[role="slider"]')) return;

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
        setVolume(Math.min(1, volStateRef.current.volume + 0.08));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setVolume(Math.max(0, volStateRef.current.volume - 0.08));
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
        quickPreviewSeconds,
        quickPreviewActive,
        quickPreviewRemaining,
        setQuickPreviewSeconds,
        toggleQuickPreview,
        exitQuickPreviewToFull,
        setVisualizerMode,
        setQueueOpen,
        setFullscreenOpen,
        playBeat,
        playBeatAtSeconds,
        playFromDrop,
        playAll,
        addToQueue,
        playNextInQueue,
        clearQueue,
        togglePlay,
        seekTo,
        seekToSeconds,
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
