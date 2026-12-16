import React from 'react';
import { BarChart3, Heart, Play, ShoppingBag, Sliders, TrendingUp } from 'lucide-react';
import type { AdminAnalytics } from '../../types/store';
import { formatMoney } from '../../utils/cartDeals';

interface AnalyticsTabProps {
  analytics: AdminAnalytics;
}

export const AnalyticsTab: React.FC<AnalyticsTabProps> = ({ analytics }) => {
  const maxPlays = Math.max(1, ...analytics.topBeats.map((b) => b.plays));
  const cartRate =
    analytics.totalPlays > 0
      ? ((analytics.totalCartAdds / analytics.totalPlays) * 100).toFixed(1)
      : '0.0';

  return (
    <div className="space-y-6">
      {/* Engagement KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-2xl border border-white/10 bg-[#101013] p-4">
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <Play className="h-3.5 w-3.5" /> Total Plays
          </span>
          <p className="font-display mt-1.5 text-2xl font-bold text-white">
            {analytics.totalPlays.toLocaleString()}
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#101013] p-4">
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <Heart className="h-3.5 w-3.5 text-rose-400" /> Saved Likes
          </span>
          <p className="font-display mt-1.5 text-2xl font-bold text-white">
            {analytics.totalLikes.toLocaleString()}
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#101013] p-4">
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <ShoppingBag className="h-3.5 w-3.5" /> Add-to-Carts
          </span>
          <p className="font-display mt-1.5 text-2xl font-bold text-white">
            {analytics.totalCartAdds.toLocaleString()}
          </p>
          <span className="font-mono-tech text-[10px] text-zinc-500">{cartRate}% of plays</span>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#101013] p-4">
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-400" /> Paid Orders
          </span>
          <p className="font-display mt-1.5 text-2xl font-bold text-emerald-400">
            {analytics.paidOrdersCount}{' '}
            <span className="text-xs font-normal text-zinc-500">/ {analytics.totalOrders}</span>
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#101013] p-4 col-span-2 lg:col-span-1">
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <Sliders className="h-3.5 w-3.5" /> Custom Briefs
          </span>
          <p className="font-display mt-1.5 text-2xl font-bold text-white">
            {analytics.customInquiriesCount}
          </p>
        </div>
      </div>

      {/* Top Beats Breakdown */}
      <div className="rounded-2xl border border-white/10 bg-[#101013] overflow-hidden">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-zinc-300" />
            <h3 className="font-display text-base font-bold text-white">
              Beat Performance Ranking
            </h3>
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
                      src={beat.coverUrl}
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

                  {/* Visual play intensity bar */}
                  <div className="hidden md:block pr-3">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-white/80"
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
                    <span className="font-mono-tech text-xs font-bold text-emerald-400">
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
    </div>
  );
};
