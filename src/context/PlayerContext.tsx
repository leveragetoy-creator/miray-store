import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { recordBeatPlay } from '../api/client';
import type { Beat } from '../types/store';

interface PlayerContextValue {
  currentBeat: Beat | null;
  queue: Beat[];
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  isLooping: boolean;
  playBeat: (beat: Beat, nextQueue?: Beat[], startRatio?: number) => void;
  togglePlay: () => void;
  seekTo: (ratio: number) => void;
  seekBy: (deltaSeconds: number) => void;
  next: () => void;
  prev: () => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  toggleLoop: () => void;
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
  const [volume, setVolumeState] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [isLooping, setIsLooping] = useState(false);

  const currentBeatRef = useRef<Beat | null>(null);
  const queueRef = useRef<Beat[]>([]);
  const isLoopingRef = useRef(false);

  useEffect(() => {
    currentBeatRef.current = currentBeat;
  }, [currentBeat]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    isLoopingRef.current = isLooping;
    if (audioRef.current) {
      audioRef.current.loop = isLooping;
    }
  }, [isLooping]);

  const playBeat = useCallback((beat: Beat, nextQueue?: Beat[], startRatio?: number) => {
    const audio = audioRef.current;
    if (!audio) return;

    if (nextQueue && nextQueue.length > 0) {
      setQueue(nextQueue);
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

    if (!recordedPlaysRef.current.has(beat.id)) {
      recordedPlaysRef.current.add(beat.id);
      recordBeatPlay(beat.id).catch(() => {});
    }
  }, []);

  const next = useCallback(() => {
    const list = queueRef.current;
    const curr = currentBeatRef.current;
    if (!curr || list.length === 0) return;
    const idx = list.findIndex((b) => b.id === curr.id);
    const nextBeat = list[(idx + 1) % list.length];
    if (nextBeat) {
      playBeat(nextBeat);
    }
  }, [playBeat]);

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
    audio.volume = volume;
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
      if (isLoopingRef.current) return;
      next();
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    const clamped = Math.max(0, Math.min(1, vol));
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

  const toggleLoop = useCallback(() => {
    setIsLooping((prevVal) => !prevVal);
  }, []);

  // Global keyboard shortcuts (Spacebar play/pause, Left/Right seek ±5s)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      if (!currentBeatRef.current) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        seekBy(-5);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        seekBy(5);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [seekBy, togglePlay]);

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
        isLooping,
        playBeat,
        togglePlay,
        seekTo,
        seekBy,
        next,
        prev,
        setVolume,
        toggleMute,
        toggleLoop,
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
