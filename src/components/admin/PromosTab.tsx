import React, { useState } from 'react';
import { Check, Copy, Flame, Plus, Power, Save, Tag, Trash2 } from 'lucide-react';
import {
  createPromoCode,
  deletePromoCode,
  updatePromoCode,
  updateStoreSettings,
} from '../../api/client';
import type { BulkDealType, DealConfig, LicenseKey, PromoCode, StoreSettings } from '../../types/store';
import { formatMoney } from '../../utils/cartDeals';

type LeaseKey = Exclude<LicenseKey, 'exclusive'>;
const LEASE_KEYS: LeaseKey[] = ['mp3', 'wav', 'stems', 'unlimited'];

interface PromosTabProps {
  promoCodes: PromoCode[];
  settings: StoreSettings;
  onRefresh: () => void;
}

export const PromosTab: React.FC<PromosTabProps> = ({ promoCodes, settings, onRefresh }) => {
  // Bundle Deal State (off by default until admin enables)
  const initialDeal: DealConfig = {
    type: 'BUY2GET1',
    active: false,
    title: 'Buy 2 Get 1 Free',
    bannerTextEn: 'BUY 2 GET 1 FREE — Add 3 beats to your cart.',
    bannerTextRu: 'КУПИ 2 БИТА — ПОЛУЧИ 1 БЕСПЛАТНО — Добавь 3 бита в корзину.',
    showBanner: true,
    buyCount: 2,
    freeCount: 1,
    value: 0,
    repeatable: true,
    stackWithPromo: false,
    newBuyersOnly: false,
    startDate: null,
    endDate: null,
    minSubtotal: 0,
    allowedLicenses: [],
    ...(settings.dealConfig || {}),
  };
  const [deal, setDeal] = useState<DealConfig>(initialDeal);
  const [savingDeal, setSavingDeal] = useState(false);
  const [dealSaved, setDealSaved] = useState(false);

  // Promo Code Form State
  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState<'percent' | 'fixed'>('percent');
  const [value, setValue] = useState('20');
  const [minSubtotal, setMinSubtotal] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [startDate, setStartDate] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [promoAllowedLicenses, setPromoAllowedLicenses] = useState<LeaseKey[]>([]);
  const [promoActiveOnCreate, setPromoActiveOnCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const toggleLicenseInList = (list: LeaseKey[], key: LeaseKey): LeaseKey[] =>
    list.includes(key) ? list.filter((k) => k !== key) : [...list, key];

  const handleSaveDeal = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDeal(true);
    try {
      await updateStoreSettings({
        settings: {
          ...settings,
          bulkDeal: deal.active ? deal.type : 'NONE',
          dealConfig: deal,
        },
      });
      setDealSaved(true);
      setTimeout(() => setDealSaved(false), 2000);
      onRefresh();
    } finally {
      setSavingDeal(false);
    }
  };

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
        startDate: startDate || null,
        expiresAt: expiresAt || null,
        allowedLicenses: promoAllowedLicenses,
        active: promoActiveOnCreate,
      });
      setCode('');
      setValue('20');
      setMinSubtotal('');
      setMaxUses('');
      setStartDate('');
      setExpiresAt('');
      setPromoAllowedLicenses([]);
      setPromoActiveOnCreate(false);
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
    'w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-xs text-white outline-none focus:border-[var(--gold)]/45';

  return (
    <div className="space-y-6">
      {/* Bundle Deals Manager */}
      <form
        onSubmit={handleSaveDeal}
        className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
              <Flame className="h-4 w-4 text-[var(--gold)]" /> Automatic Bundle Deals (Cart Progress Bar)
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Disabled by default until enabled here. Anti-stacking ensures bundle deals and promo codes never stack abusively — the single best discount applies automatically.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-black/40 px-3.5 py-2 text-xs font-bold text-white cursor-pointer">
            <input
              type="checkbox"
              checked={deal.active}
              onChange={(e) => setDeal({ ...deal, active: e.target.checked })}
              className="accent-[var(--gold)]"
            />
            <span className={deal.active ? 'text-[var(--gold)]' : 'text-zinc-400'}>
              {deal.active ? 'Deal Active' : 'Deal Disabled'}
            </span>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Promotion Type</label>
            <select
              value={deal.type}
              onChange={(e) => setDeal({ ...deal, type: e.target.value as BulkDealType })}
              className={`${inputClass} cursor-pointer`}
            >
              <option value="BUY2GET1">Buy 2, Get 1 FREE</option>
              <option value="BUY3GET2">Buy 3, Get 2 FREE</option>
              <option value="BOGO">Buy 1, Get 1 FREE (BOGO)</option>
              <option value="CUSTOM_BUNDLE">Custom Buy X Get Y</option>
              <option value="PERCENT">Storewide % Discount</option>
              <option value="FIXED">Storewide $ Fixed Discount</option>
              <option value="NONE">None</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Promotion Name</label>
            <input
              value={deal.title || ''}
              onChange={(e) => setDeal({ ...deal, title: e.target.value })}
              placeholder="Buy 2 Get 1 Free"
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Start Date (opt.)</label>
            <input
              type="date"
              value={deal.startDate || ''}
              onChange={(e) => setDeal({ ...deal, startDate: e.target.value || null })}
              className={`${inputClass} font-mono-tech`}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">End Date / Countdown (opt.)</label>
            <input
              type="date"
              value={deal.endDate || ''}
              onChange={(e) => setDeal({ ...deal, endDate: e.target.value || null })}
              className={`${inputClass} font-mono-tech`}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {deal.type === 'CUSTOM_BUNDLE' && (
            <>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Required Beats (Buy)</label>
                <input
                  type="number"
                  min={1}
                  value={deal.buyCount ?? 2}
                  onChange={(e) => setDeal({ ...deal, buyCount: Math.max(1, Number(e.target.value) || 2) })}
                  className={`${inputClass} font-mono-tech`}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Free Beats</label>
                <input
                  type="number"
                  min={1}
                  value={deal.freeCount ?? 1}
                  onChange={(e) => setDeal({ ...deal, freeCount: Math.max(1, Number(e.target.value) || 1) })}
                  className={`${inputClass} font-mono-tech`}
                />
              </div>
            </>
          )}
          {(deal.type === 'PERCENT' || deal.type === 'FIXED') && (
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {deal.type === 'PERCENT' ? 'Percent Off (%)' : 'Fixed Off ($)'}
              </label>
              <input
                type="number"
                min={1}
                step="0.01"
                value={deal.value ?? 15}
                onChange={(e) => setDeal({ ...deal, value: Number(e.target.value) || 0 })}
                className={`${inputClass} font-mono-tech`}
              />
            </div>
          )}
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Min Subtotal ($)</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={deal.minSubtotal || ''}
              onChange={(e) => setDeal({ ...deal, minSubtotal: Number(e.target.value) || 0 })}
              placeholder="0 (No minimum)"
              className={`${inputClass} font-mono-tech`}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Top Banner Text (EN)</label>
            <input
              value={deal.bannerTextEn || ''}
              onChange={(e) => setDeal({ ...deal, bannerTextEn: e.target.value })}
              placeholder="BUY 2 GET 1 FREE — Add 3 beats to your cart."
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Top Banner Text (RU)</label>
            <input
              value={deal.bannerTextRu || ''}
              onChange={(e) => setDeal({ ...deal, bannerTextRu: e.target.value })}
              placeholder="КУПИ 2 БИТА — ПОЛУЧИ 1 БЕСПЛАТНО"
              className={inputClass}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-xs text-zinc-300">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={deal.showBanner !== false}
              onChange={(e) => setDeal({ ...deal, showBanner: e.target.checked })}
              className="accent-[var(--gold)]"
            />
            Show Top Promo Banner
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={deal.repeatable !== false}
              onChange={(e) => setDeal({ ...deal, repeatable: e.target.checked })}
              className="accent-[var(--gold)]"
            />
            Repeatable (e.g. 6 beats = 2 free)
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(deal.stackWithPromo)}
              onChange={(e) => setDeal({ ...deal, stackWithPromo: e.target.checked })}
              className="accent-[var(--gold)]"
            />
            Allow Stacking with Promo Codes
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(deal.newBuyersOnly)}
              onChange={(e) => setDeal({ ...deal, newBuyersOnly: e.target.checked })}
              className="accent-[var(--gold)]"
            />
            New Buyers Only
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-zinc-400">Eligible Licenses (empty = all):</span>
            {LEASE_KEYS.map((key) => {
              const checked = (deal.allowedLicenses || []).includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() =>
                    setDeal({
                      ...deal,
                      allowedLicenses: toggleLicenseInList(deal.allowedLicenses || [], key),
                    })
                  }
                  className={`rounded-lg border px-2.5 py-1 font-mono-tech text-[10px] font-bold uppercase cursor-pointer ${
                    checked
                      ? 'border-[var(--gold)]/40 bg-[var(--gold)]/15 text-[var(--gold)]'
                      : 'border-white/10 bg-black/30 text-zinc-400'
                  }`}
                >
                  {key}
                </button>
              );
            })}
          </div>

          <button
            type="submit"
            disabled={savingDeal}
            className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
          >
            {dealSaved ? (
              <>
                <Check className="h-3.5 w-3.5" /> Bundle Saved!
              </>
            ) : (
              <>
                <Save className="h-3.5 w-3.5" /> {savingDeal ? 'Saving...' : 'Save Bundle Deal'}
              </>
            )}
          </button>
        </div>
      </form>

      {/* Create Promo Form */}
      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-5 space-y-4"
      >
        <div>
          <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
            <Tag className="h-4 w-4 text-[var(--gold)]" /> Create Discount Promo Code
          </h3>
          <p className="mt-0.5 text-xs text-zinc-400">
            New promo codes default to <span className="text-zinc-200 font-semibold">Paused</span> unless you enable them explicitly.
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
            <label className="mb-1 block text-[11px] text-zinc-400">Start Date (opt.)</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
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

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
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
          <div className="flex flex-col justify-end">
            <label className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/10 bg-black/30 px-3 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={promoActiveOnCreate}
                onChange={(e) => setPromoActiveOnCreate(e.target.checked)}
                className="accent-[var(--gold)]"
              />
              Activate immediately
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-zinc-400">License restriction (empty = all):</span>
            {LEASE_KEYS.map((key) => {
              const checked = promoAllowedLicenses.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPromoAllowedLicenses((prev) => toggleLicenseInList(prev, key))}
                  className={`rounded-lg border px-2.5 py-1 font-mono-tech text-[10px] font-bold uppercase cursor-pointer ${
                    checked
                      ? 'border-[var(--gold)]/40 bg-[var(--gold)]/15 text-[var(--gold)]'
                      : 'border-white/10 bg-black/30 text-zinc-400'
                  }`}
                >
                  {key}
                </button>
              );
            })}
          </div>

          <button
            type="submit"
            disabled={creating || !code.trim()}
            className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold disabled:opacity-40 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            {creating ? 'Creating...' : 'Create Promo Code'}
          </button>
        </div>
      </form>

      {/* Active Promo List */}
      {promoCodes.length === 0 ? (
        <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-10 text-center">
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
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[var(--bg-surface)] p-4"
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
                          : 'bg-[var(--gold)]/15 text-[var(--gold)]'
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
                    {promo.startDate ? ` • Starts ${promo.startDate}` : ''}
                    {promo.expiresAt ? ` • Expires ${promo.expiresAt}` : ''}
                    {promo.allowedLicenses?.length
                      ? ` • Licenses: ${promo.allowedLicenses.join(', ').toUpperCase()}`
                      : ''}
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
                        <Check className="h-3.5 w-3.5 text-[var(--gold)]" /> Copied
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
