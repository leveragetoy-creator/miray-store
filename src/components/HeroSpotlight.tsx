import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  Clock,
  Pause,
  Play,
  Search,
  ShoppingBag,
  Sliders,
  TrendingUp,
  X,
} from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { usePlayer, type VisualizerMode } from '../context/PlayerContext';
import type { Beat, StoreSettings } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { matchesSmartSearch } from '../utils/beatSearch';
import { formatMoney } from '../utils/cartDeals';
import { AudioVisualizer } from './AudioVisualizer';
import { HeroBackgroundCanvas } from './HeroBackgroundCanvas';
import { WaveformCanvas } from './WaveformCanvas';

interface HeroSpotlightProps {
  settings: StoreSettings;
  beats: Beat[];
  spotlightBeat: Beat | null;
  searchQuery: string;
  recentSearches: string[];
  popularSearches: string[];
  selectedGenre: string;
  onSearchChange: (q: string) => void;
  onCommitSearch: (q: string) => void;
  onClearRecentSearches: () => void;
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
  recentSearches,
  popularSearches,
  selectedGenre,
  onSearchChange,
  onCommitSearch,
  onClearRecentSearches,
  onSelectGenre,
  onOpenLicenseModal,
  onOpenCustomBeat,
  onOpenBeatPage,
}) => {
  const {
    currentBeat,
    isPlaying,
    currentTime,
    duration,
    visualizerMode,
    analyserNode,
    setVisualizerMode,
    playBeat,
    seekTo,
  } = usePlayer();
  const { getDisplayPrice } = useCart();
  const { t } = useLanguage();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const genreStats = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of beats) {
      if (b.genre) map.set(b.genre, (map.get(b.genre) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [beats]);

  const instantSuggestions = useMemo(() => {
    const q = searchQuery.trim();
    if (q.length < 2) return [];
    return beats.filter((b) => matchesSmartSearch(b, q)).slice(0, 4);
  }, [beats, searchQuery]);

  const isCurrentSpotlight = spotlightBeat && currentBeat?.id === spotlightBeat.id;
  const isSpotlightPlaying = Boolean(isCurrentSpotlight && isPlaying);
  const spotlightProgress =
    isCurrentSpotlight && duration > 0 ? Math.min(1, currentTime / duration) : 0;

  const totalPlays = beats.reduce((sum, b) => sum + (Number(b.plays) || 0), 0);
  const spotlightDisplay = spotlightBeat ? getDisplayPrice(spotlightBeat) : null;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSearchFocused(false);
    if (searchQuery.trim()) {
      onCommitSearch(searchQuery.trim());
    }
    document.getElementById('full-catalog-list')?.scrollIntoView({ behavior: 'smooth' });
  };

  const vizModes: { id: VisualizerMode; label: string }[] = [
    { id: 'waveform', label: t.player.vizWaveform },
    { id: 'spectrum', label: t.player.vizSpectrum },
    { id: 'circular', label: t.player.vizCircular },
    { id: 'minimal', label: t.player.vizMinimal },
  ];

  const showDropdown =
    searchFocused &&
    (instantSuggestions.length > 0 || recentSearches.length > 0 || popularSearches.length > 0);

  return (
    <section className="relative overflow-hidden border-b border-white/[0.08] bg-[#070709]">
      {/* Animated Dark Underground Canvas Background (toggleable in Admin) */}
      <HeroBackgroundCanvas enabled={settings.heroAnimationEnabled !== false} />

      <div className="relative z-10 mx-auto max-w-7xl px-4 py-7 sm:py-10 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12 lg:gap-10">
          {/* Left Hero Column */}
          <div className="lg:col-span-7 space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#B9FF38]/25 bg-[#B9FF38]/[0.07] px-3 py-1 font-mono-tech text-[10px] font-semibold tracking-[0.18em] text-[#B9FF38] uppercase">
              <span className="h-1.5 w-1.5 rounded-full bg-[#B9FF38]" />
              <span>{t.hero.badge}</span>
            </div>

            <div>
              <h1 className="font-display text-4xl font-bold tracking-tight text-white sm:text-5xl lg:text-[54px] leading-[1.03]">
                {t.hero.titleLine1}
                <span className="block text-zinc-400 text-2xl sm:text-3xl lg:text-[36px] mt-1.5 font-semibold tracking-tight">
                  {t.hero.titleLine2}
                </span>
              </h1>
              <p className="mt-2.5 max-w-lg text-sm sm:text-base text-zinc-400">
                {t.hero.subtitle}
              </p>
            </div>

            {/* CTAs */}
            <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
              <button
                type="button"
                onClick={() =>
                  document.getElementById('full-catalog-list')?.scrollIntoView({ behavior: 'smooth' })
                }
                className="btn-accent inline-flex h-11 items-center gap-2 rounded-xl px-5 text-xs sm:text-sm font-bold cursor-pointer"
              >
                <span>{t.hero.exploreBeats}</span>
                <ArrowDownRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={onOpenCustomBeat}
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-[#101014]/90 px-4 sm:px-5 text-xs sm:text-sm font-semibold text-white transition-all hover:border-white/30 hover:bg-[#16161B] cursor-pointer"
              >
                <Sliders className="h-4 w-4 text-zinc-400" />
                <span>{t.hero.getCustomBeat}</span>
              </button>

              {settings.showPublicPlays && totalPlays > 0 && (
                <span className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#101014] px-3 py-2 font-mono-tech text-xs text-zinc-400">
                  <strong className="text-white">{totalPlays.toLocaleString()}</strong> {t.hero.playsCount}
                </span>
              )}
            </div>

            {/* Smart Search Bar with Recent / Popular / Instant Suggestions */}
            <div className="relative max-w-xl">
              <form onSubmit={handleSearchSubmit} className="relative">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 160)}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder={t.hero.searchPlaceholder}
                  aria-label={t.hero.searchPlaceholder}
                  className="h-12 w-full rounded-2xl border border-white/12 bg-[#101014]/95 pl-11 pr-20 text-sm text-white placeholder-zinc-500 outline-none transition-all focus:border-[#B9FF38]/50 focus:bg-[#141418]"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    aria-label={t.hero.clearSearch}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <kbd className="pointer-events-none hidden sm:inline-block absolute right-3.5 top-1/2 -translate-y-1/2 rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono-tech text-[10px] text-zinc-500">
                    Ctrl K
                  </kbd>
                )}
              </form>

              {showDropdown && (
                <div className="absolute left-0 right-0 top-[52px] z-30 rounded-2xl border border-white/12 bg-[#101014]/98 p-3 shadow-2xl backdrop-blur-xl space-y-3">
                  {instantSuggestions.length > 0 && (
                    <div className="space-y-1">
                      {instantSuggestions.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            onSearchChange(b.title);
                            onCommitSearch(b.title);
                            setSearchFocused(false);
                            document.getElementById('full-catalog-list')?.scrollIntoView({ behavior: 'smooth' });
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <img src={b.coverUrl} alt={b.title} className="h-7 w-7 rounded-lg object-cover" />
                            <span className="font-display truncate text-xs font-bold text-white">{b.title}</span>
                          </div>
                          <span className="font-mono-tech text-[10px] text-zinc-400 shrink-0">
                            {b.bpm} BPM • {b.musicalKey}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {recentSearches.length > 0 && (
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <span className="inline-flex items-center gap-1 font-mono-tech text-[10px] text-zinc-500 uppercase">
                          <Clock className="h-3 w-3" /> {t.hero.recentSearches}
                        </span>
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            onClearRecentSearches();
                          }}
                          className="text-[10px] text-zinc-400 hover:text-white cursor-pointer"
                        >
                          {t.hero.clearHistory}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {recentSearches.map((term) => (
                          <button
                            key={term}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              onSearchChange(term);
                              onCommitSearch(term);
                              setSearchFocused(false);
                            }}
                            className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300 hover:border-[#B9FF38]/40 hover:text-white cursor-pointer"
                          >
                            {term}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {popularSearches.length > 0 && (
                    <div>
                      <span className="mb-1.5 inline-flex items-center gap-1 font-mono-tech text-[10px] text-zinc-500 uppercase">
                        <TrendingUp className="h-3 w-3 text-[#B9FF38]" /> {t.hero.popularSearches}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {popularSearches.map((term) => (
                          <button
                            key={term}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              onSearchChange(term);
                              onCommitSearch(term);
                              setSearchFocused(false);
                            }}
                            className="rounded-lg border border-[#B9FF38]/20 bg-[#B9FF38]/[0.06] px-2.5 py-1 text-[11px] text-[#B9FF38] hover:bg-[#B9FF38]/15 cursor-pointer"
                          >
                            {term}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Genre Quick Pills */}
            {genreStats.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSelectGenre('All')}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                    selectedGenre === 'All'
                      ? 'bg-[#B9FF38] text-[#070709]'
                      : 'border border-white/10 bg-[#101014] text-zinc-300 hover:border-white/25 hover:text-white'
                  }`}
                >
                  {t.hero.allGenres}{' '}
                  <span className="font-mono-tech text-[10px] opacity-70">{beats.length}</span>
                </button>
                {genreStats.slice(0, 6).map(([genre, count]) => (
                  <button
                    key={genre}
                    type="button"
                    onClick={() => onSelectGenre(genre)}
                    className={`rounded-full px-3 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                      selectedGenre === genre
                        ? 'bg-[#B9FF38] text-[#070709] font-semibold'
                        : 'border border-white/10 bg-[#101014] text-zinc-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {genre}{' '}
                    <span className="font-mono-tech text-[10px] opacity-65">{count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right Column: Featured Beat Card with AudioVisualizer */}
          {spotlightBeat && spotlightDisplay && (
            <div className="lg:col-span-5">
              <div className="rounded-3xl border border-white/12 bg-[#101014]/95 p-4 sm:p-5 shadow-2xl backdrop-blur-md">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B9FF38]/30 bg-[#B9FF38]/10 px-2.5 py-0.5 font-mono-tech text-[10px] font-bold tracking-[0.14em] text-[#B9FF38] uppercase">
                    {t.hero.featuredBeat}
                  </span>
                  <span className="font-mono-tech text-[11px] text-zinc-400">
                    {spotlightBeat.bpm} BPM • {spotlightBeat.musicalKey}
                  </span>
                </div>

                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => playBeat(spotlightBeat, beats)}
                    aria-label={isSpotlightPlaying ? t.player.pause : t.player.play}
                    className="group relative h-24 w-24 sm:h-28 sm:w-28 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-zinc-900 cursor-pointer"
                  >
                    <img
                      src={spotlightBeat.coverUrl}
                      alt={spotlightBeat.title}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/40 transition-colors group-hover:bg-black/55">
                      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#B9FF38] text-[#070709] shadow-lg transition-transform group-hover:scale-105">
                        {isSpotlightPlaying ? (
                          <Pause className="h-4 w-4 fill-current" />
                        ) : (
                          <Play className="h-4 w-4 fill-current translate-x-0.5" />
                        )}
                      </span>
                    </div>
                  </button>

                  <div className="min-w-0 flex-1">
                    <a
                      href={`/beats/${spotlightBeat.slug || spotlightBeat.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        onOpenBeatPage(spotlightBeat);
                      }}
                      className="font-display block truncate text-lg sm:text-xl font-bold text-white hover:text-[#B9FF38] transition-colors"
                    >
                      {spotlightBeat.title}
                    </a>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      {t.beatPage.producedBy} {spotlightBeat.producer} • {spotlightBeat.genre}
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {spotlightBeat.tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[10px] text-zinc-300"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Live Audio-Reactive Visualizer / Interactive Waveform */}
                <div className="mt-4 rounded-2xl border border-white/[0.07] bg-black/45 px-3 py-2.5">
                  {isSpotlightPlaying && visualizerMode !== 'waveform' ? (
                    <AudioVisualizer
                      analyser={analyserNode}
                      isPlaying={isSpotlightPlaying}
                      mode={visualizerMode}
                      fallbackPeaks={spotlightBeat.waveform}
                      progress={spotlightProgress}
                      height={42}
                    />
                  ) : (
                    <WaveformCanvas
                      peaks={spotlightBeat.waveform}
                      progress={spotlightProgress}
                      isActive={Boolean(isCurrentSpotlight)}
                      height={42}
                      barWidth={2.5}
                      barGap={2}
                      onSeek={(ratio) => {
                        if (isCurrentSpotlight) seekTo(ratio);
                        else playBeat(spotlightBeat, beats, ratio);
                      }}
                    />
                  )}
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <span className="font-mono-tech text-[10px] text-zinc-500">
                      {formatDuration(isCurrentSpotlight ? currentTime : 0)} /{' '}
                      {formatDuration(
                        isCurrentSpotlight && duration > 0 ? duration : spotlightBeat.duration
                      )}
                    </span>
                    <div className="flex items-center gap-1">
                      {vizModes.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setVisualizerMode(m.id)}
                          className={`rounded px-1.5 py-0.5 font-mono-tech text-[9px] font-semibold transition-colors cursor-pointer ${
                            visualizerMode === m.id
                              ? 'bg-[#B9FF38]/20 text-[#B9FF38]'
                              : 'text-zinc-500 hover:text-zinc-200'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => playBeat(spotlightBeat, beats)}
                    className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/[0.06] px-4 text-xs font-semibold text-white hover:bg-white/12 cursor-pointer"
                  >
                    {isSpotlightPlaying ? (
                      <>
                        <Pause className="h-3.5 w-3.5 fill-white" /> {t.hero.pausePreview}
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 fill-white" /> {t.hero.listenNow}
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={spotlightBeat.status === 'sold'}
                    onClick={() => onOpenLicenseModal(spotlightBeat)}
                    className="btn-accent inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold disabled:opacity-40 cursor-pointer"
                  >
                    <ShoppingBag className="h-3.5 w-3.5" />
                    <span>
                      {spotlightBeat.status === 'sold'
                        ? t.catalog.sold
                        : spotlightDisplay.isExclusive
                        ? t.licensing.makeOffer
                        : `${t.hero.license} ${formatMoney(spotlightDisplay.price ?? 29.99)}`}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
