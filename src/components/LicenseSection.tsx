import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, Crown, FileText, RefreshCw } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type { BulkDealType, LicenseKey, LicenseTier, TierCatalogSummary } from '../types/store';
import { formatMoney } from '../utils/cartDeals';
import { localizeLicenseTier } from '../utils/licenseI18n';
import { ContractPreviewModal } from './ContractPreviewModal';

interface LicenseSectionProps {
  licenses: LicenseTier[];
  bulkDeal?: BulkDealType;
  tierCatalogSummary?: TierCatalogSummary;
  offerEnabledLicenses?: LicenseKey[];
  onRetryReadiness?: () => void;
  retryingReadiness?: boolean;
  onOpenExclusiveContact: () => void;
}

export const LicenseSection: React.FC<LicenseSectionProps> = ({
  licenses,
  tierCatalogSummary,
  offerEnabledLicenses,
  onRetryReadiness,
  retryingReadiness = false,
  onOpenExclusiveContact,
}) => {
  const { t, lang } = useLanguage();
  const { globalLicense, setGlobalLicense } = useCart();
  const { showToast } = useToast();
  const [previewKey, setPreviewKey] = useState<LicenseKey | null>(null);
  const [showCompare, setShowCompare] = useState(false);
  const [highlightedTiers, setHighlightedTiers] = useState<LicenseKey[]>([]);

  useEffect(() => {
    if (highlightedTiers.length === 0) return;
    const timer = window.setTimeout(() => setHighlightedTiers([]), 4500);
    return () => window.clearTimeout(timer);
  }, [highlightedTiers]);

  const localized = licenses.map((l) => localizeLicenseTier(l, lang));
  const leaseTiers = localized.filter((l) => l.key !== 'exclusive');
  const exclusiveTier = localized.find((l) => l.key === 'exclusive');

  const totalPublished = tierCatalogSummary?.totalPublished ?? null;
  const getTierStat = (key: LicenseKey) => tierCatalogSummary?.tiers?.[key] ?? null;

  const availableLeaseTiers = leaseTiers.filter((tier) => {
    const st = getTierStat(tier.key);
    return Boolean(st && st.status === 'ready' && st.eligibleCount > 0);
  });

  const exclusiveOffersEnabled = (offerEnabledLicenses ?? ['exclusive']).includes('exclusive');

  const preferReducedMotion = () =>
    document.documentElement.dataset.motion === 'off' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const formatAvailabilityLabel = (key: LicenseKey) => {
    if (!tierCatalogSummary || totalPublished === null) {
      return lang === 'ru' ? 'Проверяем доступность…' : 'Checking availability…';
    }
    const stat = getTierStat(key);
    if (!stat) return null;
    if (stat.status === 'error') {
      return lang === 'ru'
        ? 'Не удалось проверить доступность'
        : 'Could not verify availability';
    }
    if (stat.eligibleCount === 0) {
      return lang === 'ru'
        ? `Пока недоступно · 0 из ${totalPublished}`
        : `Currently unavailable · 0 of ${totalPublished}`;
    }
    return lang === 'ru'
      ? `Доступно: ${stat.eligibleCount} из ${totalPublished}`
      : `Available: ${stat.eligibleCount} of ${totalPublished}`;
  };

  const formatCompareAvailability = (key: LicenseKey) => {
    if (!tierCatalogSummary || totalPublished === null) {
      return lang === 'ru' ? 'Проверка…' : 'Checking…';
    }
    const stat = getTierStat(key);
    if (!stat) return '—';
    if (stat.status === 'error') {
      return lang === 'ru' ? 'Ошибка проверки' : 'Check failed';
    }
    if (stat.eligibleCount === 0) {
      return lang === 'ru' ? `0 из ${totalPublished}` : `0 of ${totalPublished}`;
    }
    return lang === 'ru'
      ? `${stat.eligibleCount} из ${totalPublished}`
      : `${stat.eligibleCount} of ${totalPublished}`;
  };

  const getDeliveryNoteForTier = (key: LicenseKey): string | null => {
    const stat = getTierStat(key);
    const hasManualExtra = (stat?.manualExtraCount ?? 0) > 0;
    if (key === 'wav' && hasManualExtra) {
      return lang === 'ru'
        ? 'После подтверждения оплаты владельцем чистый MP3 и именной PDF откроются автоматически · мастер WAV продюсер отправит отдельно на почту из заказа.'
        : 'After the owner confirms payment, clean MP3 & personalized PDF unlock automatically · the producer separately emails the Master WAV to your order email.';
    }
    if ((key === 'stems' || key === 'unlimited') && hasManualExtra) {
      return lang === 'ru'
        ? key === 'unlimited'
          ? 'После подтверждения оплаты владельцем чистый MP3 и PDF Unlimited откроются автоматически · WAV и ZIP со всеми дорожками продюсер отправит отдельно на почту.'
          : 'После подтверждения оплаты владельцем чистый MP3 и именной PDF откроются автоматически · WAV и ZIP с дорожками продюсер отправит отдельно на почту.'
        : key === 'unlimited'
        ? 'After the owner confirms payment, clean MP3 & Unlimited PDF unlock automatically · the producer separately emails Master WAV & Stems ZIP to your order email.'
        : 'After the owner confirms payment, clean MP3 & personalized PDF unlock automatically · the producer separately emails Master WAV & Stems ZIP to your order email.';
    }
    return null;
  };

  const shortTierLabel = (tier: LicenseTier) => {
    if (tier.key === 'mp3') return 'MP3';
    if (tier.key === 'wav') return 'WAV';
    if (tier.key === 'stems') return 'Trackout';
    if (tier.key === 'unlimited') return 'Unlimited';
    return tier.name;
  };

  const getShowAvailableButtonLabel = () => {
    if (availableLeaseTiers.length === 1) {
      const only = availableLeaseTiers[0];
      return lang === 'ru' ? `Перейти к «${only.name}»` : `Go to ${only.name}`;
    }
    const names = availableLeaseTiers.map(shortTierLabel).join(', ');
    return lang === 'ru'
      ? `Доступные лицензии: ${names}`
      : `Available licenses: ${names}`;
  };

  const handleShowAvailableLicenses = () => {
    if (availableLeaseTiers.length === 0) return;
    // Never mutate the buyer's selected tier or cart automatically — only highlight & focus!
    const keys = availableLeaseTiers.map((tier) => tier.key);
    setHighlightedTiers(keys);
    const firstKey = keys[0];
    const el = document.querySelector<HTMLElement>(`[data-license-card="${firstKey}"]`);
    if (el) {
      el.scrollIntoView({
        behavior: preferReducedMotion() ? 'instant' : 'smooth',
        block: 'start',
      });
      const focusTarget = el.querySelector<HTMLElement>('button:not(:disabled)');
      focusTarget?.focus({ preventScroll: true });
    }
    const namesList = availableLeaseTiers.map((tier) => tier.name).join(', ');
    showToast(
      lang === 'ru'
        ? `Доступны сейчас: ${namesList}`
        : `Currently available: ${namesList}`,
      'info'
    );
  };

  const handleScrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({
      behavior: preferReducedMotion() ? 'instant' : 'smooth',
      block: 'start',
    });
  };

  const handleChooseTier = (tier: LicenseTier) => {
    const stat = getTierStat(tier.key);
    if (stat && stat.status !== 'ready') {
      return;
    }
    setGlobalLicense(tier.key);
    showToast(
      `${t.catalog.selectedLicenseBanner}: ${tier.name}${
        tier.price ? ` (${formatMoney(tier.price)})` : ''
      }`,
      'success'
    );
    document.getElementById('catalog')?.scrollIntoView({
      behavior: preferReducedMotion() ? 'instant' : 'smooth',
    });
  };

  return (
    <section id="licenses" className="license-box-office py-14 sm:py-20" aria-labelledby="licenses-title">
      <div className="mx-auto w-[min(92%,1420px)] sm:w-[min(88%,1420px)]">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="ticket-eyebrow">
              {t.licensing.eyebrow}
            </span>
            <h2 id="licenses-title" className="font-poster mt-2 text-4xl sm:text-5xl">
              {t.licensing.title}
            </h2>
          </div>

          <button
            type="button"
            data-testid="toggle-compare-licenses"
            onClick={() => setShowCompare((v) => !v)}
            aria-expanded={showCompare}
            className="btn-night-outline inline-flex items-center gap-2 min-h-11 px-4 text-xs font-semibold cursor-pointer"
          >
            <span>{showCompare ? t.licensing.hideCompare : t.licensing.compareToggle}</span>
            {showCompare ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* 4 Lease Tiers */}
        <div className="tier-shelf grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {leaseTiers.map((tier, index) => {
            const isSelectedGlobal = globalLicense === tier.key;
            const stat = getTierStat(tier.key);
            const isLoading = !tierCatalogSummary;
            const isEmpty = Boolean(stat && stat.status === 'empty');
            const isCheckError = Boolean(stat && stat.status === 'error');
            const isHighlighted = highlightedTiers.includes(tier.key);
            const availabilityText = formatAvailabilityLabel(tier.key);
            const deliveryNote = !isEmpty && !isCheckError ? getDeliveryNoteForTier(tier.key) : null;

            return (
              <article
                key={tier.key}
                data-license-card={tier.key}
                className="license-ticket"
                data-selected={isSelectedGlobal}
                data-popular={tier.popular && !isEmpty}
                data-unavailable={isEmpty || undefined}
                data-available-highlight={isHighlighted ? 'true' : undefined}
              >
                <div className="ticket-serial">
                  <span aria-hidden="true">MR / {String(index + 1).padStart(2, '0')}</span>
                  <span className="ticket-stamp">
                    {isSelectedGlobal && !isEmpty && !isCheckError && <Check size={12} aria-hidden="true" />}
                    {isSelectedGlobal && !isEmpty && !isCheckError
                      ? t.licensing.tierSelectedBadge
                      : tier.badge}
                  </span>
                </div>
                <div className="ticket-face">
                  <h3 className="font-poster text-2xl">{tier.name}</h3>
                  <div className="ticket-price">
                    <span>{formatMoney(tier.price ?? 29.99)}</span>
                    <span>{t.licensing.perBeat}</span>
                  </div>

                  {availabilityText && (
                    <p
                      data-testid={`license-tier-count-${tier.key}`}
                      className={`mt-1.5 font-mono-tech text-[11px] font-semibold ${
                        isLoading
                          ? 'text-[var(--low)]'
                          : isCheckError
                          ? 'text-rose-300'
                          : isEmpty
                          ? 'text-amber-300'
                          : 'text-[var(--gold)]'
                      }`}
                    >
                      {availabilityText}
                    </p>
                  )}

                  <p className="ticket-format font-mono-tech">
                    {tier.format}
                  </p>

                  {deliveryNote && (
                    <p
                      data-testid={`license-delivery-note-${tier.key}`}
                      className="mt-2 rounded-[var(--radius-control)] border border-[var(--gold)]/25 bg-[var(--bg)]/70 px-2.5 py-2 text-[11px] leading-snug text-[var(--fg)]"
                    >
                      {deliveryNote}
                    </p>
                  )}

                  <ul className="ticket-features">
                    {tier.features.map((feat, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--gold)]" aria-hidden="true" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="ticket-stub">
                  {isCheckError ? (
                    <button
                      type="button"
                      data-testid={`retry-readiness-${tier.key}`}
                      disabled={retryingReadiness}
                      onClick={() => onRetryReadiness?.()}
                      className="btn-night-outline inline-flex w-full min-h-11 items-center justify-center gap-1.5 py-2 px-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${retryingReadiness ? 'animate-spin' : ''}`} aria-hidden="true" />
                      <span>
                        {retryingReadiness
                          ? lang === 'ru'
                            ? 'Проверяем…'
                            : 'Checking…'
                          : lang === 'ru'
                          ? 'Повторить проверку'
                          : 'Retry check'}
                      </span>
                    </button>
                  ) : isEmpty ? (
                    availableLeaseTiers.length > 0 ? (
                      <button
                        type="button"
                        data-testid={`show-available-licenses-${tier.key}`}
                        onClick={handleShowAvailableLicenses}
                        className="btn-night-outline w-full min-h-11 py-2 px-2 text-xs font-bold cursor-pointer"
                      >
                        {getShowAvailableButtonLabel()}
                      </button>
                    ) : (
                      <div className="grid grid-cols-1 gap-1.5 w-full" data-testid={`no-available-licenses-${tier.key}`}>
                        <button
                          type="button"
                          onClick={() => handleScrollToSection('catalog')}
                          className="btn-night-outline w-full min-h-10 py-1.5 px-2 text-xs font-bold cursor-pointer"
                        >
                          {lang === 'ru' ? 'Вернуться к каталогу' : 'Back to catalog'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleScrollToSection('contact')}
                          className="btn-night-outline w-full min-h-10 py-1.5 px-2 text-xs font-semibold cursor-pointer"
                        >
                          {lang === 'ru' ? 'Связаться с поддержкой' : 'Contact support'}
                        </button>
                      </div>
                    )
                  ) : (
                    <button
                      type="button"
                      data-testid={`select-license-tier-${tier.key}`}
                      onClick={() => handleChooseTier(tier)}
                      aria-pressed={isSelectedGlobal}
                      className={`w-full min-h-11 py-2 px-2 text-xs font-bold cursor-pointer ${
                        isSelectedGlobal || tier.popular ? 'btn-accent' : 'btn-night-outline'
                      }`}
                    >
                      {t.licensing.selectTierAndBrowse}
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid={`preview-contract-${tier.key}`}
                    onClick={() => setPreviewKey(tier.key)}
                    className="ticket-preview"
                  >
                    <FileText className="h-3.5 w-3.5" /> {t.licensing.readFullLicense}
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        {/* Comparison Table */}
        {showCompare && (
          <div className="ticket-compare mt-6" tabIndex={0} role="region" aria-label={t.licensing.compareToggle}>
            <table className="w-full min-w-[620px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--rule)] bg-[var(--bg)] text-[var(--low)] font-mono-tech uppercase text-[10px]">
                  <th className="px-4 py-3">{t.licensing.compareFeature}</th>
                  {leaseTiers.map((tier) => (
                    <th key={tier.key} className="px-4 py-3 text-[var(--fg)]">
                      {tier.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rule)] text-[var(--fg)]">
                <tr>
                  <td className="px-4 py-3 font-medium text-[var(--low)]">{t.licensing.comparePrice}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3 font-mono-tech font-bold text-[var(--gold)]">
                      {formatMoney(tier.price ?? 0)}
                    </td>
                  ))}
                </tr>
                <tr data-testid="compare-availability-row">
                  <td className="px-4 py-3 font-medium text-[var(--low)]">
                    {lang === 'ru' ? 'Доступно битов' : 'Available beats'}
                  </td>
                  {leaseTiers.map((tier) => {
                    const st = getTierStat(tier.key);
                    const cellClass =
                      !tierCatalogSummary
                        ? 'text-[var(--low)]'
                        : st?.status === 'error'
                        ? 'text-rose-300'
                        : st?.status === 'empty'
                        ? 'text-amber-300'
                        : 'text-[var(--gold)]';
                    return (
                      <td
                        key={tier.key}
                        data-testid={`compare-tier-count-${tier.key}`}
                        className={`px-4 py-3 font-mono-tech font-semibold ${cellClass}`}
                      >
                        {formatCompareAvailability(tier.key)}
                      </td>
                    );
                  })}
                </tr>
                <tr data-testid="compare-delivery-row">
                  <td className="px-4 py-3 font-medium text-[var(--low)]">
                    {lang === 'ru' ? 'Выдача файлов' : 'Delivery'}
                  </td>
                  {leaseTiers.map((tier) => {
                    const st = getTierStat(tier.key);
                    const hasManual = (st?.manualExtraCount ?? 0) > 0;
                    let text: string;
                    if (tier.key === 'mp3') {
                      text = lang === 'ru'
                        ? 'MP3 + PDF после подтверждения оплаты владельцем'
                        : 'MP3 + PDF after owner payment confirmation';
                    } else if (tier.key === 'wav') {
                      text = hasManual
                        ? lang === 'ru'
                          ? 'MP3 + PDF после подтверждения оплаты владельцем · WAV отдельно на почту'
                          : 'MP3 + PDF after owner confirmation · WAV emailed separately'
                        : lang === 'ru'
                        ? 'WAV + MP3 + PDF после подтверждения оплаты владельцем'
                        : 'WAV + MP3 + PDF after owner confirmation';
                    } else if (tier.key === 'stems' || tier.key === 'unlimited') {
                      text = hasManual
                        ? lang === 'ru'
                          ? 'MP3 + PDF после подтверждения оплаты владельцем · WAV + ZIP отдельно на почту'
                          : 'MP3 + PDF after owner confirmation · WAV + ZIP emailed separately'
                        : lang === 'ru'
                        ? 'Стемы + WAV + MP3 + PDF после подтверждения оплаты владельцем'
                        : 'Stems + WAV + MP3 + PDF after owner confirmation';
                    } else {
                      text = lang === 'ru'
                        ? 'Полный комплект после подтверждения оплаты владельцем'
                        : 'Full kit after owner payment confirmation';
                    }
                    return (
                      <td key={tier.key} className="px-4 py-3 text-[11px] leading-snug">
                        {text}
                      </td>
                    );
                  })}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-[var(--low)]">{t.licensing.compareFormat}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">{tier.format}</td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-[var(--low)]">{t.licensing.compareStreams}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">{tier.streamsCap}</td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-[var(--low)]">{t.licensing.compareStems}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">
                      {tier.key === 'stems' || tier.key === 'unlimited' ? (
                        <span className="text-[var(--gold)]">{t.licensing.included}</span>
                      ) : (
                        <span className="text-[var(--low)]">—</span>
                      )}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-[var(--low)]">{t.licensing.compareVideos}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">{tier.musicVideos}</td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-[var(--low)]">{t.licensing.compareRadio}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">{tier.radioRights}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {/* Exclusive 1-of-1 Ownership Banner */}
        {exclusiveTier && (() => {
          const exclStat = getTierStat('exclusive');
          const exclEmpty = Boolean(exclStat && exclStat.status === 'empty');
          const exclErr = Boolean(exclStat && exclStat.status === 'error');
          const readyKitCount = exclStat?.eligibleCount ?? 0;

          let exclBadgeText: string;
          if (exclErr) {
            exclBadgeText = lang === 'ru' ? 'Не удалось проверить доступность' : 'Could not verify availability';
          } else if (exclusiveOffersEnabled) {
            if (totalPublished !== null && readyKitCount > 0) {
              exclBadgeText =
                lang === 'ru'
                  ? `По запросу · комплект готов у ${readyKitCount} из ${totalPublished}`
                  : `By request · full kit ready on ${readyKitCount} of ${totalPublished}`;
            } else {
              exclBadgeText = lang === 'ru' ? 'По запросу' : 'By request';
            }
          } else {
            exclBadgeText =
              totalPublished !== null
                ? lang === 'ru'
                  ? `Пока недоступно · 0 из ${totalPublished}`
                  : `Currently unavailable · 0 of ${totalPublished}`
                : lang === 'ru'
                ? 'Пока недоступно'
                : 'Currently unavailable';
          }

          return (
            <div
              data-license-card="exclusive"
              className="ticket-exclusive mt-6 flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-center"
            >
              <div className="space-y-2">
                <div className="inline-flex flex-wrap items-center gap-2 font-mono-tech text-[11px] font-semibold tracking-[0.2em] text-[var(--gold)] uppercase">
                  <Crown className="h-3.5 w-3.5" />
                  <span>{t.licensing.exclusiveEyebrow}</span>
                  <span
                    data-testid="license-tier-count-exclusive"
                    className={`tracking-normal normal-case rounded px-2 py-0.5 border ${
                      exclErr
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                        : !exclusiveOffersEnabled && exclEmpty
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                        : 'border-[var(--gold)]/35 bg-[var(--gold)]/10 text-[var(--gold)]'
                    }`}
                  >
                    {exclBadgeText}
                  </span>
                </div>
                <h3 className="font-poster text-3xl">
                  {t.licensing.exclusiveTitle}
                </h3>
                <p className="max-w-2xl text-xs leading-relaxed text-[var(--low)]">
                  {t.licensing.exclusiveDesc}
                </p>
                {exclusiveOffersEnabled && (
                  <p className="max-w-2xl text-[11px] leading-relaxed text-[var(--fg)]/80">
                    {lang === 'ru'
                      ? 'Заявка на Exclusive — это предварительный запрос без оплаты и без резерва бита. Перед выставлением оплаты сервер отдельно проверяет наличие полного комплекта файлов (MP3, WAV, стемы и MIDI).'
                      : 'An Exclusive offer is a preliminary request — not a payment or beat reservation. Before any payment link is issued, the server verifies the full Exclusive kit (MP3, WAV, stems & MIDI).'}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 lg:shrink-0">
                <button
                  type="button"
                  data-testid="preview-contract-exclusive"
                  onClick={() => setPreviewKey('exclusive')}
                  className="btn-night-outline inline-flex items-center gap-1.5 px-4 py-3 text-xs font-semibold cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5" /> {t.licensing.samplePdf}
                </button>
                {exclErr ? (
                  <button
                    type="button"
                    data-testid="retry-readiness-exclusive"
                    disabled={retryingReadiness}
                    onClick={() => onRetryReadiness?.()}
                    className="btn-night-outline inline-flex items-center gap-1.5 rounded-[var(--radius-control)] px-5 py-3 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 text-rose-300" aria-hidden="true" />
                    {lang === 'ru' ? 'Повторить проверку' : 'Retry check'}
                  </button>
                ) : exclusiveOffersEnabled ? (
                  <button
                    type="button"
                    data-testid="select-license-tier-exclusive"
                    onClick={() => onOpenExclusiveContact()}
                    className="btn-accent rounded-[var(--radius-control)] px-6 py-3 text-xs font-bold cursor-pointer"
                  >
                    {lang === 'ru' ? 'Подать заявку' : 'Request Exclusive'}
                  </button>
                ) : availableLeaseTiers.length > 0 ? (
                  <button
                    type="button"
                    data-testid="show-available-licenses-exclusive"
                    onClick={handleShowAvailableLicenses}
                    className="btn-night-outline rounded-[var(--radius-control)] px-5 py-3 text-xs font-bold cursor-pointer"
                  >
                    {getShowAvailableButtonLabel()}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleScrollToSection('contact')}
                    className="btn-night-outline rounded-[var(--radius-control)] px-5 py-3 text-xs font-bold cursor-pointer"
                  >
                    {lang === 'ru' ? 'Связаться с поддержкой' : 'Contact support'}
                  </button>
                )}
              </div>
            </div>
          );
        })()}
      </div>

      <ContractPreviewModal licenseKey={previewKey} onClose={() => setPreviewKey(null)} />
    </section>
  );
};
