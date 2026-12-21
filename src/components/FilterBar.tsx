import React, { useEffect, useRef, useState } from 'react';
import {
  Heart,
  LayoutGrid,
  Layers,
  List,
  Play,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { localizeMood } from '../utils/licenseI18n';
import { formatBeatsCount } from '../utils/pluralize';
import { ModalPortal } from './ModalPortal';

export type ViewMode = 'hybrid' | 'list' | 'cards';
export type SortBy = 'newest' | 'popular' | 'bpm_asc' | 'price_asc';

export interface MobileFilterDraft {
  genre: string;
  key: string;
  mood: string;
  typeBeat: string;
  maxPrice: number;
  bpmMin: number;
  bpmMax: number;
}

interface FilterBarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSearchSubmit?: () => void;
  genres: string[];
  keys: string[];
  moods: string[];
  typeBeats?: string[];
  selectedGenre: string;
  onGenreChange: (g: string) => void;
  selectedKey: string;
  onKeyChange: (k: string) => void;
  selectedMood: string;
  onMoodChange: (m: string) => void;
  selectedTypeBeat?: string;
  onTypeBeatChange?: (tb: string) => void;
  maxPrice: number;
  onMaxPriceChange: (p: number) => void;
  bpmBounds: { min: number; max: number };
  bpmMin: number;
  bpmMax: number;
  onBpmChange: (min: number, max: number) => void;
  sortBy: SortBy;
  onSortChange: (s: SortBy) => void;
  activeTag: string | null;
  onClearTag: () => void;
  favoritesOnly: boolean;
  favoritesCount: number;
  onToggleFavoritesOnly: () => void;
  viewMode: ViewMode;
  onViewModeChange: (m: ViewMode) => void;
  resultCount: number;
  onResetAll: () => void;
  onPlayAll?: () => void;
  hasActiveFilters: boolean;
  onApplyMobileFilters?: (draft: MobileFilterDraft) => void;
  computeDraftCount?: (draft: MobileFilterDraft) => number;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  searchQuery,
  onSearchChange,
  onSearchSubmit,
  genres,
  keys,
  moods,
  typeBeats = [],
  selectedGenre,
  onGenreChange,
  selectedKey,
  onKeyChange,
  selectedMood,
  onMoodChange,
  selectedTypeBeat = 'All',
  onTypeBeatChange,
  maxPrice,
  onMaxPriceChange,
  bpmBounds,
  bpmMin,
  bpmMax,
  onBpmChange,
  sortBy,
  onSortChange,
  activeTag,
  onClearTag,
  favoritesOnly,
  favoritesCount,
  onToggleFavoritesOnly,
  viewMode,
  onViewModeChange,
  resultCount,
  onResetAll,
  onPlayAll,
  hasActiveFilters,
  onApplyMobileFilters,
  computeDraftCount,
}) => {
  const { t, lang } = useLanguage();
  const [sheetOpen, setSheetOpen] = useState(false);
  const desktopSearchRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      const isInput = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );
      const isCtrlK = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k';
      const isSlash = !e.metaKey && !e.ctrlKey && e.key === '/' && !isInput;
      if (isCtrlK || isSlash) {
        e.preventDefault();
        const input = window.innerWidth >= 768 ? desktopSearchRef.current : mobileSearchRef.current;
        input?.focus();
        input?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const [draft, setDraft] = useState<MobileFilterDraft>({
    genre: selectedGenre,
    key: selectedKey,
    mood: selectedMood,
    typeBeat: selectedTypeBeat,
    maxPrice,
    bpmMin,
    bpmMax,
  });

  // Sync draft snapshot cleanly whenever opening Mobile Bottom Sheet
  const openMobileSheet = () => {
    setDraft({
      genre: selectedGenre,
      key: selectedKey,
      mood: selectedMood,
      typeBeat: selectedTypeBeat,
      maxPrice,
      bpmMin,
      bpmMax,
    });
    setSheetOpen(true);
  };

  useEffect(() => {
    if (!sheetOpen) {
      setDraft({
        genre: selectedGenre,
        key: selectedKey,
        mood: selectedMood,
        typeBeat: selectedTypeBeat,
        maxPrice,
        bpmMin,
        bpmMax,
      });
    }
  }, [sheetOpen, selectedGenre, selectedKey, selectedMood, selectedTypeBeat, maxPrice, bpmMin, bpmMax]);

  const draftResultCount = computeDraftCount ? computeDraftCount(draft) : resultCount;
  const draftHasFilters = Boolean(
    draft.genre !== 'All' ||
      draft.key !== 'All' ||
      draft.mood !== 'All' ||
      draft.typeBeat !== 'All' ||
      draft.maxPrice > 0 ||
      draft.bpmMin > bpmBounds.min ||
      draft.bpmMax < bpmBounds.max
  );

  const selectClass =
    'h-10 rounded-[4px] border border-[#393333] bg-[#121010] px-2.5 text-xs font-medium text-[#f2eade] outline-none transition-colors focus:border-[#cab38b] hover:border-[#554a44] cursor-pointer';

  const span = Math.max(1, bpmBounds.max - bpmBounds.min);
  const leftPct = Math.max(0, Math.min(100, ((bpmMin - bpmBounds.min) / span) * 100));
  const rightPct = Math.max(0, Math.min(100, ((bpmMax - bpmBounds.min) / span) * 100));
  const isBpmFiltered = bpmMin > bpmBounds.min || bpmMax < bpmBounds.max;

  const activeFilterCount = [
    selectedGenre !== 'All',
    selectedKey !== 'All',
    selectedMood !== 'All',
    selectedTypeBeat !== 'All',
    maxPrice > 0,
    isBpmFiltered,
    Boolean(activeTag),
    favoritesOnly,
  ].filter(Boolean).length;

  const renderDualBpmSlider = (compact = false) => (
    <div
      className={`flex items-center gap-2 rounded-xl border border-white/10 bg-[#181413] px-2.5 ${
        compact ? 'h-9 min-w-[178px]' : 'py-3 flex-col items-stretch gap-2'
      }`}
    >
      <div className="flex items-center justify-between gap-1.5 shrink-0">
        <span className="font-mono-tech text-[10px] text-zinc-400 uppercase">BPM</span>
        <span
          className={`font-mono-tech text-[11px] font-semibold ${
            isBpmFiltered ? 'text-[#cab38b]' : 'text-zinc-200'
          }`}
        >
          {bpmMin}–{bpmMax}
        </span>
      </div>
      <div className="relative flex h-5 flex-1 items-center min-w-[82px]">
        <div className="h-1 w-full rounded-full bg-white/10" />
        <div
          className="absolute h-1 rounded-full bg-[#e44337]"
          style={{ left: `${leftPct}%`, right: `${100 - rightPct}%` }}
        />
        <input
          type="range"
          min={bpmBounds.min}
          max={bpmBounds.max}
          value={bpmMin}
          aria-label="Minimum BPM"
          onChange={(e) => {
            const val = Math.min(Number(e.target.value), bpmMax);
            onBpmChange(val, bpmMax);
          }}
          className="dual-range absolute inset-0 w-full"
        />
        <input
          type="range"
          min={bpmBounds.min}
          max={bpmBounds.max}
          value={bpmMax}
          aria-label="Maximum BPM"
          onChange={(e) => {
            const val = Math.max(Number(e.target.value), bpmMin);
            onBpmChange(bpmMin, val);
          }}
          className="dual-range absolute inset-0 w-full"
        />
      </div>
    </div>
  );

  return (
    <>
      {/* Sticky Compact Catalog Filter Bar (sits cleanly below Navbar z-40, never overlaps ModalPortal z-[120]) */}
      <div
        data-sticky-filter-bar="true"
        className="sticky top-[62px] sm:top-[72px] z-30 flex flex-col gap-2.5 rounded-[4px] border border-[#312b29] bg-[#0e0c0c]/95 p-2.5 sm:p-3 backdrop-blur-xl shadow-lg"
      >
        {/* Mobile compact bar (< md): Search / Filters / Sort / Favorites */}
        <div className="flex flex-col gap-2 md:hidden">
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#afa79d]" />
              <input
                ref={mobileSearchRef}
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSearchSubmit?.();
                }}
                placeholder={t.hero.searchPlaceholder}
                aria-label={t.hero.searchPlaceholder}
                className="h-10 w-full rounded-[4px] border border-[#393333] bg-[#121010] pl-8 pr-7 text-xs text-[#f2eade] placeholder-[#8b8279] outline-none focus:border-[#cab38b]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label={t.hero.clearSearch}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={openMobileSheet}
              data-testid="mobile-filters-open-btn"
              aria-label={t.catalog.filters}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-all cursor-pointer ${
                activeFilterCount > 0
                  ? 'border-[#84352b] bg-[#2c1614] text-[#cab38b]'
                  : 'border-white/10 bg-[#181413] text-zinc-200'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>{t.catalog.filters}</span>
              {activeFilterCount > 0 && (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-[#e44337] px-1 font-mono-tech text-[10px] font-bold text-[#fff7e9]">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <select
                value={sortBy}
                onChange={(e) => onSortChange(e.target.value as SortBy)}
                aria-label={t.catalog.sortNewest}
                className="h-9 max-w-[130px] rounded-xl border border-white/10 bg-[#181413] px-2 text-[11px] font-medium text-zinc-200 outline-none"
              >
                <option value="newest">{t.catalog.sortNewest}</option>
                <option value="popular">{t.catalog.sortPopular}</option>
                <option value="bpm_asc">{t.catalog.sortBpmAsc}</option>
                <option value="price_asc">{t.catalog.sortPriceAsc}</option>
              </select>

              <button
                type="button"
                onClick={onToggleFavoritesOnly}
                aria-label={t.catalog.saved}
                aria-pressed={favoritesOnly}
                className={`inline-flex h-9 items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold cursor-pointer ${
                  favoritesOnly
                    ? 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                    : 'border-white/10 bg-[#181413] text-zinc-300'
                }`}
              >
                <Heart className={`h-3.5 w-3.5 ${favoritesOnly ? 'fill-rose-400 text-rose-400' : ''}`} />
                {favoritesCount > 0 && <span className="font-mono-tech text-[11px]">{favoritesCount}</span>}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="font-mono-tech text-[11px] text-zinc-400" data-testid="catalog-result-count-mobile">
                {formatBeatsCount(resultCount, lang)}
              </span>
              <div className="inline-flex items-center rounded-xl border border-white/10 bg-black/40 p-0.5">
                <button
                  type="button"
                  onClick={() => onViewModeChange('list')}
                  aria-label={t.catalog.list}
                  className={`rounded-lg p-1.5 transition-all cursor-pointer ${
                    viewMode === 'list' || viewMode === 'hybrid'
                      ? 'bg-[#b82721] text-[#fff7e9]'
                      : 'text-zinc-400'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onViewModeChange('cards')}
                  aria-label={t.catalog.cards}
                  className={`rounded-lg p-1.5 transition-all cursor-pointer ${
                    viewMode === 'cards' ? 'bg-[#b82721] text-[#fff7e9]' : 'text-zinc-400'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Desktop compact sticky bar (md+) */}
        <div className="hidden md:flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative w-52 lg:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#b6aca2]" />
              <input
                ref={desktopSearchRef}
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSearchSubmit?.();
                }}
                placeholder={t.hero.searchPlaceholder}
                aria-label={t.hero.searchPlaceholder}
                className="h-10 w-full rounded-[4px] border border-[#393333] bg-[#121010] pl-8 pr-8 text-xs text-[#f2eade] placeholder-[#9c948e] outline-none focus:border-[#cab38b]"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label={t.hero.clearSearch}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#afa79d] hover:text-[#f2eade] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded-[3px] border border-[#4a413d] px-1.5 py-0.5 font-mono-tech text-[11px] text-[#afa79d]">
                  /
                </kbd>
              )}
            </div>

            <select
              value={selectedGenre}
              onChange={(e) => onGenreChange(e.target.value)}
              aria-label={t.catalog.allGenres}
              className={selectClass}
            >
              {genres.map((g) => (
                <option key={g} value={g}>
                  {g === 'All' ? t.catalog.allGenres : g}
                </option>
              ))}
            </select>

            <select
              value={selectedKey}
              onChange={(e) => onKeyChange(e.target.value)}
              aria-label={t.catalog.allKeys}
              className={selectClass}
            >
              {keys.map((k) => (
                <option key={k} value={k}>
                  {k === 'All' ? t.catalog.allKeys : k}
                </option>
              ))}
            </select>

            {moods.length > 1 && (
              <select
                value={selectedMood}
                onChange={(e) => onMoodChange(e.target.value)}
                aria-label={t.catalog.allMoods}
                data-testid="desktop-filter-mood-select"
                className={selectClass}
              >
                {moods.map((m) => (
                  <option key={m} value={m}>
                    {m === 'All' ? t.catalog.allMoods : localizeMood(m, lang)}
                  </option>
                ))}
              </select>
            )}

            {typeBeats.length > 1 && onTypeBeatChange && (
              <select
                value={selectedTypeBeat}
                onChange={(e) => onTypeBeatChange(e.target.value)}
                aria-label={t.v3.typeBeatFilter}
                className={selectClass}
              >
                {typeBeats.map((tb) => (
                  <option key={tb} value={tb}>
                    {tb === 'All' ? t.v3.allTypeBeats : `${tb} Type`}
                  </option>
                ))}
              </select>
            )}

            <select
              value={maxPrice}
              onChange={(e) => onMaxPriceChange(Number(e.target.value))}
              aria-label={t.catalog.allPrices}
              className={selectClass}
            >
              <option value={0}>{t.catalog.allPrices}</option>
              <option value={30}>≤ $30</option>
              <option value={50}>≤ $50</option>
              <option value={100}>≤ $100</option>
              <option value={200}>≤ $200</option>
            </select>

            {renderDualBpmSlider(true)}

            <select
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as SortBy)}
              aria-label={t.catalog.sortNewest}
              className={selectClass}
            >
              <option value="newest">{t.catalog.sortNewest}</option>
              <option value="popular">{t.catalog.sortPopular}</option>
              <option value="bpm_asc">{t.catalog.sortBpmAsc}</option>
              <option value="price_asc">{t.catalog.sortPriceAsc}</option>
            </select>

            <button
              type="button"
              onClick={onToggleFavoritesOnly}
              aria-pressed={favoritesOnly}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-all cursor-pointer ${
                favoritesOnly
                  ? 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                  : 'border-white/10 bg-[#181413] text-zinc-300 hover:border-white/25 hover:text-white'
              }`}
            >
              <Heart className={`h-3.5 w-3.5 ${favoritesOnly ? 'fill-rose-400 text-rose-400' : ''}`} />
              <span>{t.catalog.saved}</span>
              {favoritesCount > 0 && (
                <span className="font-mono-tech text-[10px] opacity-80">({favoritesCount})</span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2">
            {onPlayAll && resultCount > 0 && (
              <button
                type="button"
                onClick={onPlayAll}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#84352b] bg-[#2c1614] px-3 text-xs font-bold text-[#cab38b] hover:bg-[#2c1614] cursor-pointer"
              >
                <Play className="h-3 w-3 fill-current" />
                <span>{t.v3.playAllResults}</span>
              </button>
            )}

            <span className="font-mono-tech text-xs text-zinc-400" data-testid="catalog-result-count-desktop">
              {formatBeatsCount(resultCount, lang)}
            </span>

            <div className="inline-flex items-center rounded-xl border border-white/10 bg-black/40 p-1">
              <button
                type="button"
                onClick={() => onViewModeChange('hybrid')}
                title={t.catalog.hybrid}
                aria-label={t.catalog.hybrid}
                className={`rounded-lg p-1.5 transition-all cursor-pointer ${
                  viewMode === 'hybrid'
                    ? 'bg-[#b82721] text-[#fff7e9]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onViewModeChange('list')}
                title={t.catalog.list}
                aria-label={t.catalog.list}
                className={`rounded-lg p-1.5 transition-all cursor-pointer ${
                  viewMode === 'list'
                    ? 'bg-[#b82721] text-[#fff7e9]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onViewModeChange('cards')}
                title={t.catalog.cards}
                aria-label={t.catalog.cards}
                className={`rounded-lg p-1.5 transition-all cursor-pointer ${
                  viewMode === 'cards'
                    ? 'bg-[#b82721] text-[#fff7e9]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Removable active filter chips */}
        {hasActiveFilters && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2">
            {searchQuery.trim() && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.05] px-2 py-0.5 text-[11px] font-semibold text-zinc-200 hover:border-white/30 cursor-pointer"
              >
                <span>“{searchQuery.trim()}”</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {selectedGenre !== 'All' && (
              <button
                type="button"
                onClick={() => onGenreChange('All')}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.05] px-2 py-0.5 text-[11px] font-semibold text-zinc-200 hover:border-white/30 cursor-pointer"
              >
                <span>{selectedGenre}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {selectedKey !== 'All' && (
              <button
                type="button"
                onClick={() => onKeyChange('All')}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.05] px-2 py-0.5 text-[11px] font-semibold text-zinc-200 hover:border-white/30 cursor-pointer"
              >
                <span>{selectedKey}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {selectedMood !== 'All' && (
              <button
                type="button"
                onClick={() => onMoodChange('All')}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.05] px-2 py-0.5 text-[11px] font-semibold text-zinc-200 hover:border-white/30 cursor-pointer"
              >
                <span>{localizeMood(selectedMood, lang)}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {selectedTypeBeat !== 'All' && onTypeBeatChange && (
              <button
                type="button"
                onClick={() => onTypeBeatChange('All')}
                className="inline-flex items-center gap-1 rounded-lg border border-[#84352b] bg-[#2c1614] px-2 py-0.5 text-[11px] font-semibold text-[#cab38b] cursor-pointer"
              >
                <span>{selectedTypeBeat} Type</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {maxPrice > 0 && (
              <button
                type="button"
                onClick={() => onMaxPriceChange(0)}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.05] px-2 py-0.5 text-[11px] font-semibold text-zinc-200 hover:border-white/30 cursor-pointer"
              >
                <span>≤ ${maxPrice}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {isBpmFiltered && (
              <button
                type="button"
                onClick={() => onBpmChange(bpmBounds.min, bpmBounds.max)}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.05] px-2 py-0.5 text-[11px] font-semibold text-zinc-200 hover:border-white/30 cursor-pointer"
              >
                <span>
                  {bpmMin}–{bpmMax} BPM
                </span>
                <X className="h-3 w-3" />
              </button>
            )}
            {activeTag && (
              <button
                type="button"
                onClick={onClearTag}
                className="inline-flex items-center gap-1 rounded-lg border border-[#84352b] bg-[#2c1614] px-2 py-0.5 text-[11px] font-semibold text-[#cab38b] cursor-pointer"
              >
                <span>#{activeTag}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {favoritesOnly && (
              <button
                type="button"
                onClick={onToggleFavoritesOnly}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-300 cursor-pointer"
              >
                <span>{t.catalog.saved}</span>
                <X className="h-3 w-3" />
              </button>
            )}

            <button
              type="button"
              onClick={onResetAll}
              className="ml-auto text-[11px] font-semibold text-zinc-400 hover:text-white underline cursor-pointer"
            >
              {t.catalog.resetAll}
            </button>
          </div>
        )}
      </div>

      {/* Mobile Bottom Sheet via ModalPortal — uses DRAFT state until "Apply" is clicked! */}
      <ModalPortal isOpen={sheetOpen} onClose={() => setSheetOpen(false)}>
        <div
          onClick={() => setSheetOpen(false)}
          className="fixed inset-0 flex items-end bg-black/80 backdrop-blur-sm md:hidden"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t.catalog.filters}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88dvh] w-full flex-col rounded-t-3xl border-t border-white/15 bg-[#151111] shadow-2xl"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-5 py-4">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[#cab38b]" />
                <h3 className="font-display text-base font-bold text-white">{t.catalog.filters}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                data-testid="mobile-filters-close-btn"
                aria-label={t.licensing.closeModal}
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-300 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              <div>
                <label className="mb-1.5 block font-mono-tech text-[10px] text-zinc-400 uppercase">
                  {t.catalog.allGenres}
                </label>
                <select
                  aria-label={t.catalog.allGenres}
                  value={draft.genre}
                  onChange={(e) => setDraft((d) => ({ ...d, genre: e.target.value }))}
                  className={`${selectClass} w-full h-11`}
                >
                  {genres.map((g) => (
                    <option key={g} value={g}>
                      {g === 'All' ? t.catalog.allGenres : g}
                    </option>
                  ))}
                </select>
              </div>

              {typeBeats.length > 1 && onTypeBeatChange && (
                <div>
                  <label className="mb-1.5 block font-mono-tech text-[10px] text-zinc-400 uppercase">
                    {t.v3.typeBeatFilter}
                  </label>
                  <select
                    aria-label={t.v3.typeBeatFilter}
                    value={draft.typeBeat}
                    onChange={(e) => setDraft((d) => ({ ...d, typeBeat: e.target.value }))}
                    className={`${selectClass} w-full h-11`}
                  >
                    {typeBeats.map((tb) => (
                      <option key={tb} value={tb}>
                        {tb === 'All' ? t.v3.allTypeBeats : `${tb} Type`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className={moods.length > 1 ? 'grid grid-cols-2 gap-3' : 'grid grid-cols-1 gap-3'}>
                <div>
                  <label className="mb-1.5 block font-mono-tech text-[10px] text-zinc-400 uppercase">
                    {t.catalog.allKeys}
                  </label>
                  <select
                    aria-label={t.catalog.allKeys}
                    data-testid="mobile-filter-key-select"
                    value={draft.key}
                    onChange={(e) => setDraft((d) => ({ ...d, key: e.target.value }))}
                    className={`${selectClass} w-full h-11`}
                  >
                    {keys.map((k) => (
                      <option key={k} value={k}>
                        {k === 'All' ? t.catalog.allKeys : k}
                      </option>
                    ))}
                  </select>
                </div>
                {moods.length > 1 && (
                  <div>
                    <label className="mb-1.5 block font-mono-tech text-[10px] text-zinc-400 uppercase">
                      {t.catalog.allMoods}
                    </label>
                    <select
                      aria-label={t.catalog.allMoods}
                      data-testid="mobile-filter-mood-select"
                      value={draft.mood}
                      onChange={(e) => setDraft((d) => ({ ...d, mood: e.target.value }))}
                      className={`${selectClass} w-full h-11`}
                    >
                      {moods.map((m) => (
                        <option key={m} value={m}>
                          {m === 'All' ? t.catalog.allMoods : localizeMood(m, lang)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1.5 block font-mono-tech text-[10px] text-zinc-400 uppercase">
                  {t.catalog.allPrices}
                </label>
                <select
                  aria-label={t.catalog.allPrices}
                  value={draft.maxPrice}
                  onChange={(e) => setDraft((d) => ({ ...d, maxPrice: Number(e.target.value) }))}
                  className={`${selectClass} w-full h-11`}
                >
                  <option value={0}>{t.catalog.allPrices}</option>
                  <option value={30}>≤ $30</option>
                  <option value={50}>≤ $50</option>
                  <option value={100}>≤ $100</option>
                  <option value={200}>≤ $200</option>
                </select>
              </div>

              {/* Draft BPM range controls */}
              <div className="rounded-xl border border-white/10 bg-[#181413] p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono-tech text-[10px] uppercase text-zinc-400">BPM</span>
                  <span className="font-mono-tech font-bold text-[#cab38b]">
                    {draft.bpmMin}–{draft.bpmMax}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={bpmBounds.min}
                    max={draft.bpmMax}
                    value={draft.bpmMin}
                    onChange={(e) => {
                      const v = Math.max(bpmBounds.min, Math.min(draft.bpmMax, Number(e.target.value) || bpmBounds.min));
                      setDraft((d) => ({ ...d, bpmMin: v }));
                    }}
                    className="h-10 rounded-lg border border-white/10 bg-black/50 px-2.5 font-mono-tech text-xs text-white"
                  />
                  <input
                    type="number"
                    min={draft.bpmMin}
                    max={bpmBounds.max}
                    value={draft.bpmMax}
                    onChange={(e) => {
                      const v = Math.min(bpmBounds.max, Math.max(draft.bpmMin, Number(e.target.value) || bpmBounds.max));
                      setDraft((d) => ({ ...d, bpmMax: v }));
                    }}
                    className="h-10 rounded-lg border border-white/10 bg-black/50 px-2.5 font-mono-tech text-xs text-white"
                  />
                </div>
              </div>
            </div>

            <div className="shrink-0 flex items-center gap-2.5 border-t border-white/10 bg-[#100d0d] px-5 pt-3 pb-safe">
              {draftHasFilters && (
                <button
                  type="button"
                  data-testid="mobile-filters-reset-draft-btn"
                  onClick={() =>
                    setDraft({
                      genre: 'All',
                      key: 'All',
                      mood: 'All',
                      typeBeat: 'All',
                      maxPrice: 0,
                      bpmMin: bpmBounds.min,
                      bpmMax: bpmBounds.max,
                    })
                  }
                  className="h-11 rounded-xl border border-white/15 px-4 text-xs font-semibold text-zinc-300 cursor-pointer"
                >
                  {t.catalog.resetAll}
                </button>
              )}
              <button
                type="button"
                data-testid="mobile-filters-apply-btn"
                onClick={() => {
                  if (onApplyMobileFilters) {
                    onApplyMobileFilters(draft);
                  } else {
                    onGenreChange(draft.genre);
                    onKeyChange(draft.key);
                    onMoodChange(draft.mood);
                    onTypeBeatChange?.(draft.typeBeat);
                    onMaxPriceChange(draft.maxPrice);
                    onBpmChange(draft.bpmMin, draft.bpmMax);
                  }
                  setSheetOpen(false);
                }}
                className="btn-accent h-11 flex-1 rounded-xl text-xs font-bold cursor-pointer"
              >
                {t.catalog.applyFilters} ({formatBeatsCount(draftResultCount, lang)})
              </button>
            </div>
          </div>
        </div>
      </ModalPortal>
    </>
  );
};
