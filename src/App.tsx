import { useCallback, useEffect, useMemo, useState } from 'react';
import { Flame, Instagram, Lock, Mail, Send, Sliders } from 'lucide-react';
import { fetchStoreData } from './api/client';
import { AccountModal } from './components/AccountModal';
import { AuthModal } from './components/AuthModal';
import { BeatCard } from './components/BeatCard';
import { BeatRow } from './components/BeatRow';
import { CartDrawer } from './components/CartDrawer';
import { CustomBeatModal } from './components/CustomBeatModal';
import { FilterBar, type BpmRange, type SortBy, type ViewMode } from './components/FilterBar';
import { HeroSpotlight } from './components/HeroSpotlight';
import { LicenseModal } from './components/LicenseModal';
import { LicenseSection } from './components/LicenseSection';
import { Navbar } from './components/Navbar';
import { StickyPlayer } from './components/StickyPlayer';
import { AdminPanel } from './components/admin/AdminPanel';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CartProvider, useCart } from './context/CartContext';
import { PlayerProvider, usePlayer } from './context/PlayerContext';
import type { Beat, StoreData } from './types/store';

function StorefrontContent() {
  const { currentBeat } = usePlayer();
  const { user, requireAuth, logout } = useAuth();
  const { clearCart, setIsOpen: setCartOpen } = useCart();

  const [storeData, setStoreData] = useState<StoreData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<'store' | 'admin'>('store');
  const [accountOpen, setAccountOpen] = useState(false);

  // Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('All');
  const [selectedKey, setSelectedKey] = useState('All');
  const [bpmRange, setBpmRange] = useState<BpmRange>('all');
  const [sortBy, setSortBy] = useState<SortBy>('newest');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('hybrid');

  // License / Exclusive / Custom Beat Modals
  const [modalBeat, setModalBeat] = useState<Beat | null>(null);
  const [modalInitialTab, setModalInitialTab] = useState<'lease' | 'exclusive'>('lease');
  const [customModalOpen, setCustomModalOpen] = useState(false);

  const loadStore = useCallback(async () => {
    try {
      const data = await fetchStoreData();
      setStoreData(data);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load beat catalog.');
    } finally {
      setLoading(false);
    }
  }, []);

  // Re-fetch store whenever auth state changes (unlocks/locks producer contacts on API)
  useEffect(() => {
    loadStore();
  }, [loadStore, user?.id]);

  const handleOpenLicenseModal = useCallback(
    (beat: Beat, tab: 'lease' | 'exclusive' = 'lease') => {
      const reason =
        tab === 'exclusive'
          ? 'Create an account or sign in first to submit an offer or message the producer.'
          : 'Create an account or sign in first to add beats to your cart and purchase.';
      requireAuth(reason, () => {
        setModalBeat(beat);
        setModalInitialTab(tab);
      });
    },
    [requireAuth]
  );

  const handleSignOut = () => {
    logout();
    clearCart();
    setCartOpen(false);
    setModalBeat(null);
    setFavoritesOnly(false);
    setCustomModalOpen(false);
  };

  const handleOpenCustomBeat = useCallback(() => {
    requireAuth(
      'Create an account or sign in first to submit a Custom Beat request.',
      () => setCustomModalOpen(true)
    );
  }, [requireAuth]);

  const handleToggleFavoritesOnly = useCallback(() => {
    if (!user) {
      requireAuth('Sign in or register to view your saved favorite beats.', () => {
        setFavoritesOnly(true);
      });
      return;
    }
    setFavoritesOnly((prev) => !prev);
  }, [user, requireAuth]);

  const handleBeatLikesChanged = useCallback((beatId: string, likesCount: number) => {
    setStoreData((prev) =>
      prev
        ? {
            ...prev,
            beats: prev.beats.map((b) => (b.id === beatId ? { ...b, likesCount } : b)),
          }
        : prev
    );
  }, []);

  // Deep link support: ?beat=<id>
  useEffect(() => {
    if (!storeData || storeData.beats.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const beatId = params.get('beat');
    if (beatId) {
      const found = storeData.beats.find((b) => b.id === beatId);
      if (found) {
        handleOpenLicenseModal(found, 'lease');
      }
    }
  }, [storeData, handleOpenLicenseModal]);

  const genres = useMemo(() => {
    if (!storeData) return ['All'];
    const unique = Array.from(new Set(storeData.beats.map((b) => b.genre).filter(Boolean)));
    return ['All', ...unique];
  }, [storeData]);

  const keys = useMemo(() => {
    if (!storeData) return ['All'];
    const unique = Array.from(new Set(storeData.beats.map((b) => b.musicalKey).filter(Boolean)));
    return ['All', ...unique];
  }, [storeData]);

  const filteredBeats = useMemo(() => {
    if (!storeData) return [];
    const q = searchQuery.trim().toLowerCase();

    const matches = storeData.beats.filter((beat) => {
      if (selectedGenre !== 'All' && beat.genre !== selectedGenre) return false;
      if (selectedKey !== 'All' && beat.musicalKey !== selectedKey) return false;

      if (bpmRange === 'under110' && beat.bpm >= 110) return false;
      if (bpmRange === '110_135' && (beat.bpm < 110 || beat.bpm > 135)) return false;
      if (bpmRange === '136_150' && (beat.bpm < 136 || beat.bpm > 150)) return false;
      if (bpmRange === 'over150' && beat.bpm <= 150) return false;

      if (favoritesOnly) {
        const favs = user?.favoriteBeatIds || [];
        if (!favs.includes(beat.id)) return false;
      }

      if (activeTag && !beat.tags.some((t) => t.toLowerCase() === activeTag.toLowerCase())) {
        return false;
      }

      if (q) {
        const haystack = [
          beat.title,
          beat.genre,
          beat.mood,
          beat.musicalKey,
          String(beat.bpm),
          ...beat.tags,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    return [...matches].sort((a, b) => {
      if (sortBy === 'popular') return (b.plays || 0) - (a.plays || 0);
      if (sortBy === 'bpm_asc') return a.bpm - b.bpm;
      if (sortBy === 'price_asc') return a.prices.mp3 - b.prices.mp3;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [
    storeData,
    searchQuery,
    selectedGenre,
    selectedKey,
    bpmRange,
    activeTag,
    favoritesOnly,
    user?.favoriteBeatIds,
    sortBy,
  ]);

  const featuredBeats = useMemo(() => {
    if (!storeData) return [];
    const featured = storeData.beats.filter((b) => b.featured && b.status !== 'sold');
    return (featured.length > 0 ? featured : storeData.beats).slice(0, 4);
  }, [storeData]);

  const spotlightBeat = featuredBeats[0] || storeData?.beats[0] || null;

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    selectedGenre !== 'All' ||
    selectedKey !== 'All' ||
    bpmRange !== 'all' ||
    favoritesOnly ||
    Boolean(activeTag);

  const resetFilters = () => {
    setSearchQuery('');
    setSelectedGenre('All');
    setSelectedKey('All');
    setBpmRange('all');
    setFavoritesOnly(false);
    setActiveTag(null);
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0A0A0B] text-zinc-400">
        <div className="text-center space-y-3">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-white border-t-transparent" />
          <p className="font-mono-tech text-xs tracking-widest uppercase">Loading Catalog...</p>
        </div>
      </div>
    );
  }

  if (loadError || !storeData) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0A0A0B] px-4 text-center">
        <div className="max-w-md rounded-3xl border border-rose-500/30 bg-[#111113] p-8">
          <h2 className="font-display text-xl font-bold text-white">Unable to Connect to Store API</h2>
          <p className="mt-2 text-xs text-zinc-400">
            {loadError || 'Make sure the Express server is running on port 3001.'}
          </p>
          <button
            type="button"
            onClick={loadStore}
            className="mt-5 rounded-xl bg-white px-5 py-2.5 text-xs font-bold text-zinc-950 hover:bg-zinc-200 cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`min-h-screen bg-[#0A0A0B] text-zinc-100 ${currentBeat ? 'pb-24' : ''}`}>
      <Navbar
        settings={storeData.settings}
        licenses={storeData.licenses}
        view={view}
        onChangeView={setView}
        onOpenAccount={() => setAccountOpen(true)}
        onOpenCustomBeat={handleOpenCustomBeat}
      />

      {view === 'admin' ? (
        <AdminPanel onStoreUpdated={loadStore} />
      ) : (
        <>
          <HeroSpotlight
            settings={storeData.settings}
            beats={storeData.beats}
            spotlightBeat={spotlightBeat}
            searchQuery={searchQuery}
            selectedGenre={selectedGenre}
            onSearchChange={setSearchQuery}
            onSelectGenre={(g) => setSelectedGenre(g)}
            onOpenLicenseModal={(beat) => handleOpenLicenseModal(beat, 'lease')}
          />

          {/* Main Catalog */}
          <main id="catalog" className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 space-y-10">
            {/* Featured Shelf in Hybrid Mode when no restrictive search is active */}
            {viewMode === 'hybrid' && !hasActiveFilters && featuredBeats.length > 0 && (
              <section>
                <div className="mb-4 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Flame className="h-4 w-4 text-zinc-300" />
                    <h2 className="font-display text-lg font-bold text-white">
                      Spotlight Selection
                    </h2>
                  </div>
                  <span className="font-mono-tech text-xs text-zinc-500">
                    FEATURED BEATS
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {featuredBeats.map((beat) => (
                    <BeatCard
                      key={beat.id}
                      beat={beat}
                      queue={storeData.beats}
                      onSelectTag={(t) => setActiveTag(t)}
                      onOpenLicenseModal={(b) => handleOpenLicenseModal(b, 'lease')}
                      onLikesChanged={handleBeatLikesChanged}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Filter Bar + Catalog List / Cards */}
            <section className="space-y-4">
              <div className="flex items-end justify-between">
                <div>
                  <span className="font-mono-tech text-xs tracking-[0.2em] text-zinc-400 uppercase">
                    FULL CATALOG
                  </span>
                  <h2 className="font-display mt-1 text-2xl font-bold text-white">
                    Browse Beats
                  </h2>
                </div>
              </div>

              <FilterBar
                genres={genres}
                keys={keys}
                selectedGenre={selectedGenre}
                onGenreChange={setSelectedGenre}
                selectedKey={selectedKey}
                onKeyChange={setSelectedKey}
                bpmRange={bpmRange}
                onBpmRangeChange={setBpmRange}
                sortBy={sortBy}
                onSortChange={setSortBy}
                activeTag={activeTag}
                onClearTag={() => setActiveTag(null)}
                favoritesOnly={favoritesOnly}
                favoritesCount={user?.favoriteBeatIds?.length || 0}
                onToggleFavoritesOnly={handleToggleFavoritesOnly}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                resultCount={filteredBeats.length}
                onResetAll={resetFilters}
                hasActiveFilters={hasActiveFilters}
              />

              {filteredBeats.length === 0 ? (
                <div className="rounded-3xl border border-white/10 bg-[#101013] p-12 text-center">
                  <p className="font-display text-lg font-bold text-white">
                    No beats match those filters
                  </p>
                  <p className="mt-1 text-xs text-zinc-400">
                    Try clearing your BPM, key, or search query to explore the full catalog.
                  </p>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="mt-4 rounded-xl bg-white px-4 py-2 text-xs font-bold text-zinc-950 hover:bg-zinc-200 cursor-pointer"
                  >
                    Reset All Filters
                  </button>
                </div>
              ) : viewMode === 'cards' ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {filteredBeats.map((beat) => (
                    <BeatCard
                      key={beat.id}
                      beat={beat}
                      queue={filteredBeats}
                      onSelectTag={(t) => setActiveTag(t)}
                      onOpenLicenseModal={(b) => handleOpenLicenseModal(b, 'lease')}
                      onLikesChanged={handleBeatLikesChanged}
                    />
                  ))}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {/* Table Header on desktop */}
                  <div className="hidden md:grid grid-cols-[44px_minmax(190px,1.4fr)_minmax(180px,1.8fr)_72px_76px_64px_204px] items-center gap-3 px-3 pb-1 font-mono-tech text-[10px] tracking-wider text-zinc-500 uppercase">
                    <span>Track</span>
                    <span>Title</span>
                    <span className="px-2">Waveform</span>
                    <span className="text-center">BPM</span>
                    <span className="text-center">Key</span>
                    <span className="text-center">Time</span>
                    <span className="text-right pr-2">License</span>
                  </div>

                  {filteredBeats.map((beat, idx) => (
                    <BeatRow
                      key={beat.id}
                      beat={beat}
                      index={idx}
                      queue={filteredBeats}
                      onSelectTag={(t) => setActiveTag(t)}
                      onOpenLicenseModal={(b) => handleOpenLicenseModal(b, 'lease')}
                      onLikesChanged={handleBeatLikesChanged}
                    />
                  ))}
                </div>
              )}
            </section>
          </main>

          <LicenseSection
            licenses={storeData.licenses}
            bulkDeal={storeData.settings.bulkDeal}
            onOpenExclusiveContact={() => {
              const target = spotlightBeat || storeData.beats[0];
              if (target) {
                handleOpenLicenseModal(target, 'exclusive');
              }
            }}
          />

          {/* Custom Beat Production CTA Banner */}
          <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
            <div className="flex flex-col items-start justify-between gap-6 rounded-3xl border border-dashed border-white/20 bg-gradient-to-br from-[#121216] via-[#0E0E11] to-[#0A0A0B] p-6 sm:flex-row sm:items-center sm:p-8">
              <div className="max-w-xl">
                <span className="inline-flex items-center gap-1.5 font-mono-tech text-[11px] tracking-[0.2em] text-zinc-400 uppercase">
                  <Sliders className="h-3.5 w-3.5" /> CUSTOM BEAT FROM SCRATCH
                </span>
                <h3 className="font-display mt-2 text-2xl font-bold text-white">
                  Need a Custom Beat Built Around Your Sound?
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  Send 1–2 reference tracks, target BPM/vibe, and your budget. Get a tailored 1-of-1 instrumental crafted specifically for your next release.
                </p>
              </div>
              <button
                type="button"
                onClick={handleOpenCustomBeat}
                className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-5 py-3 text-xs font-bold text-white transition-all hover:bg-white hover:text-zinc-950 cursor-pointer"
              >
                <Sliders className="h-4 w-4" /> Order Custom Beat
              </button>
            </div>
          </section>

          {/* Contact & Footer */}
          <footer id="contact" className="border-t border-white/10 bg-[#080809] py-12">
            <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-8 px-4 sm:flex-row sm:items-center sm:px-6 lg:px-8">
              <div>
                <span className="font-display text-lg font-bold tracking-wider text-white">
                  {storeData.settings.storeName}
                </span>
                <p className="mt-1 text-xs text-zinc-400">
                  {storeData.settings.location} • Custom beats, mixing, and exclusive buyouts.
                </p>
              </div>

              {user ? (
                <div className="flex flex-wrap items-center gap-3">
                  {storeData.settings.telegramHandle && (
                    <a
                      href={`https://t.me/${storeData.settings.telegramHandle.replace(/^@/, '')}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
                    >
                      <Send className="h-3.5 w-3.5 text-zinc-300" /> Telegram
                    </a>
                  )}
                  {storeData.settings.instagramHandle && (
                    <a
                      href={`https://instagram.com/${storeData.settings.instagramHandle.replace(/^@/, '')}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
                    >
                      <Instagram className="h-3.5 w-3.5 text-zinc-300" /> Instagram
                    </a>
                  )}
                  {storeData.settings.contactEmail && (
                    <a
                      href={`mailto:${storeData.settings.contactEmail}`}
                      className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
                    >
                      <Mail className="h-3.5 w-3.5 text-zinc-300" /> {storeData.settings.contactEmail}
                    </a>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      requireAuth('Register or sign in first to contact the producer about buying beats.')
                    }
                    className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
                  >
                    <Lock className="h-3.5 w-3.5 text-zinc-400" />
                    Register to Message Producer (Telegram / IG / Email)
                  </button>
                </div>
              )}
            </div>
          </footer>
        </>
      )}

      <StickyPlayer
        onOpenLicenseModal={(beat) => handleOpenLicenseModal(beat, 'lease')}
        onLikesChanged={handleBeatLikesChanged}
      />

      <LicenseModal
        beat={modalBeat}
        licenses={storeData.licenses}
        settings={storeData.settings}
        initialTab={modalInitialTab}
        onClose={() => setModalBeat(null)}
      />

      <CustomBeatModal
        isOpen={customModalOpen}
        settings={storeData.settings}
        onClose={() => setCustomModalOpen(false)}
      />

      <CartDrawer licenses={storeData.licenses} settings={storeData.settings} />

      <AuthModal authProviders={storeData.authProviders} />

      <AccountModal
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        onSignOut={handleSignOut}
      />
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <PlayerProvider>
        <CartProvider>
          <StorefrontContent />
        </CartProvider>
      </PlayerProvider>
    </AuthProvider>
  );
}

export default App;
