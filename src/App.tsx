import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, ChevronDown, Heart, RefreshCw, RotateCcw, SearchX, Sparkles, Tag, X } from 'lucide-react';
import {
  fetchPopularSearches,
  fetchStoreData,
  recordSearchTerm,
  recordStoreVisit,
} from './api/client';
import './shell.css';
import { useMotion, useEntrance } from './utils/useMotion';
import {
  dismissPlayhead,
  setPlayheadDelayNote,
  setPlayheadError,
  setPlayheadLoading,
} from './utils/playhead';
import { AccountModal } from './components/AccountModal';
import { AuthModal } from './components/AuthModal';
import { BeatCard } from './components/BeatCard';
import { BeatDetailPage } from './components/BeatDetailPage';
import { BeatRow } from './components/BeatRow';
import { CartDrawer } from './components/CartDrawer';
import { CatalogSkeleton } from './components/CatalogSkeleton';
import { CheckoutPage } from './components/CheckoutPages';
import { CollectionsSection } from './components/CollectionsSection';
import { CustomBeatModal } from './components/CustomBeatModal';
import { FilterBar, type MobileFilterDraft, type SortBy, type ViewMode } from './components/FilterBar';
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
import type { Beat, LicenseKey, StoreData } from './types/store';
import {
  compareBeatsByOfferPriceAsc,
  getValidTierPrice,
  isTierAvailableForBeat,
  offerMatchesMaxPrice,
} from './utils/beatPricing';
import { searchBeatsStructured } from './utils/beatSearch';
import {
  MIX_VIEW_STATE_KEY,
  applyOrderById,
  buildCatalogMix,
  resolveSessionCatalogMix,
  touchMixSessionActivity,
} from './utils/catalogMix';
import { formatMoney } from './utils/cartDeals';
import { localizeLicenseTier } from './utils/licenseI18n';
import {
  beatMatchesGenre,
  beatMatchesTag,
  getBeatTypeBeatArtists,
  normalizeGenre,
} from './utils/taxonomy';

const AdminPanel = lazy(() =>
  import('./components/admin/AdminPanel').then((m) => ({ default: m.AdminPanel }))
);
const DiscoverPage = lazy(() =>
  import('./components/DiscoverPage').then((m) => ({ default: m.DiscoverPage }))
);
const BeatPacksPage = lazy(() =>
  import('./components/BeatPacksPage').then((m) => ({ default: m.BeatPacksPage }))
);
const TypeBeatPage = lazy(() =>
  import('./components/TypeBeatPage').then((m) => ({ default: m.TypeBeatPage }))
);
const OrderStatusPage = lazy(() =>
  import('./components/OrderStatusPage').then((m) => ({ default: m.OrderStatusPage }))
);
const GuestOrdersPage = lazy(() =>
  import('./components/GuestOrdersPage').then((m) => ({ default: m.GuestOrdersPage }))
);
const PriceOfferPage = lazy(() =>
  import('./components/PriceOfferPage').then((m) => ({ default: m.PriceOfferPage }))
);

const RECENT_SEARCH_KEY = 'miray_recent_searches_v1';
const CATALOG_PAGE_SIZE = 20;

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

type AppRoute =
  | { type: 'home' }
  | { type: 'admin' }
  | { type: 'beat'; slug: string }
  | { type: 'type_beat'; slug: string }
  | { type: 'packs'; slug: string | null }
  | { type: 'discover' }
  | { type: 'my_orders' }
  | { type: 'order'; orderCode: string }
  | { type: 'offer'; offerCode: string }
  | { type: 'checkout'; mode: 'success' | 'cancel' | 'sandbox' }
  | { type: 'not_found' };

function parseRoute(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/') return { type: 'home' };
  if (clean === '/admin') return { type: 'admin' };
  if (clean === '/discover') return { type: 'discover' };
  if (clean === '/packs') return { type: 'packs', slug: null };
  if (clean === '/my-orders') return { type: 'my_orders' };
  if (clean === '/checkout/success') return { type: 'checkout', mode: 'success' };
  if (clean === '/checkout/cancel') return { type: 'checkout', mode: 'cancel' };
  if (clean === '/checkout/sandbox') return { type: 'checkout', mode: 'sandbox' };
  if (clean.startsWith('/order/')) {
    const orderCode = decodeURIComponent(clean.slice('/order/'.length));
    if (orderCode && !orderCode.includes('/')) return { type: 'order', orderCode };
  }
  if (clean.startsWith('/offer/')) {
    const offerCode = decodeURIComponent(clean.slice('/offer/'.length));
    if (offerCode && !offerCode.includes('/')) return { type: 'offer', offerCode };
  }
  if (clean.startsWith('/beats/')) {
    const slug = decodeURIComponent(clean.slice('/beats/'.length));
    if (slug && !slug.includes('/')) return { type: 'beat', slug };
  }
  if (clean.startsWith('/type-beats/')) {
    const slug = decodeURIComponent(clean.slice('/type-beats/'.length));
    if (slug && !slug.includes('/')) return { type: 'type_beat', slug };
  }
  if (clean.startsWith('/packs/')) {
    const slug = decodeURIComponent(clean.slice('/packs/'.length));
    if (slug && !slug.includes('/')) return { type: 'packs', slug };
  }
  return { type: 'not_found' };
}

const VALID_SORT_BY: ReadonlySet<SortBy> = new Set(['mix', 'newest', 'popular', 'bpm_asc', 'price_asc']);

function readInitialFilters() {
  const params = new URLSearchParams(window.location.search);
  const rawSort = params.get('sort') as SortBy | null;
  const sort: SortBy = rawSort && VALID_SORT_BY.has(rawSort) ? rawSort : 'mix';
  return {
    q: params.get('q') || '',
    genre: params.get('genre') || 'All',
    key: params.get('key') || 'All',
    mood: params.get('mood') || 'All',
    typeBeat: params.get('typeBeat') || 'All',
    tag: params.get('tag') || null,
    sort,
    maxPrice: Number(params.get('maxPrice')) || 0,
    minBpm: params.get('minBpm') ? Number(params.get('minBpm')) : null,
    maxBpm: params.get('maxBpm') ? Number(params.get('maxBpm')) : null,
    saved: params.get('saved') === '1',
    legacyBeat: params.get('beat') || null,
  };
}

const BeatStoreApp: React.FC = () => {
  const { user, favoriteBeatIds, logout } = useAuth();
  const { currentBeat, playAll } = usePlayer();
  const { globalLicense, clearGlobalLicense, getDisplayPrice, syncCatalogCovers } = useCart();
  const { t, lang } = useLanguage();

  const [store, setStore] = useState<StoreData | null>(null);
  const [loading, setLoading] = useState(true);
  const [retryingReadiness, setRetryingReadiness] = useState(false);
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
  const [selectedTypeBeat, setSelectedTypeBeat] = useState(initial.typeBeat);
  const [maxPrice, setMaxPrice] = useState(initial.maxPrice);
  const [bpmMinOverride, setBpmMinOverride] = useState<number | null>(initial.minBpm);
  const [bpmMaxOverride, setBpmMaxOverride] = useState<number | null>(initial.maxBpm);
  const [sortBy, setSortBy] = useState<SortBy>(initial.sort);
  const [activeTag, setActiveTag] = useState<string | null>(initial.tag);
  const [favoritesOnly, setFavoritesOnly] = useState(initial.saved);
  const [viewMode, setViewMode] = useState<ViewMode>('hybrid');

  // Stable catalog Mix order (persisted in sessionStorage, top-5 history in localStorage, in-memory fallback)
  const [generalMixOrder, setGeneralMixOrder] = useState<string[]>([]);
  const [filteredMixOverride, setFilteredMixOverride] = useState<{ key: string; order: string[] } | null>(null);
  const [mixEpoch, setMixEpoch] = useState(0);

  // Pagination state (initial 20 beats, +20 per Load More; restored when returning from /beats/:slug or Back)
  const [visibleCount, setVisibleCount] = useState<number>(() => {
    try {
      const raw = sessionStorage.getItem(MIX_VIEW_STATE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Number.isInteger(parsed?.visibleCount) && parsed.visibleCount >= CATALOG_PAGE_SIZE) {
          return parsed.visibleCount;
        }
      }
    } catch {
      // ignore unavailable storage
    }
    return CATALOG_PAGE_SIZE;
  });
  const [loadingMore, setLoadingMore] = useState(false);

  // Preserve catalog scroll position & loaded pages when opening/returning from detail pages
  const savedHomeScrollRef = useRef<number>(0);
  const savedVisibleCountRef = useRef<number>(visibleCount);
  const pendingHomeScrollRef = useRef<number | null>(null);

  const persistCatalogViewState = useCallback((scrollY: number, count: number) => {
    savedHomeScrollRef.current = scrollY;
    savedVisibleCountRef.current = count;
    try {
      sessionStorage.setItem(MIX_VIEW_STATE_KEY, JSON.stringify({ scrollY, visibleCount: count }));
    } catch {
      // ignore
    }
  }, []);

  const readSavedCatalogViewState = useCallback(() => {
    try {
      const raw = sessionStorage.getItem(MIX_VIEW_STATE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          scrollY: Number(parsed?.scrollY) || savedHomeScrollRef.current,
          visibleCount:
            Number.isInteger(parsed?.visibleCount) && parsed.visibleCount >= CATALOG_PAGE_SIZE
              ? parsed.visibleCount
              : savedVisibleCountRef.current,
        };
      }
    } catch {
      // ignore
    }
    return { scrollY: savedHomeScrollRef.current, visibleCount: savedVisibleCountRef.current };
  }, []);

  // Modals
  const [licenseModalBeat, setLicenseModalBeat] = useState<Beat | null>(null);
  const [licenseModalTab, setLicenseModalTab] = useState<'lease' | 'exclusive'>('lease');
  const [licenseModalInitialKey, setLicenseModalInitialKey] = useState<LicenseKey | null>(null);
  const [freeDemoBeat, setFreeDemoBeat] = useState<Beat | null>(null);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [customBeatOpen, setCustomBeatOpen] = useState(false);

  const route = useMemo(() => parseRoute(pathname), [pathname]);

  const visibleBeatIdsRef = useRef<string[]>([]);

  const navigate = useCallback(
    (to: string, { restoreScroll = false } = {}) => {
      const cleanPath = to.split('?')[0] || '/';
      const leavingHome = window.location.pathname === '/' && cleanPath !== '/';
      if (leavingHome) {
        persistCatalogViewState(window.scrollY, visibleCount);
      }
      if (`${window.location.pathname}${window.location.search}` !== to) {
        window.history.pushState({}, '', to);
      }
      setPathname(cleanPath);
      if (restoreScroll && cleanPath === '/') {
        const saved = readSavedCatalogViewState();
        if (saved.visibleCount > CATALOG_PAGE_SIZE) {
          setVisibleCount(saved.visibleCount);
        }
        pendingHomeScrollRef.current = saved.scrollY;
      } else {
        pendingHomeScrollRef.current = null;
        // Independent re-entry to catalog (not Back/return): check 30-min idle refresh without timer/focus
        if (cleanPath === '/' && window.location.pathname === '/' && visibleBeatIdsRef.current.length > 0) {
          const { order, refreshed } = resolveSessionCatalogMix(visibleBeatIdsRef.current);
          if (refreshed) {
            setGeneralMixOrder(order);
            setFilteredMixOverride(null);
            setVisibleCount(CATALOG_PAGE_SIZE);
            persistCatalogViewState(0, CATALOG_PAGE_SIZE);
          }
        }
        window.scrollTo({ top: 0 });
      }
    },
    [visibleCount, persistCatalogViewState, readSavedCatalogViewState]
  );

  useEffect(() => {
    const onPopState = () => {
      const nextPath = window.location.pathname;
      const nextFilters = readInitialFilters();
      setPathname(nextPath);
      if (nextPath === '/') {
        setSortBy(nextFilters.sort);
        const saved = readSavedCatalogViewState();
        if (saved.visibleCount > CATALOG_PAGE_SIZE) {
          setVisibleCount(saved.visibleCount);
        }
        if (saved.scrollY > 0) {
          pendingHomeScrollRef.current = saved.scrollY;
        }
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [readSavedCatalogViewState]);

  // Apply deferred scroll restoration AFTER React commits the home catalog DOM & restored row count
  useEffect(() => {
    if (pathname !== '/' || pendingHomeScrollRef.current === null) return;
    const targetY = pendingHomeScrollRef.current;
    pendingHomeScrollRef.current = null;
    const id = requestAnimationFrame(() => {
      window.scrollTo({ top: targetY, behavior: 'auto' });
    });
    return () => cancelAnimationFrame(id);
  }, [pathname, visibleCount]);

  // Passive activity timestamp updates (never reshuffles on timer or focus!)
  useEffect(() => {
    const onUserActivity = () => touchMixSessionActivity();
    window.addEventListener('pointerdown', onUserActivity, { passive: true });
    window.addEventListener('keydown', onUserActivity, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onUserActivity);
      window.removeEventListener('keydown', onUserActivity);
    };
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

  const loadInFlightRef = useRef(false);
  const storeLoadedRef = useRef(false);

  const loadStore = useCallback(async (fresh = false) => {
    if (loadInFlightRef.current) return;
    loadInFlightRef.current = true;
    const isInitialLoad = !storeLoadedRef.current;
    if (fresh && !isInitialLoad) setRetryingReadiness(true);
    let delayTimer: number | null = null;
    if (isInitialLoad) {
      setPlayheadLoading(lang, window.location.pathname);
      delayTimer = window.setTimeout(() => {
        setPlayheadDelayNote(lang);
      }, 4500);
    }
    try {
      setError(null);
      const data = await fetchStoreData(fresh);
      storeLoadedRef.current = true;
      setStore(data);
      syncCatalogCovers(data.beats);
      dismissPlayhead();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect to store server.';
      setError(msg);
      if (!storeLoadedRef.current) {
        setPlayheadError({
          lang,
          message: msg,
          onRetry: () => {
            void loadStore(false);
          },
        });
      }
    } finally {
      if (delayTimer !== null) window.clearTimeout(delayTimer);
      loadInFlightRef.current = false;
      setLoading(false);
      setRetryingReadiness(false);
    }
  }, [lang, syncCatalogCovers]);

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

  const visibleBeatIdsKey = useMemo(
    () => visibleBeats.map((b) => b.id).join(','),
    [visibleBeats]
  );

  // Initialize / reconcile stable general catalog mix ONLY once beats arrive (StrictMode & empty-load safe)
  useEffect(() => {
    const ids = visibleBeats.map((b) => b.id);
    visibleBeatIdsRef.current = ids;
    if (ids.length === 0) return;
    const { order } = resolveSessionCatalogMix(ids);
    setGeneralMixOrder((prev) => (prev.join(',') === order.join(',') ? prev : order));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleBeatIdsKey]);

  const publishedPacks = useMemo(
    () => (store?.packs || []).filter((p) => p.published),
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
    if (selectedTypeBeat !== 'All') params.set('typeBeat', selectedTypeBeat);
    if (activeTag) params.set('tag', activeTag);
    if (sortBy !== 'mix') params.set('sort', sortBy);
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
    selectedTypeBeat,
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
    const map = new Map<string, string>();
    for (const b of visibleBeats) {
      const norm = normalizeGenre(b.genre);
      if (norm) map.set(norm.toLowerCase(), norm);
    }
    if (selectedGenre !== 'All' && !map.has(selectedGenre.toLowerCase())) {
      map.set(selectedGenre.toLowerCase(), selectedGenre);
    }
    return ['All', ...Array.from(map.values()).sort()];
  }, [visibleBeats, selectedGenre]);

  const keys = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of visibleBeats) {
      const clean = String(b.musicalKey || '').trim();
      if (clean) map.set(clean.toLowerCase(), clean);
    }
    if (selectedKey !== 'All' && !map.has(selectedKey.toLowerCase())) {
      map.set(selectedKey.toLowerCase(), selectedKey);
    }
    return ['All', ...Array.from(map.values()).sort()];
  }, [visibleBeats, selectedKey]);

  const { moods, showMoodFilter } = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const b of visibleBeats) {
      const clean = String(b.mood || '').trim();
      if (clean) {
        const k = clean.toLowerCase();
        const prev = counts.get(k);
        counts.set(k, { label: prev ? prev.label : clean, count: (prev?.count || 0) + 1 });
      }
    }
    const distinctValues = Array.from(counts.values());
    const narrowsCatalog =
      distinctValues.length > 1 ||
      (distinctValues.length === 1 && distinctValues[0].count < visibleBeats.length);
    if (selectedMood !== 'All' && !counts.has(selectedMood.toLowerCase())) {
      counts.set(selectedMood.toLowerCase(), { label: selectedMood, count: 0 });
    }
    return {
      moods: ['All', ...Array.from(counts.values()).map((v) => v.label).sort()],
      showMoodFilter: narrowsCatalog || selectedMood !== 'All',
    };
  }, [visibleBeats, selectedMood]);

  const { typeBeats, showTypeBeatFilter } = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const b of visibleBeats) {
      const seenForBeat = new Set<string>();
      for (const a of getBeatTypeBeatArtists(b)) {
        const clean = a.trim();
        if (!clean) continue;
        const k = clean.toLowerCase();
        if (seenForBeat.has(k)) continue;
        seenForBeat.add(k);
        const prev = counts.get(k);
        counts.set(k, { label: prev ? prev.label : clean, count: (prev?.count || 0) + 1 });
      }
    }
    const distinctValues = Array.from(counts.values());
    const narrowsCatalog =
      distinctValues.length > 1 ||
      (distinctValues.length === 1 && distinctValues[0].count < visibleBeats.length);
    if (selectedTypeBeat !== 'All' && !counts.has(selectedTypeBeat.toLowerCase())) {
      counts.set(selectedTypeBeat.toLowerCase(), { label: selectedTypeBeat, count: 0 });
    }
    return {
      typeBeats: ['All', ...Array.from(counts.values()).map((v) => v.label).sort()],
      showTypeBeatFilter: narrowsCatalog || selectedTypeBeat !== 'All',
    };
  }, [visibleBeats, selectedTypeBeat]);

  const beatMatchesSelectedLicense = useCallback(
    (beat: Beat) => {
      if (!globalLicense) return true;
      if (beat.status !== 'active') return false;
      if (!isTierAvailableForBeat(beat, globalLicense)) return false;
      if (globalLicense !== 'exclusive' && getValidTierPrice(beat, globalLicense) === null) {
        return false;
      }
      return true;
    },
    [globalLicense]
  );

  const computeDraftFilterCount = useCallback(
    (draft: MobileFilterDraft) => {
      const base = visibleBeats.filter((beat) => {
        if (!beatMatchesSelectedLicense(beat)) return false;
        if (!beatMatchesGenre(beat, draft.genre)) return false;
        if (draft.key !== 'All' && beat.musicalKey.toLowerCase() !== draft.key.toLowerCase())
          return false;
        if (draft.mood !== 'All' && beat.mood.toLowerCase() !== draft.mood.toLowerCase())
          return false;
        if (draft.typeBeat !== 'All') {
          const artists = getBeatTypeBeatArtists(beat).map((a) => a.toLowerCase());
          if (!artists.includes(draft.typeBeat.toLowerCase())) return false;
        }
        if (draft.maxPrice > 0 && !offerMatchesMaxPrice(getDisplayPrice(beat), draft.maxPrice)) {
          return false;
        }
        if (beat.bpm < draft.bpmMin || beat.bpm > draft.bpmMax) return false;
        if (activeTag && !beatMatchesTag(beat, activeTag)) return false;
        if (favoritesOnly && !favoriteBeatIds.includes(beat.id)) return false;
        return true;
      });
      if (!debouncedQuery.trim()) return base.length;
      return searchBeatsStructured(base, debouncedQuery).exactMatches.length;
    },
    [visibleBeats, beatMatchesSelectedLicense, activeTag, favoritesOnly, favoriteBeatIds, debouncedQuery, getDisplayPrice]
  );

  const handleApplyMobileFilters = useCallback(
    (draft: MobileFilterDraft) => {
      setSelectedGenre(draft.genre);
      setSelectedKey(draft.key);
      setSelectedMood(draft.mood);
      setSelectedTypeBeat(draft.typeBeat);
      setMaxPrice(draft.maxPrice);
      setBpmMinOverride(draft.bpmMin <= bpmBounds.min ? null : draft.bpmMin);
      setBpmMaxOverride(draft.bpmMax >= bpmBounds.max ? null : draft.bpmMax);
    },
    [bpmBounds.min, bpmBounds.max]
  );

  const activeFilterSignature = useMemo(
    () =>
      JSON.stringify({
        g: selectedGenre,
        k: selectedKey,
        m: selectedMood,
        tb: selectedTypeBeat,
        p: maxPrice,
        bMin: effectiveBpmMin,
        bMax: effectiveBpmMax,
        tag: activeTag,
        fav: favoritesOnly,
        lic: globalLicense,
      }),
    [
      selectedGenre,
      selectedKey,
      selectedMood,
      selectedTypeBeat,
      maxPrice,
      effectiveBpmMin,
      effectiveBpmMax,
      activeTag,
      favoritesOnly,
      globalLicense,
    ]
  );

  // Structured filtering & exact vs separate similar results (Mix default + relevance search + manual sorts)
  const { filteredBeats, similarFallbackBeats } = useMemo(() => {
    const offerById = new Map<string, ReturnType<typeof getDisplayPrice>>();
    const getOffer = (beat: Beat) => {
      let cached = offerById.get(beat.id);
      if (!cached) {
        cached = getDisplayPrice(beat);
        offerById.set(beat.id, cached);
      }
      return cached;
    };

    const baseFiltered = visibleBeats.filter((beat) => {
      if (!beatMatchesSelectedLicense(beat)) return false;
      if (!beatMatchesGenre(beat, selectedGenre)) return false;
      if (selectedKey !== 'All' && beat.musicalKey.toLowerCase() !== selectedKey.toLowerCase()) {
        return false;
      }
      if (selectedMood !== 'All' && beat.mood.toLowerCase() !== selectedMood.toLowerCase())
        return false;
      if (selectedTypeBeat !== 'All') {
        const artists = getBeatTypeBeatArtists(beat).map((a) => a.toLowerCase());
        if (!artists.includes(selectedTypeBeat.toLowerCase())) return false;
      }
      if (maxPrice > 0 && !offerMatchesMaxPrice(getOffer(beat), maxPrice)) return false;
      if (beat.bpm < effectiveBpmMin || beat.bpm > effectiveBpmMax) return false;
      if (activeTag && !beatMatchesTag(beat, activeTag)) return false;
      if (favoritesOnly && !favoriteBeatIds.includes(beat.id)) return false;
      return true;
    });

    const sorter = (a: Beat, b: Beat) => {
      if (sortBy === 'popular') return b.plays - a.plays;
      if (sortBy === 'bpm_asc') return a.bpm - b.bpm;
      if (sortBy === 'price_asc') {
        return compareBeatsByOfferPriceAsc(a, getOffer(a), b, getOffer(b));
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    };

    if (!debouncedQuery.trim()) {
      if (sortBy === 'mix') {
        const activeOrder =
          filteredMixOverride && filteredMixOverride.key === activeFilterSignature
            ? filteredMixOverride.order
            : generalMixOrder;
        return {
          filteredBeats: applyOrderById(baseFiltered, activeOrder),
          similarFallbackBeats: [] as Beat[],
        };
      }
      return {
        filteredBeats: [...baseFiltered].sort(sorter),
        similarFallbackBeats: [] as Beat[],
      };
    }

    const res = searchBeatsStructured(baseFiltered, debouncedQuery, 8);
    return {
      // Preserve search relevance order in Mix mode; apply explicit manual sort otherwise
      filteredBeats: sortBy === 'mix' ? res.exactMatches : [...res.exactMatches].sort(sorter),
      // Never mask a price-cap or store-wide unavailable tier empty state with similar matches
      similarFallbackBeats: maxPrice > 0 || baseFiltered.length === 0 ? [] : res.similarMatches,
    };
  }, [
    visibleBeats,
    beatMatchesSelectedLicense,
    selectedGenre,
    selectedKey,
    selectedMood,
    selectedTypeBeat,
    maxPrice,
    effectiveBpmMin,
    effectiveBpmMax,
    activeTag,
    favoritesOnly,
    favoriteBeatIds,
    debouncedQuery,
    sortBy,
    generalMixOrder,
    filteredMixOverride,
    activeFilterSignature,
    getDisplayPrice,
  ]);

  // Reset pagination to first 20 ONLY when the resulting ordered beat set actually changes
  const orderedResultIds = useMemo(
    () => filteredBeats.map((b) => b.id).join(','),
    [filteredBeats]
  );
  const prevOrderedIdsRef = useRef<string | null>(null);
  useEffect(() => {
    if (loading) return;
    if (prevOrderedIdsRef.current === null) {
      prevOrderedIdsRef.current = orderedResultIds;
      return;
    }
    if (prevOrderedIdsRef.current !== orderedResultIds) {
      prevOrderedIdsRef.current = orderedResultIds;
      setVisibleCount(CATALOG_PAGE_SIZE);
      savedVisibleCountRef.current = CATALOG_PAGE_SIZE;
    }
  }, [orderedResultIds, loading]);

  const commitSearch = useCallback(
    (term: string) => {
      const clean = term.trim();
      if (clean.length < 2) return;
      const isZero = searchBeatsStructured(visibleBeats, clean, 1).exactMatches.length === 0;
      recordSearchTerm(clean, isZero);
      setRecentSearches((prev) => {
        const next = [clean, ...prev.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(
          0,
          6
        );
        try {
          localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    [visibleBeats]
  );

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
    try {
      localStorage.removeItem(RECENT_SEARCH_KEY);
    } catch {
      // ignore
    }
  }, []);

  const paginatedBeats = useMemo(
    () => filteredBeats.slice(0, visibleCount),
    [filteredBeats, visibleCount]
  );
  const hasMoreBeats = visibleCount < filteredBeats.length;
  const loadedProgressPct =
    filteredBeats.length > 0
      ? Math.min(100, Math.round((paginatedBeats.length / filteredBeats.length) * 100))
      : 100;

  const handleLoadMore = () => {
    setLoadingMore(true);
    window.setTimeout(() => {
      setVisibleCount((prev) => {
        const next = prev + CATALOG_PAGE_SIZE;
        persistCatalogViewState(window.scrollY, next);
        return next;
      });
      setLoadingMore(false);
    }, 140);
  };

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
      selectedTypeBeat !== 'All' ||
      maxPrice > 0 ||
      effectiveBpmMin > bpmBounds.min ||
      effectiveBpmMax < bpmBounds.max ||
      activeTag
  );

  const hasActiveFilters = hasNonFavoriteFilters || favoritesOnly;
  const isEmptyFavoritesView =
    favoritesOnly && !hasNonFavoriteFilters && filteredBeats.length === 0;

  const hasScopedSubset = hasActiveFilters || Boolean(globalLicense);

  const handleRemixCatalog = useCallback(() => {
    if (sortBy !== 'mix' || debouncedQuery.trim() || filteredBeats.length < 2) return;
    if (hasScopedSubset) {
      // Filtered REMIX: reshuffle ONLY current subset avoiding its current top 5; NEVER touch global prevTop5!
      const ids = filteredBeats.map((b) => b.id);
      const nextSubsetOrder = buildCatalogMix(ids, ids.slice(0, 5));
      setFilteredMixOverride({ key: activeFilterSignature, order: nextSubsetOrder });
    } else {
      const allIds = visibleBeats.map((b) => b.id);
      const { order } = resolveSessionCatalogMix(allIds, { forceFresh: true });
      setGeneralMixOrder(order);
      setFilteredMixOverride(null);
    }
    setVisibleCount(CATALOG_PAGE_SIZE);
    persistCatalogViewState(window.scrollY, CATALOG_PAGE_SIZE);
    setMixEpoch((n) => n + 1);
  }, [
    sortBy,
    debouncedQuery,
    filteredBeats,
    hasScopedSubset,
    activeFilterSignature,
    visibleBeats,
    persistCatalogViewState,
  ]);

  const resetAllFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    setSelectedGenre('All');
    setSelectedKey('All');
    setSelectedMood('All');
    setSelectedTypeBeat('All');
    setMaxPrice(0);
    setBpmMinOverride(null);
    setBpmMaxOverride(null);
    setActiveTag(null);
    setFavoritesOnly(false);
    setFilteredMixOverride(null);
    setSortBy('mix');
    setVisibleCount(CATALOG_PAGE_SIZE);
    persistCatalogViewState(window.scrollY, CATALOG_PAGE_SIZE);
  };

  const openLicenseModal = (beat: Beat, initialLicenseKey?: LicenseKey | null) => {
    const resolvedKey = initialLicenseKey ?? (globalLicense === 'exclusive' ? 'exclusive' : null);
    setLicenseModalBeat(beat);
    setLicenseModalInitialKey(resolvedKey);
    setLicenseModalTab(resolvedKey === 'exclusive' ? 'exclusive' : 'lease');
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
      document.getElementById('full-catalog-list')?.scrollIntoView();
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
    const raw = store.licenses.find((l) => l.key === globalLicense) || null;
    return raw ? localizeLicenseTier(raw, lang) : null;
  }, [globalLicense, store, lang]);

  useEffect(() => {
    if (!store) return;
    const brandShort = store.settings.producerLegalName || 'MIRAY';
    if (route.type === 'beat' && activeDetailBeat) {
      const keyExpanded = activeDetailBeat.musicalKey
        .replace(/\bmin\b/i, 'Minor')
        .replace(/\bmaj\b/i, 'Major');
      const typeLabel = activeDetailBeat.typeBeat
        ? `${activeDetailBeat.typeBeat} Type Beat`
        : `${activeDetailBeat.genre} Type Beat`;
      document.title = `${activeDetailBeat.title} — ${activeDetailBeat.bpm} BPM ${keyExpanded} ${typeLabel} | ${brandShort}`;
    } else if (route.type === 'type_beat') {
      document.title = `${route.slug.replace(/-/g, ' ').toUpperCase()} Type Beats | ${brandShort}`;
    } else if (route.type === 'packs') {
      document.title = `Beat Packs | ${brandShort}`;
    } else if (route.type === 'discover') {
      document.title = `Discover Beats | ${brandShort}`;
    } else if (route.type === 'my_orders') {
      document.title =
        lang === 'ru'
          ? `Мои заказы и загрузки — ${store.settings.storeName}`
          : `My Orders & Downloads — ${store.settings.storeName}`;
    } else if (route.type === 'order') {
      document.title =
        lang === 'ru'
          ? `Заказ ${route.orderCode} — ${store.settings.storeName}`
          : `Order ${route.orderCode} — ${store.settings.storeName}`;
    } else if (route.type === 'admin') {
      document.title = `Studio Admin — ${store.settings.storeName}`;
    } else if (route.type === 'not_found') {
      document.title = `404 Not Found — ${store.settings.storeName}`;
    } else {
      document.title = `${store.settings.storeName} — Beat Store`;
    }
  }, [route, activeDetailBeat, store, lang]);

  const motion = useMotion(store?.settings.heroAnimationEnabled !== false);
  useEntrance(motion.active, route.type, Boolean(store && !loading));

  if (loading && !store) {
    // First-frame inline #mr-boot-playhead owns the viewport seamlessly without remounting SVG or flashing old grey bars
    return null;
  }

  if (error && !store) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#0b0a0a] px-4 text-center">
        <h2 className="font-poster text-2xl text-[#f2eade]">
          {lang === 'ru' ? 'Магазин временно недоступен' : 'Store temporarily unavailable'}
        </h2>
        <p className="mt-2 max-w-md text-sm text-[#afa79d]">{error || 'Unable to load beats.'}</p>
        <button
          type="button"
          onClick={() => void loadStore(true)}
          className="btn-accent mt-6 inline-flex items-center gap-2 rounded-[4px] px-5 py-2.5 text-sm font-bold cursor-pointer"
        >
          <RotateCcw className="h-4 w-4" /> {lang === 'ru' ? 'Повторить' : 'Try again'}
        </button>
      </div>
    );
  }

  if (!store) return null;

  return (
    <div
      className="miray-app min-h-screen text-[#f2eade]"
      data-page={route.type}
      style={{
        paddingBottom: currentBeat
          ? 'calc(var(--sticky-player-height, 76px) + 1rem + env(safe-area-inset-bottom, 0px))'
          : '1.5rem',
      }}
    >
      {/* Active Promotion Banner above Navbar (auto-hidden unless real promo is active) */}
      {route.type !== 'admin' && <PromoBanner dealConfig={store.settings.dealConfig} />}

      <Navbar
        settings={store.settings}
        licenses={store.licenses}
        hasPacks={publishedPacks.length > 0}
        isAdminRoute={route.type === 'admin'}
        favoritesOnly={favoritesOnly}
        onToggleFavorites={() => {
          if (route.type !== 'home') {
            setFavoritesOnly(true);
            navigate('/');
            setTimeout(() => {
              document.getElementById('full-catalog-list')?.scrollIntoView();
            }, 90);
          } else {
            setFavoritesOnly((v) => !v);
            document.getElementById('full-catalog-list')?.scrollIntoView();
          }
        }}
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
      ) : route.type === 'discover' ? (
        <Suspense fallback={<CatalogSkeleton />}>
          <DiscoverPage
            beats={visibleBeats}
            onBack={() => navigate('/', { restoreScroll: true })}
            onOpenLicenseModal={(b, lk) => openLicenseModal(b, lk)}
            onOpenBeatPage={handleOpenBeatPage}
            onLikesChanged={handleLikesChanged}
          />
        </Suspense>
      ) : route.type === 'packs' ? (
        <Suspense fallback={<CatalogSkeleton />}>
          <BeatPacksPage
            packs={publishedPacks}
            allBeats={visibleBeats}
            licenses={store.licenses}
            selectedSlug={route.slug}
            onBack={() => navigate('/', { restoreScroll: true })}
            onOpenPack={(slug) => navigate(`/packs/${slug}`)}
            onOpenBeatPage={handleOpenBeatPage}
          />
        </Suspense>
      ) : route.type === 'type_beat' ? (
        <Suspense fallback={<CatalogSkeleton />}>
          <TypeBeatPage
            slug={route.slug}
            allBeats={visibleBeats}
            onBack={() => navigate('/', { restoreScroll: true })}
            onSelectBeat={handleOpenBeatPage}
            onSelectTag={handleSelectTag}
            onOpenLicenseModal={(b, lk) => openLicenseModal(b, lk)}
            onOpenFreeDemo={(b) => setFreeDemoBeat(b)}
            onLikesChanged={handleLikesChanged}
          />
        </Suspense>
      ) : route.type === 'my_orders' ? (
        <Suspense fallback={<CatalogSkeleton />}>
          <GuestOrdersPage onNavigate={(to) => navigate(to)} />
        </Suspense>
      ) : route.type === 'offer' ? (
        <Suspense fallback={<CatalogSkeleton />}>
          <PriceOfferPage
            offerCode={route.offerCode}
            exchangePayments={store.exchangePayments}
            onNavigate={(to) => navigate(to)}
          />
        </Suspense>
      ) : route.type === 'order' ? (
        <Suspense fallback={<CatalogSkeleton />}>
          <OrderStatusPage orderCode={route.orderCode} onNavigate={(to) => navigate(to)} />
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
          onOpenLicenseModal={(beat, lk) => openLicenseModal(beat, lk)}
          onOpenFreeDemo={(beat) => setFreeDemoBeat(beat)}
          onLikesChanged={handleLikesChanged}
        />
      ) : route.type === 'not_found' ? (
        <NotFoundPage onGoHome={() => navigate('/')} />
      ) : (
        <>
          <HeroSpotlight
            beats={visibleBeats}
            spotlightBeat={heroFeaturedBeat}
            motion={motion}
            onOpenCustomBeat={() => setCustomBeatOpen(true)}
            onOpenBeatPage={handleOpenBeatPage}
          />

          <main id="catalog" className="mx-auto w-[min(92%,1420px)] sm:w-[min(88%,1420px)] py-8 sm:py-10">
            {/* Catalog header and quick genre filters */}
            <>
              <div id="full-catalog-list" className="archive-head mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                  <div className="archive-title flex items-start gap-2">
                    <h2 className="font-poster text-[28px] sm:text-[36px] lg:text-[42px] leading-[1.05] text-[#f2eade]">
                      {lang === 'ru' ? 'КАТАЛОГ' : 'BEATS'}
                    </h2>
                    <sup className="font-mono-tech text-[13px] sm:text-[14px] text-[#cab38b] pt-1">
                      {String(filteredBeats.length).padStart(2, '0')}
                    </sup>
                  </div>

                  {/* Quick Genre Pills directly alongside poster title */}
                  {genres.length > 2 && (
                    <div className="archive-genres flex flex-wrap items-center gap-1" role="group" aria-label={t.catalog.genreLabel}>
                      {genres.slice(0, 6).map((g) => {
                        const active = selectedGenre === g;
                        return (
                          <button
                            key={g}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setSelectedGenre(g)}
                            className={`h-[32px] sm:h-[34px] rounded-[3px] border px-2.5 sm:px-3.5 text-[13px] sm:text-[14px] whitespace-nowrap transition-colors cursor-pointer ${
                              active
                                ? 'border-[#84352b] bg-[#461c19] text-[#ffece7]'
                                : 'border-transparent text-[#afa79d] hover:text-[#f2eade]'
                            }`}
                          >
                            {g === 'All' ? t.hero.allGenres : g}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Visible Active Global License Tier Indicator + Reset */}
                {activeGlobalLicenseTier && (
                  <div
                    data-testid="active-license-indicator"
                    className="inline-flex items-center gap-2 rounded-[4px] border border-[#84352b] bg-[#2c1614] px-3 py-1.5 text-xs font-semibold text-[#ffece7]"
                  >
                    <Tag className="h-3.5 w-3.5 text-[#cab38b]" />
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
                      className="ml-1 inline-flex items-center gap-0.5 rounded-[3px] bg-black/35 px-1.5 py-0.5 text-[10px] text-[#cab38b] hover:bg-black/60 hover:text-[#f2eade] cursor-pointer"
                    >
                      <X className="h-3 w-3" /> {t.catalog.resetLicenseTier}
                    </button>
                  </div>
                )}
              </div>

              <FilterBar
                searchQuery={searchInput}
                recentSearches={recentSearches}
                popularSearches={popularSearches}
                onClearRecentSearches={clearRecentSearches}
                onSearchChange={setSearchInput}
                onSearchSubmit={(term) => {
                  commitSearch(term);
                  document.getElementById('full-catalog-list')?.scrollIntoView();
                }}
                genres={genres}
                keys={keys}
                moods={showMoodFilter ? moods : ['All']}
                typeBeats={showTypeBeatFilter ? typeBeats : ['All']}
                selectedGenre={selectedGenre}
                onGenreChange={setSelectedGenre}
                selectedKey={selectedKey}
                onKeyChange={setSelectedKey}
                selectedMood={selectedMood}
                onMoodChange={setSelectedMood}
                selectedTypeBeat={selectedTypeBeat}
                onTypeBeatChange={setSelectedTypeBeat}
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
                onRemix={handleRemixCatalog}
                activeTag={activeTag}
                onClearTag={() => setActiveTag(null)}
                favoritesOnly={favoritesOnly}
                favoritesCount={favoriteBeatIds.length}
                onToggleFavoritesOnly={() => setFavoritesOnly((v) => !v)}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                resultCount={filteredBeats.length}
                onResetAll={resetAllFilters}
                onPlayAll={() => filteredBeats.length > 0 && playAll(filteredBeats)}
                hasActiveFilters={hasActiveFilters}
                onApplyMobileFilters={handleApplyMobileFilters}
                computeDraftCount={computeDraftFilterCount}
              />
            </>

            {/* Catalog List / Cards / Empty Favorites / No Exact Matches + Separate Similar Results */}
            {isEmptyFavoritesView ? (
              <div
                data-testid="empty-favorites-state"
                className="mt-6 rounded-3xl border border-white/10 bg-[#151111] p-10 text-center"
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
            ) : filteredBeats.length === 0 ? (() => {
              const activeTierStat = globalLicense
                ? store?.tierCatalogSummary?.tiers?.[globalLicense] ?? null
                : null;
              const isTierCheckError = Boolean(
                activeGlobalLicenseTier && activeTierStat?.status === 'error'
              );
              const isTierStoreEmpty = Boolean(
                activeGlobalLicenseTier && activeTierStat && activeTierStat.status === 'empty'
              );
              return (
              <div className="mt-6 space-y-6">
                <div
                  data-testid={
                    isTierCheckError
                      ? 'tier-check-error-empty-state'
                      : isTierStoreEmpty
                      ? 'tier-unavailable-empty-state'
                      : 'search-empty-state'
                  }
                  className="rounded-3xl border border-white/10 bg-[#151111] p-8 sm:p-10 text-center"
                >
                  <SearchX className="mx-auto h-9 w-9 text-zinc-500" />
                  <h3 className="font-display mt-3 text-lg font-bold text-white">
                    {isTierCheckError
                      ? lang === 'ru'
                        ? `Не удалось проверить доступность тарифа «${activeGlobalLicenseTier?.name}»`
                        : `Could not verify availability for "${activeGlobalLicenseTier?.name}"`
                      : isTierStoreEmpty
                      ? lang === 'ru'
                        ? `Тариф «${activeGlobalLicenseTier?.name}» пока недоступен`
                        : `"${activeGlobalLicenseTier?.name}" is currently unavailable`
                      : similarFallbackBeats.length > 0
                      ? t.v3.noExactMatchesTitle
                      : t.catalog.noResultsTitle}
                  </h3>
                  <p className="mt-1.5 max-w-lg mx-auto text-xs sm:text-sm text-zinc-400">
                    {isTierCheckError
                      ? lang === 'ru'
                        ? 'Возникла временная ошибка проверки хранилища файлов. Повторите проверку или сбросьте выбор тарифа — ваши фильтры сохранятся.'
                        : 'A temporary file storage check error occurred. Retry the check or clear the license filter — your search and filters will be preserved.'
                      : isTierStoreEmpty
                      ? lang === 'ru'
                        ? 'Файлы для этого тарифа сейчас ещё не загружены в каталоге. Вы можете посмотреть доступные лицензии или сбросить тариф (поиск и фильтры сохранятся).'
                        : 'Master files for this tier are not ready in the store yet. View available licenses or clear the selected tier while keeping your current filters.'
                      : similarFallbackBeats.length > 0
                      ? t.v3.noExactMatchesDesc
                      : maxPrice > 0 && activeGlobalLicenseTier
                      ? lang === 'ru'
                        ? `Для тарифа «${activeGlobalLicenseTier.name}» нет битов в пределах лимита ${formatMoney(maxPrice)}.`
                        : `No beats match "${activeGlobalLicenseTier.name}" within the ${formatMoney(maxPrice)} price cap.`
                      : activeGlobalLicenseTier
                      ? lang === 'ru'
                        ? `По текущим фильтрам не найдено битов с доступным тарифом «${activeGlobalLicenseTier.name}». Сбросьте тариф (фильтры сохранятся) или измените условия поиска.`
                        : `No beats match your current filters with "${activeGlobalLicenseTier.name}" available. Clear the license filter (keeping your search) or adjust filters.`
                      : t.catalog.noResultsDesc}
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    {isTierCheckError && (
                      <button
                        type="button"
                        data-testid="empty-state-retry-readiness-btn"
                        disabled={retryingReadiness}
                        onClick={() => loadStore(true)}
                        className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${retryingReadiness ? 'animate-spin' : ''}`} />
                        {lang === 'ru' ? 'Повторить проверку' : 'Retry check'}
                      </button>
                    )}
                    {isTierStoreEmpty && (
                      <button
                        type="button"
                        data-testid="empty-state-show-available-licenses-btn"
                        onClick={() => {
                          clearGlobalLicense();
                          document.getElementById('licenses')?.scrollIntoView({ behavior: 'smooth' });
                        }}
                        className="btn-accent rounded-xl px-5 py-2.5 text-xs font-bold cursor-pointer"
                      >
                        {lang === 'ru' ? 'Показать доступные лицензии' : 'Show available licenses'}
                      </button>
                    )}
                    {activeGlobalLicenseTier && (
                      <button
                        type="button"
                        data-testid="empty-state-clear-tier-btn"
                        onClick={clearGlobalLicense}
                        className={
                          isTierCheckError || isTierStoreEmpty || maxPrice > 0
                            ? 'btn-night-outline rounded-xl px-5 py-2.5 text-xs font-semibold cursor-pointer'
                            : 'btn-accent rounded-xl px-5 py-2.5 text-xs font-bold cursor-pointer'
                        }
                      >
                        {t.catalog.resetLicenseTier}
                      </button>
                    )}
                    {maxPrice > 0 && !isTierStoreEmpty && (
                      <button
                        type="button"
                        data-testid="remove-price-limit-btn"
                        onClick={() => setMaxPrice(0)}
                        className="btn-accent rounded-xl px-5 py-2.5 text-xs font-bold cursor-pointer"
                      >
                        {lang === 'ru' ? 'Убрать лимит цены' : 'Remove price limit'}
                      </button>
                    )}
                    {!isTierStoreEmpty && (
                      <button
                        type="button"
                        onClick={resetAllFilters}
                        className={
                          maxPrice > 0 || activeGlobalLicenseTier
                            ? 'btn-night-outline rounded-xl px-5 py-2.5 text-xs font-semibold cursor-pointer'
                            : 'btn-accent rounded-xl px-5 py-2.5 text-xs font-bold cursor-pointer'
                        }
                      >
                        {t.catalog.resetAll}
                      </button>
                    )}
                  </div>
                </div>

                {/* Explicitly separated Similar Results (NEVER mixed with exact results!) */}
                {similarFallbackBeats.length > 0 && (
                  <section
                    data-testid="similar-search-results"
                    className="rounded-3xl border border-[#84352b] bg-[#151111] p-5"
                  >
                    <div className="mb-4 flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-[#cab38b]" />
                      <h4 className="font-display text-sm font-bold text-white uppercase tracking-wider">
                        {t.v3.similarResultsLabel} ({similarFallbackBeats.length})
                      </h4>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      {similarFallbackBeats.map((beat) => (
                        <BeatCard
                          key={beat.id}
                          beat={beat}
                          queue={similarFallbackBeats}
                          onSelectTag={handleSelectTag}
                          onOpenLicenseModal={(b, lk) => openLicenseModal(b, lk)}
                          onOpenBeatPage={handleOpenBeatPage}
                          onOpenFreeDemo={(b) => setFreeDemoBeat(b)}
                          onLikesChanged={handleLikesChanged}
                        />
                      ))}
                    </div>
                  </section>
                )}
              </div>
              );
            })() : (
              <>
                {viewMode === 'cards' ? (
                  <div
                    className={`mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4${mixEpoch > 0 ? ' mr-remix-reveal' : ''}`}
                    key={mixEpoch > 0 ? `cards-mix-${mixEpoch}` : 'cards-mix-0'}
                  >
                    {paginatedBeats.map((beat) => (
                      <BeatCard
                        key={beat.id}
                        beat={beat}
                        queue={filteredBeats}
                        onSelectTag={handleSelectTag}
                        onOpenLicenseModal={(b, lk) => openLicenseModal(b, lk)}
                        onOpenBeatPage={handleOpenBeatPage}
                        onOpenFreeDemo={(b) => setFreeDemoBeat(b)}
                        onLikesChanged={handleLikesChanged}
                      />
                    ))}
                  </div>
                ) : (
                  <div
                    className={`mt-3${mixEpoch > 0 ? ' mr-remix-reveal' : ''}`}
                    key={mixEpoch > 0 ? `list-mix-${mixEpoch}` : 'list-mix-0'}
                  >
                    {paginatedBeats.map((beat, index) => (
                      <BeatRow
                        key={beat.id}
                        beat={beat}
                        index={index}
                        queue={filteredBeats}
                        onSelectTag={handleSelectTag}
                        onOpenLicenseModal={(b, lk) => openLicenseModal(b, lk)}
                        onOpenBeatPage={handleOpenBeatPage}
                        onOpenFreeDemo={(b) => setFreeDemoBeat(b)}
                        onLikesChanged={handleLikesChanged}
                      />
                    ))}
                  </div>
                )}

                {/* Loading More Skeleton */}
                {loadingMore && (
                  <div className="mt-3 space-y-2">
                    {[0, 1, 2].map((n) => (
                      <div key={n} className="skeleton-block h-16 w-full rounded-[4px]" />
                    ))}
                  </div>
                )}

                {/* Catalog Pagination Controls (20 per page + Load More + Progress + Back to Top) */}
                {filteredBeats.length > CATALOG_PAGE_SIZE && (
                  <div
                    data-testid="catalog-pagination"
                    className="mt-6 flex flex-col items-center gap-3 rounded-[4px] border border-[#312b29] bg-[#121010] px-4 py-4"
                  >
                    <p
                      data-testid="catalog-pagination-status"
                      className="font-mono-tech text-xs text-[#afa79d]"
                    >
                      {hasMoreBeats
                        ? t.v3.showingOf
                            .replace('{shown}', String(paginatedBeats.length))
                            .replace('{total}', String(filteredBeats.length))
                        : t.v3.allLoaded.replace('{total}', String(filteredBeats.length))}
                    </p>

                    <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[#312b29]">
                      <div
                        className="h-full rounded-full bg-[#e44337] transition-[width] duration-300"
                        style={{ width: `${loadedProgressPct}%` }}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      {hasMoreBeats && (
                        <button
                          type="button"
                          data-testid="catalog-load-more"
                          disabled={loadingMore}
                          onClick={handleLoadMore}
                          className="btn-accent inline-flex h-11 items-center gap-2 rounded-[4px] px-6 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          <ChevronDown className="h-4 w-4" />
                          <span>
                            {loadingMore
                              ? t.v3.loadingMore
                              : `${t.v3.loadMore} (+${Math.min(
                                  CATALOG_PAGE_SIZE,
                                  filteredBeats.length - paginatedBeats.length
                                )})`}
                          </span>
                        </button>
                      )}

                      {paginatedBeats.length > CATALOG_PAGE_SIZE && (
                        <button
                          type="button"
                          onClick={() =>
                            document
                              .getElementById('full-catalog-list')
                              ?.scrollIntoView()
                          }
                          className="btn-night-outline inline-flex h-11 items-center gap-1.5 rounded-[4px] px-4 text-xs font-semibold cursor-pointer"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                          <span>{t.v3.backToTop}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Spotlight Selection (preserved admin-curated shelf below primary catalog) */}
            {viewMode === 'hybrid' && !hasActiveFilters && spotlightBeats.length > 0 && (
              <section data-entrance className="mt-12 border-t border-[#312b29] pt-10">
                <div className="mb-4 flex items-end justify-between">
                  <div>
                    <span className="font-mono-tech text-[10px] tracking-[0.2em] text-[#cab38b] uppercase">
                      {t.catalog.spotlightSub}
                    </span>
                    <h2 className="font-poster mt-1 text-2xl sm:text-3xl text-[#f2eade]">
                      {t.catalog.spotlightTitle}
                    </h2>
                  </div>
                </div>

                <div className="shelf-covers no-scrollbar">
                  {spotlightBeats.map((beat) => (
                    <div
                      key={beat.id}
                      className="min-w-0 snap-start"
                    >
                      <BeatCard
                        beat={beat}
                        queue={visibleBeats}
                        onSelectTag={handleSelectTag}
                        onOpenLicenseModal={(b, lk) => openLicenseModal(b, lk)}
                        onOpenBeatPage={handleOpenBeatPage}
                        onOpenFreeDemo={(b) => setFreeDemoBeat(b)}
                        onLikesChanged={handleLikesChanged}
                      />
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Type Beat Collections & Browse by Mood */}
            {!hasActiveFilters && (
              <div data-entrance className="mt-12 border-t border-[#312b29] pt-10">
                <CollectionsSection
                  beats={visibleBeats}
                  onOpenCollection={(slug) => navigate(`/type-beats/${slug}`)}
                  onSelectMood={(mood) => {
                    setSelectedMood(mood);
                    document
                      .getElementById('full-catalog-list')
                      ?.scrollIntoView();
                  }}
                />
              </div>
            )}
          </main>

          <LicenseSection
            licenses={store.licenses}
            bulkDeal={store.settings.bulkDeal}
            tierCatalogSummary={store.tierCatalogSummary}
            offerEnabledLicenses={store.exchangePayments?.offerEnabledLicenses}
            onRetryReadiness={() => loadStore(true)}
            retryingReadiness={retryingReadiness}
            onOpenExclusiveContact={() => {
              const target = currentBeat || heroFeaturedBeat || visibleBeats[0];
              if (target) openLicenseModal(target, 'exclusive');
            }}
          />

          <StorefrontSections
            beats={visibleBeats}
            settings={store.settings}
            onSelectTag={handleSelectTag}
            onOpenLicenseModal={(b, lk) => openLicenseModal(b, lk)}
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
        exchangePayments={store.exchangePayments}
        initialTab={licenseModalTab}
        initialLicenseKey={licenseModalInitialKey}
        onClose={() => {
          setLicenseModalBeat(null);
          setLicenseModalInitialKey(null);
        }}
        onNavigate={(to) => navigate(to)}
      />

      <FreeDemoModal beat={freeDemoBeat} onClose={() => setFreeDemoBeat(null)} />

      <CartDrawer
        licenses={store.licenses}
        settings={store.settings}
        paymentProviders={store.paymentProviders}
        exchangePayments={store.exchangePayments}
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
        onOpenLicenseModal={(b, lk) => openLicenseModal(b, lk)}
        onOpenStudio={() => navigate('/admin')}
      />

      <StickyPlayer
        onOpenLicenseModal={(b, lk) => openLicenseModal(b, lk)}
        onOpenBeatPage={handleOpenBeatPage}
        onLikesChanged={handleLikesChanged}
      />

      <MobileFullPlayer
        onOpenLicenseModal={(b, lk) => openLicenseModal(b, lk)}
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
