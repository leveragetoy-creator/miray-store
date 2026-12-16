import React from 'react';
import { Heart, LayoutGrid, List, Layers, X } from 'lucide-react';

export type ViewMode = 'hybrid' | 'list' | 'cards';
export type SortBy = 'newest' | 'popular' | 'bpm_asc' | 'price_asc';
export type BpmRange = 'all' | 'under110' | '110_135' | '136_150' | 'over150';

interface FilterBarProps {
  genres: string[];
  keys: string[];
  selectedGenre: string;
  onGenreChange: (g: string) => void;
  selectedKey: string;
  onKeyChange: (k: string) => void;
  bpmRange: BpmRange;
  onBpmRangeChange: (r: BpmRange) => void;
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
  selectedGenre,
  onGenreChange,
  selectedKey,
  onKeyChange,
  bpmRange,
  onBpmRangeChange,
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
  const selectClass =
    'rounded-xl border border-white/10 bg-[#121215] px-3 py-2 text-xs font-medium text-zinc-200 outline-none transition-colors focus:border-white/30 hover:border-white/20 cursor-pointer';

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#101013] p-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      {/* Left Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <select
          value={selectedGenre}
          onChange={(e) => onGenreChange(e.target.value)}
          aria-label="Filter by genre"
          className={selectClass}
        >
          {genres.map((g) => (
            <option key={g} value={g}>
              {g === 'All' ? 'All Genres' : g}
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
              {k === 'All' ? 'All Keys' : k}
            </option>
          ))}
        </select>

        <select
          value={bpmRange}
          onChange={(e) => onBpmRangeChange(e.target.value as BpmRange)}
          aria-label="Filter by BPM range"
          className={selectClass}
        >
          <option value="all">All BPM</option>
          <option value="under110">&lt; 110 BPM</option>
          <option value="110_135">110 – 135 BPM</option>
          <option value="136_150">136 – 150 BPM</option>
          <option value="over150">151+ BPM</option>
        </select>

        <select
          value={sortBy}
          onChange={(e) => onSortChange(e.target.value as SortBy)}
          aria-label="Sort beats"
          className={selectClass}
        >
          <option value="newest">Sort: Newest</option>
          <option value="popular">Sort: Most Played</option>
          <option value="bpm_asc">Sort: BPM Low → High</option>
          <option value="price_asc">Sort: Price Low → High</option>
        </select>

        <button
          type="button"
          onClick={onToggleFavoritesOnly}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-all cursor-pointer ${
            favoritesOnly
              ? 'border-rose-500/45 bg-rose-500/15 text-rose-300'
              : 'border-white/10 bg-[#121215] text-zinc-300 hover:border-white/25 hover:text-white'
          }`}
        >
          <Heart className={`h-3.5 w-3.5 ${favoritesOnly ? 'fill-rose-400 text-rose-400' : ''}`} />
          <span>Saved{favoritesCount > 0 ? ` (${favoritesCount})` : ''}</span>
        </button>

        {activeTag && (
          <button
            type="button"
            onClick={onClearTag}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/20 cursor-pointer"
          >
            <span>#{activeTag}</span>
            <X className="h-3 w-3" />
          </button>
        )}

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onResetAll}
            className="text-xs font-medium text-zinc-400 underline-offset-4 hover:text-white hover:underline cursor-pointer px-1"
          >
            Reset
          </button>
        )}
      </div>

      {/* Right Count + View Mode */}
      <div className="flex items-center justify-between gap-3 sm:justify-end">
        <span className="font-mono-tech text-xs text-zinc-500">
          {resultCount} {resultCount === 1 ? 'beat' : 'beats'}
        </span>

        <div className="inline-flex items-center rounded-xl border border-white/10 bg-black/40 p-1">
          <button
            type="button"
            onClick={() => onViewModeChange('hybrid')}
            title="Hybrid View"
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-all cursor-pointer ${
              viewMode === 'hybrid'
                ? 'bg-white text-zinc-950'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Hybrid</span>
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange('list')}
            title="Waveform List View"
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-all cursor-pointer ${
              viewMode === 'list'
                ? 'bg-white text-zinc-950'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <List className="h-3.5 w-3.5" />
            <span className="hidden md:inline">List</span>
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange('cards')}
            title="Grid Cards View"
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-all cursor-pointer ${
              viewMode === 'cards'
                ? 'bg-white text-zinc-950'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Cards</span>
          </button>
        </div>
      </div>
    </div>
  );
};
