import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Download,
  Heart,
  Play,
  ShoppingBag,
  Sliders,
  TrendingUp,
  Users,
} from 'lucide-react';
import { downloadAdminAnalyticsCsv, fetchAdminFunnelAnalytics } from '../../api/client';
import type { AdminAnalytics, AnalyticsRange, Beat } from '../../types/store';
import { formatDuration } from '../../utils/audioPeaks';
import { formatMoney } from '../../utils/cartDeals';

interface AnalyticsTabProps {
  analytics: AdminAnalytics;
  beats?: Beat[];
  range?: AnalyticsRange;
  onRangeChange?: (range: AnalyticsRange) => void;
}

export const AnalyticsTab: React.FC<AnalyticsTabProps> = ({
  analytics,
  beats = [],
  range = '30d',
  onRangeChange,
}) => {
  const [exporting, setExporting] = useState(false);
  const [filterBeatId, setFilterBeatId] = useState('');
  const [filterLicense, setFilterLicense] = useState('');
  const [funnelData, setFunnelData] = useState<Awaited<ReturnType<typeof fetchAdminFunnelAnalytics>> | null>(null);

  useEffect(() => {
    fetchAdminFunnelAnalytics({
      range,
      beatId: filterBeatId || undefined,
      licenseKey: filterLicense || undefined,
    })
      .then(setFunnelData)
      .catch(() => setFunnelData(null));
  }, [range, filterBeatId, filterLicense]);

  const maxPlays = Math.max(1, ...analytics.topBeats.map((b) => b.plays));
  const cartRate =
    analytics.totalPlays > 0
      ? ((analytics.totalCartAdds / analytics.totalPlays) * 100).toFixed(1)
      : '0.0';
  const conversionRate =
    analytics.totalCartAdds > 0
      ? ((analytics.paidOrdersCount / analytics.totalCartAdds) * 100).toFixed(1)
      : '0.0';

  const daily = analytics.dailySeries || [];
  const maxDailyPlays = Math.max(1, ...daily.map((d) => d.plays));
  const maxDailyRev = Math.max(1, ...daily.map((d) => d.revenue));

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      await downloadAdminAnalyticsCsv();
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Server-Verified Sales Funnel & Method Breakdown */}
      <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="font-display text-sm font-bold text-white">
              Воронка прослушиваний, заказов и подтверждённых продаж (серверные события)
            </h4>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              {funnelData?.playRule ||
                'Прослушивание засчитывается только после старта аудио (playing), 1 раз за сессию.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              value={filterBeatId}
              onChange={(e) => setFilterBeatId(e.target.value)}
              className="rounded-xl border border-white/10 bg-black/50 px-3 py-1.5 text-xs text-zinc-200"
            >
              <option value="">Все биты</option>
              {beats.slice(0, 200).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>
            <select
              value={filterLicense}
              onChange={(e) => setFilterLicense(e.target.value)}
              className="rounded-xl border border-white/10 bg-black/50 px-3 py-1.5 text-xs text-zinc-200"
            >
              <option value="">Все лицензии</option>
              <option value="mp3">MP3 Lease</option>
              <option value="wav">WAV Lease</option>
              <option value="stems">Trackout Stems</option>
              <option value="unlimited">Unlimited</option>
              <option value="exclusive">Exclusive</option>
            </select>
          </div>
        </div>

        {funnelData && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
              {[
                { label: 'Прослушивания', val: funnelData.funnel.plays },
                { label: 'В корзину', val: funnelData.funnel.cartAdds },
                { label: 'Оформлено заказов', val: funnelData.funnel.ordersCreated },
                { label: 'На проверке', val: funnelData.funnel.proofsSubmitted },
                { label: 'Подтв. продажи', val: funnelData.funnel.confirmedSales, accent: true },
                { label: 'Выдано лицензий', val: funnelData.funnel.licensesIssued, accent: true },
                { label: 'Готовые комплекты', val: funnelData.funnel.readyPackages },
                { label: 'Писем отправлено', val: funnelData.funnel.deliveryEmailsSent },
              ].map((s, idx) => (
                <div key={idx} className="rounded-xl border border-white/8 bg-black/40 p-2.5">
                  <p className="text-[10px] text-zinc-400">{s.label}</p>
                  <p className={`font-mono-tech mt-1 text-base font-extrabold ${s.accent ? 'text-[var(--gold)]' : 'text-white'}`}>
                    {s.val}
                  </p>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-black/30 px-3.5 py-2.5 text-[11px] text-zinc-300">
              <span>
                Конверсия ({funnelData.conversionFormula}, период <strong>{range}</strong>):{' '}
                <strong className="font-mono-tech text-[var(--gold)]">{funnelData.funnel.orderToPaidPct}%</strong>
              </span>
              <span className="font-mono-tech text-zinc-400">
                Stripe: {funnelData.byMethod.stripe?.confirmedSales || 0}/{funnelData.byMethod.stripe?.orders || 0} · PayPal:{' '}
                {funnelData.byMethod.paypal?.confirmedSales || 0}/{funnelData.byMethod.paypal?.orders || 0} · Manual:{' '}
                {funnelData.byMethod.manual?.confirmedSales || 0}/{funnelData.byMethod.manual?.orders || 0}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Header + CSV Export */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-lg font-bold text-white">Real-Time Store Analytics</h3>
          <p className="text-xs text-zinc-400">
            100% live metrics from real plays, cart events, free demo downloads, and confirmed orders.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onRangeChange && (
            <div className="inline-flex items-center rounded-xl border border-white/10 bg-[var(--bg-surface)] p-1">
              {(
                [
                  { id: 'today', label: 'Today' },
                  { id: '7d', label: '7d' },
                  { id: '30d', label: '30d' },
                  { id: '90d', label: '90d' },
                  { id: 'all', label: 'All' },
                ] as Array<{ id: AnalyticsRange; label: string }>
              ).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onRangeChange(r.id)}
                  className={`rounded-lg px-2.5 py-1 font-mono-tech text-[11px] font-bold transition-colors cursor-pointer ${
                    range === r.id
                      ? 'bg-[var(--gold)] text-[var(--bg)]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--gold)]/35 bg-[var(--gold)]/12 px-4 py-2 text-xs font-bold text-[var(--gold)] hover:bg-[var(--gold)]/20 disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? 'Exporting...' : 'Export CSV Report'}
          </button>
        </div>
      </div>

      {/* Engagement KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <div className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-4">
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <Play className="h-3.5 w-3.5 text-[var(--gold)]" /> Total Plays
          </span>
          <p className="font-display mt-1.5 text-2xl font-bold text-white">
            {analytics.totalPlays.toLocaleString()}
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-4">
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <Users className="h-3.5 w-3.5" /> Unique Listeners
          </span>
          <p className="font-display mt-1.5 text-2xl font-bold text-white">
            {(analytics.uniqueListenersTotal || 0).toLocaleString()}
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-4">
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <Heart className="h-3.5 w-3.5 text-rose-400" /> Saved Likes
          </span>
          <p className="font-display mt-1.5 text-2xl font-bold text-white">
            {analytics.totalLikes.toLocaleString()}
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-4">
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <ShoppingBag className="h-3.5 w-3.5" /> Add-to-Carts
          </span>
          <p className="font-display mt-1.5 text-2xl font-bold text-white">
            {analytics.totalCartAdds.toLocaleString()}
          </p>
          <span className="font-mono-tech text-[10px] text-zinc-500">{cartRate}% of plays</span>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-4">
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <TrendingUp className="h-3.5 w-3.5 text-[var(--gold)]" /> Paid Orders
          </span>
          <p className="font-display mt-1.5 text-2xl font-bold text-[var(--gold)]">
            {analytics.paidOrdersCount}{' '}
            <span className="text-xs font-normal text-zinc-500">/ {analytics.totalOrders}</span>
          </p>
          <span className="font-mono-tech text-[10px] text-zinc-500">{conversionRate}% cart conv.</span>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-4">
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <Sliders className="h-3.5 w-3.5" /> Free Demos / Custom
          </span>
          <p className="font-display mt-1.5 text-2xl font-bold text-white">
            {analytics.freeDownloadsTotal || 0}{' '}
            <span className="text-xs font-normal text-zinc-500">/ {analytics.customInquiriesCount}</span>
          </p>
        </div>
      </div>

      {/* Funnel & Revenue by License Breakdown */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-5">
          <h4 className="font-display text-sm font-bold text-white mb-3">Conversion Funnel (Real Data)</h4>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-white/10 bg-black/35 p-3">
              <span className="text-zinc-400">Visitors</span>
              <p className="font-mono-tech mt-1 text-lg font-bold text-white">
                {(analytics.visitorsTotal || 0).toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/35 p-3">
              <span className="text-zinc-400">Checkouts</span>
              <p className="font-mono-tech mt-1 text-lg font-bold text-white">
                {(analytics.checkoutStartsTotal || 0).toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/35 p-3">
              <span className="text-zinc-400">Paid Orders</span>
              <p className="font-mono-tech mt-1 text-lg font-bold text-[var(--gold)]">
                {analytics.paidOrdersCount}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/35 p-3">
              <span className="text-zinc-400">Promo Uses</span>
              <p className="font-mono-tech mt-1 text-lg font-bold text-white">
                {analytics.promoUsageTotal || 0}
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-5">
          <h4 className="font-display text-sm font-bold text-white mb-3">Revenue by License Tier</h4>
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 text-xs">
            {(['mp3', 'wav', 'stems', 'unlimited', 'exclusive'] as const).map((tier) => (
              <div key={tier} className="rounded-xl border border-white/10 bg-black/35 p-2.5 text-center">
                <span className="font-mono-tech text-[10px] uppercase text-zinc-400">{tier}</span>
                <p className="font-mono-tech mt-1 text-xs font-bold text-[var(--gold)]">
                  {formatMoney(analytics.revenueByLicense?.[tier] || 0)}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 14-Day Plays & Revenue Charts */}
      {daily.length > 0 && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-5">
            <div className="mb-4 flex items-center justify-between">
              <h4 className="font-display text-sm font-bold text-white">Plays (Last 14 Days)</h4>
              <span className="font-mono-tech text-[10px] text-zinc-500 uppercase">Daily Volume</span>
            </div>
            <div className="flex h-32 items-end gap-1.5">
              {daily.map((d) => {
                const pct = d.plays > 0 ? Math.max(8, Math.round((d.plays / maxDailyPlays) * 100)) : 4;
                return (
                  <div key={d.date} className="group flex flex-1 flex-col items-center gap-1">
                    <div
                      title={`${d.date}: ${d.plays} plays`}
                      className={`w-full rounded-t-md transition-all ${
                        d.plays > 0 ? 'bg-[var(--gold)]/85 group-hover:bg-[var(--gold)]' : 'bg-white/10'
                      }`}
                      style={{ height: `${pct}%` }}
                    />
                    <span className="font-mono-tech text-[9px] text-zinc-500">
                      {d.date.slice(8)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-5">
            <div className="mb-4 flex items-center justify-between">
              <h4 className="font-display text-sm font-bold text-white">Paid Revenue (Last 14 Days)</h4>
              <span className="font-mono-tech text-[10px] text-zinc-500 uppercase">USD</span>
            </div>
            <div className="flex h-32 items-end gap-1.5">
              {daily.map((d) => {
                const pct = d.revenue > 0 ? Math.max(10, Math.round((d.revenue / maxDailyRev) * 100)) : 4;
                return (
                  <div key={d.date} className="group flex flex-1 flex-col items-center gap-1">
                    <div
                      title={`${d.date}: ${formatMoney(d.revenue)} (${d.orders} orders)`}
                      className={`w-full rounded-t-md transition-all ${
                        d.revenue > 0 ? 'bg-emerald-400/85 group-hover:bg-emerald-400' : 'bg-white/10'
                      }`}
                      style={{ height: `${pct}%` }}
                    />
                    <span className="font-mono-tech text-[9px] text-zinc-500">
                      {d.date.slice(8)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Top Beats Breakdown */}
      <div className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] overflow-hidden">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-[var(--gold)]" />
            <h3 className="font-display text-base font-bold text-white">Beat Performance Ranking</h3>
          </div>
          <span className="font-mono-tech text-[11px] text-zinc-500">
            SORTED BY ENGAGEMENT &amp; ORDERS
          </span>
        </div>

        {analytics.topBeats.length === 0 ? (
          <div className="p-10 text-center text-xs text-zinc-400">
            Upload beats to start tracking plays, likes, cart adds, and sales.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {analytics.topBeats.map((beat, idx) => {
              const barWidth = Math.max(4, Math.round((beat.plays / maxPlays) * 100));
              return (
                <div
                  key={beat.id}
                  className="grid grid-cols-1 gap-3 px-5 py-3.5 md:grid-cols-[28px_1.5fr_1fr_80px_80px_80px_90px] md:items-center"
                >
                  <span className="hidden md:block font-mono-tech text-xs text-zinc-500">
                    #{idx + 1}
                  </span>

                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={beat.coverThumbUrl || beat.displayCoverUrl || beat.coverUrl}
                      alt={beat.title}
                      className="h-10 w-10 shrink-0 rounded-lg border border-white/10 object-cover"
                    />
                    <div className="min-w-0">
                      <p className="font-display truncate text-sm font-bold text-white">
                        {beat.title}
                      </p>
                      <p className="font-mono-tech text-[10px] text-zinc-500">
                        {beat.bpm} BPM • {beat.musicalKey} • {beat.genre}
                      </p>
                    </div>
                  </div>

                  <div className="hidden md:block pr-3">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-[var(--gold)]"
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between md:block md:text-center">
                    <span className="text-[11px] text-zinc-500 md:hidden">Plays</span>
                    <span className="font-mono-tech text-xs font-semibold text-white">
                      {beat.plays}
                    </span>
                    <span className="hidden md:block text-[10px] text-zinc-500">plays</span>
                  </div>

                  <div className="flex items-center justify-between md:block md:text-center">
                    <span className="text-[11px] text-zinc-500 md:hidden">Likes</span>
                    <span className="font-mono-tech text-xs font-semibold text-rose-300">
                      {beat.likesCount}
                    </span>
                    <span className="hidden md:block text-[10px] text-zinc-500">likes</span>
                  </div>

                  <div className="flex items-center justify-between md:block md:text-center">
                    <span className="text-[11px] text-zinc-500 md:hidden">Cart Adds</span>
                    <span className="font-mono-tech text-xs font-semibold text-zinc-200">
                      {beat.cartAddsCount}
                    </span>
                    <span className="hidden md:block text-[10px] text-zinc-500">carts</span>
                  </div>

                  <div className="flex items-center justify-between md:block md:text-right">
                    <span className="text-[11px] text-zinc-500 md:hidden">Revenue</span>
                    <span className="font-mono-tech text-xs font-bold text-[var(--gold)]">
                      {formatMoney(beat.revenue)}
                    </span>
                    <span className="hidden md:block text-[10px] text-zinc-500">
                      {beat.ordersCount} {beat.ordersCount === 1 ? 'order' : 'orders'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Listen Engagement, Search Insights, Genres & BPM Breakdown */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-4 space-y-3">
          <h4 className="font-display text-sm font-bold text-white">
            Playback Engagement &amp; Search Insights
          </h4>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-white/[0.08] bg-black/35 p-3">
              <p className="font-mono-tech text-[10px] text-zinc-400 uppercase">Avg Listen Time</p>
              <p className="font-mono-tech mt-1 text-lg font-bold text-white">
                {formatDuration(analytics.avgListenSeconds || 0)}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-black/35 p-3">
              <p className="font-mono-tech text-[10px] text-zinc-400 uppercase">Completion Rate</p>
              <p className="font-mono-tech mt-1 text-lg font-bold text-[var(--gold)]">
                {analytics.completionRate || 0}%
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <p className="font-mono-tech text-[10px] text-zinc-400 uppercase mb-1.5">
                Popular Searches
              </p>
              {(analytics.popularSearches || []).length === 0 ? (
                <p className="text-xs text-zinc-500">No search data yet.</p>
              ) : (
                <div className="space-y-1">
                  {(analytics.popularSearches || []).slice(0, 6).map((s) => (
                    <div key={s.term} className="flex justify-between text-xs">
                      <span className="truncate text-zinc-200">{s.term}</span>
                      <span className="font-mono-tech text-zinc-400">{s.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <p className="font-mono-tech text-[10px] text-amber-300 uppercase mb-1.5">
                Zero-Result Searches
              </p>
              {(analytics.zeroResultSearches || []).length === 0 ? (
                <p className="text-xs text-zinc-500">None recorded.</p>
              ) : (
                <div className="space-y-1">
                  {(analytics.zeroResultSearches || []).slice(0, 6).map((s) => (
                    <div key={s.term} className="flex justify-between text-xs">
                      <span className="truncate text-amber-200">{s.term}</span>
                      <span className="font-mono-tech text-zinc-400">{s.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-4 space-y-3">
          <h4 className="font-display text-sm font-bold text-white">
            Catalog Breakdown by Genre &amp; BPM
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <p className="font-mono-tech text-[10px] text-zinc-400 uppercase mb-1.5">
                Popular Genres
              </p>
              <div className="space-y-1.5">
                {(analytics.popularGenres || []).slice(0, 6).map((g) => (
                  <div key={g.genre} className="flex items-center justify-between text-xs">
                    <span className="text-zinc-200 font-medium">{g.genre}</span>
                    <span className="font-mono-tech text-[11px] text-zinc-400">
                      {g.count} beats • {g.plays} plays
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <p className="font-mono-tech text-[10px] text-zinc-400 uppercase mb-1.5">
                Top BPMs
              </p>
              <div className="space-y-1.5">
                {(analytics.popularBpms || []).slice(0, 6).map((b) => (
                  <div key={b.bpm} className="flex items-center justify-between text-xs">
                    <span className="font-mono-tech text-[var(--gold)] font-semibold">
                      {b.bpm} BPM
                    </span>
                    <span className="font-mono-tech text-[11px] text-zinc-400">
                      {b.count} beats • {b.plays} plays
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
