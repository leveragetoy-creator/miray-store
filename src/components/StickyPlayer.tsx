import React from 'react';
import {
  Heart,
  Pause,
  Play,
  Repeat,
  ShoppingBag,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import type { Beat } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { formatMoney } from '../utils/cartDeals';
import { WaveformCanvas } from './WaveformCanvas';

interface StickyPlayerProps {
  onOpenLicenseModal: (beat: Beat) => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

export const StickyPlayer: React.FC<StickyPlayerProps> = ({
  onOpenLicenseModal,
  onLikesChanged,
}) => {
  const { isFavorite, toggleFavorite } = useAuth();
  const {
    currentBeat,
    isPlaying,
    currentTime,
    duration,
    volume,
    isMuted,
    isLooping,
    togglePlay,
    seekTo,
    next,
    prev,
    setVolume,
    toggleMute,
    toggleLoop,
  } = usePlayer();

  if (!currentBeat) return null;

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  return (
    <div className="fixed bottom-0 left-0 right-0 z-50 border-t border-white/10 bg-[#0A0A0C]/95 backdrop-blur-2xl shadow-2xl">
      {/* Touch-friendly mobile scrubber bar */}
      <div
        role="slider"
        aria-label="Mobile audio progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width > 0) {
            seekTo((e.clientX - rect.left) / rect.width);
          }
        }}
        className="relative h-1.5 w-full cursor-pointer bg-white/10 md:hidden"
      >
        <div
          className="h-full bg-white transition-[width] duration-100"
          style={{ width: `${Math.round(progress * 1000) / 10}%` }}
        />
      </div>

      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
        {/* Track Meta */}
        <div className="flex min-w-0 items-center gap-3 sm:w-56 lg:w-64">
          <img
            src={currentBeat.coverUrl}
            alt={currentBeat.title}
            className="h-11 w-11 shrink-0 rounded-xl border border-white/10 object-cover"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="font-display truncate text-sm font-bold text-white">
                {currentBeat.title}
              </p>
              <button
                type="button"
                onClick={() =>
                  toggleFavorite(currentBeat.id, (cnt) => onLikesChanged?.(currentBeat.id, cnt))
                }
                aria-label={isFavorite(currentBeat.id) ? 'Remove from Favorites' : 'Save to Favorites'}
                className={`hidden sm:inline-flex shrink-0 p-1 rounded-md transition-colors cursor-pointer ${
                  isFavorite(currentBeat.id)
                    ? 'text-rose-400'
                    : 'text-zinc-500 hover:text-white'
                }`}
              >
                <Heart
                  className={`h-3.5 w-3.5 ${isFavorite(currentBeat.id) ? 'fill-rose-400' : ''}`}
                />
              </button>
            </div>
            <p className="font-mono-tech truncate text-[11px] text-zinc-400">
              <span className="md:hidden">
                {formatDuration(currentTime)} / {formatDuration(duration || currentBeat.duration)}
              </span>
              <span className="hidden md:inline">
                {currentBeat.bpm} BPM • {currentBeat.musicalKey}
              </span>
            </p>
          </div>
        </div>

        {/* Transport Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={prev}
            aria-label="Previous beat"
            className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/5 hover:text-white cursor-pointer"
          >
            <SkipBack className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-zinc-950 shadow-md transition-transform hover:scale-105 cursor-pointer"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-zinc-950" />
            ) : (
              <Play className="h-4 w-4 fill-zinc-950 translate-x-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={next}
            aria-label="Next beat"
            className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/5 hover:text-white cursor-pointer"
          >
            <SkipForward className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={toggleLoop}
            aria-label="Toggle loop"
            title="Loop current beat"
            className={`hidden md:inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
              isLooping
                ? 'bg-white/15 text-white'
                : 'text-zinc-400 hover:bg-white/5 hover:text-white'
            }`}
          >
            <Repeat className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Center Waveform Scrubber */}
        <div className="hidden flex-1 items-center gap-3 md:flex">
          <span className="font-mono-tech w-10 text-right text-[11px] text-zinc-400">
            {formatDuration(currentTime)}
          </span>
          <div className="flex-1">
            <WaveformCanvas
              peaks={currentBeat.waveform}
              progress={progress}
              isActive={true}
              height={32}
              barWidth={2.5}
              barGap={2}
              onSeek={seekTo}
            />
          </div>
          <span className="font-mono-tech w-10 text-[11px] text-zinc-400">
            {formatDuration(duration || currentBeat.duration)}
          </span>
        </div>

        {/* Volume + Quick Buy */}
        <div className="ml-auto flex items-center gap-3">
          <div className="hidden lg:flex items-center gap-2">
            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              className="text-zinc-400 hover:text-white cursor-pointer"
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={isMuted ? 0 : volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              aria-label="Volume"
              className="w-20 accent-white cursor-pointer"
            />
          </div>

          <button
            type="button"
            disabled={currentBeat.status === 'sold'}
            onClick={() => onOpenLicenseModal(currentBeat)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-all hover:bg-zinc-200 disabled:opacity-40 cursor-pointer"
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            <span>
              {currentBeat.status === 'sold'
                ? 'Sold'
                : `Buy ${formatMoney(currentBeat.prices.mp3)}`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
