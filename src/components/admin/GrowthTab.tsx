import React, { useCallback, useEffect, useState } from 'react';
import { Check, MessageSquare, Percent, Plus, RefreshCw, Tag, XCircle } from 'lucide-react';
import {
  createAdminPersonalDiscount,
  fetchAdminPersonalDiscounts,
  fetchAdminPriceOffers,
  respondAdminPriceOffer,
  revokeAdminPersonalDiscount,
  updateAdminOfferConfig,
} from '../../api/client';
import type { LicenseKey } from '../../types/store';

export const GrowthTab: React.FC = () => {
  const [discounts, setDiscounts] = useState<Array<Record<string, any>>>([]);
  const [offers, setOffers] = useState<Array<Record<string, any>>>([]);
  const [offerEnabledLicenses, setOfferEnabledLicenses] = useState<string[]>(['exclusive']);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);

  // Create personal discount form
  const [code, setCode] = useState('');
  const [targetEmail, setTargetEmail] = useState('');
  const [discountType, setDiscountType] = useState<'percent' | 'fixed'>('percent');
  const [value, setValue] = useState('20');
  const [maxUses] = useState('1');
  const [expiresAt, setExpiresAt] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [dRes, oRes] = await Promise.all([
        fetchAdminPersonalDiscounts(),
        fetchAdminPriceOffers(),
      ]);
      setDiscounts(dRes.discounts || []);
      setOffers(oRes.offers || []);
      setOfferEnabledLicenses(oRes.offerEnabledLicenses || ['exclusive']);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreateDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await createAdminPersonalDiscount({
        code,
        targetEmail,
        discountType,
        value: Number(value),
        maxUses: Number(maxUses) || 1,
        expiresAt: expiresAt || null,
        note,
      });
      setCode('');
      setTargetEmail('');
      setNote('');
      setMsg('Персональная скидка создана и привязана к email артиста.');
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Ошибка создания скидки.');
    }
  };

  const handleRevoke = async (id: string) => {
    if (!window.confirm('Отозвать эту персональную скидку?')) return;
    await revokeAdminPersonalDiscount(id);
    await load();
  };

  const toggleOfferLicense = async (lic: LicenseKey) => {
    const next = offerEnabledLicenses.includes(lic)
      ? offerEnabledLicenses.filter((x) => x !== lic)
      : [...offerEnabledLicenses, lic];
    setOfferEnabledLicenses(next);
    await updateAdminOfferConfig(next);
    setMsg('Настройки торга по лицензиям обновлены.');
  };

  const handleOfferDecision = async (id: string, decision: 'accept' | 'reject' | 'counter') => {
    let counterPrice: number | undefined;
    if (decision === 'counter') {
      const raw = window.prompt('Укажите встречную цену в USD (например, 350):', '');
      if (!raw) return;
      counterPrice = Number(raw);
      if (!Number.isFinite(counterPrice) || counterPrice < 5) return;
    }
    const ownerNote = window.prompt('Комментарий покупателю (необязательно):', '') || '';
    try {
      await respondAdminPriceOffer(id, { decision, counterPrice, ownerNote });
      setMsg('Ответ по предложению отправлен покупателю.');
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Ошибка обработки предложения.');
    }
  };

  if (loading) {
    return <div className="py-10 text-center text-xs text-zinc-400">Загрузка скидок и предложений...</div>;
  }

  return (
    <div className="space-y-6">
      {msg && (
        <div className="rounded-2xl border border-[var(--gold)]/35 bg-[var(--gold)]/10 px-4 py-3 text-xs text-[var(--focus-gold)]">
          {msg}
        </div>
      )}

      {/* 1. Personal Artist Discounts */}
      <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
            <Percent className="h-4 w-4 text-[var(--gold)]" />
            Персональные скидки артистам (привязаны к подтверждённому email)
          </h3>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-300 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Обновить
          </button>
        </div>

        <form onSubmit={handleCreateDiscount} className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <input
            required
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="Код (напр. VIP20)"
            className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white font-mono-tech uppercase"
          />
          <input
            required
            type="email"
            value={targetEmail}
            onChange={(e) => setTargetEmail(e.target.value)}
            placeholder="Email артиста"
            className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white"
          />
          <select
            value={discountType}
            onChange={(e) => setDiscountType(e.target.value as 'percent' | 'fixed')}
            className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white"
          >
            <option value="percent">Процент (%)</option>
            <option value="fixed">Фикс (USD)</option>
          </select>
          <input
            required
            type="number"
            min="1"
            step="0.01"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Размер"
            className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white font-mono-tech"
          />
          <input
            type="date"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
            className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white"
          />
          <button
            type="submit"
            className="btn-accent inline-flex items-center justify-center gap-1 rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" /> Выпустить
          </button>
        </form>

        {discounts.length === 0 ? (
          <p className="text-xs text-zinc-500">Персональных скидок пока нет.</p>
        ) : (
          <div className="space-y-2">
            {discounts.map((d) => (
              <div
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/8 bg-black/40 px-4 py-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Tag className="h-3.5 w-3.5 text-[var(--gold)]" />
                    <span className="font-mono-tech font-bold text-white">{d.code}</span>
                    <span className="text-[var(--gold)] font-bold">
                      {d.discountType === 'percent' ? `-${d.value}%` : `-${d.value} ${d.currency}`}
                    </span>
                    <span className="text-zinc-400">для {d.targetEmail}</span>
                    <span className="font-mono-tech text-[10px] text-zinc-500">
                      Использовано: {d.usedCount}/{d.maxUses}
                    </span>
                  </div>
                  {d.expiresAt && <p className="text-[10px] text-zinc-500">Действует до: {d.expiresAt}</p>}
                </div>

                {d.active && !d.revokedAt ? (
                  <button
                    type="button"
                    onClick={() => handleRevoke(d.id)}
                    className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-200 cursor-pointer"
                  >
                    Отозвать
                  </button>
                ) : (
                  <span className="text-[11px] text-zinc-500">Отозвана</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. Price Offers («Предложить свою цену») */}
      <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-[var(--gold)]" />
            Предложения цены («Предложить свою цену», {offers.length})
          </h3>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-zinc-400">Разрешить торг для:</span>
            {(['mp3', 'wav', 'stems', 'unlimited', 'exclusive'] as LicenseKey[]).map((lic) => {
              const active = offerEnabledLicenses.includes(lic);
              return (
                <button
                  key={lic}
                  type="button"
                  onClick={() => toggleOfferLicense(lic)}
                  className={`rounded-lg border px-2 py-0.5 uppercase font-mono-tech cursor-pointer ${
                    active
                      ? 'border-[var(--gold)] bg-[var(--gold)]/15 text-[var(--gold)]'
                      : 'border-white/10 bg-white/5 text-zinc-400'
                  }`}
                >
                  {lic}
                </button>
              );
            })}
          </div>
        </div>

        {offers.length === 0 ? (
          <p className="text-xs text-zinc-500">Входящих предложений цены пока нет.</p>
        ) : (
          <div className="space-y-2.5">
            {offers.map((o) => (
              <div
                key={o.id}
                className="rounded-2xl border border-white/8 bg-black/40 p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tech font-bold text-white">{o.offerCode}</span>
                    <span className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] font-bold text-zinc-200 uppercase">
                      {o.status}
                    </span>
                    <span className="font-bold text-white">{o.beatTitle}</span>
                    <span className="text-zinc-400">[{o.licenseName}]</span>
                  </div>
                  <p className="text-zinc-300">
                    Артист: <strong>{o.artistName}</strong> ({o.email}) · Предложено:{' '}
                    <strong className="font-mono-tech text-[var(--gold)]">
                      {((Number(o.offeredCents) || 0) / 100).toFixed(2)} {o.currency}
                    </strong>
                    {o.counterCents ? (
                      <> · Встречная: <strong className="font-mono-tech text-amber-300">{(o.counterCents / 100).toFixed(2)} {o.currency}</strong></>
                    ) : null}
                  </p>
                  {o.comment && <p className="text-zinc-400">Комментарий: {o.comment}</p>}
                </div>

                {o.status === 'pending' && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleOfferDecision(o.id, 'accept')}
                      className="btn-accent inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" /> Принять
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOfferDecision(o.id, 'counter')}
                      className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-1.5 text-xs font-bold text-amber-200 cursor-pointer"
                    >
                      Встречная цена
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOfferDecision(o.id, 'reject')}
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-200 cursor-pointer"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Отклонить
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
