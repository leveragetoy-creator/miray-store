import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  Mail,
  Send,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  createExchangeOrderApi,
  createPaymentSession,
  submitOrder,
  validatePromoCode,
  type ValidatePromoResponse,
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCart, type LeaseLicenseKey } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import { BeatCover } from './BeatCover';
import type {
  LicenseTier,
  Order,
  PaymentProvidersSummary,
  PublicExchangeMethod,
  PublicExchangePaymentsSummary,
  StoreSettings,
} from '../types/store';
import {
  buildChannelLinks,
  buildOrderSummaryText,
  calculateCartSummary,
  formatMoney,
} from '../utils/cartDeals';
import { isTierAvailableForBeat, isTierTemporarilyUnavailable } from '../utils/beatPricing';
import { localizeLicenseTier } from '../utils/licenseI18n';
import { ModalPortal } from './ModalPortal';

interface CartDrawerProps {
  licenses: LicenseTier[];
  settings: StoreSettings;
  paymentProviders?: PaymentProvidersSummary;
  exchangePayments?: PublicExchangePaymentsSummary;
  onNavigate?: (path: string) => void;
}

function supportsDirectPayment(method: PublicExchangeMethod, cents: number, currency: string) {
  if (method.currency?.toUpperCase() !== currency.toUpperCase()) return false;
  return method.amountMode === 'manual' ||
    (method.amountMode === 'fixed' && cents > 0 && method.fixedAmountCents === cents);
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  licenses,
  settings,
  paymentProviders,
  exchangePayments,
  onNavigate,
}) => {
  const { user, openAuthModal } = useAuth();
  const {
    items,
    packItems,
    totalCartCount,
    isOpen,
    setIsOpen,
    removeItem,
    removePack,
    updateLicense,
    clearCart,
  } = useCart();
  const { lang, t } = useLanguage();
  const { showToast } = useToast();

  const [artistName, setArtistName] = useState(user?.artistName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [socialHandle, setSocialHandle] = useState(user?.socialHandle || '');
  const [contactChannel, setContactChannel] = useState<'telegram' | 'instagram' | 'email'>('telegram');
  const [notes, setNotes] = useState('');
  const [honeypot, setHoneypot] = useState('');

  // Exchange methods (only configured & enabled: 'stripe' and/or 'paypal')
  const exchangeMethods = exchangePayments?.methods || [];
  const allowManualLinkRequest = exchangePayments?.allowManualLinkRequest !== false;
  const orderCurrency = exchangePayments?.currency || 'USD';
  const supportContact =
    exchangePayments?.supportContact ||
    settings.telegramHandle ||
    settings.contactEmail ||
    '';

  const availableProviders = (paymentProviders?.providers || [
    { id: 'manual' as const, name: t.cart.payManual, mode: 'live' as const, available: true },
  ]).filter((p) => p.available && (p.id !== 'manual' || allowManualLinkRequest));
  // Persist explicit choices only. An early fallback must not override methods loaded later.
  const [preferredProvider, setPreferredProvider] = useState<string | null>(null);
  const [checkoutIdemKey, setCheckoutIdemKey] = useState<string>(() =>
    `ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );

  // Promo code state
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<ValidatePromoResponse | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [validatingPromo, setValidatingPromo] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);

  useEffect(() => {
    if (user) {
      setArtistName((prev) => prev || user.artistName);
      setEmail((prev) => prev || user.email);
      setSocialHandle((prev) => prev || user.socialHandle || '');
    }
  }, [user]);

  const summary = calculateCartSummary(
    items,
    licenses,
    settings.bulkDeal,
    settings.dealConfig,
    lang,
    packItems
  );

  // Re-validate applied promo whenever cart changes
  useEffect(() => {
    if (!appliedPromo) return;
    if (totalCartCount === 0) {
      setAppliedPromo(null);
      return;
    }
    const itemsForCheck = summary.pricedItems.map((p) => ({
      licenseKey: p.item.licenseKey,
      price: p.unitPrice,
    }));
    validatePromoCode(appliedPromo.code, summary.subtotal, itemsForCheck)
      .then((res) => setAppliedPromo(res))
      .catch(() => setAppliedPromo(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary.subtotal, totalCartCount]);

  const bundleDiscount = summary.discount;
  const promoDiscount = appliedPromo ? appliedPromo.discountAmount : 0;

  let activeDiscount = 0;
  let activePromoCode: string | undefined;
  let activeDealLabel: string | null = null;

  if (summary.stackWithPromo && bundleDiscount > 0 && promoDiscount > 0) {
    activeDiscount = Math.min(summary.subtotal, Number((bundleDiscount + promoDiscount).toFixed(2)));
    activePromoCode = appliedPromo?.code;
    activeDealLabel = summary.dealLabel;
  } else if (promoDiscount > 0 && promoDiscount >= bundleDiscount) {
    activeDiscount = promoDiscount;
    activePromoCode = appliedPromo?.code;
  } else if (bundleDiscount > 0) {
    activeDiscount = bundleDiscount;
    activeDealLabel = summary.dealLabel;
  }

  const finalTotal = Math.max(0, Number((summary.subtotal - activeDiscount).toFixed(2)));
  const totalCents = Math.round(finalTotal * 100);
  const directMethods = exchangeMethods.filter((m) => supportsDirectPayment(m, totalCents, orderCurrency));
  const eligibleMethods = directMethods.length ? directMethods : allowManualLinkRequest ? exchangeMethods : [];
  const activeExMethod = eligibleMethods.find((m) => `exchange:${m.id}` === preferredProvider)
    ?? eligibleMethods[0];
  const legacyProvider = availableProviders.find((p) => p.id === preferredProvider)
    ?? availableProviders.find((p) => p.id !== 'manual');
  const selectedProvider = activeExMethod ? `exchange:${activeExMethod.id}`
    : legacyProvider?.id ?? (allowManualLinkRequest ? 'manual' : '');
  const paymentsUnavailable = !selectedProvider;
  const isLinkRequestFlow = activeExMethod ? !directMethods.length : selectedProvider === 'manual';
  const providerChanged = preferredProvider !== null && preferredProvider !== selectedProvider;

  useEffect(() => {
    if (!totalCartCount) setPreferredProvider(null);
  }, [totalCartCount]);

  // Keep the key stable across retries for the same checkout.
  useEffect(() => {
    setCheckoutIdemKey(`ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  }, [items, packItems, selectedProvider, totalCents, orderCurrency, appliedPromo?.code, isLinkRequestFlow]);

  if (!isOpen) return null;

  const leaseTiers = licenses
    .filter((l) => l.key !== 'exclusive')
    .map((l) => localizeLicenseTier(l, lang));

  const handleApplyPromo = async () => {
    const clean = promoInput.trim().toUpperCase();
    if (!clean) return;
    setPromoError(null);
    setValidatingPromo(true);
    try {
      const itemsForCheck = summary.pricedItems.map((p) => ({
        licenseKey: p.item.licenseKey,
        price: p.unitPrice,
      }));
      const res = await validatePromoCode(clean, summary.subtotal, itemsForCheck);
      setAppliedPromo(res);
      setPromoInput('');
      showToast(`${res.code} applied!`, 'success');
    } catch (err) {
      setAppliedPromo(null);
      setPromoError(err instanceof Error ? err.message : 'Invalid promo code.');
    } finally {
      setValidatingPromo(false);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (totalCartCount === 0 || submitting || paymentsUnavailable) return;
    setCheckoutError(null);
    setSubmitting(true);

    const orderItems = summary.pricedItems.map((entry) => ({
      beatId: entry.item.beat.id,
      beatTitle: entry.item.beat.title,
      licenseKey: entry.item.licenseKey,
      licenseName: entry.licenseTier?.name || entry.item.licenseKey.toUpperCase(),
      price: entry.unitPrice,
      isFreeBogo: entry.isFreeBogo,
    }));

    const packPayload = packItems.map((p) => ({
      packId: p.pack.id,
      licenseKey: p.licenseKey,
    }));

    const idempotencyKey = checkoutIdemKey;
    const chosenExchangeMethod = activeExMethod?.id ?? (isLinkRequestFlow ? 'manual_request' : null);

    try {
      if (chosenExchangeMethod) {
        const res = await createExchangeOrderApi({
          locale: lang,
          artistName: artistName.trim(),
          email: email.trim(),
          socialHandle: socialHandle.trim(),
          contactChannel,
          notes: notes.trim(),
          items: orderItems.map((i) => ({ beatId: i.beatId, licenseKey: i.licenseKey })),
          packs: packPayload,
          promoCode: appliedPromo?.code || undefined,
          paymentMethod: chosenExchangeMethod,
          idempotencyKey,
          website: honeypot,
        });

        if (res.guestAccessToken) {
          try {
            sessionStorage.setItem(
              `miray_order_access_${res.order.orderCode.toUpperCase()}`,
              res.guestAccessToken
            );
          } catch {
            // ignore sessionStorage errors
          }
        }
        clearCart();
        setAppliedPromo(null);
        setIsOpen(false);
        showToast(
          lang === 'ru'
            ? `Заказ ${res.order.orderCode} создан`
            : `Order ${res.order.orderCode} created`,
          'success'
        );
        const targetPath = `/order/${encodeURIComponent(res.order.orderCode)}${
          res.guestAccessToken ? `?access=${encodeURIComponent(res.guestAccessToken)}` : ''
        }`;
        if (onNavigate) {
          onNavigate(targetPath);
        } else {
          window.location.href = targetPath;
        }
        return;
      }

      if (selectedProvider !== 'manual') {
        const session = await createPaymentSession({
          provider: selectedProvider,
          artistName: artistName.trim(),
          email: email.trim(),
          socialHandle: socialHandle.trim(),
          contactChannel,
          notes: notes.trim(),
          items: orderItems,
          packs: packPayload,
          promoCode: appliedPromo?.code || undefined,
          idempotencyKey,
          website: honeypot,
        });
        setIsOpen(false);
        if (session.checkoutUrl.startsWith('/') && onNavigate) {
          onNavigate(session.checkoutUrl);
        } else {
          window.location.href = session.checkoutUrl;
        }
        return;
      }

      const { order } = await submitOrder({
        type: 'order',
        artistName: artistName.trim(),
        email: email.trim(),
        socialHandle: socialHandle.trim(),
        contactChannel,
        notes: notes.trim(),
        items: orderItems,
        packs: packPayload,
        subtotal: summary.subtotal,
        discount: activeDiscount,
        total: finalTotal,
        promoCode: appliedPromo?.code || undefined,
        idempotencyKey,
        website: honeypot,
      });

      setConfirmedOrder(order);
      clearCart();
      setAppliedPromo(null);
      showToast(`${t.cart.orderConfirmed} #${order.orderCode}`, 'success');
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Failed to create order.');
    } finally {
      setSubmitting(false);
    }
  };

  const summaryText = confirmedOrder
    ? buildOrderSummaryText({
        storeName: settings.storeName,
        orderCode: confirmedOrder.orderCode,
        artistName: confirmedOrder.artistName,
        email: confirmedOrder.email,
        socialHandle: confirmedOrder.socialHandle,
        items: confirmedOrder.items,
        subtotal: confirmedOrder.subtotal,
        discount: confirmedOrder.discount,
        total: confirmedOrder.total,
        promoCode: confirmedOrder.promoCode,
        notes: confirmedOrder.notes,
      })
    : '';
  const channelLinks = confirmedOrder ? buildChannelLinks(settings, summaryText) : null;

  const handleCopySummary = () => {
    navigator.clipboard?.writeText(summaryText).catch(() => {});
    setCopiedSummary(true);
    setTimeout(() => setCopiedSummary(false), 1800);
  };

  const handleClose = () => {
    setIsOpen(false);
    setConfirmedOrder(null);
    setCheckoutError(null);
  };

  const inputClass =
    'commerce-field w-full min-w-0 px-3 py-2 text-sm';

  return (
    <ModalPortal isOpen={isOpen} onClose={handleClose} zIndexClass="z-[120]">
      <div
        onClick={handleClose}
        className="commerce-backdrop flex h-[100dvh] w-full justify-end"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.cart.title}
          onClick={(e) => e.stopPropagation()}
          className="commerce-dialog commerce-drawer flex h-[100dvh] w-full max-w-[474px] flex-col"
        >
          {/* Sticky Header */}
          <div className="commerce-heading">
            <div className="flex items-center gap-2.5">
              <ShoppingBag className="h-5 w-5 text-[var(--gold)]" aria-hidden="true" />
              <h2 className="font-poster text-2xl">
                {t.cart.title} <span className="cart-count" aria-live="polite">({totalCartCount})</span>
              </h2>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label={t.cart.closeCart}
              className="commerce-icon"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div className="commerce-scroll flex-1 overflow-y-auto px-4 sm:px-5 pt-4 pb-8 scroll-pb-24 space-y-4">
            {/* Dynamic Bundle Deal Progress Bar (0/1/2/3+ beats) */}
            {!confirmedOrder && summary.upsellMessage && (
              <div
                className="cart-deal"
                data-active={summary.upsellProgress?.unlocked}
              >
                <div className="flex items-center gap-2 text-xs font-bold text-[var(--fg)]">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--gold)]" />
                  <span>{summary.upsellMessage}</span>
                </div>
                {summary.upsellProgress && (
                  <>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--rule)]">
                      <div
                        className="h-full rounded-full bg-[var(--red)] transition-all duration-300"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              (summary.upsellProgress.current / summary.upsellProgress.target) * 100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                    {!summary.upsellProgress.unlocked && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsOpen(false);
                          document
                            .getElementById('full-catalog-list')
                            ?.scrollIntoView();
                        }}
                        className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--gold)] underline underline-offset-2 hover:text-[var(--fg)] cursor-pointer"
                      >
                        {lang === 'ru' ? 'Выбрать бит из каталога →' : 'Pick a beat from catalog →'}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {confirmedOrder ? (
              <div className="space-y-4 commerce-alert p-4">
                <div>
                  <span className="font-mono-tech text-[11px] font-bold text-[var(--gold)]">
                    {t.cart.orderConfirmed} • #{confirmedOrder.orderCode}
                  </span>
                  <h3 className="font-display mt-1 text-lg font-bold text-[var(--fg)]">
                    {t.cart.completePaymentTitle}
                  </h3>
                  {settings.paymentInstructions && (
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--fg)]">
                      {settings.paymentInstructions}
                    </p>
                  )}
                </div>

                <div className="rounded-[var(--radius-control)] border border-[var(--rule)] bg-[var(--bg)] p-3 font-mono-tech text-[11px] text-[var(--fg)] whitespace-pre-wrap">
                  {summaryText}
                </div>

                <div className="grid grid-cols-1 gap-2">
                  {channelLinks?.telegramUrl && (
                    <a
                      href={channelLinks.telegramUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-accent inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] py-2.5 text-xs font-bold"
                    >
                      <Send className="h-3.5 w-3.5" /> {t.cart.sendTelegram}
                    </a>
                  )}
                  {channelLinks?.instagramUrl && (
                    <a
                      href={channelLinks.instagramUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={handleCopySummary}
                      className="inline-flex items-center justify-center gap-2 btn-night-outline py-2.5 text-xs font-bold text-[var(--fg)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> {t.cart.sendInstagram}
                    </a>
                  )}
                  {channelLinks?.emailUrl && (
                    <a
                      href={channelLinks.emailUrl}
                      className="inline-flex items-center justify-center gap-2 btn-night-outline py-2.5 text-xs font-semibold text-[var(--fg)]"
                    >
                      <Mail className="h-3.5 w-3.5" /> {t.cart.sendEmail}
                    </a>
                  )}
                  {settings.paypalMeUrl && (
                    <a
                      href={`${settings.paypalMeUrl.replace(/\/$/, '')}/${confirmedOrder.total}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] btn-accent py-2.5 text-xs font-bold text-[var(--fg)] hover:opacity-90"
                    >
                      <CreditCard className="h-3.5 w-3.5" /> PayPal {formatMoney(confirmedOrder.total)}
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={handleCopySummary}
                    className="inline-flex items-center justify-center gap-2 btn-night-outline py-2.5 text-xs font-semibold text-[var(--fg)]  cursor-pointer"
                  >
                    {copiedSummary ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--gold)]" /> {t.cart.copiedSummary}
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> {t.cart.copySummary}
                      </>
                    )}
                  </button>
                </div>

                <p className="cart-delivery">
                  {lang === 'ru'
                    ? 'Персональный PDF-договор и чистые файлы без тегов откроются и придут на email автоматически после ручного подтверждения оплаты владельцем.'
                    : 'Your personalized PDF license and untagged files unlock and arrive by email automatically after the owner manually confirms payment.'}
                </p>

                {!user && (
                  <div className="rounded-[var(--radius-control)] border border-[var(--rule)] bg-[var(--bg)] p-3 text-center">
                    <p className="text-[11px] text-[var(--low)]">{t.cart.createAccountPrompt}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        openAuthModal('register');
                      }}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-[var(--radius-control)] btn-night-outline px-3.5 py-1.5 text-xs font-bold cursor-pointer"
                    >
                      <UserPlus className="h-3.5 w-3.5" /> {t.cart.createAccountCta}
                    </button>
                  </div>
                )}
              </div>
            ) : totalCartCount === 0 ? (
              <div className="cart-empty text-center">
                <ShoppingBag className="mx-auto h-9 w-9 text-[var(--low)]" />
                <h3 className="font-poster mt-4 text-2xl">
                  {t.cart.emptyTitle}
                </h3>
                <p className="mt-2 text-sm text-[var(--low)]">{t.cart.emptyDesc}</p>
                <button type="button" className="btn-night-outline px-6 py-3 mt-6 text-sm cursor-pointer" onClick={handleClose}>
                  {t.cart.continueBrowsing}
                </button>
              </div>
            ) : (
              <>
                {/* Beat Pack Items in Cart */}
                {packItems.length > 0 && (
                  <div className="space-y-2.5 mb-2.5">
                    {packItems.map((entry) => (
                      <div
                        key={entry.pack.id}
                        className="cart-line p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="inline-block rounded bg-[var(--red)] px-1.5 py-0.5 font-mono-tech text-[9px] font-bold text-[var(--accent-ink)] uppercase">
                              BEAT PACK • {entry.pack.beatIds.length} {t.v3.beatsCountShort}
                            </span>
                            <p className="font-poster mt-1 truncate text-xl">
                              {entry.pack.title}
                            </p>
                            <p className="font-mono-tech text-[11px] text-[var(--low)] uppercase">
                              {entry.licenseKey}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <div className="text-right">
                              <p className="font-mono-tech text-sm font-bold text-[var(--gold)]">
                                {formatMoney(entry.price)}
                              </p>
                              {entry.standardPrice > entry.price && (
                                <p className="font-mono-tech text-[10px] text-[var(--low)] line-through">
                                  {formatMoney(entry.standardPrice)}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => removePack(entry.pack.id)}
                              aria-label={t.cart.removeItem}
                              className="commerce-icon"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Cart Items */}
                <div className="space-y-2.5">
                  {summary.pricedItems.map(({ item, unitPrice, isFreeBogo, finalPrice }) => (
                    <div
                      key={item.beat.id}
                      className="cart-line p-3 space-y-2.5"
                      data-free={isFreeBogo}
                    >
                      <div className="flex items-start gap-3">
                        <BeatCover
                          beat={item.beat}
                          variant="thumb"
                          size={56}
                          alt={item.beat.title}
                          className="cart-cover shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-poster truncate text-xl">
                                {item.beat.title}
                              </p>
                              <p className="font-mono-tech text-[10px] text-[var(--low)]">
                                {item.licenseKey === 'mp3'
                                  ? 'MP3 + PDF'
                                  : item.licenseKey === 'wav'
                                  ? item.beat.tierFulfillment?.wav === 'manual_extra'
                                    ? lang === 'ru'
                                      ? 'MP3 + PDF после подтверждения · WAV отдельно на почту'
                                      : 'MP3 + PDF after confirm · WAV emailed separately'
                                    : 'WAV + MP3 + PDF'
                                  : (item.licenseKey === 'stems' || item.licenseKey === 'unlimited') &&
                                    item.beat.tierFulfillment?.[item.licenseKey] === 'manual_extra'
                                  ? lang === 'ru'
                                    ? 'MP3 + PDF после подтверждения · WAV + ZIP отдельно на почту'
                                    : 'MP3 + PDF after confirm · WAV + ZIP emailed separately'
                                  : 'Stems + WAV + MP3 + PDF'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeItem(item.beat.id)}
                              aria-label={t.cart.removeItem}
                              className="commerce-icon"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[var(--low)]">
                            {lang === 'ru' ? 'Тариф' : 'License'}
                          </span>
                          <div className="shrink-0 text-right font-mono-tech" data-testid={`cart-item-price-${item.beat.id}`}>
                            {isFreeBogo ? (
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] text-[var(--low)] line-through">
                                  {formatMoney(unitPrice)}
                                </span>
                                <span className="rounded bg-[var(--red)] px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--accent-ink)]">
                                  {t.cart.freeBadge}
                                </span>
                              </div>
                            ) : (
                              <span className="text-sm font-bold text-[var(--gold)] whitespace-nowrap">
                                {formatMoney(finalPrice)}
                              </span>
                            )}
                          </div>
                        </div>

                        <select
                          data-testid={`cart-tier-select-${item.beat.id}`}
                          aria-label={`${item.beat.title} — ${lang === 'ru' ? 'тариф лицензии' : 'license tier'}`}
                          value={item.licenseKey}
                          onChange={(e) =>
                            updateLicense(item.beat.id, e.target.value as LeaseLicenseKey)
                          }
                          className="commerce-field cart-tier-select w-full min-w-0 cursor-pointer"
                        >
                          {leaseTiers.map((tier) => {
                            const tierReady = isTierAvailableForBeat(item.beat, tier.key as LeaseLicenseKey);
                            const isCurrent = item.licenseKey === tier.key;
                            return (
                              <option key={tier.key} value={tier.key} disabled={!tierReady && !isCurrent}>
                                {tier.name}
                                {!tierReady ? (lang === 'ru' ? ' (пока недоступно)' : ' (currently unavailable)') : ''}
                              </option>
                            );
                          })}
                        </select>
                        {!isTierAvailableForBeat(item.beat, item.licenseKey) && (
                          <p role="alert" className="text-[11px] font-medium text-amber-300">
                            {isTierTemporarilyUnavailable(item.beat, item.licenseKey)
                              ? lang === 'ru'
                                ? 'Временная ошибка проверки файлов. Попробуйте позже или выберите другой тариф.'
                                : 'Temporary storage check error. Try again later or pick another tier.'
                              : lang === 'ru'
                              ? 'Для выбранного тарифа файлы ещё не загружены. Выберите доступный тариф или удалите позицию.'
                              : 'Master files are not ready for this tier. Select an available tier or remove this item.'}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Promo Code */}
                <div className="space-y-2">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--fg)]" htmlFor={appliedPromo ? undefined : 'cart-promo'}>
                    <Tag className="h-3.5 w-3.5 text-[var(--gold)]" /> {t.cart.promoLabel}
                  </label>
                  {appliedPromo ? (
                    <div className="flex items-center justify-between rounded-[var(--radius-control)] border border-[var(--accent-border)] bg-[var(--bg-hover)] px-3 py-2 text-xs">
                      <span className="font-mono-tech font-bold text-[var(--fg)]">
                        {appliedPromo.code} (
                        {appliedPromo.discountType === 'percent'
                          ? `${appliedPromo.value}% OFF`
                          : `${formatMoney(appliedPromo.value)} OFF`}
                        )
                      </span>
                      <button
                        type="button"
                        onClick={() => setAppliedPromo(null)}
                        className="text-[11px] text-[var(--low)] hover:text-[var(--fg)] cursor-pointer"
                      >
                        {t.cart.remove}
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex gap-2">
                        <input
                          value={promoInput}
                          onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                          placeholder={lang === 'ru' ? 'Код' : 'Code'}
                          id="cart-promo"
                          aria-label={t.cart.promoLabel}
                          className={`${inputClass} font-mono-tech uppercase`}
                        />
                        <button
                          type="button"
                          disabled={validatingPromo || !promoInput.trim()}
                          onClick={handleApplyPromo}
                          className="btn-night-outline shrink-0 px-3 text-xs font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          {t.cart.apply}
                        </button>
                      </div>
                      <p className="text-[10px] leading-snug text-[var(--low)]">
                        {lang === 'ru'
                          ? 'Если есть промокод или персональная скидка'
                          : 'Optional promo or personal discount code'}
                      </p>
                    </>
                  )}
                  {promoError && <p role="alert" className="commerce-error">{promoError}</p>}
                </div>

                {/* Totals Breakdown */}
                <div className="cart-receipt space-y-2 text-xs" aria-live="polite" aria-atomic="true">
                  <div className="flex justify-between text-[var(--low)]">
                    <span>{t.cart.subtotal}</span>
                    <span className="font-mono-tech">{formatMoney(summary.subtotal)}</span>
                  </div>
                  {activeDiscount > 0 && (
                    <div className="flex justify-between text-[var(--gold)] font-semibold">
                      <span>
                        {t.cart.discount}{' '}
                        {activePromoCode && activeDealLabel
                          ? `(${activeDealLabel} + ${activePromoCode})`
                          : activePromoCode
                          ? `(${activePromoCode})`
                          : activeDealLabel
                          ? `(${activeDealLabel})`
                          : ''}
                      </span>
                      <span className="font-mono-tech">-{formatMoney(activeDiscount)}</span>
                    </div>
                  )}
                  <div className="cart-total flex items-center justify-between font-poster text-xl">
                    <span>{t.cart.total}</span>
                    <span key={finalTotal} className="font-mono-tech">{formatMoney(finalTotal)}</span>
                  </div>
                </div>

                {/* Guest / User Checkout Form or Support Fallback when all payment methods & link requests are disabled */}
                {paymentsUnavailable ? (
                  <div
                    data-testid="cart-payments-unavailable"
                    className="commerce-alert p-4 space-y-3"
                  >
                    <p className="text-xs font-bold text-[var(--gold)]">
                      {lang === 'ru'
                        ? 'Онлайн-оплата и запрос ссылок сейчас временно отключены'
                        : 'Online payment and payment link requests are temporarily paused'}
                    </p>
                    <p className="text-[11px] leading-relaxed text-[var(--fg)]">
                      {lang === 'ru'
                        ? 'Свяжитесь с поддержкой напрямую — мы поможем оформить выбранные биты без создания пустого заказа.'
                        : 'Contact support directly and we will help you complete your order without creating an empty checkout request.'}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {settings.telegramHandle && (
                        <a
                          href={`https://t.me/${settings.telegramHandle.replace(/^@/, '')}`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn-accent inline-flex items-center gap-1.5 rounded-[var(--radius-control)] px-3.5 py-2 text-xs font-bold"
                        >
                          <Send className="h-3.5 w-3.5" /> Telegram (@{settings.telegramHandle.replace(/^@/, '')})
                        </a>
                      )}
                      {settings.contactEmail && (
                        <a
                          href={`mailto:${settings.contactEmail}`}
                          className="btn-night-outline inline-flex items-center gap-1.5 rounded-[var(--radius-control)] px-3.5 py-2 text-xs font-semibold"
                        >
                          <Mail className="h-3.5 w-3.5" /> {settings.contactEmail}
                        </a>
                      )}
                      {!settings.telegramHandle && !settings.contactEmail && supportContact && (
                        <span className="font-mono-tech text-xs text-[var(--gold)]">{supportContact}</span>
                      )}
                    </div>
                  </div>
                ) : (
                <form id="cart-checkout-form" onSubmit={handlePlaceOrder} className="space-y-3 pb-2">
                  {checkoutError && (
                    <div role="alert" className="commerce-error">
                      {checkoutError}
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

                  {/* Exchange Payment Methods (Карта через Stripe & PayPal — only enabled & validated methods) */}
                  {activeExMethod ? (
                    <div className="space-y-2">
                      <h3 className="ticket-eyebrow">
                        {lang === 'ru' ? 'Способ оплаты' : 'Payment Method'} ({orderCurrency})
                      </h3>
                      <div className="grid grid-cols-1 gap-2">
                        {exchangeMethods.map((m) => {
                          const provKey = `exchange:${m.id}`;
                          const isSelected = selectedProvider === provKey;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              data-testid={`exchange-method-${m.id}`}
                              onClick={() => setPreferredProvider(provKey)}
                              disabled={!eligibleMethods.includes(m) || submitting}
                              aria-pressed={isSelected}
                              className="payment-choice flex flex-col gap-1 px-3.5 py-2.5 text-left disabled:opacity-60"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-2 text-xs font-bold">
                                  {isSelected ? <Check size={16} /> : <CreditCard size={16} />}
                                  <span>{lang === 'ru' ? m.label : m.labelEn}</span>
                                </span>
                                {!directMethods.includes(m) ? (
                                  <span className="rounded-[3px] border border-[var(--gold)]/35 bg-[var(--gold)]/12 px-1.5 py-0.5 font-mono-tech text-[9px] text-[var(--gold)]">
                                    {isLinkRequestFlow
                                      ? lang === 'ru' ? 'Запрос ссылки' : 'Link Request'
                                      : lang === 'ru' ? 'Недоступно для заказа' : 'Unavailable for this order'}
                                  </span>
                                ) : null}
                              </div>
                              <span className="text-xs leading-snug text-[var(--low)]">
                                {lang === 'ru' ? m.walletHintRu : m.walletHintEn}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : availableProviders.length > 1 || (legacyProvider && legacyProvider.id !== 'manual') ? (
                    <div className="space-y-1.5">
                      <h3 className="ticket-eyebrow">
                        {t.cart.paymentMethodLabel}
                      </h3>
                      <div className="grid grid-cols-1 gap-1.5">
                        {availableProviders.map((prov) => (
                          <button
                            key={prov.id}
                            type="button"
                            onClick={() => setPreferredProvider(prov.id)}
                            disabled={submitting}
                            aria-pressed={selectedProvider === prov.id}
                            className="payment-choice flex items-center justify-between px-3 py-2 text-left text-xs font-semibold"
                          >
                            <span className="inline-flex items-center gap-2">
                              {selectedProvider === prov.id ? <Check size={16} /> : <CreditCard size={16} />}
                              <span>{prov.id === 'manual' ? t.cart.payManual : prov.name}</span>
                            </span>
                            {prov.mode === 'test' && (
                              <span className="rounded-[3px] bg-[var(--gold)]/15 px-1.5 py-0.5 font-mono-tech text-[9px] uppercase text-[var(--gold)]">
                                TEST
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {(() => {
                    const hasManualWav = items.some(
                      (it) => it.licenseKey === 'wav' && it.beat.tierFulfillment?.wav === 'manual_extra'
                    );
                    const hasManualStems = items.some(
                      (it) =>
                        (it.licenseKey === 'stems' || it.licenseKey === 'unlimited') &&
                        it.beat.tierFulfillment?.[it.licenseKey] === 'manual_extra'
                    );
                    const hasManualExtra = hasManualWav || hasManualStems;
                    const emailTarget = email.trim();
                    const manualDescRu = hasManualStems
                      ? 'Мастер WAV и архив дорожек (ZIP)'
                      : 'Мастер WAV';
                    const manualDescEn = hasManualStems
                      ? 'Master WAV and Stems ZIP'
                      : 'Master WAV';
                    return (
                      <div data-testid="cart-manual-verification-notice" aria-live="polite" className="cart-delivery space-y-1.5">
                        <p>
                          {isLinkRequestFlow && (lang === 'ru'
                            ? 'Когда ссылка будет готова, она появится на странице заказа. Уведомим по email. '
                            : 'We’ll email you when the payment link is ready on your order page. ')}
                          {activeExMethod && !isLinkRequestFlow && (lang === 'ru'
                            ? 'Ссылка на оплату появится сразу на странице заказа. '
                            : 'Your payment link will appear immediately on your order page. ')}
                          {hasManualExtra
                            ? lang === 'ru'
                              ? 'Без регистрации. После подтверждения оплаты владельцем чистый MP3 и именная PDF-лицензия откроются автоматически.'
                              : 'No account required. After the owner confirms payment, your clean MP3 and personalized PDF license unlock automatically.'
                            : lang === 'ru'
                            ? 'Без регистрации. После подтверждения оплаты владельцем откроются файлы и именная PDF-лицензия.'
                            : 'No account required. Your files and personalized PDF license unlock after the owner confirms payment.'}
                        </p>
                        {hasManualExtra && (
                          <p data-testid="cart-manual-files-notice" className="font-medium text-[var(--gold)]">
                            {lang === 'ru'
                              ? `${manualDescRu} продюсер отправит отдельно на указанный email${emailTarget ? ` (${emailTarget})` : ' из заказа'}.`
                              : `The producer will separately send ${manualDescEn} to ${emailTarget ? emailTarget : 'the delivery email from your order'}.`}
                          </p>
                        )}
                      </div>
                    );
                  })()}

                  <h3 className="ticket-eyebrow pt-2">{lang === 'ru' ? 'Данные покупателя' : 'Buyer details'}</h3>
                  <div>
                    <label htmlFor="cartdrawer-artistName" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {t.cart.artistName}
                    </label>
                    <input
                      id="cartdrawer-artistName"
                      required
                      value={artistName}
                      onChange={(e) => setArtistName(e.target.value)}
                      placeholder={t.cart.artistPlaceholder}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="cartdrawer-email" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {t.cart.emailLabel}
                    </label>
                    <input
                      id="cartdrawer-email"
                      required
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t.cart.emailPlaceholder}
                      className={inputClass}
                    />
                  </div>
                  <div className="cart-contact grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <label htmlFor="cartdrawer-socialHandle" className="mb-1 block text-xs font-medium text-[var(--fg)] truncate">
                        {t.cart.handleLabel}
                      </label>
                      <input
                        id="cartdrawer-socialHandle"
                        value={socialHandle}
                        onChange={(e) => setSocialHandle(e.target.value)}
                        placeholder={t.cart.handlePlaceholder}
                        className={inputClass}
                      />
                    </div>
                    <div className="min-w-0">
                      <label htmlFor="cartdrawer-contactChannel" className="mb-1 block text-xs font-medium text-[var(--fg)] truncate">
                        {t.cart.preferredDm}
                      </label>
                      <select
                        id="cartdrawer-contactChannel"
                        value={contactChannel}
                        aria-label={t.cart.preferredDm}
                        data-testid="cart-contact-channel-select"
                        onChange={(e) =>
                          setContactChannel(e.target.value as 'telegram' | 'instagram' | 'email')
                        }
                        className={`${inputClass} cursor-pointer`}
                      >
                        <option value="telegram">Telegram</option>
                        <option value="instagram">Instagram</option>
                        <option value="email">Email</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="cartdrawer-notes" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {lang === 'ru' ? 'Комментарий (необязательно)' : 'Comment (optional)'}
                    </label>
                    <input
                      id="cartdrawer-notes"
                      value={notes}
                      data-testid="cart-order-comment-input"
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={lang === 'ru' ? 'Комментарий' : 'Note'}
                      className={inputClass}
                    />
                    <p className="mt-1 text-[10px] leading-snug text-[var(--low)]">
                      {lang === 'ru'
                        ? 'Пожелания по заказу или альтернативный контакт'
                        : 'Optional order note or alternative contact'}
                    </p>
                  </div>
                </form>
                )}
              </>
            )}
          </div>

          {/* Sticky Bottom Checkout CTA */}
          {totalCartCount > 0 && !confirmedOrder && !paymentsUnavailable && (() => {
            const ctaText = submitting
              ? t.cart.creatingOrder
              : isLinkRequestFlow
              ? `${lang === 'ru' ? 'Запросить ссылку на оплату' : 'Request Payment Link'} · ${formatMoney(finalTotal)} ${orderCurrency}`
              : activeExMethod
              ? `${lang === 'ru' ? 'Перейти к оплате' : 'Proceed to Payment'} · ${activeExMethod.id === 'paypal' ? 'PayPal' : 'Stripe'} · ${formatMoney(finalTotal)} ${orderCurrency}`
              : selectedProvider === 'sandbox'
              ? `${t.cart.paySandbox} · ${formatMoney(finalTotal)}`
              : `${t.cart.payOnline} · ${formatMoney(finalTotal)}`;

            const hasUnavailableItem = items.some((it) => !isTierAvailableForBeat(it.beat, it.licenseKey));
            return (
              <div className="commerce-actions shrink-0 px-5 py-3.5 pb-safe space-y-2">
                {hasUnavailableItem && (
                  <p role="alert" className="text-xs font-medium text-amber-300">
                    {lang === 'ru'
                      ? 'В корзине есть тарифы с неготовыми файлами — выберите доступный тариф или удалите их перед оплатой.'
                      : 'Some cart items have unavailable master files — switch to an available tier or remove them to continue.'}
                  </p>
                )}
                {providerChanged && (
                  <p role="status" className="text-xs text-[var(--gold)]">
                    {lang === 'ru' ? 'Способ оплаты изменился. Проверьте выбор перед продолжением.'
                      : 'The payment method changed. Check the selection before continuing.'}
                  </p>
                )}
                <button
                  type="submit"
                  form="cart-checkout-form"
                  data-testid="cart-checkout-submit-btn"
                  disabled={submitting || hasUnavailableItem}
                  aria-busy={submitting}
                  className="btn-accent inline-flex min-h-12 w-full items-center justify-center gap-2 px-3 py-2 text-xs sm:text-sm font-bold disabled:opacity-50 cursor-pointer text-center"
                >
                  {ctaText}
                </button>
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      onNavigate?.('/my-orders');
                    }}
                    className="text-xs text-[var(--low)] hover:text-[var(--gold)] underline underline-offset-2 cursor-pointer"
                  >
                    {lang === 'ru' ? 'Уже покупали? Восстановить покупку' : 'Already purchased? Restore purchase'}
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      </div>
    </ModalPortal>
  );
};
