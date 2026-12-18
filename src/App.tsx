import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Heart, RotateCcw, SearchX, Tag, X } from 'lucide-react';
import {
  fetchPopularSearches,
  fetchStoreData,
  recordSearchTerm,
  recordStoreVisit,
} from './api/client';
import { AccountModal } from './components/AccountModal';
import { AuthModal } from './components/AuthModal';
import { BeatCard } from './components/BeatCard';
import { BeatDetailPage } from './components/BeatDetailPage';
import { BeatRow } from './components/BeatRow';
import { CartDrawer } from './components/CartDrawer';
import { CatalogSkeleton } from './components/CatalogSkeleton';
import { CheckoutPage } from './components/CheckoutPages';
import { CustomBeatModal } from './components/CustomBeatModal';
import { FilterBar, type SortBy, type ViewMode } from './components/FilterBar';
import { FreeDemoModal } from './components/FreeDemoModal';
import { HeroSpotlight } from './components/HeroSpotlight';
import { LicenseModal } from './components/LicenseModal';
import { LicenseSection } from './components/LicenseSection';
import { MobileFullPlayer } from './components/MobileFullPlayer';
import { Navbar } from './components/Navbar';
import { NotFoundPage } from './components/NotFoundPage';
import { PromoBanner } from './components/PromoBanner';
import { StickyPlayer } from './components/StickyPlayer';
import { StorefrontSections } from './components/StorefrontSections';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CartProvider, useCart } from './context/CartContext';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { PlayerProvider, usePlayer } from './context/PlayerContext';
import { ToastProvider } from './context/ToastContext';
import type { Beat, StoreData } from './types/store';
import { matchesSmartSearch } from './utils/beatSearch';
import { formatMoney } from './utils/cartDeals';

const AdminPanel = lazy(() =>
  import('./components/admin/AdminPanel').then((m) => ({ default: m.AdminPanel }))
);

const RECENT_SEARCH_KEY = 'miray_recent_searches_v1';

function readRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

function parseRoute(pathname: string):
  | { type: 'home' }
  | { type: 'admin' }
  | { type: 'beat'; slug: string }
  | { type: 'checkout'; mode: 'success' | 'cancel' | 'sandbox' }
  | { type: 'not_found' } {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/') return { type: 'home' };
  if (clean === '/admin') return { type: 'admin' };
  if (clean === '/checkout/success') return { type: 'checkout', mode: 'success' };
  if (clean === '/checkout/cancel') return { type: 'checkout', mode: 'cancel' };
  if (clean === '/checkout/sandbox') return { type: 'checkout', mode: 'sandbox' };
  if (clean.startsWith('/beats/')) {
    const slug = decodeURIComponent(clean.slice('/beats/'.length));
    if (slug && !slug.includes('/')) return { type: 'beat', slug };
  }
  return { type: 'not_found' };
}

function readInitialFilters() {
  const params = new URLSearchParams(window.location.search);
  return {
    q: params.get('q') || '',
    genre: params.get('genre') || 'All',
    key: params.get('key') || 'All',
    mood: params.get('mood') || 'All',
    tag: params.get('tag') || null,
    sort: (params.get('sort') as SortBy) || 'newest',
    maxPrice: Number(params.get('maxPrice')) || 0,
    minBpm: params.get('minBpm') ? Number(params.get('minBpm')) : null,
    maxBpm: params.get('maxBpm') ? Number(params.get('maxBpm')) : null,
    saved: params.get('saved') === '1',
    legacyBeat: params.get('beat') || null,
  };
}

const BeatStoreApp: React.FC = () => {
  const { user, favoriteBeatIds, logout } = useAuth();
  const { currentBeat } = usePlayer();
  const { globalLicense, clearGlobalLicense } = useCart();
  const { t } = useLanguage();

  const [store, setStore] = useState<StoreData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pathname, setPathname] = useState(() => window.location.pathname);

  const initial = useMemo(() => readInitialFilters(), []);
  const [searchInput, setSearchInput] = useState(initial.q);
  const [debouncedQuery, setDebouncedQuery] = useState(initial.q);
  const [recentSearches, setRecentSearches] = useState<string[]>(readRecentSearches);
  const [popularSearches, setPopularSearches] = useState<string[]>([]);

  const [selectedGenre, setSelectedGenre] = useState(initial.genre);
  const [selectedKey, setSelectedKey] = useState(initial.key);
  const [selectedMood, setSelectedMood] = useState(initial.mood);
  const [maxPrice, setMaxPrice] = useState(initial.maxPrice);
  const [bpmMinOverride, setBpmMinOverride] = useState<number | null>(initial.minBpm);
  const [bpmMaxOverride, setBpmMaxOverride] = useState<number | null>(initial.maxBpm);
  const [sortBy, setSortBy] = useState<SortBy>(initial.sort);
  const [activeTag, setActiveTag] = useState<string | null>(initial.tag);
  const [favoritesOnly, setFavoritesOnly] = useState(initial.saved);
  const [viewMode, setViewMode] = useState<ViewMode>('hybrid');

  // Preserve catalog scroll position when opening/returning from /beats/:slug
  const savedHomeScrollRef = useRef<number>(0);

  // Modals
  const [licenseModalBeat, setLicenseModalBeat] = useState<Beat | null>(null);
  const [licenseModalTab, setLicenseModalTab] = useState<'lease' | 'exclusive'>('lease');
  const [freeDemoBeat, setFreeDemoBeat] = useState<Beat | null>(null);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [customBeatOpen, setCustomBeatOpen] = useState(false);

  const route = useMemo(() => parseRoute(pathname), [pathname]);

  const navigate = useCallback((to: string, { restoreScroll = false } = {}) => {
    const cleanPath = to.split('?')[0] || '/';
    if (window.location.pathname === '/' && cleanPath !== '/') {
      savedHomeScrollRef.current = window.scrollY;
    }
    if (`${window.location.pathname}${window.location.search}` !== to) {
      window.history.pushState({}, '', to);
    }
    setPathname(cleanPath);
    if (restoreScroll && cleanPath === '/') {
      const targetY = savedHomeScrollRef.current;
      requestAnimationFrame(() => {
        window.scrollTo({ top: targetY, behavior: 'auto' });
      });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const nextPath = window.location.pathname;
      setPathname(nextPath);
      if (nextPath === '/' && savedHomeScrollRef.current > 0) {
        const y = savedHomeScrollRef.current;
        requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'auto' }));
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Privacy-safe visit ping + real popular search terms
  useEffect(() => {
    recordStoreVisit();
    fetchPopularSearches().then(setPopularSearches);
  }, []);

  // Debounce search input (160ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const commitSearch = useCallback((term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    recordSearchTerm(clean);
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
      try {
        localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
    try {
      localStorage.removeItem(RECENT_SEARCH_KEY);
    } catch {
      // ignore
    }
  }, []);

  const loadStore = useCallback(async () => {
    try {
      setError(null);
      const data = await fetchStoreData();
      setStore(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect to store server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStore();
  }, [loadStore, user?.id]);

  // Support legacy /?beat=<id> share links
  useEffect(() => {
    if (!store || !initial.legacyBeat) return;
    const target = store.beats.find(
      (b) => b.id === initial.legacyBeat || b.slug === initial.legacyBeat
    );
    if (target) {
      navigate(`/beats/${target.slug || target.id}`);
    }
  }, [store, initial.legacyBeat, navigate]);

  const visibleBeats = useMemo(
    () => (store?.beats || []).filter((b) => b.status !== 'draft' && b.status !== 'archived'),
    [store]
  );

  // Real catalog BPM bounds
  const bpmBounds = useMemo(() => {
    if (visibleBeats.length === 0) return { min: 80, max: 180 };
    let min = Infinity;
    let max = -Infinity;
    for (const b of visibleBeats) {
      if (b.bpm < min) min = b.bpm;
      if (b.bpm > max) max = b.bpm;
    }
    return {
      min: Number.isFinite(min) ? min : 80,
      max: Number.isFinite(max) ? max : 180,
    };
  }, [visibleBeats]);

  const effectiveBpmMin =
    bpmMinOverride !== null
      ? Math.max(bpmBounds.min, Math.min(bpmMinOverride, bpmBounds.max))
      : bpmBounds.min;
  const effectiveBpmMax =
    bpmMaxOverride !== null
      ? Math.max(effectiveBpmMin, Math.min(bpmMaxOverride, bpmBounds.max))
      : bpmBounds.max;

  // Sync filters to URL on homepage
  useEffect(() => {
    if (route.type !== 'home') return;
    const params = new URLSearchParams();
    if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
    if (selectedGenre !== 'All') params.set('genre', selectedGenre);
    if (selectedKey !== 'All') params.set('key', selectedKey);
    if (selectedMood !== 'All') params.set('mood', selectedMood);
    if (activeTag) params.set('tag', activeTag);
    if (sortBy !== 'newest') params.set('sort', sortBy);
    if (maxPrice > 0) params.set('maxPrice', String(maxPrice));
    if (bpmMinOverride !== null && bpmMinOverride > bpmBounds.min)
      params.set('minBpm', String(bpmMinOverride));
    if (bpmMaxOverride !== null && bpmMaxOverride < bpmBounds.max)
      params.set('maxBpm', String(bpmMaxOverride));
    if (favoritesOnly) params.set('saved', '1');

    const qs = params.toString();
    const nextUrl = qs ? `/?${qs}` : '/';
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState({}, '', nextUrl);
    }
  }, [
    route.type,
    debouncedQuery,
    selectedGenre,
    selectedKey,
    selectedMood,
    activeTag,
    sortBy,
    maxPrice,
    bpmMinOverride,
    bpmMaxOverride,
    bpmBounds.min,
    bpmBounds.max,
    favoritesOnly,
  ]);

  const genres = useMemo(() => {
    const unique = Array.from(new Set(visibleBeats.map((b) => b.genre).filter(Boolean))).sort();
    return ['All', ...unique];
  }, [visibleBeats]);

  const keys = useMemo(() => {
    const unique = Array.from(new Set(visibleBeats.map((b) => b.musicalKey).filter(Boolean))).sort();
    return ['All', ...unique];
  }, [visibleBeats]);

  const moods = useMemo(() => {
    const unique = Array.from(new Set(visibleBeats.map((b) => b.mood).filter(Boolean))).sort();
    return ['All', ...unique];
  }, [visibleBeats]);

  const filteredBeats = useMemo(() => {
    const filtered = visibleBeats.filter((beat) => {
      if (selectedGenre !== 'All' && beat.genre !== selectedGenre) return false;
      if (selectedKey !== 'All' && beat.musicalKey !== selectedKey) return false;
      if (selectedMood !== 'All' && beat.mood !== selectedMood) return false;
      if (maxPrice > 0 && (beat.prices.mp3 ?? 0) > maxPrice) return false;
      if (beat.bpm < effectiveBpmMin || beat.bpm > effectiveBpmMax) return false;

      if (activeTag) {
        const hasTag = beat.tags.some((tg) => tg.toLowerCase() === activeTag.toLowerCase());
        if (!hasTag) return false;
      }

      if (favoritesOnly && !favoriteBeatIds.includes(beat.id)) return false;

      if (debouncedQuery.trim() && !matchesSmartSearch(beat, debouncedQuery)) {
        return false;
      }

      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'popular') return b.plays - a.plays;
      if (sortBy === 'bpm_asc') return a.bpm - b.bpm;
      if (sortBy === 'price_asc') return a.prices.mp3 - b.prices.mp3;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [
    visibleBeats,
    selectedGenre,
    selectedKey,
    selectedMood,
    maxPrice,
    effectiveBpmMin,
    effectiveBpmMax,
    activeTag,
    favoritesOnly,
    favoriteBeatIds,
    debouncedQuery,
    sortBy,
  ]);

  const heroFeaturedBeat = useMemo(() => {
    if (!visibleBeats.length) return null;
    if (store?.settings.featuredBeatId) {
      const pinned = visibleBeats.find((b) => b.id === store.settings.featuredBeatId);
      if (pinned) return pinned;
    }
    return visibleBeats.find((b) => b.featured && b.status === 'active') || visibleBeats[0];
  }, [visibleBeats, store?.settings.featuredBeatId]);

  const spotlightBeats = useMemo(() => {
    if (store?.settings.showSpotlight === false) return [];
    const curated = visibleBeats.filter((b) => b.featured && b.status === 'active');
    return (curated.length > 0 ? curated : visibleBeats).slice(0, 4);
  }, [visibleBeats, store?.settings.showSpotlight]);

  const hasNonFavoriteFilters = Boolean(
    searchInput.trim() ||
      selectedGenre !== 'All' ||
      selectedKey !== 'All' ||
      selectedMood !== 'All' ||
      maxPrice > 0 ||
      effectiveBpmMin > bpmBounds.min ||
      effectiveBpmMax < bpmBounds.max ||
      activeTag
  );

  const hasActiveFilters = hasNonFavoriteFilters || favoritesOnly;
  const isEmptyFavoritesView = favoritesOnly && !hasNonFavoriteFilters && filteredBeats.length === 0;

  const resetAllFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    setSelectedGenre('All');
    setSelectedKey('All');
    setSelectedMood('All');
    setMaxPrice(0);
    setBpmMinOverride(null);
    setBpmMaxOverride(null);
    setActiveTag(null);
    setFavoritesOnly(false);
    setSortBy('newest');
  };

  const openLicenseModal = (beat: Beat, tab?: 'lease' | 'exclusive') => {
    setLicenseModalBeat(beat);
    setLicenseModalTab(tab || (globalLicense === 'exclusive' ? 'exclusive' : 'lease'));
  };

  const handleOpenBeatPage = (beat: Beat) => {
    navigate(`/beats/${beat.slug || beat.id}`);
  };

  const handleSelectTag = (tag: string) => {
    setActiveTag(tag);
    if (route.type !== 'home') {
      navigate('/');
    }
    setTimeout(() => {
      document.getElementById('full-catalog-list')?.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  };

  const handleLikesChanged = (beatId: string, likesCount: number) => {
    setStore((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        beats: prev.beats.map((b) => (b.id === beatId ? { ...b, likesCount } : b)),
      };
    });
  };

  const activeDetailBeat = useMemo(() => {
    if (route.type !== 'beat' || !store) return null;
    const key = route.slug.toLowerCase();
    return (
      visibleBeats.find((b) => (b.slug || '').toLowerCase() === key || b.id === route.slug) || null
    );
  }, [route, store, visibleBeats]);

  const activeGlobalLicenseTier = useMemo(() => {
    if (!globalLicense || !store) return null;
    return store.licenses.find((l) => l.key === globalLicense) || null;
  }, [globalLicense, store]);

  useEffect(() => {
    if (!store) return;
    if (route.type === 'beat' && activeDetailBeat) {
      document.title = `${activeDetailBeat.title} (${activeDetailBeat.bpm} BPM ${activeDetailBeat.musicalKey}) — ${store.settings.storeName}`;
    } else if (route.type === 'admin') {
      document.title = `Studio Admin — ${store.settings.storeName}`;
    } else if (route.type === 'not_found') {
      document.title = `404 Not Found — ${store.settings.storeName}`;
    } else {
      document.title = `${store.settings.storeName} — Dark Trap & Rage Beats`;
    }
  }, [route.type, activeDetailBeat, store]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#070709]">
        <CatalogSkeleton />
      </div>
    );
  }

  if (error || !store) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#070709] px-4 text-center">
        <h2 className="font-display text-2xl font-bold text-white">Store Server Unavailable</h2>
        <p className="mt-2 max-w-md text-sm text-zinc-400">{error || 'Unable to load beats.'}</p>
        <button
          onClick={loadStore}
          className="btn-accent mt-6 inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold cursor-pointer"
        >
          <RotateCcw className="h-4 w-4" /> Retry Connection
        </button>
      </div>
    );
  }

  return (
    <div className={`min-h-screen bg-[#070709] text-zinc-100 ${currentBeat ? 'pb-24' : 'pb-6'}`}>
      {/* Active Promotion Banner above Navbar (auto-hidden unless real promo is active) */}
      {route.type !== 'admin' && <PromoBanner dealConfig={store.settings.dealConfig} />}

      <Navbar
        settings={store.settings}
        licenses={store.licenses}
        isAdminRoute={route.type === 'admin'}
        onNavigate={(to) => navigate(to)}
        onOpenAccount={() => setAccountModalOpen(true)}
        onOpenCustomBeat={() => setCustomBeatOpen(true)}
      />

      {route.type === 'admin' ? (
        <Suspense
          fallback={
            <div className="mx-auto max-w-7xl px-4 py-16 text-center text-sm text-zinc-400">
              Loading Studio Admin...
            </div>
          }
        >
          <AdminPanel onStoreUpdated={loadStore} />
        </Suspense>
      ) : route.type === 'checkout' ? (
        <CheckoutPage mode={route.mode} onNavigate={(to) => navigate(to)} />
      ) : route.type === 'beat' ? (
        <BeatDetailPage
          beat={activeDetailBeat}
          allBeats={visibleBeats}
          licenses={store.licenses}
          settings={store.settings}
          onBack={() => navigate('/', { restoreScroll: true })}
          onSelectBeat={handleOpenBeatPage}
          onSelectTag={handleSelectTag}
          onOpenLicenseModal={(beat) => openLicenseModal(beat)}
          onOpenFreeDemo={(beat) => setFreeDemoBeat(beat)}
          onLikesChanged={handleLikesChanged}
        />
      ) : route.type === 'not_found' ? (
        <NotFoundPage onGoHome={() => navigate('/')} />
      ) : (
        <>
          <HeroSpotlight
            settings={store.settings}
            beats={visibleBeats}
            spotlightBeat={heroFeaturedBeat}
            searchQuery={searchInput}
            recentSearches={recentSearches}
            popularSearches={popularSearches}
            selectedGenre={selectedGenre}
            onSearchChange={setSearchInput}
            onCommitSearch={commitSearch}
            onClearRecentSearches={clearRecentSearches}
            onSelectGenre={(g) => {
              setSelectedGenre(g);
              document.getElementById('full-catalog-list')?.scrollIntoView({ behavior: 'smooth' });
            }}
            onOpenLicenseModal={(beat) => openLicenseModal(beat)}
            onOpenCustomBeat={() => setCustomBeatOpen(true)}
            onOpenBeatPage={handleOpenBeatPage}
          />

          <main id="catalog" className="mx-auto max-w-7xl px-4 py-8 sm:py-10 sm:px-6 lg:px-8">
            {/* Spotlight Selection */}
            {viewMode === 'hybrid' && !hasActiveFilters && spotlightBeats.length > 0 && (
              <section className="mb-8 sm:mb-10">
                <div className="mb-3.5 flex items-end justify-between">
                  <div>
                    <span className="font-mono-tech text-[10px] tracking-[0.2em] text-[#B9FF38] uppercase">
                      {t.catalog.spotlightSub}
                    </span>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                      {t.catalog.spotlightTitle}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      document.getElementById('full-catalog-list')?.scrollIntoView({ behavior: 'smooth' })
                    }
                    className="sm:hidden font-mono-tech text-[11px] font-semibold text-[#B9FF38]"
                  >
                    {t.catalog.browseBeats} →
                  </button>
                </div>

                <div className="flex gap-3.5 overflow-x-auto pb-2 snap-x snap-mandatory no-scrollbar sm:grid sm:grid-cols-2 lg:grid-cols-4 sm:overflow-visible sm:pb-0">
                  {spotlightBeats.map((beat) => (
                    <div
                      key={beat.id}
                      className="min-w-[235px] max-w-[255px] snap-start sm:min-w-0 sm:max-w-none"
                    >
                      <BeatCard
                        beat={beat}
                        queue={visibleBeats}
                        onSelectTag={handleSelectTag}
                        onOpenLicenseModal={(b) => openLicenseModal(b)}
                        onOpenBeatPage={handleOpenBeatPage}
                        onOpenFreeDemo={(b) => setFreeDemoBeat(b)}
                        onLikesChanged={handleLikesChanged}
                      />
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Full Catalog Header + Active Global License Indicator + Smart FilterBar */}
            <div id="full-catalog-list" className="mb-4">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <span className="font-mono-tech text-[10px] tracking-[0.2em] text-zinc-400 uppercase">
                    {t.catalog.fullCatalog}
                  </span>
                  <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                    {t.catalog.browseBeats}
                  </h2>
                </div>

                {/* Visible Active Global License Tier Indicator + Reset */}
                {activeGlobalLicenseTier && (
                  <div
                    data-testid="active-license-indicator"
                    className="inline-flex items-center gap-2 rounded-xl border border-[#B9FF38]/40 bg-[#B9FF38]/12 px-3 py-1.5 text-xs font-semibold text-[#B9FF38]"
                  >
                    <Tag className="h-3.5 w-3.5" />
                    <span>
                      {t.catalog.selectedLicenseBanner}: {activeGlobalLicenseTier.name}
                      {activeGlobalLicenseTier.price
                        ? ` (${formatMoney(activeGlobalLicenseTier.price)})`
                        : ''}
                    </span>
                    <button
                      type="button"
                      onClick={clearGlobalLicense}
                      aria-label={t.catalog.resetLicenseTier}
                      className="ml-1 inline-flex items-center gap-0.5 rounded-lg bg-black/30 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:bg-black/60 cursor-pointer"
                    >
                      <X className="h-3 w-3" /> {t.catalog.resetLicenseTier}
                    </button>
                  </div>
                )}
              </div>

              <FilterBar
                genres={genres}
                keys={keys}
                moods={moods}
                selectedGenre={selectedGenre}
                onGenreChange={setSelectedGenre}
                selectedKey={selectedKey}
                onKeyChange={setSelectedKey}
                selectedMood={selectedMood}
                onMoodChange={setSelectedMood}
                maxPrice={maxPrice}
                onMaxPriceChange={setMaxPrice}
                bpmBounds={bpmBounds}
                bpmMin={effectiveBpmMin}
                bpmMax={effectiveBpmMax}
                onBpmChange={(min, max) => {
                  setBpmMinOverride(min);
                  setBpmMaxOverride(max);
                }}
                sortBy={sortBy}
                onSortChange={setSortBy}
                activeTag={activeTag}
                onClearTag={() => setActiveTag(null)}
                favoritesOnly={favoritesOnly}
                favoritesCount={favoriteBeatIds.length}
                onToggleFavoritesOnly={() => setFavoritesOnly((v) => !v)}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                resultCount={filteredBeats.length}
                onResetAll={resetAllFilters}
                hasActiveFilters={hasActiveFilters}
              />
            </div>

            {/* Catalog List / Cards / Dedicated Empty Favorites vs Empty Search */}
            {isEmptyFavoritesView ? (
              <div
                data-testid="empty-favorites-state"
                className="mt-6 rounded-3xl border border-white/10 bg-[#101014] p-10 text-center"
              >
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-500/25 bg-rose-500/10 text-rose-400">
                  <Heart className="h-6 w-6" />
                </div>
                <h3 className="font-display mt-4 text-lg font-bold text-white">
                  {t.catalog.emptyFavoritesTitle}
                </h3>
                <p className="mt-1.5 max-w-md mx-auto text-xs sm:text-sm text-zinc-400">
                  {t.catalog.emptyFavoritesDesc}
                </p>
                <button
                  type="button"
                  onClick={() => setFavoritesOnly(false)}
                  className="btn-accent mt-5 rounded-xl px-5 py-2.5 text-xs font-bold cursor-pointer"
                >
                  {t.catalog.goToCatalog}
                </button>
              </div>
            ) : filteredBeats.length === 0 ? (
              <div className="mt-6 rounded-3xl border border-white/10 bg-[#101014] p-10 text-center">
                <SearchX className="mx-auto h-9 w-9 text-zinc-500" />
                <h3 className="font-display mt-3 text-lg font-bold text-white">
                  {t.catalog.noResultsTitle}
                </h3>
                <p className="mt-1 text-xs text-zinc-400">{t.catalog.noResultsDesc}</p>
                <button
                  onClick={resetAllFilters}
                  className="btn-accent mt-5 rounded-xl px-5 py-2.5 text-xs font-bold cursor-pointer"
                >
                  {t.catalog.resetAll}
                </button>
              </div>
            ) : viewMode === 'cards' ? (
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {filteredBeats.map((beat) => (
                  <BeatCard
                    key={beat.id}
                    beat={beat}
                    queue={filteredBeats}
                    onSelectTag={handleSelectTag}
                    onOpenLicenseModal={(b) => openLicenseModal(b)}
                    onOpenBeatPage={handleOpenBeatPage}
                    onOpenFreeDemo={(b) => setFreeDemoBeat(b)}
                    onLikesChanged={handleLikesChanged}
                  />
                ))}
              </div>
            ) : (
              <div className="mt-4 space-y-2">
                <div className="hidden md:grid grid-cols-[44px_minmax(190px,1.4fr)_minmax(180px,1.8fr)_72px_76px_64px_228px] gap-3 px-3 pb-1 font-mono-tech text-[10px] tracking-wider text-zinc-500 uppercase">
                  <span>{t.catalog.colTrack}</span>
                  <span>{t.catalog.colTitle}</span>
                  <span className="px-2">{t.catalog.colWaveform}</span>
                  <span className="text-center">{t.catalog.colBpm}</span>
                  <span className="text-center">{t.catalog.colKey}</span>
                  <span className="text-center">{t.catalog.colTime}</span>
                  <span className="text-right">{t.catalog.colLicense}</span>
                </div>

                {filteredBeats.map((beat, index) => (
                  <BeatRow
                    key={beat.id}
                    beat={beat}
                    index={index}
                    queue={filteredBeats}
                    onSelectTag={handleSelectTag}
                    onOpenLicenseModal={(b) => openLicenseModal(b)}
                    onOpenBeatPage={handleOpenBeatPage}
                    onOpenFreeDemo={(b) => setFreeDemoBeat(b)}
                    onLikesChanged={handleLikesChanged}
                  />
                ))}
              </div>
            )}
          </main>

          <LicenseSection
            licenses={store.licenses}
            bulkDeal={store.settings.bulkDeal}
            onOpenExclusiveContact={() => {
              const target = currentBeat || heroFeaturedBeat || visibleBeats[0];
              if (target) openLicenseModal(target, 'exclusive');
            }}
          />

          <StorefrontSections
            beats={visibleBeats}
            settings={store.settings}
            onSelectTag={handleSelectTag}
            onOpenLicenseModal={(b) => openLicenseModal(b)}
            onOpenBeatPage={handleOpenBeatPage}
            onOpenFreeDemo={(b) => setFreeDemoBeat(b)}
            onOpenCustomBeat={() => setCustomBeatOpen(true)}
            onLikesChanged={handleLikesChanged}
          />
        </>
      )}

      {/* Global Portal Overlays & Players */}
      <LicenseModal
        beat={licenseModalBeat}
        licenses={store.licenses}
        settings={store.settings}
        initialTab={licenseModalTab}
        onClose={() => setLicenseModalBeat(null)}
      />

      <FreeDemoModal beat={freeDemoBeat} onClose={() => setFreeDemoBeat(null)} />

      <CartDrawer
        licenses={store.licenses}
        settings={store.settings}
        paymentProviders={store.paymentProviders}
        onNavigate={(to) => navigate(to)}
      />

      <CustomBeatModal
        isOpen={customBeatOpen}
        settings={store.settings}
        onClose={() => setCustomBeatOpen(false)}
      />

      <AuthModal authProviders={store.authProviders} />

      <AccountModal
        open={accountModalOpen}
        beats={visibleBeats}
        onClose={() => setAccountModalOpen(false)}
        onSignOut={logout}
        onOpenLicenseModal={(b) => openLicenseModal(b)}
      />

      <StickyPlayer
        onOpenLicenseModal={(b) => openLicenseModal(b)}
        onOpenBeatPage={handleOpenBeatPage}
        onLikesChanged={handleLikesChanged}
      />

      <MobileFullPlayer
        onOpenLicenseModal={(b) => openLicenseModal(b)}
        onLikesChanged={handleLikesChanged}
      />
    </div>
  );
};

export function App() {
  return (
    <LanguageProvider>
      <ToastProvider>
        <AuthProvider>
          <PlayerProvider>
            <CartProvider>
              <BeatStoreApp />
            </CartProvider>
          </PlayerProvider>
        </AuthProvider>
      </ToastProvider>
    </LanguageProvider>
  );
}

export default App;
