import React, { useEffect, useRef, useState } from 'react';
import {
  Heart,
  LayoutGrid,
  Layers,
  List,
  Play,
  Search,
  Shuffle,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { localizeMood } from '../utils/licenseI18n';
import { formatBeatsCount } from '../utils/pluralize';
import { ModalPortal } from './ModalPortal';
import '../catalog.css';

export type ViewMode = 'hybrid' | 'list' | 'cards';
export type SortBy = 'mix' | 'newest' | 'popular' | 'bpm_asc' | 'price_asc';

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
  onSearchSubmit?: (term: string) => void;
  recentSearches?: string[];
  popularSearches?: string[];
  onClearRecentSearches?: () => void;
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
  onRemix?: () => void;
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
  recentSearches = [],
  popularSearches = [],
  onClearRecentSearches,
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
  onRemix,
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
  const search = useRef<HTMLInputElement>(null);
  const [suggest, setSuggest] = useState(false);
  const suggestions = suggest && !searchQuery && !!(recentSearches.length || popularSearches.length);
  const submitTerm = (term: string) => {
    setSuggest(false);
    onSearchChange(term);
    onSearchSubmit?.(term);
  };
  const selected = {
    genre: selectedGenre, key: selectedKey, mood: selectedMood, typeBeat: selectedTypeBeat, maxPrice, bpmMin, bpmMax,
  };
  const [draft, setDraft] = useState<MobileFilterDraft>(selected);
  const draftResultCount = sheetOpen && computeDraftCount ? computeDraftCount(draft) : resultCount;
  const count = formatBeatsCount(resultCount, lang);
  const changed = (value: MobileFilterDraft) => [
    value.genre !== 'All', value.key !== 'All', value.mood !== 'All', value.typeBeat !== 'All',
    value.maxPrice > 0, value.bpmMin > bpmBounds.min || value.bpmMax < bpmBounds.max,
  ].filter(Boolean).length;
  const activeCount = changed(selected);
  const [desktopOpen, setDesktopOpen] = useState(() => activeCount > 0);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.defaultPrevented || document.querySelector('[aria-modal="true"],dialog[open]')) return;
      const isInput = event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]');
      const command = event.metaKey || event.ctrlKey;
      if (command ? event.key.toLowerCase() === 'k' : event.key === '/' && !isInput) {
        event.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const applyDraft = () => {
    if (onApplyMobileFilters) onApplyMobileFilters(draft);
    else {
      onGenreChange(draft.genre);
      onKeyChange(draft.key);
      onMoodChange(draft.mood);
      onTypeBeatChange?.(draft.typeBeat);
      onMaxPriceChange(draft.maxPrice);
      onBpmChange(draft.bpmMin, draft.bpmMax);
    }
    setSheetOpen(false);
  };

  const fields = (mobile: boolean) => {
    const values = mobile ? draft : selected;
    const update = <K extends keyof MobileFilterDraft>(field: K, value: MobileFilterDraft[K], callback: (v: MobileFilterDraft[K]) => void) => {
      if (mobile) setDraft((prev) => ({ ...prev, [field]: value }));
      else callback(value);
    };
    const { bpmMin: min, bpmMax: max } = values;
    const pct = (value: number) => 100 * (value - bpmBounds.min) / Math.max(1, bpmBounds.max - bpmBounds.min);
    return (
      <div className="mr-fields">
        <label><span>{t.catalog.genreLabel}</span>
          <select aria-label={t.catalog.allGenres} value={values.genre} onChange={(e) => update('genre', e.target.value, onGenreChange)}>
            {genres.map((value) => <option key={value} value={value}>{value === 'All' ? t.catalog.allGenres : value}</option>)}
          </select>
        </label>
        <label><span>{t.catalog.keyLabel}</span>
          <select aria-label={t.catalog.allKeys} value={values.key} data-testid={mobile ? 'mobile-filter-key-select' : undefined}
            onChange={(e) => update('key', e.target.value, onKeyChange)}>
            {keys.map((value) => <option key={value} value={value}>{value === 'All' ? t.catalog.allKeys : value}</option>)}
          </select>
        </label>
        {moods.length > 1 && <label><span>{t.catalog.moodLabel}</span>
          <select aria-label={t.catalog.allMoods} value={values.mood} data-testid={mobile ? 'mobile-filter-mood-select' : 'desktop-filter-mood-select'}
            onChange={(e) => update('mood', e.target.value, onMoodChange)}>
            {moods.map((value) => <option key={value} value={value}>{value === 'All' ? t.catalog.allMoods : localizeMood(value, lang)}</option>)}
          </select>
        </label>}
        {typeBeats.length > 1 && onTypeBeatChange && <label><span>{t.v3.typeBeatFilter}</span>
          <select aria-label={t.v3.typeBeatFilter} value={values.typeBeat}
            onChange={(e) => update('typeBeat', e.target.value, onTypeBeatChange)}>
            {typeBeats.map((value) => <option key={value} value={value}>{value === 'All' ? t.v3.allTypeBeats : `${value} Type`}</option>)}
          </select>
        </label>}
        <label><span>{t.catalog.maxPriceLabel}</span>
          <select aria-label={t.catalog.allPrices} value={values.maxPrice}
            onChange={(e) => update('maxPrice', Number(e.target.value), onMaxPriceChange)}>
            <option value={0}>{t.catalog.allPrices}</option>
            {[30, 50, 100, 200].map((value) => <option key={value} value={value}>≤ ${value}</option>)}
          </select>
        </label>
        <div className="mr-tempo">
          <span>BPM&ensp;{min}–{max}</span>
          <div>
            <i style={{ left: `${pct(min)}%`, right: `${100 - pct(max)}%` }} />
            <input className="dual-range" type="range" min={bpmBounds.min} max={bpmBounds.max} value={min}
              aria-label={lang === 'ru' ? 'Минимальный BPM' : 'Minimum BPM'}
              style={{ zIndex: min === bpmBounds.max ? 1 : undefined }}
              onChange={(e) => update('bpmMin', Math.min(Number(e.target.value), max), (v) => onBpmChange(v, max))} />
            <input className="dual-range" type="range" min={bpmBounds.min} max={bpmBounds.max} value={max}
              aria-label={lang === 'ru' ? 'Максимальный BPM' : 'Maximum BPM'}
              onChange={(e) => update('bpmMax', Math.max(Number(e.target.value), min), (v) => onBpmChange(min, v))} />
          </div>
        </div>
      </div>
    );
  };

  const chip = (label: string, remove: () => void) => (
    <button type="button" onClick={remove} aria-label={`${t.catalog.reset} · ${label}`}>
      <span>{label}</span><X size={13} />
    </button>
  );

  return (
    <>
      <div className="mr-filters" data-sticky-filter-bar="true">
        <div className="mr-toolbar">
          <div className="mr-search"
            onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setSuggest(false); }}
            onKeyDown={e => {
              if (e.key === 'Escape' && suggestions) {
                e.stopPropagation();
                search.current?.focus();
                setSuggest(false);
              }
            }}>
            <Search size={17} />
            <input type="text" ref={search} value={searchQuery} onChange={(e) => onSearchChange(e.target.value)}
              autoComplete="off" onFocus={() => setSuggest(true)} onClick={() => setSuggest(true)}
              placeholder={t.hero.searchPlaceholder} aria-label={t.hero.searchPlaceholder} aria-keyshortcuts="/ Control+k Meta+k"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) submitTerm(searchQuery); }} />
            {searchQuery ? <button type="button" onClick={() => { onSearchChange(''); search.current?.focus(); setSuggest(false); }}
              aria-label={t.hero.clearSearch}><X size={17} /></button> : <kbd>/</kbd>}
            {suggestions && (
              <div className="mr-suggest">
                {[recentSearches, popularSearches].map((terms, idx) => terms.length > 0 && (
                  <div key={idx}>
                    <div className="mr-suggest-label">
                      {idx === 0 ? t.hero.recentSearches : t.hero.popularSearches}
                      {idx === 0 && onClearRecentSearches && (
                        <button type="button" onClick={() => { onClearRecentSearches(); search.current?.focus(); }}>
                          {t.hero.clearHistory}
                        </button>
                      )}
                    </div>
                    {terms.slice(0, 6).map(term => (
                      <button key={term} type="button" onMouseDown={e => e.preventDefault()}
                        onClick={() => { search.current?.focus(); submitTerm(term); }}>{term}</button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
          <button type="button" className="mr-filter-trigger" data-testid="mobile-filters-open-btn"
            aria-label={t.catalog.filters} aria-expanded={sheetOpen} aria-haspopup="dialog"
            onClick={() => { setDraft(selected); setSheetOpen(true); }}>
            <SlidersHorizontal size={16} />{t.catalog.filters}{activeCount > 0 && <b>{activeCount}</b>}
          </button>
          <button type="button" className="mr-filter-desktop" data-testid="desktop-filters-toggle"
            aria-controls="mr-expanded-filters" aria-expanded={desktopOpen}
            onClick={() => setDesktopOpen(prev => !prev)}>
            <SlidersHorizontal size={16} />{t.catalog.filters}{activeCount > 0 && <b>{activeCount}</b>}
          </button>
          <span aria-live="polite" className="mr-count">
            <span data-testid="catalog-result-count-desktop">{count}</span>
            <span data-testid="catalog-result-count-mobile">{count}</span>
          </span>
          {onPlayAll && resultCount > 0 && (
            <button type="button" className="mr-play-all" title={t.v3.playAllResults} aria-label={t.v3.playAllResults}
              onClick={onPlayAll}><Play size={14} fill="currentColor" /><span>{t.v3.playAllResults}</span></button>
          )}
          <div className="mr-sort-group">
            <select aria-label={t.catalog.sortLabel} data-testid="catalog-sort-select" className="mr-sort" value={sortBy} onChange={(e) => onSortChange(e.target.value as SortBy)}>
              <option value="mix">{t.catalog.sortMix}</option>
              <option value="newest">{t.catalog.sortNewest}</option>
              <option value="popular">{t.catalog.sortPopular}</option>
              <option value="bpm_asc">{t.catalog.sortBpmAsc}</option>
              <option value="price_asc">{t.catalog.sortPriceAsc}</option>
            </select>
            {sortBy === 'mix' && !searchQuery.trim() && onRemix && (
              <button
                type="button"
                className="mr-remix font-vhs"
                data-testid="catalog-remix-btn"
                aria-label={t.catalog.remixAria}
                title={t.catalog.remixAria}
                disabled={resultCount < 2}
                onClick={onRemix}
              >
                <Shuffle size={14} aria-hidden="true" />
                <span>REMIX</span>
              </button>
            )}
          </div>
          <button type="button" className="mr-saved" onClick={onToggleFavoritesOnly}
            aria-label={t.catalog.saved} title={t.catalog.saved} aria-pressed={favoritesOnly}>
            <Heart size={16} fill={favoritesOnly ? 'currentColor' : 'none'} />
            {favoritesCount > 0 && <span>{favoritesCount}</span>}
          </button>
          <div className="mr-modes">
            {([['hybrid', Layers], ['list', List], ['cards', LayoutGrid]] as const).map(([mode, Icon]) => (
              <button type="button" key={mode} onClick={() => onViewModeChange(mode)}
                aria-pressed={viewMode === mode} title={t.catalog[mode]} aria-label={t.catalog[mode]}>
                <Icon size={17} />
              </button>
            ))}
          </div>
        </div>
        <div className="mr-options" id="mr-expanded-filters" inert={!desktopOpen} aria-hidden={!desktopOpen}>
          <div>{fields(false)}</div>
        </div>
        {hasActiveFilters && (
          <div className="mr-chips">
            {searchQuery.trim() && chip(`“${searchQuery.trim()}”`, () => onSearchChange(''))}
            {selectedGenre !== 'All' && chip(selectedGenre, () => onGenreChange('All'))}
            {selectedKey !== 'All' && chip(selectedKey, () => onKeyChange('All'))}
            {selectedMood !== 'All' && chip(localizeMood(selectedMood, lang), () => onMoodChange('All'))}
            {selectedTypeBeat !== 'All' && onTypeBeatChange && chip(`${selectedTypeBeat} Type`, () => onTypeBeatChange('All'))}
            {maxPrice > 0 && chip(`≤ $${maxPrice}`, () => onMaxPriceChange(0))}
            {(bpmMin > bpmBounds.min || bpmMax < bpmBounds.max) &&
              chip(`${bpmMin}–${bpmMax} BPM`, () => onBpmChange(bpmBounds.min, bpmBounds.max))}
            {activeTag && chip(`#${activeTag}`, onClearTag)}
            {favoritesOnly && chip(t.catalog.saved, onToggleFavoritesOnly)}
            <button type="button" className="mr-reset" onClick={onResetAll}>{t.catalog.resetAll}</button>
          </div>
        )}
      </div>
      <ModalPortal isOpen={sheetOpen} onClose={() => setSheetOpen(false)}>
        <div className="mr-shade" onClick={() => setSheetOpen(false)}>
          <div className="mr-sheet" role="dialog" aria-modal="true" aria-label={t.catalog.filters}
            onClick={(event) => event.stopPropagation()}>
            <div className="mr-sheet-title">
              <h3>{t.catalog.filters}</h3>
              <button type="button" data-testid="mobile-filters-close-btn" aria-label={t.catalog.closeFilters}
                onClick={() => setSheetOpen(false)}><X size={21} /></button>
            </div>
            {fields(true)}
            <div className="mr-sheet-actions">
              {changed(draft) > 0 && (
                <button type="button" data-testid="mobile-filters-reset-draft-btn" onClick={() => setDraft({
                  genre: 'All', key: 'All', mood: 'All', typeBeat: 'All', maxPrice: 0,
                  bpmMin: bpmBounds.min, bpmMax: bpmBounds.max,
                })}>{t.catalog.reset}</button>
              )}
              <button type="button" data-testid="mobile-filters-apply-btn" onClick={applyDraft}>
                {t.catalog.applyFilters} ({formatBeatsCount(draftResultCount, lang)})
              </button>
            </div>
          </div>
        </div>
      </ModalPortal>
    </>
  );
};
