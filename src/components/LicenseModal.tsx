import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Crown,
  ExternalLink,
  FileText,
  Send,
  ShoppingBag,
  X,
} from 'lucide-react';
import { createPriceOfferApi } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCart, type LeaseLicenseKey } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type {
  Beat,
  LicenseKey,
  LicenseTier,
  PublicExchangePaymentsSummary,
  StoreSettings,
} from '../types/store';
import { BASE_LEASE_ORDER, getValidTierPrice, shortLicenseTag } from '../utils/beatPricing';
import { formatMoney } from '../utils/cartDeals';
import { localizeLicenseTier } from '../utils/licenseI18n';
import { ContractPreviewModal } from './ContractPreviewModal';
import { BeatCover } from './BeatCover';
import { ModalPortal } from './ModalPortal';

interface LicenseModalProps {
  beat: Beat | null;
  licenses: LicenseTier[];
  settings: StoreSettings;
  exchangePayments?: PublicExchangePaymentsSummary;
  initialTab?: 'lease' | 'exclusive';
  initialLicenseKey?: LicenseKey | null;
  onClose: () => void;
  onNavigate?: (path: string) => void;
}

export const LicenseModal: React.FC<LicenseModalProps> = ({
  beat,
  licenses,
  settings,
  exchangePayments,
  initialTab = 'lease',
  initialLicenseKey = null,
  onClose,
  onNavigate,
}) => {
  const { user } = useAuth();
  const { addItem, setIsOpen, isInCart, globalLicense, getSelectedLicense } = useCart();
  const { t, lang } = useLanguage();
  const { showToast } = useToast();
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  const [tab, setTab] = useState<'lease' | 'exclusive'>(initialTab);
  const [selectedKey, setSelectedKey] = useState<LeaseLicenseKey>('mp3');
  const [showCompare, setShowCompare] = useState(false);
  const [contractPreviewKey, setContractPreviewKey] = useState<LicenseKey | null>(null);

  // Exclusive offer state (guest-friendly, editable buyer offer — never fixed $500)
  const [artistName, setArtistName] = useState(user?.artistName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [socialHandle, setSocialHandle] = useState(user?.socialHandle || '');
  const [offerAmount, setOfferAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);
  const [confirmedOffer, setConfirmedOffer] = useState<{
    offerCode: string;
    accessToken?: string | null;
    artistName: string;
    email: string;
    offeredPrice: number;
    beatTitle: string;
  } | null>(null);
  const [leaseOfferOpen, setLeaseOfferOpen] = useState(false);
  const [leaseOfferAmount, setLeaseOfferAmount] = useState('');
  const [leaseOfferSubmitting, setLeaseOfferSubmitting] = useState(false);
  const [leaseOfferError, setLeaseOfferError] = useState<string | null>(null);

  const resolveFirstValidLease = (b: Beat): LeaseLicenseKey => {
    for (const k of BASE_LEASE_ORDER) {
      if (getValidTierPrice(b, k) !== null) return k;
    }
    return 'mp3';
  };

  useEffect(() => {
    if (!beat) return;
    const inCart = isInCart(beat.id);
    if (initialLicenseKey === 'exclusive') {
      setTab('exclusive');
      setSelectedKey(inCart ? inCart.licenseKey : resolveFirstValidLease(beat));
    } else if (initialLicenseKey) {
      // Strictly honour the explicit tier shown on the clicked button (never silently jump to cart tier!)
      setTab('lease');
      setSelectedKey(initialLicenseKey);
    } else if (initialTab === 'exclusive' || (!inCart && globalLicense === 'exclusive')) {
      setTab('exclusive');
      setSelectedKey(inCart ? inCart.licenseKey : getSelectedLicense(beat.id));
    } else if (inCart) {
      setTab('lease');
      setSelectedKey(inCart.licenseKey);
    } else {
      setTab('lease');
      setSelectedKey(getSelectedLicense(beat.id));
    }
    setConfirmedOffer(null);
    setOfferError(null);
    setLeaseOfferOpen(false);
    setLeaseOfferError(null);
    setShowCompare(false);
    setHoneypot('');
  }, [beat, initialTab, initialLicenseKey, globalLicense, isInCart, getSelectedLicense]);

  // On narrow/short viewports (320-360px), scroll the initially selected card into view so the buyer sees why the footer shows its price
  useEffect(() => {
    if (!beat || tab !== 'lease') return;
    const raf = requestAnimationFrame(() => {
      const container = scrollBodyRef.current;
      if (!container) return;
      const selectedEl = container.querySelector<HTMLElement>(
        `[data-license-choice="${selectedKey}"]`
      );
      selectedEl?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    });
    return () => cancelAnimationFrame(raf);
  }, [beat, tab, selectedKey]);

  useEffect(() => {
    if (user) {
      setArtistName((prev) => prev || user.artistName);
      setEmail((prev) => prev || user.email);
      setSocialHandle((prev) => prev || user.socialHandle || '');
    }
  }, [user]);

  if (!beat) return null;

  const localizedLicenses = licenses.map((l) => localizeLicenseTier(l, lang));
  const leaseTiers = localizedLicenses.filter((l) => l.key !== 'exclusive');
  const cartEntry = isInCart(beat.id);
  const isSold = beat.status === 'sold';

  const getTierPrice = (key: LeaseLicenseKey): number | null => getValidTierPrice(beat, key);
  const selectedPrice = getTierPrice(selectedKey);
  const isSelectedUnavailable = !isSold && selectedPrice === null;
  const selectedTierObj = leaseTiers.find((l) => l.key === selectedKey);
  const selectedTierLabel = selectedTierObj?.name || shortLicenseTag(selectedKey, lang);
  const cartTierObj = cartEntry ? leaseTiers.find((l) => l.key === cartEntry.licenseKey) : null;
  const cartTierLabel = cartEntry
    ? cartTierObj?.name || shortLicenseTag(cartEntry.licenseKey, lang)
    : null;
  const cartTierPrice = cartEntry ? getTierPrice(cartEntry.licenseKey) : null;
  const isReplacingCartTier = Boolean(
    cartEntry && cartEntry.licenseKey !== selectedKey && !isSelectedUnavailable
  );

  const unavailableTierMsg =
    lang === 'ru'
      ? 'Этот тариф пока недоступен для выбранного бита.'
      : 'This license tier is currently unavailable for this beat.';

  const handleSelectTier = (key: LeaseLicenseKey) => {
    if (getTierPrice(key) === null) {
      showToast(unavailableTierMsg, 'error');
      return;
    }
    // Keep selection local inside the modal until explicit confirmation (Escape/Close never mutates cart or catalog!)
    setSelectedKey(key);
  };

  const handleAddToCart = () => {
    if (isSold) {
      showToast(t.catalog.licenseUnavailable, 'error');
      return;
    }
    if (isSelectedUnavailable) {
      showToast(unavailableTierMsg, 'error');
      return;
    }
    addItem(beat, selectedKey);
    showToast(`${t.catalog.addedToCart}: ${beat.title} (${selectedKey.toUpperCase()})`, 'success');
    onClose();
    setIsOpen(true);
  };

  const offerEnabledLicenses = exchangePayments?.offerEnabledLicenses || ['exclusive'];
  const leaseOfferAllowed = !isSold && offerEnabledLicenses.includes(selectedKey);
  const exclusiveOfferAllowed = !isSold && offerEnabledLicenses.includes('exclusive');

  const handleLeasePriceOfferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLeaseOfferError(null);
    const numOffer = Number(leaseOfferAmount);
    if (!Number.isFinite(numOffer) || numOffer <= 0) {
      setLeaseOfferError(lang === 'ru' ? 'Укажите корректную цену.' : 'Enter a valid offer price.');
      return;
    }
    setLeaseOfferSubmitting(true);
    try {
      const res = await createPriceOfferApi({
        beatId: beat.id,
        licenseKey: selectedKey,
        offeredPrice: numOffer,
        artistName: artistName.trim(),
        email: email.trim(),
        contact: socialHandle.trim(),
        comment: notes.trim(),
        website: honeypot,
        idempotencyKey: `po-${beat.id}-${selectedKey}-${Date.now()}`,
      });
      showToast(
        lang === 'ru'
          ? `Предложение ${res.offer.offerCode} отправлено`
          : `Offer ${res.offer.offerCode} submitted`,
        'success'
      );
      onClose();
      const targetUrl = `/offer/${encodeURIComponent(res.offer.offerCode)}${
        res.accessToken ? `?access=${encodeURIComponent(res.accessToken)}` : ''
      }`;
      if (onNavigate) {
        onNavigate(targetUrl);
      } else {
        window.location.href = targetUrl;
      }
    } catch (err) {
      setLeaseOfferError(err instanceof Error ? err.message : 'Failed to submit price offer.');
    } finally {
      setLeaseOfferSubmitting(false);
    }
  };

  const handleExclusiveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setOfferError(null);
    if (!exclusiveOfferAllowed) {
      setOfferError(
        lang === 'ru'
          ? 'Приём заявок на Exclusive сейчас отключён.'
          : 'Exclusive offer requests are currently disabled.'
      );
      return;
    }
    const numOffer = Number(offerAmount);
    if (!Number.isFinite(numOffer) || numOffer < 50) {
      setOfferError(
        lang === 'ru'
          ? 'Минимальная сумма предложения — $50.'
          : 'Minimum exclusive offer is $50.'
      );
      return;
    }
    setSubmitting(true);
    try {
      const res = await createPriceOfferApi({
        beatId: beat.id,
        licenseKey: 'exclusive',
        offeredPrice: numOffer,
        artistName: artistName.trim(),
        email: email.trim(),
        contact: socialHandle.trim(),
        comment: notes.trim(),
        website: honeypot,
        idempotencyKey: `excl-${beat.id}-${Date.now()}`,
      });
      setConfirmedOffer({
        offerCode: res.offer.offerCode,
        accessToken: res.accessToken || null,
        artistName: artistName.trim(),
        email: email.trim(),
        offeredPrice: numOffer,
        beatTitle: beat.title,
      });
      showToast(t.licensing.offerSentTitle, 'success');
    } catch (err) {
      setOfferError(
        err instanceof Error
          ? err.message
          : lang === 'ru'
          ? 'Не удалось отправить заявку.'
          : 'Failed to submit exclusive offer.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const offerStatusUrl = confirmedOffer
    ? `/offer/${encodeURIComponent(confirmedOffer.offerCode)}${
        confirmedOffer.accessToken ? `?access=${encodeURIComponent(confirmedOffer.accessToken)}` : ''
      }`
    : null;

  const inputClass =
    'commerce-field w-full px-3.5 py-2.5 text-sm';

  return (
    <>
      <ModalPortal isOpen={Boolean(beat)} onClose={onClose} zIndexClass="z-[120]">
        <div
          onClick={onClose}
          className="commerce-backdrop flex h-[100dvh] w-full items-end sm:items-center justify-center sm:p-4"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={beat.title}
            onClick={(e) => e.stopPropagation()}
            className="commerce-dialog relative flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden"
          >
            {/* Sticky Header */}
            <div className="commerce-heading">
              <div className="flex flex-1 items-center gap-3 min-w-0">
                <span className="mr-ah-box mr-ah-box--48 border border-[var(--rule)]">
                  <BeatCover
                    beat={beat}
                    variant="thumb"
                    size={48}
                    eager
                    alt={beat.title}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="font-poster truncate text-2xl leading-tight">
                    {beat.title}
                  </h3>
                  <p className="font-mono-tech truncate text-[11px] text-[var(--gold)]">
                    {beat.bpm} BPM • {beat.musicalKey} • {beat.genre}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label={t.licensing.closeModal}
                className="commerce-icon"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Tabs */}
            <div className="commerce-tabs shrink-0">
              <div className="grid grid-cols-2">
                <button
                  type="button"
                  onClick={() => setTab('lease')}
                  aria-pressed={tab === 'lease'}
                >
                  {t.licensing.leaseTab}
                </button>
                <button
                  type="button"
                  onClick={() => setTab('exclusive')}
                  aria-pressed={tab === 'exclusive'}
                >
                  <Crown className="h-3.5 w-3.5" />
                  <span>{t.licensing.exclusiveTab}</span>
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div ref={scrollBodyRef} className="commerce-scroll flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {isSold && (
                <div role="alert" className="commerce-error">
                  {t.catalog.licenseUnavailable}
                </div>
              )}

              {tab === 'lease' ? (
                <>
                  <div className="commerce-choices grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {leaseTiers.map((tier) => {
                      const key = tier.key as LeaseLicenseKey;
                      const price = getTierPrice(key);
                      const unavailable = price === null;
                      const isSelected = selectedKey === key;
                      return (
                        <div
                          key={key}
                          data-license-choice={key}
                          className={`license-choice ${unavailable ? 'opacity-50' : ''}`}
                          data-selected={isSelected}
                        >
                          <button
                            type="button"
                            disabled={unavailable}
                            aria-pressed={isSelected}
                            onClick={() => handleSelectTier(key)}
                            className="license-pick disabled:cursor-not-allowed"
                          >
                            <span className="flex items-center justify-between gap-2">
                              <span className="ticket-stamp">
                                <span className="choice-mark" aria-hidden="true">
                                  {isSelected && !unavailable && <Check size={12} strokeWidth={3} />}
                                </span>
                                {tier.badge}
                              </span>
                              <span className="choice-price">
                                {unavailable
                                  ? lang === 'ru'
                                    ? 'Пока недоступно'
                                    : 'Currently unavailable'
                                  : formatMoney(price)}
                              </span>
                            </span>
                            <span className="font-poster mt-1 block text-xl">{tier.name}</span>
                            <span className="ticket-format font-mono-tech">{tier.format}</span>
                            {!unavailable && beat.tierFulfillment?.[key] === 'manual_extra' && (key === 'wav' || key === 'stems' || key === 'unlimited') && (
                              <span
                                data-testid={`modal-manual-delivery-note-${key}`}
                                className="mt-1.5 block rounded border border-[var(--gold)]/30 bg-[var(--bg)]/70 px-2 py-1 text-[10px] leading-snug text-[var(--fg)]"
                              >
                                {key === 'wav'
                                  ? lang === 'ru'
                                    ? 'MP3 + PDF после подтверждения оплаты владельцем · мастер WAV продюсер отправит отдельно на почту'
                                    : 'MP3 + PDF after owner payment confirmation · producer emails Master WAV separately'
                                  : lang === 'ru'
                                  ? key === 'unlimited'
                                    ? 'MP3 + PDF Unlimited после подтверждения оплаты владельцем · WAV и ZIP с дорожками продюсер отправит отдельно на почту'
                                    : 'MP3 + PDF после подтверждения оплаты владельцем · WAV и ZIP с дорожками продюсер отправит отдельно на почту'
                                  : key === 'unlimited'
                                  ? 'MP3 + Unlimited PDF after owner payment confirmation · producer emails WAV & Stems ZIP separately'
                                  : 'MP3 + PDF after owner payment confirmation · producer emails WAV & Stems ZIP separately'}
                              </span>
                            )}
                            <span className="choice-features">
                              {tier.features.slice(0, 3).map((f, idx) => (
                                <span key={idx} className="flex items-center gap-1.5">
                                  <Check className="h-3 w-3 shrink-0 text-[var(--gold)]" aria-hidden="true" />
                                  <span>{f}</span>
                                </span>
                              ))}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setContractPreviewKey(key)}
                            className="ticket-preview"
                          >
                            <FileText className="h-3.5 w-3.5" /> {t.licensing.previewContract}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Compare All Licenses Expandable */}
                  <button
                    type="button"
                    onClick={() => setShowCompare((v) => !v)}
                    aria-expanded={showCompare}
                    className="btn-night-outline inline-flex w-full min-h-10 items-center justify-center gap-2 text-xs font-semibold cursor-pointer"
                  >
                    <span>
                      {showCompare ? t.licensing.hideCompare : t.licensing.compareToggle}
                    </span>
                    {showCompare ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>

                  {showCompare && (
                    <div className="ticket-compare" tabIndex={0} role="region" aria-label={t.licensing.compareToggle}>
                      <table className="w-full min-w-[460px] text-left text-[11px]">
                        <thead>
                          <tr className="border-b border-[var(--rule)] text-[var(--low)] font-mono-tech uppercase text-[10px]">
                            <th className="px-3 py-2">{t.licensing.compareFeature}</th>
                            {leaseTiers.map((tier) => (
                              <th key={tier.key} className="px-3 py-2 text-[var(--fg)]">
                                {tier.name}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--rule)] text-[var(--fg)]">
                          <tr>
                            <td className="px-3 py-2 text-[var(--low)]">{t.licensing.comparePrice}</td>
                            {leaseTiers.map((tier) => {
                              const p = getTierPrice(tier.key as LeaseLicenseKey);
                              return (
                                <td
                                  key={tier.key}
                                  className="px-3 py-2 font-mono-tech font-bold text-[var(--gold)]"
                                >
                                  {p === null ? '—' : formatMoney(p)}
                                </td>
                              );
                            })}
                          </tr>
                          <tr>
                            <td className="px-3 py-2 text-[var(--low)]">{t.licensing.compareStreams}</td>
                            {leaseTiers.map((tier) => (
                              <td key={tier.key} className="px-3 py-2">
                                {tier.streamsCap}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className="px-3 py-2 text-[var(--low)]">{t.licensing.compareVideos}</td>
                            {leaseTiers.map((tier) => (
                              <td key={tier.key} className="px-3 py-2">
                                {tier.musicVideos}
                              </td>
                            ))}
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              ) : confirmedOffer ? (
                <div className="space-y-4 commerce-alert p-4" data-testid="exclusive-offer-confirmed">
                  <div>
                    <span className="font-mono-tech text-xs font-bold text-[var(--gold)]">
                      {confirmedOffer.offerCode}
                    </span>
                    <h4 className="font-display mt-1 text-lg font-bold text-[var(--fg)]">
                      {t.licensing.offerSentTitle}
                    </h4>
                    <p className="mt-1 text-xs text-[var(--low)]">
                      {lang === 'ru'
                        ? `Заявка на «${confirmedOffer.beatTitle}» (${formatMoney(confirmedOffer.offeredPrice)}) отправлена продюсеру. Это предварительный запрос — оплаты и резерва бита пока нет.`
                        : `Your request for "${confirmedOffer.beatTitle}" (${formatMoney(confirmedOffer.offeredPrice)}) has been sent. This is a preliminary inquiry — no payment or beat reservation has occurred yet.`}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    {offerStatusUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          if (onNavigate) onNavigate(offerStatusUrl);
                          else window.location.href = offerStatusUrl;
                        }}
                        className="btn-accent inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] py-2.5 text-xs font-bold cursor-pointer"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />{' '}
                        {lang === 'ru' ? 'Открыть статус заявки' : 'Open offer status'}
                      </button>
                    )}
                    {settings.telegramHandle && (
                      <a
                        href={`https://t.me/${settings.telegramHandle.replace(/^@/, '')}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center justify-center gap-2 btn-night-outline py-2.5 text-xs font-semibold text-[var(--fg)]"
                      >
                        <Send className="h-3.5 w-3.5" /> {t.cart.sendTelegram}
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <form id="exclusive-offer-form" onSubmit={handleExclusiveSubmit} className="space-y-3">
                  <div className="commerce-alert p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <p className="font-display text-sm font-bold text-[var(--fg)]">
                          {t.licensing.exclusiveOfferTitle}
                        </p>
                        <span
                          data-testid="modal-exclusive-status-badge"
                          className="rounded border border-[var(--gold)]/35 bg-[var(--gold)]/10 px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold text-[var(--gold)]"
                        >
                          {exclusiveOfferAllowed
                            ? lang === 'ru'
                              ? 'По запросу'
                              : 'By request'
                            : lang === 'ru'
                            ? 'Недоступно'
                            : 'Unavailable'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setContractPreviewKey('exclusive')}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--gold)] hover:underline cursor-pointer"
                      >
                        <FileText className="h-3 w-3" /> {t.licensing.samplePdf}
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-[var(--low)]">{t.licensing.exclusiveOfferDesc}</p>
                    <p className="mt-1.5 text-[11px] text-[var(--fg)]/80">
                      {lang === 'ru'
                        ? 'Предварительная заявка не является оплатой и не бронирует бит. Перед оформлением оплаты продюсер и сервер проверят наличие полного комплекта (MP3, WAV, стемы и MIDI).'
                        : 'Submitting a request is not a payment and does not reserve the beat. Before any payment link is issued, the full Exclusive kit (MP3, WAV, stems & MIDI) is verified on the server.'}
                    </p>
                  </div>

                  {!exclusiveOfferAllowed && !isSold && (
                    <div role="alert" data-testid="exclusive-offers-disabled-notice" className="commerce-error">
                      {lang === 'ru'
                        ? 'Приём предварительных заявок на Exclusive сейчас отключён в настройках магазина.'
                        : 'Exclusive offer requests are currently disabled in store settings.'}
                    </div>
                  )}

                  {offerError && (
                    <div role="alert" className="commerce-error">
                      {offerError}
                    </div>
                  )}

                  <input
                    type="text"
                    name="website"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                    tabIndex={-1}
                    autoComplete="off"
                    className="hidden"
                    aria-hidden="true"
                  />

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="licensemodal-artistName" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                        {t.cart.artistName}
                      </label>
                      <input
                        id="licensemodal-artistName"
                        required
                        disabled={!exclusiveOfferAllowed}
                        value={artistName}
                        onChange={(e) => setArtistName(e.target.value)}
                        placeholder={t.cart.artistPlaceholder}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="licensemodal-email" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                        {t.customModal.emailLabel}
                      </label>
                      <input
                        id="licensemodal-email"
                        required
                        disabled={!exclusiveOfferAllowed}
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={t.cart.emailPlaceholder}
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="licensemodal-socialHandle" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                        {t.cart.handleLabel}
                      </label>
                      <input
                        id="licensemodal-socialHandle"
                        disabled={!exclusiveOfferAllowed}
                        value={socialHandle}
                        onChange={(e) => setSocialHandle(e.target.value)}
                        placeholder={t.cart.handlePlaceholder}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="licensemodal-offerAmount" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                        {t.licensing.offerAmountLabel}
                      </label>
                      <input
                        id="licensemodal-offerAmount"
                        required
                        disabled={!exclusiveOfferAllowed}
                        type="number"
                        min={50}
                        step="1"
                        value={offerAmount}
                        placeholder="500"
                        onChange={(e) => setOfferAmount(e.target.value)}
                        className={`${inputClass} font-mono-tech`}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="licensemodal-notes" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {t.customModal.notesLabel}
                    </label>
                    <textarea
                      id="licensemodal-notes"
                      rows={2}
                      disabled={!exclusiveOfferAllowed}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={t.customModal.notesPlaceholder}
                      className={inputClass}
                    />
                  </div>
                </form>
              )}
            </div>

            {/* Pinned Sticky Action Footer — ALWAYS above StickyPlayer & 100% clickable! */}
            <div className="commerce-actions shrink-0 px-5 py-3.5 pb-safe space-y-2">
              {tab === 'lease' && leaseOfferAllowed && leaseOfferOpen && (
                <form
                  onSubmit={handleLeasePriceOfferSubmit}
                  data-testid="lease-price-offer-form"
                  className="commerce-offer p-3 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs font-bold text-[var(--gold)]">
                    <span>
                      {lang === 'ru'
                        ? `Предложить свою цену (${selectedKey.toUpperCase()})`
                        : `Make a Price Offer (${selectedKey.toUpperCase()})`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setLeaseOfferOpen(false)}
                      className="text-[11px] text-[var(--low)] hover:text-[var(--fg)] cursor-pointer"
                    >
                      {lang === 'ru' ? 'Скрыть' : 'Close'}
                    </button>
                  </div>
                  {leaseOfferError && (
                    <p className="text-[11px] commerce-error">{leaseOfferError}</p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      aria-label={t.cart.artistName}
                      required
                      value={artistName}
                      onChange={(e) => setArtistName(e.target.value)}
                      placeholder={t.cart.artistPlaceholder}
                      className="commerce-field min-w-0 px-2.5 py-2 text-xs"
                    />
                    <input
                      aria-label={t.cart.emailLabel}
                      required
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t.cart.emailPlaceholder}
                      className="commerce-field min-w-0 px-2.5 py-2 text-xs"
                    />
                    <input
                      aria-label={lang === 'ru' ? 'Цена USD' : 'Offer USD'}
                      required
                      type="number"
                      step="0.01"
                      min={1}
                      value={leaseOfferAmount}
                      onChange={(e) => setLeaseOfferAmount(e.target.value)}
                      placeholder={lang === 'ru' ? 'Цена USD' : 'Offer USD'}
                      className="commerce-field min-w-0 px-2.5 py-2 font-mono-tech text-xs"
                    />
                  </div>
                  <p className="text-[10px] text-[var(--low)]">
                    {lang === 'ru'
                      ? 'Согласование цены не открывает файлы — после одобрения создаётся заказ на оплату и ручную проверку.'
                      : 'Agreeing on a price never unlocks files — once accepted, an order is created for payment and manual owner verification.'}
                  </p>
                  <button
                    type="submit"
                    disabled={leaseOfferSubmitting}
                    className="btn-accent inline-flex h-9 w-full items-center justify-center rounded-[var(--radius-control)] text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {leaseOfferSubmitting
                      ? lang === 'ru'
                        ? 'Отправка...'
                        : 'Sending...'
                      : lang === 'ru'
                      ? 'Отправить предложение цены'
                      : 'Submit Price Offer'}
                  </button>
                </form>
              )}

              {tab === 'lease' ? (
                <div className="flex flex-col gap-2">
                  {!isSold && !isSelectedUnavailable && (
                    isReplacingCartTier && cartEntry && cartTierPrice !== null ? (
                      <div
                        data-testid="license-replace-notice"
                        className="rounded-[var(--radius-control)] border border-[var(--gold)]/45 bg-[var(--bg-surface)] px-3 py-2 text-[11px] leading-snug text-[var(--fg)]"
                      >
                        {lang === 'ru'
                          ? `В корзине: ${cartTierLabel} (${formatMoney(cartTierPrice)}) → заменится на ${selectedTierLabel} (${formatMoney(selectedPrice!)})`
                          : `In cart: ${cartTierLabel} (${formatMoney(cartTierPrice)}) → replaces with ${selectedTierLabel} (${formatMoney(selectedPrice!)})`}
                      </div>
                    ) : (
                      <div
                        data-testid="license-selected-summary"
                        className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--low)]"
                      >
                        <span className="truncate">
                          {cartEntry
                            ? lang === 'ru'
                              ? `В корзине: ${selectedTierLabel}`
                              : `In cart: ${selectedTierLabel}`
                            : lang === 'ru'
                            ? `Выбран тариф: ${selectedTierLabel}`
                            : `Selected: ${selectedTierLabel}`}
                        </span>
                        <span className="font-mono-tech font-bold text-[var(--gold)] shrink-0">
                          {formatMoney(selectedPrice!)}
                        </span>
                      </div>
                    )
                  )}
                  <button
                    type="button"
                    data-testid="license-add-to-cart-btn"
                    data-selected-tier={selectedKey}
                    disabled={isSold || isSelectedUnavailable}
                    onClick={handleAddToCart}
                    className="btn-accent inline-flex h-12 w-full items-center justify-center gap-2 rounded-[var(--radius-control)] text-sm font-bold disabled:opacity-40 cursor-pointer"
                  >
                    <ShoppingBag className="h-4 w-4" />
                    <span aria-live="polite" aria-atomic="true">
                      {isSelectedUnavailable
                        ? lang === 'ru'
                          ? 'Пока недоступно для этого бита'
                          : 'Currently unavailable for this beat'
                        : isReplacingCartTier
                        ? `${lang === 'ru' ? 'Заменить на' : 'Replace with'} ${shortLicenseTag(selectedKey, lang)} • ${formatMoney(selectedPrice!)}`
                        : cartEntry
                        ? `${t.licensing.updateCart} • ${formatMoney(selectedPrice!)}`
                        : `${t.licensing.addToCart} • ${formatMoney(selectedPrice!)}`}
                    </span>
                  </button>
                  {leaseOfferAllowed && !leaseOfferOpen && !isSelectedUnavailable && (
                    <button
                      type="button"
                      data-testid="lease-make-offer-toggle-btn"
                      onClick={() => {
                        setLeaseOfferAmount(String(Math.max(10, Math.round((selectedPrice ?? 30) * 0.8))));
                        setLeaseOfferOpen(true);
                      }}
                      className="btn-night-outline inline-flex min-h-10 w-full items-center justify-center text-xs font-semibold cursor-pointer"
                    >
                      {lang === 'ru' ? 'Предложить свою цену' : 'Make a Price Offer'}
                    </button>
                  )}
                </div>
              ) : !confirmedOffer ? (
                <button
                  type="submit"
                  form="exclusive-offer-form"
                  data-testid="exclusive-offer-submit-btn"
                  disabled={submitting || !exclusiveOfferAllowed}
                  className="btn-accent inline-flex h-12 w-full items-center justify-center gap-2 rounded-[var(--radius-control)] text-sm font-bold disabled:opacity-40 cursor-pointer"
                >
                  <Crown className="h-4 w-4" />
                  <span>{submitting ? t.licensing.sendingOffer : t.licensing.submitOffer}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="h-11 w-full btn-night-outline text-xs font-semibold text-[var(--fg)]  cursor-pointer"
                >
                  {t.cart.continueBrowsing}
                </button>
              )}
            </div>
          </div>
        </div>
      </ModalPortal>

      <ContractPreviewModal
        licenseKey={contractPreviewKey}
        beatId={beat.id}
        onClose={() => setContractPreviewKey(null)}
      />
    </>
  );
};
