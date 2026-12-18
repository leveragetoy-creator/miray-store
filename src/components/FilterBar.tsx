import React, { useState } from 'react';
import { Heart, LayoutGrid, Layers, List, SlidersHorizontal, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { ModalPortal } from './ModalPortal';

export type ViewMode = 'hybrid' | 'list' | 'cards';
export type SortBy = 'newest' | 'popular' | 'bpm_asc' | 'price_asc';

interface FilterBarProps {
  genres: string[];
  keys: string[];
  moods: string[];
  selectedGenre: string;
  onGenreChange: (g: string) => void;
  selectedKey: string;
  onKeyChange: (k: string) => void;
  selectedMood: string;
  onMoodChange: (m: string) => void;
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
  hasActiveFilters: boolean;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  genres,
  keys,
  moods,
  selectedGenre,
  onGenreChange,
  selectedKey,
  onKeyChange,
  selectedMood,
  onMoodChange,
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
  hasActiveFilters,
}) => {
  const { t } = useLanguage();
  const [sheetOpen, setSheetOpen] = useState(false);

  const selectClass =
    'h-9 rounded-xl border border-white/10 bg-[#141418] px-3 text-xs font-medium text-zinc-200 outline-none transition-colors focus:border-[#B9FF38]/40 hover:border-white/20 cursor-pointer';

  const span = Math.max(1, bpmBounds.max - bpmBounds.min);
  const leftPct = Math.max(0, Math.min(100, ((bpmMin - bpmBounds.min) / span) * 100));
  const rightPct = Math.max(0, Math.min(100, ((bpmMax - bpmBounds.min) / span) * 100));
  const isBpmFiltered = bpmMin > bpmBounds.min || bpmMax < bpmBounds.max;

  const activeFilterCount = [
    selectedGenre !== 'All',
    selectedKey !== 'All',
    selectedMood !== 'All',
    maxPrice > 0,
    isBpmFiltered,
    Boolean(activeTag),
    favoritesOnly,
  ].filter(Boolean).length;

  const renderDualBpmSlider = (compact = false) => (
    <div
      className={`flex items-center gap-2.5 rounded-xl border border-white/10 bg-[#141418] px-3 ${
        compact ? 'h-9 min-w-[200px]' : 'py-3 flex-col items-stretch gap-2'
      }`}
    >
      <div className="flex items-center justify-between gap-2 shrink-0">
        <span className="font-mono-tech text-[10px] text-zinc-400 uppercase">BPM</span>
        <span
          className={`font-mono-tech text-[11px] font-semibold ${
            isBpmFiltered ? 'text-[#B9FF38]' : 'text-zinc-200'
          }`}
        >
          {bpmMin}–{bpmMax}
        </span>
      </div>
      <div className="relative flex h-5 flex-1 items-center min-w-[96px]">
        <div className="h-1 w-full rounded-full bg-white/10" />
        <div
          className="absolute h-1 rounded-full bg-[#B9FF38]"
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
      <div className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#101014] p-3 sm:p-3.5">
        {/* Mobile compact bar (< md) */}
        <div className="flex items-center justify-between gap-2 md:hidden">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              className={`inline-flex h-10 items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition-all cursor-pointer ${
                activeFilterCount > 0
                  ? 'border-[#B9FF38]/40 bg-[#B9FF38]/12 text-[#B9FF38]'
                  : 'border-white/10 bg-[#141418] text-zinc-200'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>{t.catalog.filters}</span>
              {activeFilterCount > 0 && (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-[#B9FF38] px-1 font-mono-tech text-[10px] font-bold text-[#070709]">
                  {activeFilterCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleFavoritesOnly}
              aria-label={t.catalog.saved}
              className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                favoritesOnly
                  ? 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                  : 'border-white/10 bg-[#141418] text-zinc-300'
              }`}
            >
              <Heart className={`h-3.5 w-3.5 ${favoritesOnly ? 'fill-rose-400 text-rose-400' : ''}`} />
              {favoritesCount > 0 && <span className="font-mono-tech text-[11px]">{favoritesCount}</span>}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-mono-tech text-xs text-zinc-400">
              {resultCount} {resultCount === 1 ? t.catalog.beatFound : t.catalog.beatsFound}
            </span>
            <div className="inline-flex items-center rounded-xl border border-white/10 bg-black/40 p-1">
              <button
                type="button"
                onClick={() => onViewModeChange('list')}
                aria-label={t.catalog.list}
                className={`rounded-lg p-1.5 transition-all cursor-pointer ${
                  viewMode === 'list' || viewMode === 'hybrid'
                    ? 'bg-[#B9FF38] text-[#070709]'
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
                  viewMode === 'cards' ? 'bg-[#B9FF38] text-[#070709]' : 'text-zinc-400'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Desktop full filter bar (md+) */}
        <div className="hidden md:flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedGenre}
              onChange={(e) => onGenreChange(e.target.value)}
              aria-label="Filter by genre"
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
              aria-label="Filter by musical key"
              className={selectClass}
            >
              {keys.map((k) => (
                <option key={k} value={k}>
                  {k === 'All' ? t.catalog.allKeys : k}
                </option>
              ))}
            </select>

            <select
              value={selectedMood}
              onChange={(e) => onMoodChange(e.target.value)}
              aria-label="Filter by mood"
              className={selectClass}
            >
              {moods.map((m) => (
                <option key={m} value={m}>
                  {m === 'All' ? t.catalog.allMoods : m}
                </option>
              ))}
            </select>

            <select
              value={maxPrice}
              onChange={(e) => onMaxPriceChange(Number(e.target.value))}
              aria-label="Filter by max price"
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
              aria-label="Sort beats"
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
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-all cursor-pointer ${
                favoritesOnly
                  ? 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                  : 'border-white/10 bg-[#141418] text-zinc-300 hover:border-white/25 hover:text-white'
              }`}
            >
              <Heart className={`h-3.5 w-3.5 ${favoritesOnly ? 'fill-rose-400 text-rose-400' : ''}`} />
              <span>
                {t.catalog.saved}
                {favoritesCount > 0 ? ` (${favoritesCount})` : ''}
              </span>
            </button>

            {activeTag && (
              <button
                type="button"
                onClick={onClearTag}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#B9FF38]/35 bg-[#B9FF38]/10 px-2.5 text-xs font-medium text-[#B9FF38] hover:bg-[#B9FF38]/20 cursor-pointer"
              >
                <span>#{activeTag}</span>
                <X className="h-3 w-3" />
              </button>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={onResetAll}
                className="px-1.5 text-xs font-medium text-zinc-400 underline-offset-4 hover:text-white hover:underline cursor-pointer"
              >
                {t.catalog.reset}
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            <span className="font-mono-tech text-xs text-zinc-400">
              {resultCount} {resultCount === 1 ? t.catalog.beatFound : t.catalog.beatsFound}
            </span>

            <div className="inline-flex items-center rounded-xl border border-white/10 bg-black/40 p-1">
              <button
                type="button"
                onClick={() => onViewModeChange('hybrid')}
                title={t.catalog.hybrid}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer ${
                  viewMode === 'hybrid' ? 'bg-[#B9FF38] text-[#070709]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">{t.catalog.hybrid}</span>
              </button>
              <button
                type="button"
                onClick={() => onViewModeChange('list')}
                title={t.catalog.list}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer ${
                  viewMode === 'list' ? 'bg-[#B9FF38] text-[#070709]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">{t.catalog.list}</span>
              </button>
              <button
                type="button"
                onClick={() => onViewModeChange('cards')}
                title={t.catalog.cards}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer ${
                  viewMode === 'cards' ? 'bg-[#B9FF38] text-[#070709]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">{t.catalog.cards}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Active individual filter clear pills */}
        {hasActiveFilters && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {selectedGenre !== 'All' && (
              <button
                type="button"
                onClick={() => onGenreChange('All')}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-white/30 cursor-pointer"
              >
                <span>{selectedGenre}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {selectedKey !== 'All' && (
              <button
                type="button"
                onClick={() => onKeyChange('All')}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-white/30 cursor-pointer"
              >
                <span>{selectedKey}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {selectedMood !== 'All' && (
              <button
                type="button"
                onClick={() => onMoodChange('All')}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-white/30 cursor-pointer"
              >
                <span>{selectedMood}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {maxPrice > 0 && (
              <button
                type="button"
                onClick={() => onMaxPriceChange(0)}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-white/30 cursor-pointer"
              >
                <span>≤ ${maxPrice}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {isBpmFiltered && (
              <button
                type="button"
                onClick={() => onBpmChange(bpmBounds.min, bpmBounds.max)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#B9FF38]/30 bg-[#B9FF38]/10 px-2.5 py-1 text-[11px] font-semibold text-[#B9FF38] cursor-pointer"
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
                className="inline-flex items-center gap-1 rounded-lg border border-[#B9FF38]/35 bg-[#B9FF38]/10 px-2.5 py-1 text-[11px] font-semibold text-[#B9FF38] cursor-pointer"
              >
                <span>#{activeTag}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={onResetAll}
              className="md:hidden rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-300 cursor-pointer"
            >
              {t.catalog.reset}
            </button>
          </div>
        )}
      </div>

      {/* Mobile Bottom Sheet Filter Drawer (Portal above StickyPlayer!) */}
      <ModalPortal isOpen={sheetOpen} onClose={() => setSheetOpen(false)} zIndexClass="z-[120]">
        <div
          onClick={() => setSheetOpen(false)}
          className="flex h-[100dvh] w-full items-end bg-black/78 backdrop-blur-sm md:hidden"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t.catalog.filters}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-h-[88dvh] overflow-y-auto rounded-t-3xl border-t border-white/15 bg-[#101014] p-5 pb-safe shadow-2xl"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" />
            <div className="flex items-center justify-between pb-4 border-b border-white/10">
              <h3 className="font-display text-base font-bold text-white">{t.catalog.filters}</h3>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                aria-label={t.catalog.closeFilters}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">{t.catalog.genreLabel}</label>
                  <select
                    aria-label={t.catalog.genreLabel}
                    value={selectedGenre}
                    onChange={(e) => onGenreChange(e.target.value)}
                    className={`${selectClass} w-full h-11`}
                  >
                    {genres.map((g) => (
                      <option key={g} value={g}>
                        {g === 'All' ? t.catalog.allGenres : g}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">{t.catalog.keyLabel}</label>
                  <select
                    aria-label={t.catalog.keyLabel}
                    value={selectedKey}
                    onChange={(e) => onKeyChange(e.target.value)}
                    className={`${selectClass} w-full h-11`}
                  >
                    {keys.map((k) => (
                      <option key={k} value={k}>
                        {k === 'All' ? t.catalog.allKeys : k}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">{t.catalog.moodLabel}</label>
                  <select
                    aria-label={t.catalog.moodLabel}
                    value={selectedMood}
                    onChange={(e) => onMoodChange(e.target.value)}
                    className={`${selectClass} w-full h-11`}
                  >
                    {moods.map((m) => (
                      <option key={m} value={m}>
                        {m === 'All' ? t.catalog.allMoods : m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">{t.catalog.maxPriceLabel}</label>
                  <select
                    aria-label={t.catalog.maxPriceLabel}
                    value={maxPrice}
                    onChange={(e) => onMaxPriceChange(Number(e.target.value))}
                    className={`${selectClass} w-full h-11`}
                  >
                    <option value={0}>{t.catalog.allPrices}</option>
                    <option value={30}>≤ $30</option>
                    <option value={50}>≤ $50</option>
                    <option value={100}>≤ $100</option>
                    <option value={200}>≤ $200</option>
                  </select>
                </div>
              </div>

              {renderDualBpmSlider(false)}

              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">{t.catalog.sortLabel}</label>
                <select
                  aria-label={t.catalog.sortLabel}
                  value={sortBy}
                  onChange={(e) => onSortChange(e.target.value as SortBy)}
                  className={`${selectClass} w-full h-11`}
                >
                  <option value="newest">{t.catalog.sortNewest}</option>
                  <option value="popular">{t.catalog.sortPopular}</option>
                  <option value="bpm_asc">{t.catalog.sortBpmAsc}</option>
                  <option value="price_asc">{t.catalog.sortPriceAsc}</option>
                </select>
              </div>
            </div>

            <div className="mt-5 flex items-center gap-2.5">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    onResetAll();
                    setSheetOpen(false);
                  }}
                  className="h-11 rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-semibold text-zinc-200 cursor-pointer"
                >
                  {t.catalog.reset}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="btn-accent h-11 flex-1 rounded-xl text-xs font-bold cursor-pointer"
              >
                {t.catalog.applyFilters} ({resultCount})
              </button>
            </div>
          </div>
        </div>
      </ModalPortal>
    </>
  );
};
