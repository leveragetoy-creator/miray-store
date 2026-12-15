import React, { useEffect, useRef } from 'react';
import { Pause, Play, Search, ShoppingBag, X } from 'lucide-react';
import { usePlayer } from '../context/PlayerContext';
import type { Beat, StoreSettings } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { formatMoney } from '../utils/cartDeals';
import { WaveformCanvas } from './WaveformCanvas';

interface HeroSpotlightProps {
  settings: StoreSettings;
  beats: Beat[];
  spotlightBeat: Beat | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelectGenre: (genre: string) => void;
  onOpenLicenseModal: (beat: Beat) => void;
}

export const HeroSpotlight: React.FC<HeroSpotlightProps> = ({
  settings,
  beats,
  spotlightBeat,
  searchQuery,
  onSearchChange,
  onSelectGenre,
  onOpenLicenseModal,
}) => {
  const { currentBeat, isPlaying, currentTime, duration, playBeat, seekTo } = usePlayer();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isSpotlightActive = spotlightBeat && currentBeat?.id === spotlightBeat.id;
  const isSpotlightPlaying = Boolean(isSpotlightActive && isPlaying);
  const progress =
    isSpotlightActive && duration > 0 ? Math.min(1, currentTime / duration) : 0;

  const quickGenres = ['All', 'Dark Trap', 'Rage', 'Drill', 'Melodic Trap', 'Pluggnb'];
  const totalPlays = beats.reduce((acc, b) => acc + (b.plays || 0), 0);

  return (
    <section className="border-b border-white/10 pt-10 pb-12 sm:pt-14 sm:pb-16">
      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
        {/* Left Editorial + Search */}
        <div className="lg:col-span-7 space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 font-mono-tech text-[11px] tracking-wider text-zinc-300 uppercase">
            <span>{settings.tagline || 'BEAT CATALOG'}</span>
          </div>

          <h1 className="font-display text-4xl font-bold tracking-tight text-white sm:text-5xl lg:text-6xl leading-[1.06]">
            {settings.storeName}.{' '}
            <span className="text-zinc-400">Beats &amp; Instrumentals.</span>
          </h1>

          <p className="max-w-xl text-sm sm:text-base text-zinc-400 leading-relaxed">
            {settings.bio}
          </p>

          {/* Search input */}
          <div className="relative max-w-xl">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              ref={searchInputRef}
              id="beat-search-input"
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search beats by title, artist type, BPM or key..."
              className="w-full rounded-2xl border border-white/10 bg-[#121215] py-3.5 pl-11 pr-14 text-sm text-white placeholder-zinc-500 outline-none transition-all focus:border-white/30"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute right-3.5 top-1/2 hidden -translate-y-1/2 rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono-tech text-[10px] text-zinc-500 sm:inline-block">
                Ctrl K
              </kbd>
            )}
          </div>

          {/* Quick Genre Chips */}
          <div className="flex flex-wrap items-center gap-2">
            {quickGenres.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => {
                  onSelectGenre(g);
                  document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-zinc-300 transition-all hover:border-white/25 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                {g}
              </button>
            ))}
          </div>

          {/* Stats bar */}
          <div className="flex flex-wrap items-center gap-6 pt-2 text-xs text-zinc-400">
            <div>
              <span className="font-mono-tech text-base font-semibold text-white">
                {beats.length}
              </span>{' '}
              Beats
            </div>
            <div className="h-3 w-px bg-white/10" />
            <div>
              <span className="font-mono-tech text-base font-semibold text-white">
                {totalPlays.toLocaleString()}
              </span>{' '}
              Plays
            </div>
          </div>
        </div>

        {/* Right Spotlight Track Card */}
        {spotlightBeat && (
          <div className="lg:col-span-5">
            <div className="glass-panel relative overflow-hidden rounded-3xl border border-white/10 p-5 shadow-2xl shadow-black/50">
              <div className="mb-4 flex items-center justify-between">
                <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold tracking-wider text-zinc-200 uppercase">
                  Featured Beat
                </span>
                <span className="font-mono-tech text-xs text-zinc-400">
                  {spotlightBeat.bpm} BPM • {spotlightBeat.musicalKey}
                </span>
              </div>

              <div className="flex items-center gap-4">
                <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-white/10">
                  <img
                    src={spotlightBeat.coverUrl}
                    alt={spotlightBeat.title}
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => playBeat(spotlightBeat, beats)}
                    aria-label={isSpotlightPlaying ? 'Pause featured beat' : 'Play featured beat'}
                    className="absolute inset-0 flex items-center justify-center bg-black/45 text-white transition-all hover:bg-black/60 cursor-pointer"
                  >
                    {isSpotlightPlaying ? (
                      <Pause className="h-7 w-7 fill-white" />
                    ) : (
                      <Play className="h-7 w-7 fill-white translate-x-0.5" />
                    )}
                  </button>
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="font-display truncate text-xl font-bold text-white">
                    {spotlightBeat.title}
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Prod. {spotlightBeat.producer} • {spotlightBeat.genre}
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {spotlightBeat.tags.slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Interactive Waveform inside Spotlight */}
              <div className="mt-5 rounded-2xl border border-white/10 bg-black/40 p-3">
                <WaveformCanvas
                  peaks={spotlightBeat.waveform}
                  progress={progress}
                  isActive={Boolean(isSpotlightActive)}
                  height={44}
                  barWidth={3}
                  barGap={2}
                  onSeek={(ratio) => {
                    if (isSpotlightActive) {
                      seekTo(ratio);
                    } else {
                      playBeat(spotlightBeat, beats, ratio);
                    }
                  }}
                />
                <div className="mt-1.5 flex justify-between font-mono-tech text-[10px] text-zinc-500">
                  <span>{isSpotlightActive ? formatDuration(currentTime) : '0:00'}</span>
                  <span>{formatDuration(spotlightBeat.duration)}</span>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => playBeat(spotlightBeat, beats)}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-xs font-semibold text-white transition-all hover:bg-white/10 cursor-pointer"
                >
                  {isSpotlightPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5" /> Pause Preview
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 fill-white" /> Listen Now
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLicenseModal(spotlightBeat)}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-semibold text-zinc-950 transition-all hover:bg-zinc-200 cursor-pointer"
                >
                  <ShoppingBag className="h-3.5 w-3.5" />
                  License {formatMoney(spotlightBeat.prices.mp3)}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
