import React, { useEffect, useMemo, useRef } from 'react';
import { ArrowDownRight, Pause, Play, Search, ShoppingBag, Sliders, X } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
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
  selectedGenre: string;
  onSearchChange: (q: string) => void;
  onSelectGenre: (genre: string) => void;
  onOpenLicenseModal: (beat: Beat) => void;
  onOpenCustomBeat: () => void;
  onOpenBeatPage: (beat: Beat) => void;
}

export const HeroSpotlight: React.FC<HeroSpotlightProps> = ({
  settings,
  beats,
  spotlightBeat,
  searchQuery,
  selectedGenre,
  onSearchChange,
  onSelectGenre,
  onOpenLicenseModal,
  onOpenCustomBeat,
  onOpenBeatPage,
}) => {
  const { currentBeat, isPlaying, currentTime, duration, playBeat, seekTo } = usePlayer();
  const { getDisplayPrice } = useCart();
  const { t } = useLanguage();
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

  const quickGenres = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of beats) {
      const g = (b.genre || '').trim();
      if (!g) continue;
      counts.set(g, (counts.get(g) || 0) + 1);
    }
    const sorted = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([genre, count]) => ({ genre, count }))
      .slice(0, 6);
    return [{ genre: 'All', count: beats.length }, ...sorted];
  }, [beats]);

  const totalPlays = beats.reduce((acc, b) => acc + (b.plays || 0), 0);
  const spotlightPrice = spotlightBeat ? getDisplayPrice(spotlightBeat) : null;

  const scrollToCatalog = () => {
    document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <section className="border-b border-white/[0.08] pt-6 pb-8 sm:pt-10 sm:pb-12">
      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-6 lg:gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
        {/* Left Editorial + CTAs + Search */}
        <div className="lg:col-span-7 space-y-4 sm:space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#B9FF38]/25 bg-[#B9FF38]/[0.07] px-3 py-1 font-mono-tech text-[10px] sm:text-[11px] font-semibold tracking-[0.16em] text-[#B9FF38] uppercase">
            <span className="h-1.5 w-1.5 rounded-full bg-[#B9FF38]" />
            <span>{t.hero.badge}</span>
          </div>

          <div>
            <h1 className="font-display text-4xl font-bold tracking-tight text-white sm:text-5xl lg:text-[56px] leading-[1.03]">
              {t.hero.titleLine1}
              <span className="block text-zinc-400 mt-1 text-2xl sm:text-4xl lg:text-[42px] font-semibold">
                {t.hero.titleLine2}
              </span>
            </h1>
            <p className="mt-2.5 max-w-lg text-sm sm:text-base text-zinc-400">
              {t.hero.subtitle}
            </p>
          </div>

          {/* Primary CTAs */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={scrollToCatalog}
              className="btn-accent inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 py-2.5 text-xs sm:text-sm font-bold cursor-pointer"
            >
              <span>{t.hero.exploreBeats}</span>
              <ArrowDownRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onOpenCustomBeat}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/15 bg-[#101014] px-5 py-2.5 text-xs sm:text-sm font-semibold text-white transition-all hover:border-white/30 hover:bg-[#16161B] cursor-pointer"
            >
              <Sliders className="h-4 w-4 text-zinc-300" />
              <span>{t.hero.getCustomBeat}</span>
            </button>
          </div>

          {/* Instant Search Input */}
          <div className="relative max-w-xl">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              ref={searchInputRef}
              id="beat-search-input"
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  scrollToCatalog();
                }
              }}
              placeholder={t.hero.searchPlaceholder}
              className="w-full min-h-[46px] rounded-2xl border border-white/12 bg-[#101014] py-3 pl-11 pr-14 text-sm text-white placeholder-zinc-500 outline-none transition-all focus:border-[#B9FF38]/60"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute right-3.5 top-1/2 hidden -translate-y-1/2 rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono-tech text-[10px] text-zinc-500 sm:inline-block">
                Ctrl K
              </kbd>
            )}
          </div>

          {/* Dynamic Genre Pills + Optional Plays Counter */}
          <div className="flex flex-wrap items-center justify-between gap-3 max-w-xl">
            <div className="flex flex-wrap items-center gap-1.5">
              {quickGenres.map(({ genre, count }) => {
                const isActive = selectedGenre === genre;
                return (
                  <button
                    key={genre}
                    type="button"
                    onClick={() => {
                      onSelectGenre(genre);
                      scrollToCatalog();
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                      isActive
                        ? 'border-[#B9FF38] bg-[#B9FF38] text-[#070709] font-bold'
                        : 'border-white/10 bg-[#101014] text-zinc-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <span>{genre}</span>
                    <span
                      className={`font-mono-tech text-[10px] ${
                        isActive ? 'text-[#070709]/70' : 'text-zinc-500'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {settings.showPublicPlays && totalPlays > 0 && (
              <div className="font-mono-tech text-xs text-zinc-400">
                <span className="font-semibold text-white">{totalPlays.toLocaleString()}</span>{' '}
                {t.hero.playsCount}
              </div>
            )}
          </div>
        </div>

        {/* Right Premium Featured Beat Card */}
        {spotlightBeat && (
          <div className="lg:col-span-5">
            <div className="rounded-3xl border border-white/12 bg-[#101014] p-4 sm:p-5 shadow-2xl shadow-black/60">
              <div className="mb-3.5 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B9FF38]/30 bg-[#B9FF38]/10 px-2.5 py-0.5 font-mono-tech text-[10px] font-bold tracking-wider text-[#B9FF38] uppercase">
                  {t.hero.featuredBeat}
                </span>
                <span className="font-mono-tech text-xs text-zinc-400">
                  {spotlightBeat.bpm} BPM • {spotlightBeat.musicalKey}
                </span>
              </div>

              <div className="flex items-center gap-4">
                <div className="relative h-24 w-24 sm:h-28 sm:w-28 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-zinc-900">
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
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#B9FF38] text-[#070709] shadow-lg">
                      {isSpotlightPlaying ? (
                        <Pause className="h-5 w-5 fill-[#070709]" />
                      ) : (
                        <Play className="h-5 w-5 fill-[#070709] translate-x-0.5" />
                      )}
                    </span>
                  </button>
                </div>

                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onOpenBeatPage(spotlightBeat)}
                    className="font-display block w-full truncate text-left text-xl font-bold text-white hover:text-[#B9FF38] transition-colors cursor-pointer"
                  >
                    {spotlightBeat.title}
                  </button>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Prod. {spotlightBeat.producer} • {spotlightBeat.genre}
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {spotlightBeat.tags.slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md border border-white/[0.07] bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-300"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Interactive Acid-Lime Waveform */}
              <div className="mt-4 rounded-2xl border border-white/[0.08] bg-[#0A0A0D] p-3">
                <WaveformCanvas
                  peaks={spotlightBeat.waveform}
                  progress={progress}
                  isActive={Boolean(isSpotlightActive)}
                  height={40}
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

              <div className="mt-3.5 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => playBeat(spotlightBeat, beats)}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/[0.04] px-4 py-2.5 text-xs font-semibold text-white transition-all hover:bg-white/10 cursor-pointer"
                >
                  {isSpotlightPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5" /> {t.hero.pausePreview}
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 fill-white" /> {t.hero.listenNow}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLicenseModal(spotlightBeat)}
                  className="btn-accent inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold cursor-pointer"
                >
                  <ShoppingBag className="h-3.5 w-3.5" />
                  <span>
                    {t.hero.license}{' '}
                    {formatMoney(spotlightPrice?.price ?? spotlightBeat.prices.mp3)}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
