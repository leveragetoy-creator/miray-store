import React, { useEffect, useState } from 'react';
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
import { createPriceOfferApi, submitOrder } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCart, type LeaseLicenseKey } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type {
  Beat,
  LicenseKey,
  LicenseTier,
  Order,
  PublicExchangePaymentsSummary,
  StoreSettings,
} from '../types/store';
import { buildChannelLinks, buildOrderSummaryText, formatMoney } from '../utils/cartDeals';
import { localizeLicenseTier } from '../utils/licenseI18n';
import { ContractPreviewModal } from './ContractPreviewModal';
import { ModalPortal } from './ModalPortal';

interface LicenseModalProps {
  beat: Beat | null;
  licenses: LicenseTier[];
  settings: StoreSettings;
  exchangePayments?: PublicExchangePaymentsSummary;
  initialTab?: 'lease' | 'exclusive';
  onClose: () => void;
  onNavigate?: (path: string) => void;
}

export const LicenseModal: React.FC<LicenseModalProps> = ({
  beat,
  licenses,
  settings,
  exchangePayments,
  initialTab = 'lease',
  onClose,
  onNavigate,
}) => {
  const { user } = useAuth();
  const { addItem, setIsOpen, isInCart, globalLicense, getSelectedLicense, setSelectedLicense } =
    useCart();
  const { t, lang } = useLanguage();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'lease' | 'exclusive'>(initialTab);
  const [selectedKey, setSelectedKey] = useState<LeaseLicenseKey>('mp3');
  const [showCompare, setShowCompare] = useState(false);
  const [contractPreviewKey, setContractPreviewKey] = useState<LicenseKey | null>(null);

  // Exclusive offer state (guest-friendly)
  const [artistName, setArtistName] = useState(user?.artistName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [socialHandle, setSocialHandle] = useState(user?.socialHandle || '');
  const [offerAmount, setOfferAmount] = useState('500');
  const [notes, setNotes] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);
  const [confirmedOffer, setConfirmedOffer] = useState<Order | null>(null);
  const [leaseOfferOpen, setLeaseOfferOpen] = useState(false);
  const [leaseOfferAmount, setLeaseOfferAmount] = useState('');
  const [leaseOfferSubmitting, setLeaseOfferSubmitting] = useState(false);
  const [leaseOfferError, setLeaseOfferError] = useState<string | null>(null);

  useEffect(() => {
    if (!beat) return;
    const inCart = isInCart(beat.id);
    if (inCart) {
      setSelectedKey(inCart.licenseKey);
      setTab(initialTab);
    } else if (initialTab === 'exclusive' || globalLicense === 'exclusive') {
      setTab('exclusive');
      setSelectedKey(getSelectedLicense(beat.id));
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
  }, [beat, initialTab, globalLicense, isInCart, getSelectedLicense]);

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

  const getTierPrice = (key: LeaseLicenseKey) => {
    const fromBeat = beat.prices?.[key];
    const fromTier = licenses.find((l) => l.key === key)?.price;
    return Number(fromBeat ?? fromTier ?? 29.99);
  };

  const handleSelectTier = (key: LeaseLicenseKey) => {
    setSelectedKey(key);
    setSelectedLicense(beat.id, key);
  };

  const handleAddToCart = () => {
    if (isSold) {
      showToast(t.catalog.licenseUnavailable, 'error');
      return;
    }
    addItem(beat, selectedKey);
    showToast(`${t.catalog.addedToCart}: ${beat.title} (${selectedKey.toUpperCase()})`, 'success');
    onClose();
    setIsOpen(true);
  };

  const offerEnabledLicenses = exchangePayments?.offerEnabledLicenses || ['exclusive'];
  const leaseOfferAllowed = !isSold && offerEnabledLicenses.includes(selectedKey);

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
    const numOffer = Number(offerAmount);
    if (!Number.isFinite(numOffer) || numOffer < 50) {
      setOfferError('Minimum exclusive offer is $50.');
      return;
    }
    setSubmitting(true);
    try {
      const { order } = await submitOrder({
        type: 'exclusive_offer',
        artistName: artistName.trim(),
        email: email.trim(),
        socialHandle: socialHandle.trim(),
        contactChannel: 'telegram',
        notes: notes.trim(),
        website: honeypot,
        idempotencyKey: `excl-${beat.id}-${Date.now()}`,
        items: [
          {
            beatId: beat.id,
            beatTitle: beat.title,
            licenseKey: 'exclusive',
            licenseName: 'Exclusive Rights',
            price: numOffer,
            isFreeBogo: false,
          },
        ],
        subtotal: numOffer,
        discount: 0,
        total: numOffer,
      });
      setConfirmedOffer(order);
      showToast(t.licensing.offerSentTitle, 'success');
    } catch (err) {
      setOfferError(err instanceof Error ? err.message : 'Failed to submit exclusive offer.');
    } finally {
      setSubmitting(false);
    }
  };

  const offerSummaryText = confirmedOffer
    ? buildOrderSummaryText({
        storeName: settings.storeName,
        orderCode: confirmedOffer.orderCode,
        artistName: confirmedOffer.artistName,
        email: confirmedOffer.email,
        socialHandle: confirmedOffer.socialHandle,
        items: confirmedOffer.items,
        subtotal: confirmedOffer.subtotal,
        discount: 0,
        total: confirmedOffer.total,
        notes: confirmedOffer.notes,
      })
    : '';
  const offerLinks = confirmedOffer ? buildChannelLinks(settings, offerSummaryText) : null;

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#B9FF38]/50';

  return (
    <>
      <ModalPortal isOpen={Boolean(beat)} onClose={onClose} zIndexClass="z-[120]">
        <div
          onClick={onClose}
          className="flex h-[100dvh] w-full items-end sm:items-center justify-center bg-black/82 sm:p-4 backdrop-blur-md"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={beat.title}
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl border border-white/12 bg-[#101014] shadow-2xl"
          >
            {/* Sticky Header */}
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={beat.coverUrl}
                  alt={beat.title}
                  className="h-12 w-12 shrink-0 rounded-xl border border-white/10 object-cover"
                />
                <div className="min-w-0">
                  <h3 className="font-display truncate text-base sm:text-lg font-bold text-white">
                    {beat.title}
                  </h3>
                  <p className="font-mono-tech text-[11px] text-zinc-400">
                    {beat.bpm} BPM • {beat.musicalKey} • {beat.genre}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label={t.licensing.closeModal}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Tabs */}
            <div className="px-5 pt-3.5 shrink-0">
              <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-white/10 bg-black/45 p-1">
                <button
                  type="button"
                  onClick={() => setTab('lease')}
                  className={`h-9 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    tab === 'lease'
                      ? 'bg-[#B9FF38] text-[#070709]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {t.licensing.leaseTab}
                </button>
                <button
                  type="button"
                  onClick={() => setTab('exclusive')}
                  className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    tab === 'exclusive'
                      ? 'bg-[#B9FF38] text-[#070709]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Crown className="h-3.5 w-3.5" />
                  <span>{t.licensing.exclusiveTab}</span>
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {isSold && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                  {t.catalog.licenseUnavailable}
                </div>
              )}

              {tab === 'lease' ? (
                <>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {leaseTiers.map((tier) => {
                      const key = tier.key as LeaseLicenseKey;
                      const price = getTierPrice(key);
                      const isSelected = selectedKey === key;
                      return (
                        <div
                          key={key}
                          role="button"
                          tabIndex={0}
                          onClick={() => handleSelectTier(key)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              handleSelectTier(key);
                            }
                          }}
                          className={`rounded-2xl border p-4 transition-all cursor-pointer ${
                            isSelected
                              ? 'border-[#B9FF38] bg-[#B9FF38]/[0.07]'
                              : 'border-white/10 bg-black/35 hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span
                                className={`inline-block rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                                  isSelected
                                    ? 'bg-[#B9FF38] text-[#070709]'
                                    : 'bg-white/10 text-zinc-400'
                                }`}
                              >
                                {tier.badge}
                              </span>
                              <h4 className="font-display mt-1.5 text-sm font-bold text-white">
                                {tier.name}
                              </h4>
                            </div>
                            <span className="font-mono-tech text-lg font-bold text-[#B9FF38]">
                              {formatMoney(price)}
                            </span>
                          </div>

                          <p className="mt-1.5 font-mono-tech text-[11px] text-zinc-300">
                            {tier.format}
                          </p>

                          <ul className="mt-3 space-y-1 text-[11px] text-zinc-400">
                            {tier.features.slice(0, 3).map((f, idx) => (
                              <li key={idx} className="flex items-center gap-1.5">
                                <Check className="h-3 w-3 shrink-0 text-[#B9FF38]" />
                                <span>{f}</span>
                              </li>
                            ))}
                          </ul>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setContractPreviewKey(key);
                            }}
                            className="mt-3 inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 hover:text-white cursor-pointer"
                          >
                            <FileText className="h-3 w-3" /> {t.licensing.previewContract}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Compare All Licenses Expandable */}
                  <button
                    type="button"
                    onClick={() => setShowCompare((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-300 hover:text-[#B9FF38] cursor-pointer"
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
                    <div className="overflow-x-auto rounded-2xl border border-white/10 bg-black/40">
                      <table className="w-full min-w-[460px] text-left text-[11px]">
                        <thead>
                          <tr className="border-b border-white/10 text-zinc-400 font-mono-tech uppercase text-[10px]">
                            <th className="px-3 py-2">{t.licensing.compareFeature}</th>
                            {leaseTiers.map((tier) => (
                              <th key={tier.key} className="px-3 py-2 text-white">
                                {tier.name}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-zinc-300">
                          <tr>
                            <td className="px-3 py-2 text-zinc-400">{t.licensing.comparePrice}</td>
                            {leaseTiers.map((tier) => (
                              <td
                                key={tier.key}
                                className="px-3 py-2 font-mono-tech font-bold text-[#B9FF38]"
                              >
                                {formatMoney(getTierPrice(tier.key as LeaseLicenseKey))}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className="px-3 py-2 text-zinc-400">{t.licensing.compareStreams}</td>
                            {leaseTiers.map((tier) => (
                              <td key={tier.key} className="px-3 py-2">
                                {tier.streamsCap}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className="px-3 py-2 text-zinc-400">{t.licensing.compareVideos}</td>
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
                <div className="space-y-4 rounded-2xl border border-[#B9FF38]/35 bg-[#B9FF38]/[0.06] p-4">
                  <div>
                    <span className="font-mono-tech text-xs font-bold text-[#B9FF38]">
                      #{confirmedOffer.orderCode}
                    </span>
                    <h4 className="font-display mt-1 text-lg font-bold text-white">
                      {t.licensing.offerSentTitle}
                    </h4>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-black/45 p-3 font-mono-tech text-[11px] text-zinc-300 whitespace-pre-wrap">
                    {offerSummaryText}
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    {offerLinks?.telegramUrl && (
                      <a
                        href={offerLinks.telegramUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-accent inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold"
                      >
                        <Send className="h-3.5 w-3.5" /> {t.cart.sendTelegram}
                      </a>
                    )}
                    {offerLinks?.instagramUrl && (
                      <a
                        href={offerLinks.instagramUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/10 py-2.5 text-xs font-semibold text-white"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> {t.cart.sendInstagram}
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <form id="exclusive-offer-form" onSubmit={handleExclusiveSubmit} className="space-y-3">
                  <div className="rounded-2xl border border-[#B9FF38]/25 bg-[#B9FF38]/[0.05] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-display text-sm font-bold text-white">
                        {t.licensing.exclusiveOfferTitle}
                      </p>
                      <button
                        type="button"
                        onClick={() => setContractPreviewKey('exclusive')}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B9FF38] hover:underline cursor-pointer"
                      >
                        <FileText className="h-3 w-3" /> {t.licensing.samplePdf}
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-zinc-400">{t.licensing.exclusiveOfferDesc}</p>
                  </div>

                  {offerError && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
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
                      <label className="mb-1 block text-xs font-medium text-zinc-300">
                        {t.cart.artistName}
                      </label>
                      <input
                        required
                        value={artistName}
                        onChange={(e) => setArtistName(e.target.value)}
                        placeholder={t.cart.artistPlaceholder}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-300">
                        {t.customModal.emailLabel}
                      </label>
                      <input
                        required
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
                      <label className="mb-1 block text-xs font-medium text-zinc-300">
                        {t.cart.handleLabel}
                      </label>
                      <input
                        value={socialHandle}
                        onChange={(e) => setSocialHandle(e.target.value)}
                        placeholder={t.cart.handlePlaceholder}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-300">
                        {t.licensing.offerAmountLabel}
                      </label>
                      <input
                        required
                        type="number"
                        min={50}
                        value={offerAmount}
                        onChange={(e) => setOfferAmount(e.target.value)}
                        className={`${inputClass} font-mono-tech`}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.customModal.notesLabel}
                    </label>
                    <textarea
                      rows={2}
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
            <div className="shrink-0 border-t border-white/10 bg-[#0D0D11] px-5 py-3.5 pb-safe space-y-2">
              {tab === 'lease' && leaseOfferAllowed && leaseOfferOpen && (
                <form
                  onSubmit={handleLeasePriceOfferSubmit}
                  data-testid="lease-price-offer-form"
                  className="rounded-2xl border border-[#B9FF38]/25 bg-black/55 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs font-bold text-[#B9FF38]">
                    <span>
                      {lang === 'ru'
                        ? `Предложить свою цену (${selectedKey.toUpperCase()})`
                        : `Make a Price Offer (${selectedKey.toUpperCase()})`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setLeaseOfferOpen(false)}
                      className="text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                    >
                      {lang === 'ru' ? 'Скрыть' : 'Close'}
                    </button>
                  </div>
                  {leaseOfferError && (
                    <p className="text-[11px] text-rose-300">{leaseOfferError}</p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      required
                      value={artistName}
                      onChange={(e) => setArtistName(e.target.value)}
                      placeholder={t.cart.artistPlaceholder}
                      className="rounded-xl border border-white/10 bg-black/60 px-2.5 py-2 text-xs text-white outline-none focus:border-[#B9FF38]/50"
                    />
                    <input
                      required
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t.cart.emailPlaceholder}
                      className="rounded-xl border border-white/10 bg-black/60 px-2.5 py-2 text-xs text-white outline-none focus:border-[#B9FF38]/50"
                    />
                    <input
                      required
                      type="number"
                      step="0.01"
                      min={1}
                      value={leaseOfferAmount}
                      onChange={(e) => setLeaseOfferAmount(e.target.value)}
                      placeholder={lang === 'ru' ? 'Цена USD' : 'Offer USD'}
                      className="rounded-xl border border-white/10 bg-black/60 px-2.5 py-2 font-mono-tech text-xs text-white outline-none focus:border-[#B9FF38]/50"
                    />
                  </div>
                  <p className="text-[10px] text-zinc-400">
                    {lang === 'ru'
                      ? 'Согласование цены не открывает файлы — после одобрения создаётся заказ на оплату и ручную проверку.'
                      : 'Agreeing on a price never unlocks files — once accepted, an order is created for payment and manual owner verification.'}
                  </p>
                  <button
                    type="submit"
                    disabled={leaseOfferSubmitting}
                    className="btn-accent inline-flex h-9 w-full items-center justify-center rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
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
                  <button
                    type="button"
                    data-testid="license-add-to-cart-btn"
                    disabled={isSold}
                    onClick={handleAddToCart}
                    className="btn-accent inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold disabled:opacity-40 cursor-pointer"
                  >
                    <ShoppingBag className="h-4 w-4" />
                    <span>
                      {cartEntry
                        ? `${t.licensing.updateCart} • ${formatMoney(getTierPrice(selectedKey))}`
                        : `${t.licensing.addToCart} • ${formatMoney(getTierPrice(selectedKey))}`}
                    </span>
                  </button>
                  {leaseOfferAllowed && !leaseOfferOpen && (
                    <button
                      type="button"
                      data-testid="lease-make-offer-toggle-btn"
                      onClick={() => {
                        setLeaseOfferAmount(String(Math.max(10, Math.round(getTierPrice(selectedKey) * 0.8))));
                        setLeaseOfferOpen(true);
                      }}
                      className="inline-flex h-9 w-full items-center justify-center rounded-xl border border-white/15 bg-white/[0.04] text-xs font-semibold text-zinc-200 hover:border-[#B9FF38]/40 hover:text-white cursor-pointer"
                    >
                      {lang === 'ru' ? 'Предложить свою цену' : 'Make a Price Offer'}
                    </button>
                  )}
                </div>
              ) : !confirmedOffer ? (
                <button
                  type="submit"
                  form="exclusive-offer-form"
                  disabled={submitting || isSold}
                  className="btn-accent inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold disabled:opacity-40 cursor-pointer"
                >
                  <Crown className="h-4 w-4" />
                  <span>{submitting ? t.licensing.sendingOffer : t.licensing.submitOffer}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="h-11 w-full rounded-xl border border-white/15 bg-white/5 text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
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
