import React, { useState } from 'react';
import { Check, Copy, Plus, Power, Tag, Trash2 } from 'lucide-react';
import { createPromoCode, deletePromoCode, updatePromoCode } from '../../api/client';
import type { PromoCode } from '../../types/store';
import { formatMoney } from '../../utils/cartDeals';

interface PromosTabProps {
  promoCodes: PromoCode[];
  onRefresh: () => void;
}

export const PromosTab: React.FC<PromosTabProps> = ({ promoCodes, onRefresh }) => {
  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState<'percent' | 'fixed'>('percent');
  const [value, setValue] = useState('20');
  const [minSubtotal, setMinSubtotal] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      await createPromoCode({
        code: code.trim().toUpperCase(),
        discountType,
        value: Number(value),
        minSubtotal: minSubtotal ? Number(minSubtotal) : 0,
        maxUses: maxUses ? Number(maxUses) : null,
        expiresAt: expiresAt || null,
      });
      setCode('');
      setValue('20');
      setMinSubtotal('');
      setMaxUses('');
      setExpiresAt('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create promo code.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (promo: PromoCode) => {
    await updatePromoCode(promo.id, { active: !promo.active });
    onRefresh();
  };

  const handleDelete = async (promo: PromoCode) => {
    if (!window.confirm(`Delete promo code "${promo.code}"?`)) return;
    await deletePromoCode(promo.id);
    onRefresh();
  };

  const handleCopy = (promo: PromoCode) => {
    navigator.clipboard?.writeText(promo.code).catch(() => {});
    setCopiedId(promo.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-xs text-white outline-none focus:border-white/40';

  return (
    <div className="space-y-6">
      {/* Create Promo Form */}
      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-white/10 bg-[#101013] p-5 space-y-4"
      >
        <div>
          <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
            <Tag className="h-4 w-4" /> Create Discount Promo Code
          </h3>
          <p className="mt-0.5 text-xs text-zinc-400">
            Give artists personal codes in DM (e.g. <span className="font-mono-tech text-zinc-200">MIRAY20</span>) to close lease deals faster.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label className="mb-1 block text-[11px] text-zinc-400">Code *</label>
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
              placeholder="MIRAY20"
              className={`${inputClass} font-mono-tech uppercase`}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Type</label>
            <select
              value={discountType}
              onChange={(e) => setDiscountType(e.target.value as 'percent' | 'fixed')}
              className={`${inputClass} cursor-pointer`}
            >
              <option value="percent">% Percent</option>
              <option value="fixed">$ Fixed USD</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">
              {discountType === 'percent' ? 'Discount (%)' : 'Discount ($)'} *
            </label>
            <input
              required
              type="number"
              min={1}
              max={discountType === 'percent' ? 95 : 1000}
              step="0.01"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className={`${inputClass} font-mono-tech`}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Max Uses (opt.)</label>
            <input
              type="number"
              min={1}
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
              placeholder="Unlimited"
              className={`${inputClass} font-mono-tech`}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Expires (opt.)</label>
            <input
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className={`${inputClass} font-mono-tech`}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="w-48">
            <label className="mb-1 block text-[11px] text-zinc-400">Min Cart Subtotal ($)</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={minSubtotal}
              onChange={(e) => setMinSubtotal(e.target.value)}
              placeholder="0 (No minimum)"
              className={`${inputClass} font-mono-tech`}
            />
          </div>

          <button
            type="submit"
            disabled={creating || !code.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-zinc-950 hover:bg-zinc-200 disabled:opacity-40 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            {creating ? 'Creating...' : 'Create Promo Code'}
          </button>
        </div>
      </form>

      {/* Active Promo List */}
      {promoCodes.length === 0 ? (
        <div className="rounded-3xl border border-white/10 bg-[#101013] p-10 text-center">
          <Tag className="mx-auto h-7 w-7 text-zinc-500" />
          <h4 className="font-display mt-3 text-sm font-bold text-white">No Promo Codes Yet</h4>
          <p className="mt-1 text-xs text-zinc-400">
            Create your first code above to offer instant cart discounts to artists.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {promoCodes.map((promo) => {
            const isExpired =
              promo.expiresAt &&
              Date.now() > new Date(`${promo.expiresAt}T23:59:59.999Z`).getTime();
            const isLimitReached =
              promo.maxUses !== null && promo.usedCount >= promo.maxUses;

            return (
              <div
                key={promo.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#101013] p-4"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tech text-sm font-bold tracking-wider text-white">
                      {promo.code}
                    </span>
                    <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono-tech text-[11px] font-semibold text-zinc-200">
                      {promo.discountType === 'percent'
                        ? `${promo.value}% OFF`
                        : `${formatMoney(promo.value)} OFF`}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        !promo.active || isExpired || isLimitReached
                          ? 'bg-zinc-700/50 text-zinc-400'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {!promo.active
                        ? 'Paused'
                        : isExpired
                        ? 'Expired'
                        : isLimitReached
                        ? 'Limit Reached'
                        : 'Active'}
                    </span>
                  </div>

                  <p className="mt-1 font-mono-tech text-[11px] text-zinc-400">
                    Used: {promo.usedCount}
                    {promo.maxUses ? ` / ${promo.maxUses}` : ' (unlimited)'}
                    {promo.minSubtotal > 0 ? ` • Min ${formatMoney(promo.minSubtotal)}` : ''}
                    {promo.expiresAt ? ` • Expires ${promo.expiresAt}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(promo)}
                    className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
                  >
                    {copiedId === promo.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Copy
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggle(promo)}
                    className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
                  >
                    <Power className="h-3.5 w-3.5" />
                    {promo.active ? 'Pause' : 'Enable'}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDelete(promo)}
                    aria-label="Delete promo code"
                    className="rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
