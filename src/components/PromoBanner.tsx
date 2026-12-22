import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Sparkles, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { DealConfig } from '../types/store';
import { isDealActiveNow } from '../utils/cartDeals';

interface PromoBannerProps {
  dealConfig?: DealConfig;
}

const DISMISS_STORAGE_KEY = 'miray_promo_banner_dismissed_v1';

function formatCountdown(endDate: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return null;
  const endMs = new Date(`${endDate}T23:59:59.999Z`).getTime();
  const diff = endMs - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) return null;
  const days = Math.floor(diff / 86400_000);
  const hours = Math.floor((diff % 86400_000) / 3600_000);
  const mins = Math.floor((diff % 3600_000) / 60_000);
  if (days > 0) return `${days}d ${hours}h`;
  return `${hours}h ${mins}m`;
}

export const PromoBanner: React.FC<PromoBannerProps> = ({ dealConfig }) => {
  const { lang, t } = useLanguage();
  const [nowTick, setNowTick] = useState(0);

  const isActive = Boolean(dealConfig && dealConfig.showBanner !== false && isDealActiveNow(dealConfig));

  const signature = useMemo(() => {
    if (!dealConfig) return '';
    return `${dealConfig.type}|${dealConfig.bannerTextEn || ''}|${dealConfig.endDate || ''}`;
  }, [dealConfig]);

  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return Boolean(signature && localStorage.getItem(DISMISS_STORAGE_KEY) === signature);
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      setDismissed(Boolean(signature && localStorage.getItem(DISMISS_STORAGE_KEY) === signature));
    } catch {
      setDismissed(false);
    }
  }, [signature]);

  useEffect(() => {
    if (!isActive || !dealConfig?.endDate) return;
    const id = window.setInterval(() => setNowTick((n) => n + 1), 60_000);
    return () => window.clearInterval(id);
  }, [isActive, dealConfig?.endDate]);

  if (!isActive || !dealConfig || dismissed) return null;

  void nowTick;
  const countdown = dealConfig.endDate ? formatCountdown(dealConfig.endDate) : null;

  const defaultText =
    lang === 'ru'
      ? dealConfig.type === 'BUY3GET2'
        ? 'КУПИ 3 БИТА — ПОЛУЧИ 2 БЕСПЛАТНО — Добавь 5 битов в корзину.'
        : 'КУПИ 2 БИТА — ПОЛУЧИ 1 БЕСПЛАТНО — Добавь 3 бита в корзину.'
      : dealConfig.type === 'BUY3GET2'
      ? 'BUY 3 GET 2 FREE — Add 5 beats to your cart.'
      : 'BUY 2 GET 1 FREE — Add 3 beats to your cart.';

  const text =
    (lang === 'ru' ? dealConfig.bannerTextRu : dealConfig.bannerTextEn)?.trim() ||
    dealConfig.title?.trim() ||
    defaultText;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_STORAGE_KEY, signature);
    } catch {
      // ignore
    }
  };

  return (
    <div
      role="region"
      aria-label={lang === 'ru' ? 'Акция' : 'Promotion'}
      className="house-promo relative z-40 border-b border-[#84352b] px-11 py-3 text-center"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[11px] sm:text-xs font-semibold text-zinc-100">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#cab38b]" />
        <span className="font-mono-tech tracking-wide text-[#cab38b]">{text}</span>
        {countdown && (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#84352b] bg-black/40 px-2 py-0.5 font-mono-tech text-[10px] text-zinc-200">
            <Clock className="h-3 w-3 text-[#cab38b]" />
            {t.promoBanner.endsIn}: {countdown}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={handleDismiss}
        aria-label={t.promoBanner.close}
        className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
