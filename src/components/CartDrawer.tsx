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
import type {
  ExchangeMethodId,
  LicenseTier,
  Order,
  PaymentProvidersSummary,
  PublicExchangePaymentsSummary,
  StoreSettings,
} from '../types/store';
import {
  buildChannelLinks,
  buildOrderSummaryText,
  calculateCartSummary,
  formatMoney,
} from '../utils/cartDeals';
import { localizeLicenseTier } from '../utils/licenseI18n';
import { ModalPortal } from './ModalPortal';

interface CartDrawerProps {
  licenses: LicenseTier[];
  settings: StoreSettings;
  paymentProviders?: PaymentProvidersSummary;
  exchangePayments?: PublicExchangePaymentsSummary;
  onNavigate?: (path: string) => void;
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
  const hasExchangeMethods = exchangeMethods.length > 0;
  const allowManualLinkRequest = exchangePayments?.allowManualLinkRequest !== false;
  const orderCurrency = exchangePayments?.currency || 'USD';
  const supportContact =
    exchangePayments?.supportContact ||
    settings.telegramHandle ||
    settings.contactEmail ||
    '';

  // Payment method selection (prefers configured exchange methods, otherwise online/manual fallback)
  const availableProviders = paymentProviders?.providers || [
    { id: 'manual' as const, name: t.cart.payManual, mode: 'live' as const, available: true },
  ];
  const hasOnlineProvider = availableProviders.some((p) => p.id !== 'manual');
  const paymentsUnavailable = !hasExchangeMethods && !hasOnlineProvider && !allowManualLinkRequest;
  const [selectedProvider, setSelectedProvider] = useState<string>(
    hasExchangeMethods ? `exchange:${exchangeMethods[0].id}` : 'manual'
  );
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

  useEffect(() => {
    const validIds = [
      ...exchangeMethods.map((m) => `exchange:${m.id}`),
      ...availableProviders.map((p) => p.id),
    ];
    if (!validIds.includes(selectedProvider)) {
      setSelectedProvider(
        exchangeMethods.length > 0 ? `exchange:${exchangeMethods[0].id}` : availableProviders[0]?.id || 'manual'
      );
    }
  }, [availableProviders, exchangeMethods, selectedProvider]);

  // Regenerate idempotency key only when cart composition changes (protects against double-clicks!)
  useEffect(() => {
    setCheckoutIdemKey(`ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  }, [items, packItems, selectedProvider]);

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

  if (!isOpen) return null;

  const leaseTiers = licenses
    .filter((l) => l.key !== 'exclusive')
    .map((l) => localizeLicenseTier(l, lang));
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

  const handlePlaceOrder = async (e: React.FormEvent, explicitExchangeMethod?: ExchangeMethodId) => {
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
    const chosenExchangeMethod: ExchangeMethodId | 'manual_request' | null = explicitExchangeMethod
      ? explicitExchangeMethod
      : selectedProvider.startsWith('exchange:')
      ? (selectedProvider.replace('exchange:', '') as ExchangeMethodId)
      : selectedProvider === 'manual' && allowManualLinkRequest
      ? 'manual_request'
      : null;

    try {
      if (chosenExchangeMethod) {
        const res = await createExchangeOrderApi({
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
    'w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-[#B9FF38]/50';

  return (
    <ModalPortal isOpen={isOpen} onClose={handleClose} zIndexClass="z-[120]">
      <div
        onClick={handleClose}
        className="flex h-[100dvh] w-full justify-end bg-black/78 backdrop-blur-sm"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.cart.title}
          onClick={(e) => e.stopPropagation()}
          className="flex h-[100dvh] w-full max-w-md flex-col border-l border-white/12 bg-[#0C0C10] shadow-2xl"
        >
          {/* Sticky Header */}
          <div className="flex items-center justify-between border-b border-white/10 px-5 py-4 shrink-0">
            <div className="flex items-center gap-2.5">
              <ShoppingBag className="h-4 w-4 text-[#B9FF38]" />
              <h2 className="font-display text-base font-bold text-white">
                {t.cart.title} ({totalCartCount})
              </h2>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label={t.cart.closeCart}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-5 pt-4 pb-8 scroll-pb-24 space-y-4">
            {/* Dynamic Bundle Deal Progress Bar (0/1/2/3+ beats) */}
            {!confirmedOrder && summary.upsellMessage && (
              <div
                className={`rounded-2xl border p-3.5 transition-all ${
                  summary.upsellProgress?.unlocked
                    ? 'border-[#B9FF38]/50 bg-[#B9FF38]/12'
                    : 'border-[#B9FF38]/25 bg-[#B9FF38]/[0.06]'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-bold text-[#B9FF38]">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span>{summary.upsellMessage}</span>
                </div>
                {summary.upsellProgress && (
                  <>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-[#B9FF38] transition-all duration-300"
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
                            ?.scrollIntoView({ behavior: 'smooth' });
                        }}
                        className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-white underline decoration-[#B9FF38]/60 underline-offset-2 hover:text-[#B9FF38] cursor-pointer"
                      >
                        {lang === 'ru' ? 'Выбрать бит из каталога →' : 'Pick a beat from catalog →'}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {confirmedOrder ? (
              <div className="space-y-4 rounded-2xl border border-[#B9FF38]/35 bg-[#B9FF38]/[0.05] p-4">
                <div>
                  <span className="font-mono-tech text-[11px] font-bold text-[#B9FF38]">
                    {t.cart.orderConfirmed} • #{confirmedOrder.orderCode}
                  </span>
                  <h3 className="font-display mt-1 text-lg font-bold text-white">
                    {t.cart.completePaymentTitle}
                  </h3>
                  {settings.paymentInstructions && (
                    <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
                      {settings.paymentInstructions}
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-white/10 bg-black/45 p-3 font-mono-tech text-[11px] text-zinc-300 whitespace-pre-wrap">
                  {summaryText}
                </div>

                <div className="grid grid-cols-1 gap-2">
                  {channelLinks?.telegramUrl && (
                    <a
                      href={channelLinks.telegramUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-accent inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold"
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
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/10 py-2.5 text-xs font-bold text-white hover:bg-white/20"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> {t.cart.sendInstagram}
                    </a>
                  )}
                  {channelLinks?.emailUrl && (
                    <a
                      href={channelLinks.emailUrl}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10"
                    >
                      <Mail className="h-3.5 w-3.5" /> {t.cart.sendEmail}
                    </a>
                  )}
                  {settings.paypalMeUrl && (
                    <a
                      href={`${settings.paypalMeUrl.replace(/\/$/, '')}/${confirmedOrder.total}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0070BA] py-2.5 text-xs font-bold text-white hover:opacity-90"
                    >
                      <CreditCard className="h-3.5 w-3.5" /> PayPal {formatMoney(confirmedOrder.total)}
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={handleCopySummary}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-black/30 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
                  >
                    {copiedSummary ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#B9FF38]" /> {t.cart.copiedSummary}
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> {t.cart.copySummary}
                      </>
                    )}
                  </button>
                </div>

                <p className="rounded-xl border border-amber-400/25 bg-amber-500/[0.06] px-3 py-2 text-[11px] leading-snug text-amber-100">
                  {lang === 'ru'
                    ? 'Персональный PDF-договор и чистые файлы без тегов откроются и придут на email автоматически после ручного подтверждения оплаты владельцем.'
                    : 'Your personalized PDF license and untagged files unlock and arrive by email automatically after the owner manually confirms payment.'}
                </p>

                {!user && (
                  <div className="rounded-xl border border-white/10 bg-black/35 p-3 text-center">
                    <p className="text-[11px] text-zinc-400">{t.cart.createAccountPrompt}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        openAuthModal('register');
                      }}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-bold text-zinc-950 hover:bg-zinc-200 cursor-pointer"
                    >
                      <UserPlus className="h-3.5 w-3.5" /> {t.cart.createAccountCta}
                    </button>
                  </div>
                )}
              </div>
            ) : totalCartCount === 0 ? (
              <div className="py-12 text-center">
                <ShoppingBag className="mx-auto h-9 w-9 text-zinc-600" />
                <h3 className="font-display mt-3 text-base font-bold text-white">
                  {t.cart.emptyTitle}
                </h3>
                <p className="mt-1 text-xs text-zinc-400">{t.cart.emptyDesc}</p>
              </div>
            ) : (
              <>
                {/* Beat Pack Items in Cart */}
                {packItems.length > 0 && (
                  <div className="space-y-2.5 mb-2.5">
                    {packItems.map((entry) => (
                      <div
                        key={entry.pack.id}
                        className="rounded-2xl border border-[#B9FF38]/35 bg-[#B9FF38]/[0.04] p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="inline-block rounded bg-[#B9FF38] px-1.5 py-0.5 font-mono-tech text-[9px] font-bold text-[#070709] uppercase">
                              BEAT PACK • {entry.pack.beatIds.length} {t.v3.beatsCountShort}
                            </span>
                            <p className="font-display mt-1 truncate text-sm font-bold text-white">
                              {entry.pack.title}
                            </p>
                            <p className="font-mono-tech text-[11px] text-zinc-400 uppercase">
                              {entry.licenseKey}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <div className="text-right">
                              <p className="font-mono-tech text-sm font-bold text-[#B9FF38]">
                                {formatMoney(entry.price)}
                              </p>
                              {entry.standardPrice > entry.price && (
                                <p className="font-mono-tech text-[10px] text-zinc-500 line-through">
                                  {formatMoney(entry.standardPrice)}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => removePack(entry.pack.id)}
                              aria-label={t.cart.removeItem}
                              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-rose-400 cursor-pointer"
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
                      className={`rounded-2xl border p-3 transition-all ${
                        isFreeBogo
                          ? 'border-[#B9FF38]/40 bg-[#B9FF38]/[0.05]'
                          : 'border-white/10 bg-[#141419]'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <img
                          src={item.beat.coverUrl}
                          alt={item.beat.title}
                          className="h-12 w-12 shrink-0 rounded-xl object-cover border border-white/10"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-display truncate text-sm font-bold text-white">
                                {item.beat.title}
                              </p>
                              <p className="font-mono-tech text-[10px] text-zinc-400">
                                {item.licenseKey === 'mp3'
                                  ? 'MP3 + PDF'
                                  : item.licenseKey === 'wav'
                                  ? 'WAV + MP3 + PDF'
                                  : 'Stems + WAV + MP3 + PDF'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeItem(item.beat.id)}
                              aria-label={t.cart.removeItem}
                              className="rounded-lg p-1 text-zinc-500 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          <div className="mt-2.5 flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-medium text-zinc-400">
                                {lang === 'ru' ? 'Тариф' : 'License'}
                              </span>
                              <div className="shrink-0 text-right font-mono-tech" data-testid={`cart-item-price-${item.beat.id}`}>
                                {isFreeBogo ? (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] text-zinc-500 line-through">
                                      {formatMoney(unitPrice)}
                                    </span>
                                    <span className="rounded bg-[#B9FF38] px-1.5 py-0.5 text-[10px] font-extrabold text-[#070709]">
                                      {t.cart.freeBadge}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-xs font-bold text-white whitespace-nowrap">
                                    {formatMoney(finalPrice)}
                                  </span>
                                )}
                              </div>
                            </div>

                            <select
                              aria-label={`${item.beat.title} ${lang === 'ru' ? 'лицензия' : 'license'}`}
                              value={item.licenseKey}
                              onChange={(e) =>
                                updateLicense(item.beat.id, e.target.value as LeaseLicenseKey)
                              }
                              className="w-full min-w-0 rounded-lg border border-white/10 bg-black/50 px-2.5 py-2 text-xs font-medium text-zinc-200 outline-none focus:border-[#B9FF38]/50 cursor-pointer"
                            >
                              {leaseTiers.map((tier) => (
                                <option key={tier.key} value={tier.key}>
                                  {tier.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Promo Code */}
                <div className="rounded-2xl border border-white/10 bg-[#121217] p-3.5 space-y-2">
                  <label className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                    <Tag className="h-3.5 w-3.5 text-[#B9FF38]" /> {t.cart.promoLabel}
                  </label>
                  {appliedPromo ? (
                    <div className="flex items-center justify-between rounded-xl border border-[#B9FF38]/35 bg-[#B9FF38]/10 px-3 py-2 text-xs">
                      <span className="font-mono-tech font-bold text-[#B9FF38]">
                        {appliedPromo.code} (
                        {appliedPromo.discountType === 'percent'
                          ? `${appliedPromo.value}% OFF`
                          : `${formatMoney(appliedPromo.value)} OFF`}
                        )
                      </span>
                      <button
                        type="button"
                        onClick={() => setAppliedPromo(null)}
                        className="text-[11px] text-zinc-300 hover:text-white cursor-pointer"
                      >
                        {t.cart.remove}
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        value={promoInput}
                        onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                        placeholder={t.cart.promoPlaceholder}
                        className={`${inputClass} font-mono-tech uppercase`}
                      />
                      <button
                        type="button"
                        disabled={validatingPromo || !promoInput.trim()}
                        onClick={handleApplyPromo}
                        className="shrink-0 rounded-xl border border-white/15 bg-white/10 px-3.5 text-xs font-bold text-white hover:bg-white/20 disabled:opacity-40 cursor-pointer"
                      >
                        {t.cart.apply}
                      </button>
                    </div>
                  )}
                  {promoError && <p className="text-[11px] text-rose-300">{promoError}</p>}
                </div>

                {/* Totals Breakdown */}
                <div className="rounded-2xl border border-white/10 bg-black/40 p-3.5 space-y-1.5 text-xs">
                  <div className="flex justify-between text-zinc-400">
                    <span>{t.cart.subtotal}</span>
                    <span className="font-mono-tech">{formatMoney(summary.subtotal)}</span>
                  </div>
                  {activeDiscount > 0 && (
                    <div className="flex justify-between text-[#B9FF38] font-semibold">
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
                  <div className="flex justify-between border-t border-white/10 pt-2 text-sm font-bold text-white">
                    <span>{t.cart.total}</span>
                    <span className="font-mono-tech text-[#B9FF38]">{formatMoney(finalTotal)}</span>
                  </div>
                </div>

                {/* Guest / User Checkout Form or Support Fallback when all payment methods & link requests are disabled */}
                {paymentsUnavailable ? (
                  <div
                    data-testid="cart-payments-unavailable"
                    className="rounded-2xl border border-amber-400/35 bg-amber-500/[0.08] p-4 space-y-3"
                  >
                    <p className="text-xs font-bold text-amber-200">
                      {lang === 'ru'
                        ? 'Онлайн-оплата и запрос ссылок сейчас временно отключены'
                        : 'Online payment and payment link requests are temporarily paused'}
                    </p>
                    <p className="text-[11px] leading-relaxed text-zinc-300">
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
                          className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold"
                        >
                          <Send className="h-3.5 w-3.5" /> Telegram (@{settings.telegramHandle.replace(/^@/, '')})
                        </a>
                      )}
                      {settings.contactEmail && (
                        <a
                          href={`mailto:${settings.contactEmail}`}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20"
                        >
                          <Mail className="h-3.5 w-3.5" /> {settings.contactEmail}
                        </a>
                      )}
                      {!settings.telegramHandle && !settings.contactEmail && supportContact && (
                        <span className="font-mono-tech text-xs text-[#B9FF38]">{supportContact}</span>
                      )}
                    </div>
                  </div>
                ) : (
                <form id="cart-checkout-form" onSubmit={handlePlaceOrder} className="space-y-2.5 pb-2">
                  <p className="text-[11px] text-zinc-400">{t.cart.guestNote}</p>

                  {checkoutError && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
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
                  {hasExchangeMethods ? (
                    <div className="space-y-2">
                      <label className="block text-[11px] font-semibold text-zinc-200">
                        {lang === 'ru' ? 'Способ оплаты' : 'Payment Method'} ({orderCurrency})
                      </label>
                      <div className="grid grid-cols-1 gap-2">
                        {exchangeMethods.map((m) => {
                          const provKey = `exchange:${m.id}`;
                          const isSelected = selectedProvider === provKey;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              data-testid={`exchange-method-${m.id}`}
                              onClick={() => setSelectedProvider(provKey)}
                              className={`flex flex-col gap-1 rounded-xl border px-3.5 py-2.5 text-left transition-all cursor-pointer ${
                                isSelected
                                  ? 'border-[#B9FF38] bg-[#B9FF38]/10 text-white'
                                  : 'border-white/10 bg-black/35 text-zinc-300 hover:border-white/25'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-2 text-xs font-bold">
                                  <CreditCard className="h-3.5 w-3.5 text-[#B9FF38]" />
                                  <span>{lang === 'ru' ? m.label : m.labelEn}</span>
                                </span>
                                {m.amountMode === 'unknown' ||
                                (m.amountMode === 'fixed' &&
                                  m.fixedAmountCents !== Math.round(finalTotal * 100)) ? (
                                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono-tech text-[9px] text-amber-300">
                                    {lang === 'ru' ? 'Запрос ссылки' : 'Link Request'}
                                  </span>
                                ) : null}
                              </div>
                              <span className="text-[10px] leading-snug text-zinc-400">
                                {lang === 'ru' ? m.walletHintRu : m.walletHintEn}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : availableProviders.length > 1 ? (
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-medium text-zinc-300">
                        {t.cart.paymentMethodLabel}
                      </label>
                      <div className="grid grid-cols-1 gap-1.5">
                        {availableProviders.map((prov) => (
                          <button
                            key={prov.id}
                            type="button"
                            onClick={() => setSelectedProvider(prov.id)}
                            className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-all cursor-pointer ${
                              selectedProvider === prov.id
                                ? 'border-[#B9FF38] bg-[#B9FF38]/10 text-white'
                                : 'border-white/10 bg-black/35 text-zinc-300 hover:border-white/25'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2">
                              <CreditCard className="h-3.5 w-3.5 text-[#B9FF38]" />
                              <span>{prov.id === 'manual' ? t.cart.payManual : prov.name}</span>
                            </span>
                            {prov.mode === 'test' && (
                              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono-tech text-[9px] uppercase text-amber-300">
                                TEST
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* Clear pre-checkout manual verification & link-delivery notice (ALWAYS visible!) */}
                  <div
                    data-testid="cart-manual-verification-notice"
                    className="rounded-xl border border-amber-400/25 bg-amber-500/[0.06] px-3 py-2.5 text-[11px] leading-relaxed text-amber-100 space-y-1"
                  >
                    <p>
                      {lang === 'ru'
                        ? 'Владелец вручную проверяет оплату до выдачи. После подтверждения поступления файлы и именной PDF-договор автоматически придут на ваш email и откроются на странице заказа.'
                        : 'The owner manually verifies every payment before delivery. Once confirmed, your files and personal PDF license automatically arrive by email and unlock on your order page.'}
                    </p>
                    {(!hasExchangeMethods ||
                      (selectedProvider.startsWith('exchange:') &&
                        (() => {
                          const m = exchangeMethods.find((x) => `exchange:${x.id}` === selectedProvider);
                          return Boolean(
                            m &&
                              (m.amountMode === 'unknown' ||
                                (m.amountMode === 'fixed' &&
                                  m.fixedAmountCents !== Math.round(finalTotal * 100)))
                          );
                        })())) && (
                      <p className="text-zinc-300">
                        {lang === 'ru'
                          ? 'При ручном запросе ссылка на оплату появится на защищённой странице вашего заказа и придёт на указанный email.'
                          : 'When requesting a payment link, the link will appear on your protected order page and be sent to your email.'}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-300">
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
                    <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                      {t.cart.emailLabel}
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
                  <div className="grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <label className="mb-1 block text-[11px] font-medium text-zinc-300 truncate">
                        {t.cart.handleLabel}
                      </label>
                      <input
                        value={socialHandle}
                        onChange={(e) => setSocialHandle(e.target.value)}
                        placeholder={t.cart.handlePlaceholder}
                        className={inputClass}
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="mb-1 block text-[11px] font-medium text-zinc-300 truncate">
                        {t.cart.preferredDm}
                      </label>
                      <select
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
                    <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                      {lang === 'ru' ? 'Комментарий к заказу (необязательно)' : 'Order comment (optional)'}
                    </label>
                    <input
                      value={notes}
                      data-testid="cart-order-comment-input"
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={lang === 'ru' ? 'Пожелания по заказу или альтернативный контакт' : 'Optional note or contact preference'}
                      className={inputClass}
                    />
                  </div>
                </form>
                )}
              </>
            )}
          </div>

          {/* Sticky Bottom Checkout CTA */}
          {totalCartCount > 0 && !confirmedOrder && !paymentsUnavailable && (() => {
            const activeExMethod = selectedProvider.startsWith('exchange:')
              ? exchangeMethods.find((m) => `exchange:${m.id}` === selectedProvider)
              : null;
            const needsCustomLink = Boolean(
              activeExMethod &&
                (activeExMethod.amountMode === 'unknown' ||
                  (activeExMethod.amountMode === 'fixed' &&
                    activeExMethod.fixedAmountCents !== Math.round(finalTotal * 100)))
            );
            const ctaText = submitting
              ? t.cart.creatingOrder
              : activeExMethod
              ? needsCustomLink
                ? `${lang === 'ru' ? 'Запросить ссылку на оплату' : 'Request Payment Link'} · ${formatMoney(finalTotal)} ${orderCurrency}`
                : `${lang === 'ru' ? 'Перейти к оплате' : 'Proceed to Payment'} · ${formatMoney(finalTotal)} ${orderCurrency}`
              : selectedProvider === 'sandbox'
              ? `${t.cart.paySandbox} · ${formatMoney(finalTotal)}`
              : selectedProvider !== 'manual'
              ? `${t.cart.payOnline} · ${formatMoney(finalTotal)}`
              : `${lang === 'ru' ? 'Запросить ссылку на оплату' : 'Request Payment Link'} · ${formatMoney(finalTotal)}`;

            return (
              <div className="shrink-0 border-t border-white/10 bg-[#0A0A0E] px-5 py-3.5 pb-safe space-y-2">
                <button
                  type="submit"
                  form="cart-checkout-form"
                  data-testid="cart-checkout-submit-btn"
                  disabled={submitting}
                  className="btn-accent inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold disabled:opacity-50 cursor-pointer text-center"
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
                    className="text-[11px] text-zinc-400 hover:text-[#B9FF38] underline underline-offset-2 cursor-pointer"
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
