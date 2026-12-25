import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  ChevronDown,
  CreditCard,
  Download,
  Edit3,
  Layers,
  ListFilter,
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
  fetchAdminCatalogReadiness,
  fetchAdminOverview,
  getAdminToken,
  getUserToken,
  setFeaturedBeatApi,
  updateBeat,
  type AdminBeatReadinessReport,
} from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import type { AdminOverviewData, AnalyticsRange, Beat, LicenseKey } from '../../types/store';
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

import './studio.css';

interface AdminPanelProps {
  onStoreUpdated: () => void;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({ onStoreUpdated }) => {
  const { user, logout: logoutProfile } = useAuth();
  const { lang } = useLanguage();
  const ru = lang === 'ru';
  const [sectionMenuOpen, setSectionMenuOpen] = useState(false);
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
  const [beatsFilesFilter, setBeatsFilesFilter] = useState<string>('all');
  const [readinessByBeatId, setReadinessByBeatId] = useState<Record<string, AdminBeatReadinessReport>>({});
  const [catalogReadinessMeta, setCatalogReadinessMeta] = useState<{
    publishedBeats: number;
    unsellableCount: number;
    storageMode: 'supabase' | 'local';
    checkedAt: string;
    tierSummary: Record<
      LicenseKey,
      { readyCount: number; manualExtraCount?: number; unavailableCount: number; tempErrorCount: number }
    >;
    reasonSummary: Record<string, number>;
  } | null>(null);
  const [missingFilesCount, setMissingFilesCount] = useState(0);
  const [loadingReadiness, setLoadingReadiness] = useState(false);

  const loadCatalogReadiness = useCallback(async (fresh = false) => {
    if (!getAdminToken() && !(user?.isOwner === true && getUserToken())) return;
    setLoadingReadiness(true);
    try {
      const report = await fetchAdminCatalogReadiness('all', fresh);
      const map: Record<string, AdminBeatReadinessReport> = {};
      for (const item of report.items || []) {
        map[item.beatId] = item;
      }
      setReadinessByBeatId(map);
      setMissingFilesCount(report.missingFilesCount || 0);
      if (report.tierSummary && report.reasonSummary) {
        setCatalogReadinessMeta({
          publishedBeats: report.publishedBeats || 0,
          unsellableCount: report.unsellableCount || 0,
          storageMode: report.storageMode || 'local',
          checkedAt: report.checkedAt || '',
          tierSummary: report.tierSummary,
          reasonSummary: report.reasonSummary,
        });
      }
    } catch {
      // ignore transient readiness check error
    } finally {
      setLoadingReadiness(false);
    }
  }, [user?.isOwner]);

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
      loadCatalogReadiness(false);
    } else {
      setProfileOwnerVerified(false);
      setOverview(null);
    }
  }, [token, user?.isOwner, loadOverview, loadCatalogReadiness]);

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
      <div className="studio studio-lock">
        <div className="studio-gate">
          <div className="studio-marker"><Lock size={15} />{ru ? 'Доступ владельца' : 'Owner access'}</div>
          <h1>MIRAY Studio</h1>
          <p>{ru ? 'Введите пароль администратора для управления магазином.' : 'Enter your admin password to manage the store.'}</p>

          {loginError && (
            <div role="alert" className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {loginError}
            </div>
          )}

          <form onSubmit={handleLogin} className="mt-5 space-y-4">
            <div>
              <label htmlFor="studio-password" className="mb-1.5 block text-xs font-medium text-zinc-300">
                {ru ? 'Пароль администратора' : 'Admin Password'}
              </label>
              <input
                id="studio-password"
                autoComplete="current-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={ru ? 'Введите пароль' : 'Enter admin password'}
                className="w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[var(--gold)]/45"
              />
            </div>

            <button
              type="submit"
              className="btn-accent w-full rounded-xl py-3 text-sm font-bold cursor-pointer"
            >
              {ru ? 'Войти в студию' : 'Unlock Producer Studio'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const tabs = [
    { id: 'beats', label: ru ? 'Биты и обложки' : 'Beats & Covers', count: overview?.beats.length, Icon: Music },
    { id: 'bulk_meta', label: ru ? 'Метаданные и теги' : 'Bulk Metadata & Tags', Icon: Sparkles },
    { id: 'packs', label: ru ? 'Наборы битов' : 'Beat Packs', count: overview?.packs?.length, Icon: Layers },
    { id: 'orders', label: ru ? 'Заказы и финансы' : 'Orders & Finance', count: overview?.orders.length, Icon: ShoppingBag },
    { id: 'payments', label: ru ? 'Оплата' : 'Payments', Icon: CreditCard },
    { id: 'growth', label: ru ? 'Скидки и торг' : 'Discounts & Offers', Icon: Tag },
    { id: 'promos', label: ru ? 'Акции и промокоды' : 'Promotions & Codes', count: overview?.promoCodes?.length, Icon: Tag },
    { id: 'leads', label: ru ? 'Загрузки и подписки' : 'Free Downloads & Subs', count: overview?.demoLeadsCount, Icon: Download },
    { id: 'analytics', label: ru ? 'Аналитика продаж' : 'Sales Analytics', Icon: BarChart3 },
    { id: 'users', label: ru ? 'Пользователи' : 'Users', count: overview?.users?.length, Icon: Users },
    { id: 'settings', label: ru ? 'Настройки магазина' : 'Store Settings', Icon: Settings },
  ] as const;
  const sectionName = tabs.find(tab => tab.id === activeTab)?.label;
  const featuredBeatId = overview?.settings.featuredBeatId || '';

  return (
    <div className="studio studio-workspace">
      <div className="studio-head">
        <div>
          <span className="studio-marker">{ru ? 'Панель продюсера' : 'Producer workspace'}</span>
          <h1>MIRAY Studio Admin</h1>
        </div>
        <div className="studio-actions">
          {hasDemoBeats && (
            <button
              type="button"
              onClick={handleClearDemoBeats}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2.5 text-xs font-medium text-zinc-300 hover:bg-rose-500/15 hover:border-rose-500/40 hover:text-rose-200 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" /> {ru ? 'Удалить демобиты' : 'Clear Demo Beats'}
            </button>
          )}
          <button
            onClick={() => setShowBulkModal(true)}
            className="btn-accent inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold cursor-pointer"
          >
            <Layers className="h-4 w-4" /> {ru ? 'Загрузить несколько' : 'Bulk Upload'}
          </button>
          <button
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
          >
            <Plus className="h-4 w-4" /> {ru ? 'Загрузить бит' : 'Upload Single'}
          </button>
          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2.5 text-xs font-medium text-zinc-300 hover:text-white cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" /> {ru ? 'Выйти' : 'Lock'}
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      {overview && (
        <div className="studio-readouts">
          <div className="studio-kpi">
            <span className="text-xs text-zinc-400">{ru ? 'Активные биты' : 'Active Beats'}</span>
            <p className="font-display mt-1 text-2xl font-bold text-white">
              {overview.stats.activeBeats}{' '}
              <span className="text-xs font-normal text-zinc-500">/ {overview.stats.totalBeats}</span>
            </p>
          </div>
          <div className="studio-kpi">
            <span className="text-xs text-zinc-400">{ru ? 'Прослушивания' : 'Total Plays'}</span>
            <p className="font-display mt-1 text-2xl font-bold text-white">
              {overview.stats.totalPlays.toLocaleString()}
            </p>
          </div>
          <div className="studio-kpi">
            <span className="text-xs text-zinc-400">{ru ? 'Слушатели' : 'Unique Listeners'}</span>
            <p className="font-display mt-1 text-2xl font-bold text-white">
              {(overview.stats.uniqueListenersTotal || 0).toLocaleString()}
            </p>
          </div>
          <div className="studio-kpi">
            <span className="text-xs text-zinc-400">{ru ? 'Новые заказы' : 'New Orders / Offers'}</span>
            <p className="font-display mt-1 text-2xl font-bold text-white">
              {overview.stats.newOrdersCount}{' '}
              <span className="text-xs font-normal text-zinc-500">
                ({overview.stats.exclusiveOffersCount} {ru ? 'экскл.' : 'excl.'})
              </span>
            </p>
          </div>
          <div className="studio-kpi">
            <span className="text-xs text-zinc-400">{ru ? 'Выручка' : 'Paid Revenue'}</span>
            <p className="font-display mt-1 text-2xl font-bold text-[var(--gold)]">
              {formatMoney(overview.stats.totalRevenue)}
            </p>
          </div>
        </div>
      )}

      <div className="studio-layout">
        <nav className="studio-nav" aria-label={ru ? 'Разделы студии' : 'Studio sections'}>
          <button type="button" className="studio-menu" aria-controls="studio-links"
            aria-expanded={sectionMenuOpen} onClick={() => setSectionMenuOpen(v => !v)}>
            <ListFilter size={17} /> {sectionName} <ChevronDown size={16} />
          </button>
          <div id="studio-links" className="studio-links" data-open={sectionMenuOpen}>
            {tabs.map(({ id, Icon, label, ...tab }) => (
              <button key={id} type="button" aria-current={activeTab === id ? 'page' : undefined}
                onClick={event => {
                  const layout = event.currentTarget.closest('.studio-layout');
                  if (layout && layout.getBoundingClientRect().top < 0) {
                    layout.scrollIntoView({ block: 'start', behavior: 'instant' });
                  }
                  setActiveTab(id);
                  setSectionMenuOpen(false);
                }}>
                <Icon size={16} /> {label}{' '}
                {'count' in tab && <span>({tab.count ?? 0})</span>}
              </button>
            ))}
          </div>
        </nav>

        <div className="studio-content" data-section={activeTab} aria-busy={loading}>
        {loading && !overview ? (
          <div className="py-12 text-center text-sm text-zinc-400">{ru ? 'Загрузка студии…' : 'Loading studio data...'}</div>
        ) : overview && activeTab === 'beats' ? (
          <div className="space-y-2.5">
            {overview.beats.length > 0 && (
              <div className="studio-select flex-wrap gap-2">
                <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={
                      overview.beats.length > 0 &&
                      selectedBeatIds.length === overview.beats.length
                    }
                    onChange={toggleSelectAllBeats}
                    className="accent-[var(--gold)]"
                  />
                  <span>
                    {selectedBeatIds.length > 0
                      ? ru ? `Выбрано ${selectedBeatIds.length} из ${overview.beats.length}` : `${selectedBeatIds.length} of ${overview.beats.length} selected`
                      : `${ru ? 'Выбрать все' : 'Select all'} (${overview.beats.length})`}
                  </span>
                </label>

                <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                  <button
                    type="button"
                    aria-pressed={beatsFilesFilter === 'all'}
                    onClick={() => setBeatsFilesFilter('all')}
                    className={`rounded-xl border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                      beatsFilesFilter === 'all'
                        ? 'border-[var(--gold)]/50 bg-[var(--gold)]/15 text-[var(--gold)]'
                        : 'border-white/10 bg-white/5 text-zinc-300'
                    }`}
                  >
                    {ru ? `Все (${overview.beats.length})` : `All (${overview.beats.length})`}
                  </button>
                  <button
                    type="button"
                    data-testid="admin-filter-unsellable"
                    aria-pressed={beatsFilesFilter === 'unsellable'}
                    onClick={() => setBeatsFilesFilter(beatsFilesFilter === 'unsellable' ? 'all' : 'unsellable')}
                    className={`rounded-xl border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                      beatsFilesFilter === 'unsellable'
                        ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                        : (catalogReadinessMeta?.unsellableCount || 0) > 0
                        ? 'border-rose-500/35 bg-rose-500/10 text-rose-200 hover:text-rose-100'
                        : 'border-white/10 bg-white/5 text-zinc-400'
                    }`}
                  >
                    {ru
                      ? `Нельзя продать (${catalogReadinessMeta?.unsellableCount || 0})`
                      : `Unsellable (${catalogReadinessMeta?.unsellableCount || 0})`}
                  </button>
                  <button
                    type="button"
                    data-testid="admin-filter-missing-files"
                    aria-pressed={beatsFilesFilter === 'missing'}
                    onClick={() => setBeatsFilesFilter('missing')}
                    className={`rounded-xl border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                      beatsFilesFilter === 'missing'
                        ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-200/80 hover:text-amber-100'
                    }`}
                  >
                    {ru ? `Нет файлов (${missingFilesCount})` : `Missing files (${missingFilesCount})`}
                  </button>
                  <button
                    type="button"
                    disabled={loadingReadiness}
                    onClick={() => loadCatalogReadiness(true)}
                    className="rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-zinc-300 hover:text-white cursor-pointer disabled:opacity-50"
                  >
                    {loadingReadiness ? (ru ? 'Проверка…' : 'Checking…') : ru ? 'Проверить файлы' : 'Re-check files'}
                  </button>
                </div>

                {selectedBeatIds.length > 0 && (
                  <button
                    type="button"
                    disabled={bulkDeleting}
                    onClick={handleBulkDeleteBeats}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {bulkDeleting ? (ru ? 'Удаление…' : 'Deleting...') : `${ru ? 'Удалить выбранные' : 'Delete Selected'} (${selectedBeatIds.length})`}
                  </button>
                )}
              </div>
            )}

            {catalogReadinessMeta && (
              <div
                data-testid="admin-readiness-summary"
                className="rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-mono-tech text-[11px] font-bold uppercase tracking-wider text-[var(--gold)]">
                      {ru ? 'Диагностика готовности файлов и тарифов' : 'Catalog File & Tier Readiness'}
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      {ru
                        ? `Опубликовано битов: ${catalogReadinessMeta.publishedBeats} · Хранилище: ${catalogReadinessMeta.storageMode === 'supabase' ? 'Supabase Private' : 'Локальный диск'}`
                        : `Published beats: ${catalogReadinessMeta.publishedBeats} · Storage: ${catalogReadinessMeta.storageMode === 'supabase' ? 'Supabase Private' : 'Local disk'}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loadingReadiness}
                    onClick={() => loadCatalogReadiness(true)}
                    className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:text-white cursor-pointer disabled:opacity-50"
                  >
                    {loadingReadiness ? (ru ? 'Проверка…' : 'Checking…') : ru ? 'Перепроверить сейчас' : 'Re-check now'}
                  </button>
                </div>

                {/* Tier availability summary across published catalog */}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {(['mp3', 'wav', 'stems', 'unlimited', 'exclusive'] as const).map((tierKey) => {
                    const stat = catalogReadinessMeta.tierSummary[tierKey] || { readyCount: 0, unavailableCount: 0, tempErrorCount: 0 };
                    const tierLabel =
                      tierKey === 'mp3'
                        ? 'MP3 Lease'
                        : tierKey === 'wav'
                        ? 'WAV Lease'
                        : tierKey === 'stems'
                        ? 'Trackout Stems'
                        : tierKey === 'unlimited'
                        ? 'Unlimited'
                        : 'Exclusive';
                    return (
                      <div
                        key={tierKey}
                        data-testid={`admin-tier-stat-${tierKey}`}
                        className="rounded-xl border border-white/10 bg-black/30 px-3 py-2"
                      >
                        <p className="font-mono-tech text-[10px] uppercase text-zinc-400">{tierLabel}</p>
                        <p className="mt-0.5 font-mono-tech text-sm font-bold text-white">
                          <span className={stat.readyCount > 0 ? 'text-emerald-300' : 'text-amber-300'}>
                            {stat.readyCount}
                          </span>
                          <span className="text-zinc-500"> / {catalogReadinessMeta.publishedBeats}</span>
                        </p>
                        {(stat.manualExtraCount || 0) > 0 && (
                          <p className="text-[10px] text-[var(--gold)]">
                            {ru ? `ручная отправка: ${stat.manualExtraCount}` : `manual email: ${stat.manualExtraCount}`}
                          </p>
                        )}
                        {stat.tempErrorCount > 0 && (
                          <p className="text-[10px] text-rose-300">
                            {ru ? `Сбой проверки: ${stat.tempErrorCount}` : `Check error: ${stat.tempErrorCount}`}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Reason breakdown filter pills */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-zinc-500 mr-1">{ru ? 'Причины:' : 'Reasons:'}</span>
                  {(
                    [
                      ['missing_link', ru ? 'Нет привязки' : 'Unlinked'],
                      ['missing_object', ru ? 'Нет объекта' : 'Missing object'],
                      ['access_denied', ru ? 'Отказ доступа' : 'Access denied'],
                      ['temporary_error', ru ? 'Временная ошибка' : 'Temp error'],
                      ['missing_version', ru ? 'Нет версии' : 'Missing version'],
                      ['unsupported_external', ru ? 'Внешний URL' : 'External URL'],
                    ] as const
                  ).map(([code, label]) => {
                    const count = catalogReadinessMeta.reasonSummary[code] || 0;
                    const active = beatsFilesFilter === code;
                    return (
                      <button
                        key={code}
                        type="button"
                        data-testid={`admin-reason-filter-${code}`}
                        onClick={() => setBeatsFilesFilter(active ? 'all' : code)}
                        className={`rounded-lg border px-2 py-1 font-mono-tech text-[10px] cursor-pointer ${
                          active
                            ? 'border-[var(--gold)]/60 bg-[var(--gold)]/15 text-[var(--gold)]'
                            : count > 0
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-200 hover:border-amber-400/50'
                            : 'border-white/10 bg-white/[0.03] text-zinc-500'
                        }`}
                      >
                        {label}: {count}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {overview.beats
              .filter((b) => {
                if (beatsFilesFilter === 'all') return true;
                const rep = readinessByBeatId[b.id];
                if (!rep) return beatsFilesFilter === 'missing';
                if (beatsFilesFilter === 'missing') return rep.hasMissingFiles;
                if (beatsFilesFilter === 'unsellable') return Boolean(rep.unsellableCore);
                return Array.isArray(rep.problemReasons) && rep.problemReasons.includes(beatsFilesFilter);
              })
              .map((b) => {
              const isHeroFeatured = featuredBeatId === b.id;
              const rep = readinessByBeatId[b.id];
              const fileIssueLabel = (st: string) =>
                st === 'missing_object'
                  ? ru ? 'нет объекта' : 'missing object'
                  : st === 'access_denied'
                  ? ru ? 'отказ доступа' : 'access denied'
                  : st === 'temporary_error' || st === 'access_error'
                  ? ru ? 'временная ошибка' : 'temp error'
                  : st === 'missing_version'
                  ? ru ? 'нет версии' : 'missing version'
                  : st === 'unsupported_external'
                  ? ru ? 'внешний URL' : 'unsupported URL'
                  : ru ? 'нет привязки' : 'unlinked';
              return (
                <div
                  key={b.id}
                  className={`studio-beat border transition-colors ${
                    isHeroFeatured
                      ? 'border-[var(--gold)]/40 bg-[var(--gold)]/[0.04]'
                      : selectedBeatIds.includes(b.id)
                      ? 'border-white/30 bg-white/[0.06]'
                      : 'border-white/[0.08] bg-[var(--bg-surface)]'
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={selectedBeatIds.includes(b.id)}
                      onChange={() => toggleSelectBeat(b.id)}
                      aria-label={`${ru ? 'Выбрать' : 'Select'} ${b.title}`}
                      className="h-4 w-4 shrink-0 accent-[var(--gold)] cursor-pointer"
                    />
                    <img
                      src={b.coverThumbUrl || b.displayCoverUrl || b.coverUrl}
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
                              ? 'bg-[var(--gold)]/15 text-[var(--gold)]'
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
                          <span className="rounded bg-[var(--gold)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--bg)] uppercase">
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
                        {b.plays.toLocaleString()} {ru ? 'просл.' : 'plays'}
                      </p>
                      {rep && (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {(['mp3', 'wav', 'stems', 'midi'] as const).map((k) => {
                            const f = rep.files[k];
                            return (
                              <span
                                key={k}
                                title={f.reason || (f.ok ? 'OK' : fileIssueLabel(f.status))}
                                className={`rounded px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold ${
                                  f.ok
                                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                    : f.status === 'access_error'
                                    ? 'bg-rose-500/15 text-rose-200 border border-rose-500/35'
                                    : 'bg-amber-500/10 text-amber-200/90 border border-amber-500/25'
                                }`}
                              >
                                {k.toUpperCase()}
                                {!f.ok ? `: ${fileIssueLabel(f.status)}` : ' ✓'}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="studio-beat-actions">
                    <span className="font-mono-tech text-xs text-zinc-300 mr-1">
                      {ru ? 'от' : 'from'} {formatMoney(b.prices.mp3)}
                    </span>

                    <button
                      type="button"
                      aria-pressed={isHeroFeatured}
                      onClick={() => handleSetHeroFeatured(b.id)}
                      title={ru ? 'Сделать главным битом' : 'Pin as Hero Featured Beat'}
                      className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                        isHeroFeatured
                          ? 'border-[var(--gold)]/40 bg-[var(--gold)]/15 text-[var(--gold)]'
                          : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      <Star className={`h-3.5 w-3.5 ${isHeroFeatured ? 'fill-[var(--gold)]' : ''}`} />
                      <span className="hidden sm:inline">Hero</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleSpotlight(b)}
                      aria-pressed={b.featured}
                      title={ru ? 'Показать в подборке' : 'Toggle Spotlight Selection'}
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
                      <Edit3 className="h-3.5 w-3.5" /> {ru ? 'Изменить' : 'Edit'}
                    </button>

                    <button
                      onClick={() => handleDeleteBeat(b)}
                      className="inline-flex items-center justify-center rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:text-rose-400 cursor-pointer"
                      aria-label={ru ? 'Удалить бит' : 'Delete beat'}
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
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-4">
              <div>
                <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
                  <Mail className="h-4 w-4 text-[var(--gold)]" /> Free Demo Downloads &amp; Email Subscribers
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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--gold)]/35 bg-[var(--gold)]/12 px-3.5 py-2 text-xs font-bold text-[var(--gold)] hover:bg-[var(--gold)]/20 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> Export Subscribers CSV
                </button>
              )}
            </div>

            {!overview.demoLeads || overview.demoLeads.length === 0 ? (
              <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-10 text-center text-xs text-zinc-400">
                No Free Tagged Demo downloads yet. Upload a tagged demo file inside any beat to enable Free Download.
              </div>
            ) : (
              <div className="space-y-2">
                {overview.demoLeads.map((lead) => (
                  <div
                    key={lead.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-3.5 text-xs"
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
                          ? 'bg-[var(--gold)]/15 text-[var(--gold)]'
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
              <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-12 text-center">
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
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-4"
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
                        <span className="rounded bg-[var(--gold)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--gold)] uppercase">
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
      </div>

      {/* Bulk Upload Modal */}
      {showBulkModal && overview && (
        <BulkUploadModal
          licenses={overview.licenses}
          defaultProducer={overview.settings.storeName}
          onClose={() => setShowBulkModal(false)}
          onCompleted={async () => {
            await loadOverview();
            await loadCatalogReadiness(true);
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
            await loadCatalogReadiness(true);
            onStoreUpdated();
          }}
        />
      )}
    </div>
  );
};
