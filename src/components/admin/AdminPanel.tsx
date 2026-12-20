import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  CreditCard,
  Download,
  Edit3,
  Layers,
  Lock,
  LogOut,
  Mail,
  Music,
  Plus,
  Settings,
  ShoppingBag,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Users,
} from 'lucide-react';
import {
  adminLogin,
  adminLogout,
  bulkDeleteBeats,
  clearDemoBeats,
  deleteBeat,
  fetchAdminOverview,
  getAdminToken,
  getUserToken,
  setFeaturedBeatApi,
  updateBeat,
} from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { AdminOverviewData, AnalyticsRange, Beat } from '../../types/store';
import { formatDuration } from '../../utils/audioPeaks';
import { formatMoney } from '../../utils/cartDeals';
import { AnalyticsTab } from './AnalyticsTab';
import { BeatFormModal } from './BeatFormModal';
import { BeatPacksTab } from './BeatPacksTab';
import { BulkMetadataTab } from './BulkMetadataTab';
import { BulkUploadModal } from './BulkUploadModal';
import { ExchangePaymentsTab } from './ExchangePaymentsTab';
import { GrowthTab } from './GrowthTab';
import { OrdersTab } from './OrdersTab';
import { PromosTab } from './PromosTab';
import { SettingsTab } from './SettingsTab';

interface AdminPanelProps {
  onStoreUpdated: () => void;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({ onStoreUpdated }) => {
  const { user, logout: logoutProfile } = useAuth();
  const [token, setToken] = useState<string | null>(() => getAdminToken());
  const [profileOwnerVerified, setProfileOwnerVerified] = useState(false);
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [analyticsRange, setAnalyticsRange] = useState<AnalyticsRange>('30d');
  const [activeTab, setActiveTab] = useState<
    'beats' | 'bulk_meta' | 'packs' | 'orders' | 'payments' | 'growth' | 'promos' | 'leads' | 'analytics' | 'users' | 'settings'
  >(() => {
    const p = new URLSearchParams(window.location.search).get('tab');
    if (p === 'orders' || p === 'payments' || p === 'growth') return p;
    return 'beats';
  });
  const [editingBeat, setEditingBeat] = useState<Beat | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [selectedBeatIds, setSelectedBeatIds] = useState<string[]>([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const loadOverview = useCallback(
    async (rangeOverride?: AnalyticsRange) => {
      if (!getAdminToken() && !(user?.isOwner === true && getUserToken())) return;
      setLoading(true);
      try {
        const data = await fetchAdminOverview(rangeOverride || analyticsRange);
        setOverview(data);
        if (!getAdminToken() && user?.isOwner === true) {
          setProfileOwnerVerified(true);
        }
      } catch {
        setToken(null);
        setProfileOwnerVerified(false);
      } finally {
        setLoading(false);
      }
    },
    [analyticsRange, user?.isOwner]
  );

  useEffect(() => {
    if (token || (user?.isOwner === true && getUserToken())) {
      loadOverview();
    } else {
      setProfileOwnerVerified(false);
      setOverview(null);
    }
  }, [token, user?.isOwner, loadOverview]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    try {
      const nextToken = await adminLogin(password);
      setToken(nextToken);
      setPassword('');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed.');
    }
  };

  const handleLogout = async () => {
    await adminLogout();
    if (!token && profileOwnerVerified) {
      logoutProfile();
    }
    setToken(null);
    setProfileOwnerVerified(false);
    setOverview(null);
  };

  const handleDeleteBeat = async (beat: Beat) => {
    if (!window.confirm(`Permanently delete "${beat.title}"?`)) return;
    await deleteBeat(beat.id);
    setSelectedBeatIds((prev) => prev.filter((id) => id !== beat.id));
    await loadOverview();
    onStoreUpdated();
  };

  const handleSetHeroFeatured = async (beatId: string) => {
    await setFeaturedBeatApi(beatId);
    await loadOverview();
    onStoreUpdated();
  };

  const handleToggleSpotlight = async (beat: Beat) => {
    const fd = new FormData();
    fd.append('featured', String(!beat.featured));
    await updateBeat(beat.id, fd);
    await loadOverview();
    onStoreUpdated();
  };

  const toggleSelectBeat = (beatId: string) => {
    setSelectedBeatIds((prev) =>
      prev.includes(beatId) ? prev.filter((id) => id !== beatId) : [...prev, beatId]
    );
  };

  const toggleSelectAllBeats = () => {
    const allIds = overview?.beats.map((b) => b.id) || [];
    if (allIds.length > 0 && selectedBeatIds.length === allIds.length) {
      setSelectedBeatIds([]);
    } else {
      setSelectedBeatIds(allIds);
    }
  };

  const handleBulkDeleteBeats = async () => {
    if (selectedBeatIds.length === 0) return;
    if (
      !window.confirm(
        `Permanently delete ${selectedBeatIds.length} selected beat(s) from the catalog and storage?`
      )
    ) {
      return;
    }
    setBulkDeleting(true);
    try {
      await bulkDeleteBeats(selectedBeatIds);
      setSelectedBeatIds([]);
      await loadOverview();
      onStoreUpdated();
    } finally {
      setBulkDeleting(false);
    }
  };

  const hasDemoBeats = Boolean(
    overview?.beats.some(
      (b) => b.audioUrl.includes('/demo-') || b.coverUrl.includes('/demo-')
    )
  );

  const handleClearDemoBeats = async () => {
    if (
      !window.confirm(
        'Remove all demo beats? Your own uploaded beats will NOT be touched.'
      )
    ) {
      return;
    }
    await clearDemoBeats();
    await loadOverview();
    onStoreUpdated();
  };

  if (!token && !profileOwnerVerified) {
    return (
      <div className="mx-auto max-w-md px-4 py-20">
        <div className="rounded-3xl border border-white/10 bg-[#101014] p-8 shadow-2xl">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#B9FF38]/12 text-[#B9FF38] border border-[#B9FF38]/25">
            <Lock className="h-5 w-5" />
          </div>
          <h2 className="font-display mt-4 text-2xl font-bold text-white">Producer Admin</h2>
          <p className="mt-1 text-xs text-zinc-400">
            Protected studio workspace. Server-verified session required.
          </p>

          {loginError && (
            <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {loginError}
            </div>
          )}

          <form onSubmit={handleLogin} className="mt-5 space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                Admin Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter admin password"
                className="w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#B9FF38]/45"
              />
            </div>

            <button
              type="submit"
              className="btn-accent w-full rounded-xl py-3 text-sm font-bold cursor-pointer"
            >
              Unlock Producer Studio
            </button>
          </form>
        </div>
      </div>
    );
  }

  const featuredBeatId = overview?.settings.featuredBeatId || '';

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 pb-28">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <span className="font-mono-tech text-[11px] tracking-[0.2em] text-[#B9FF38] uppercase">
            PRODUCER WORKSPACE
          </span>
          <h1 className="font-display mt-1 text-3xl font-bold text-white">MIRAY Studio Admin</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {hasDemoBeats && (
            <button
              type="button"
              onClick={handleClearDemoBeats}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2.5 text-xs font-medium text-zinc-300 hover:bg-rose-500/15 hover:border-rose-500/40 hover:text-rose-200 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" /> Clear Demo Beats
            </button>
          )}
          <button
            onClick={() => setShowBulkModal(true)}
            className="btn-accent inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold cursor-pointer"
          >
            <Layers className="h-4 w-4" /> Bulk Upload
          </button>
          <button
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
          >
            <Plus className="h-4 w-4" /> Upload Single
          </button>
          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2.5 text-xs font-medium text-zinc-300 hover:text-white cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" /> Lock
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      {overview && (
        <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="rounded-2xl border border-white/[0.08] bg-[#101014] p-4">
            <span className="text-xs text-zinc-400">Active Beats</span>
            <p className="font-display mt-1 text-2xl font-bold text-white">
              {overview.stats.activeBeats}{' '}
              <span className="text-xs font-normal text-zinc-500">/ {overview.stats.totalBeats}</span>
            </p>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#101014] p-4">
            <span className="text-xs text-zinc-400">Total Plays</span>
            <p className="font-display mt-1 text-2xl font-bold text-white">
              {overview.stats.totalPlays.toLocaleString()}
            </p>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#101014] p-4">
            <span className="text-xs text-zinc-400">Unique Listeners</span>
            <p className="font-display mt-1 text-2xl font-bold text-white">
              {(overview.stats.uniqueListenersTotal || 0).toLocaleString()}
            </p>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#101014] p-4">
            <span className="text-xs text-zinc-400">New Orders / Offers</span>
            <p className="font-display mt-1 text-2xl font-bold text-white">
              {overview.stats.newOrdersCount}{' '}
              <span className="text-xs font-normal text-zinc-500">
                ({overview.stats.exclusiveOffersCount} excl.)
              </span>
            </p>
          </div>
          <div className="rounded-2xl border border-[#B9FF38]/20 bg-[#101014] p-4 col-span-2 lg:col-span-1">
            <span className="text-xs text-zinc-400">Paid Revenue</span>
            <p className="font-display mt-1 text-2xl font-bold text-[#B9FF38]">
              {formatMoney(overview.stats.totalRevenue)}
            </p>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="mt-7 flex flex-wrap items-center gap-2 border-b border-white/10 pb-3">
        {[
          { id: 'beats', label: `Beats & Covers (${overview?.beats.length || 0})`, icon: <Music className="h-3.5 w-3.5" /> },
          { id: 'bulk_meta', label: 'Bulk Metadata & Tags', icon: <Sparkles className="h-3.5 w-3.5" /> },
          { id: 'packs', label: `Beat Packs (${overview?.packs?.length || 0})`, icon: <Layers className="h-3.5 w-3.5" /> },
          { id: 'orders', label: `Заказы и финансы (${overview?.orders.length || 0})`, icon: <ShoppingBag className="h-3.5 w-3.5" /> },
          { id: 'payments', label: 'Оплата', icon: <CreditCard className="h-3.5 w-3.5" /> },
          { id: 'growth', label: 'Скидки и торг', icon: <Tag className="h-3.5 w-3.5" /> },
          { id: 'promos', label: `Promotions & Codes (${overview?.promoCodes?.length || 0})`, icon: <Tag className="h-3.5 w-3.5" /> },
          { id: 'leads', label: `Free Downloads & Subs (${overview?.demoLeadsCount || 0})`, icon: <Download className="h-3.5 w-3.5" /> },
          { id: 'analytics', label: 'Sales Analytics', icon: <BarChart3 className="h-3.5 w-3.5" /> },
          { id: 'users', label: `Users (${overview?.users?.length || 0})`, icon: <Users className="h-3.5 w-3.5" /> },
          { id: 'settings', label: 'Visual, Payment & Settings', icon: <Settings className="h-3.5 w-3.5" /> },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as typeof activeTab)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-all cursor-pointer ${
              activeTab === tab.id
                ? 'bg-[#B9FF38] text-[#070709]'
                : 'text-zinc-400 hover:bg-white/5 hover:text-white'
            }`}
          >
            {tab.icon} {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="mt-6">
        {loading && !overview ? (
          <div className="py-12 text-center text-sm text-zinc-400">Loading studio data...</div>
        ) : overview && activeTab === 'beats' ? (
          <div className="space-y-2.5">
            {overview.beats.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#0D0D11] px-3.5 py-2.5">
                <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={
                      overview.beats.length > 0 &&
                      selectedBeatIds.length === overview.beats.length
                    }
                    onChange={toggleSelectAllBeats}
                    className="accent-[#B9FF38]"
                  />
                  <span>
                    {selectedBeatIds.length > 0
                      ? `${selectedBeatIds.length} of ${overview.beats.length} selected`
                      : `Select all (${overview.beats.length})`}
                  </span>
                </label>

                {selectedBeatIds.length > 0 && (
                  <button
                    type="button"
                    disabled={bulkDeleting}
                    onClick={handleBulkDeleteBeats}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {bulkDeleting ? 'Deleting...' : `Delete Selected (${selectedBeatIds.length})`}
                  </button>
                )}
              </div>
            )}

            {overview.beats.map((b) => {
              const isHeroFeatured = featuredBeatId === b.id;
              return (
                <div
                  key={b.id}
                  className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-3.5 transition-colors ${
                    isHeroFeatured
                      ? 'border-[#B9FF38]/40 bg-[#B9FF38]/[0.04]'
                      : selectedBeatIds.includes(b.id)
                      ? 'border-white/30 bg-white/[0.06]'
                      : 'border-white/[0.08] bg-[#101014]'
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={selectedBeatIds.includes(b.id)}
                      onChange={() => toggleSelectBeat(b.id)}
                      aria-label={`Select ${b.title}`}
                      className="h-4 w-4 shrink-0 accent-[#B9FF38] cursor-pointer"
                    />
                    <img
                      src={b.coverUrl}
                      alt={b.title}
                      className="h-12 w-12 rounded-xl border border-white/10 object-cover"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h4 className="font-display truncate text-sm font-bold text-white">
                          {b.title}
                        </h4>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            b.status === 'active'
                              ? 'bg-[#B9FF38]/15 text-[#B9FF38]'
                              : b.status === 'sold'
                              ? 'bg-rose-500/20 text-rose-300'
                              : b.status === 'archived'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-zinc-700/50 text-zinc-300'
                          }`}
                        >
                          {b.status}
                        </span>
                        {isHeroFeatured && (
                          <span className="rounded bg-[#B9FF38] px-1.5 py-0.5 text-[10px] font-bold text-[#070709] uppercase">
                            HERO FEATURED
                          </span>
                        )}
                        {b.featured && (
                          <span className="rounded bg-white/12 px-1.5 py-0.5 text-[10px] font-bold text-zinc-200 uppercase">
                            Spotlight
                          </span>
                        )}
                      </div>
                      <p className="font-mono-tech text-[11px] text-zinc-400 mt-0.5">
                        {b.bpm} BPM • {b.musicalKey} • {b.genre} • {formatDuration(b.duration)} •{' '}
                        {b.plays.toLocaleString()} plays
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono-tech text-xs text-zinc-300 mr-1">
                      from {formatMoney(b.prices.mp3)}
                    </span>

                    <button
                      type="button"
                      onClick={() => handleSetHeroFeatured(b.id)}
                      title="Pin as Hero Featured Beat"
                      className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                        isHeroFeatured
                          ? 'border-[#B9FF38]/40 bg-[#B9FF38]/15 text-[#B9FF38]'
                          : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      <Star className={`h-3.5 w-3.5 ${isHeroFeatured ? 'fill-[#B9FF38]' : ''}`} />
                      <span className="hidden sm:inline">Hero</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleSpotlight(b)}
                      title="Toggle Spotlight Selection"
                      className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                        b.featured
                          ? 'border-white/30 bg-white/12 text-white'
                          : 'border-white/10 bg-white/5 text-zinc-400 hover:text-white'
                      }`}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                    </button>

                    <button
                      onClick={() => setEditingBeat(b)}
                      className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5" /> Edit
                    </button>

                    <button
                      onClick={() => handleDeleteBeat(b)}
                      className="inline-flex items-center justify-center rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:text-rose-400 cursor-pointer"
                      aria-label="Delete beat"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : overview && activeTab === 'orders' ? (
          <OrdersTab
            orders={overview.orders}
            settings={overview.settings}
            onRefresh={loadOverview}
          />
        ) : overview && activeTab === 'promos' ? (
          <PromosTab
            promoCodes={overview.promoCodes || []}
            settings={overview.settings}
            onRefresh={async () => {
              await loadOverview();
              onStoreUpdated();
            }}
          />
        ) : overview && activeTab === 'leads' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#101014] p-4">
              <div>
                <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
                  <Mail className="h-4 w-4 text-[#B9FF38]" /> Free Demo Downloads &amp; Email Subscribers
                </h3>
                <p className="text-xs text-zinc-400">
                  Total downloads: {overview.stats.freeDownloadsTotal || 0} • Marketing opt-in subscribers:{' '}
                  {(overview.demoLeads || []).filter((l) => l.marketingOptIn).length}
                </p>
              </div>
              {(overview.demoLeads || []).length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const rows = [
                      'Artist,Email,Beat,Marketing Opt-In,Date',
                      ...(overview.demoLeads || []).map((l) =>
                        [l.artistName || '', l.email, l.beatTitle, l.marketingOptIn ? 'Yes' : 'No', l.createdAt]
                          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
                          .join(',')
                      ),
                    ].join('\n');
                    const blob = new Blob([rows], { type: 'text/csv;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'miray-subscribers.csv';
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#B9FF38]/35 bg-[#B9FF38]/12 px-3.5 py-2 text-xs font-bold text-[#B9FF38] hover:bg-[#B9FF38]/20 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> Export Subscribers CSV
                </button>
              )}
            </div>

            {!overview.demoLeads || overview.demoLeads.length === 0 ? (
              <div className="rounded-3xl border border-white/10 bg-[#101014] p-10 text-center text-xs text-zinc-400">
                No Free Tagged Demo downloads yet. Upload a tagged demo file inside any beat to enable Free Download.
              </div>
            ) : (
              <div className="space-y-2">
                {overview.demoLeads.map((lead) => (
                  <div
                    key={lead.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#101014] p-3.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-white">
                        {lead.artistName || 'Artist'} — <span className="text-zinc-300">{lead.email}</span>
                      </p>
                      <p className="font-mono-tech text-[11px] text-zinc-400">
                        Beat: {lead.beatTitle} • {new Date(lead.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                        lead.marketingOptIn
                          ? 'bg-[#B9FF38]/15 text-[#B9FF38]'
                          : 'bg-white/10 text-zinc-400'
                      }`}
                    >
                      {lead.marketingOptIn ? 'Subscribed' : 'Demo Only'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : overview && activeTab === 'bulk_meta' ? (
          <BulkMetadataTab
            beats={overview.beats}
            history={overview.metadataHistory || []}
            onUpdated={async () => {
              await loadOverview();
              onStoreUpdated();
            }}
          />
        ) : overview && activeTab === 'packs' ? (
          <BeatPacksTab
            packs={overview.packs || []}
            beats={overview.beats}
            onUpdated={async () => {
              await loadOverview();
              onStoreUpdated();
            }}
          />
        ) : overview && activeTab === 'analytics' && overview.analytics ? (
          <AnalyticsTab
            analytics={overview.analytics}
            beats={overview.beats}
            range={analyticsRange}
            onRangeChange={(nextRange) => {
              setAnalyticsRange(nextRange);
              loadOverview(nextRange);
            }}
          />
        ) : overview && activeTab === 'growth' ? (
          <GrowthTab />
        ) : overview && activeTab === 'users' ? (
          <div className="space-y-2.5">
            {!overview.users || overview.users.length === 0 ? (
              <div className="rounded-3xl border border-white/10 bg-[#101014] p-12 text-center">
                <Users className="mx-auto h-8 w-8 text-zinc-500" />
                <h3 className="font-display mt-3 text-base font-bold text-white">
                  No Registered Users Yet
                </h3>
                <p className="mt-1 text-xs text-zinc-400">
                  Artists who register on the store will appear here.
                </p>
              </div>
            ) : (
              overview.users.map((u) => (
                <div
                  key={u.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#101014] p-4"
                >
                  <div>
                    <h4 className="font-display text-sm font-bold text-white flex items-center gap-2">
                      <span>{u.artistName}</span>
                      {u.provider && (
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300 uppercase">
                          {u.provider}
                        </span>
                      )}
                      {u.emailVerified && (
                        <span className="rounded bg-[#B9FF38]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#B9FF38] uppercase">
                          Verified
                        </span>
                      )}
                    </h4>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {u.email}
                      {u.socialHandle ? ` • ${u.socialHandle}` : ''}
                    </p>
                  </div>
                  <span className="font-mono-tech text-[11px] text-zinc-500">
                    Joined {new Date(u.createdAt).toLocaleDateString()}
                  </span>
                </div>
              ))
            )}
          </div>
        ) : overview && activeTab === 'payments' ? (
          <ExchangePaymentsTab
            onStoreUpdated={async () => {
              await loadOverview();
              onStoreUpdated();
            }}
          />
        ) : overview && activeTab === 'settings' ? (
          <SettingsTab
            settings={overview.settings}
            licenses={overview.licenses}
            authConfig={overview.authConfig}
            paymentProviders={overview.paymentProviders}
            onSaved={async () => {
              await loadOverview();
              onStoreUpdated();
            }}
          />
        ) : null}
      </div>

      {/* Bulk Upload Modal */}
      {showBulkModal && overview && (
        <BulkUploadModal
          licenses={overview.licenses}
          defaultProducer={overview.settings.storeName}
          onClose={() => setShowBulkModal(false)}
          onCompleted={async () => {
            await loadOverview();
            onStoreUpdated();
          }}
        />
      )}

      {/* Create / Edit Beat Modal */}
      {(showCreateModal || editingBeat) && overview && (
        <BeatFormModal
          beat={editingBeat}
          licenses={overview.licenses}
          defaultProducer={overview.settings.storeName}
          onClose={() => {
            setShowCreateModal(false);
            setEditingBeat(null);
          }}
          onSaved={async () => {
            setShowCreateModal(false);
            setEditingBeat(null);
            await loadOverview();
            onStoreUpdated();
          }}
        />
      )}
    </div>
  );
};
