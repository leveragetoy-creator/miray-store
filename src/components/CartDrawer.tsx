import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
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
  getOrderContractPdfUrl,
  submitOrder,
  validatePromoCode,
  type ValidatePromoResponse,
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCart, type LeaseLicenseKey } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type { LicenseTier, Order, StoreSettings } from '../types/store';
import {
  buildChannelLinks,
  buildOrderSummaryText,
  calculateCartSummary,
  formatMoney,
} from '../utils/cartDeals';

interface CartDrawerProps {
  licenses: LicenseTier[];
  settings: StoreSettings;
}

export const CartDrawer: React.FC<CartDrawerProps> = ({ licenses, settings }) => {
  const { user, openAuthModal } = useAuth();
  const { items, isOpen, setIsOpen, removeItem, updateLicense, clearCart } = useCart();
  const { t } = useLanguage();
  const { showToast } = useToast();

  const [artistName, setArtistName] = useState(user?.artistName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [socialHandle, setSocialHandle] = useState(user?.socialHandle || '');
  const [contactChannel, setContactChannel] = useState<'telegram' | 'instagram' | 'email'>('telegram');
  const [notes, setNotes] = useState('');
  const [website, setWebsite] = useState(''); // anti-spam honeypot
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);
  const [guestAccessToken, setGuestAccessToken] = useState<string | undefined>(undefined);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const idempotencyKeyRef = useRef<string>('');

  // Promo code state
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<ValidatePromoResponse | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [validatingPromo, setValidatingPromo] = useState(false);

  useEffect(() => {
    if (user) {
      setArtistName((prev) => prev || user.artistName);
      setEmail((prev) => prev || user.email);
      setSocialHandle((prev) => prev || user.socialHandle || '');
    }
  }, [user]);

  useEffect(() => {
    if (!isOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isOpen, setIsOpen]);

  const summary = calculateCartSummary(items, licenses, settings.bulkDeal, settings.dealConfig);

  // Reset idempotency key when cart contents change
  useEffect(() => {
    idempotencyKeyRef.current = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }, [items.length, summary.subtotal, appliedPromo?.code]);

  // Re-validate promo if cart subtotal/items change while applied
  useEffect(() => {
    if (!appliedPromo) return;
    if (summary.subtotal <= 0) {
      setAppliedPromo(null);
      return;
    }
    let active = true;
    const payloadItems = summary.pricedItems.map((e) => ({
      licenseKey: e.item.licenseKey,
      price: e.unitPrice,
    }));
    validatePromoCode(appliedPromo.code, summary.subtotal, payloadItems)
      .then((res) => {
        if (active) setAppliedPromo(res);
      })
      .catch((err) => {
        if (active) {
          setAppliedPromo(null);
          setPromoError(err instanceof Error ? err.message : 'Promo no longer valid.');
        }
      });
    return () => {
      active = false;
    };
  }, [summary.subtotal, appliedPromo?.code]);

  if (!isOpen) return null;

  // Anti-stacking preview matching server calculation (best single discount: promo OR bundle)
  const bundleDiscount = summary.discount;
  const promoDiscount = appliedPromo ? appliedPromo.discountAmount : 0;
  const usePromo = promoDiscount > 0 && promoDiscount >= bundleDiscount;
  const effectiveDiscount = usePromo ? promoDiscount : bundleDiscount;
  const finalTotal = Math.max(0, Number((summary.subtotal - effectiveDiscount).toFixed(2)));

  const handleApplyPromo = async () => {
    const clean = promoInput.trim().toUpperCase();
    if (!clean) return;
    setPromoError(null);
    setValidatingPromo(true);
    try {
      const payloadItems = summary.pricedItems.map((e) => ({
        licenseKey: e.item.licenseKey,
        price: e.unitPrice,
      }));
      const res = await validatePromoCode(clean, summary.subtotal, payloadItems);
      setAppliedPromo(res);
      setPromoInput(res.code);
      showToast(`Promo ${res.code} applied!`, 'success');
    } catch (err) {
      setAppliedPromo(null);
      setPromoError(err instanceof Error ? err.message : 'Invalid promo code.');
    } finally {
      setValidatingPromo(false);
    }
  };

  const handleRemovePromo = () => {
    setAppliedPromo(null);
    setPromoInput('');
    setPromoError(null);
  };

  const leaseTiers = licenses.filter(
    (l): l is LicenseTier & { key: LeaseLicenseKey } => l.key !== 'exclusive'
  );

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (summary.pricedItems.length === 0) return;
    setError(null);
    setSubmitting(true);
    try {
      const orderItems = summary.pricedItems.map((entry) => ({
        beatId: entry.item.beat.id,
        beatTitle: entry.item.beat.title,
        licenseKey: entry.item.licenseKey,
        licenseName: entry.licenseTier?.name || entry.item.licenseKey.toUpperCase(),
        price: entry.unitPrice,
        isFreeBogo: !usePromo && entry.isFreeBogo,
      }));

      const { order, guestAccessToken: gToken } = await submitOrder({
        type: 'order',
        artistName,
        email,
        socialHandle,
        contactChannel,
        notes,
        items: orderItems,
        subtotal: summary.subtotal,
        discount: effectiveDiscount,
        total: finalTotal,
        promoCode: usePromo ? appliedPromo?.code : undefined,
        idempotencyKey: idempotencyKeyRef.current,
        website,
      });

      setConfirmedOrder(order);
      setGuestAccessToken(gToken);
      setAppliedPromo(null);
      setPromoInput('');
      setPromoError(null);
      clearCart();
      showToast(`Order #${order.orderCode} created!`, 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const orderSummaryText = confirmedOrder
    ? buildOrderSummaryText({
        orderCode: confirmedOrder.orderCode,
        artistName: confirmedOrder.artistName,
        email: confirmedOrder.email,
        socialHandle: confirmedOrder.socialHandle,
        items: confirmedOrder.items,
        subtotal: confirmedOrder.subtotal,
        discount: confirmedOrder.discount,
        total: confirmedOrder.total,
        promoCode: confirmedOrder.promoCode,
        dealLabel: confirmedOrder.dealLabel,
        storeName: settings.storeName,
        notes: confirmedOrder.notes,
      })
    : '';

  const links = confirmedOrder ? buildChannelLinks(settings, orderSummaryText) : null;
  const paypalCheckoutUrl =
    settings.paypalMeUrl && settings.paypalMeUrl.trim()
      ? `${settings.paypalMeUrl.replace(/\/$/, '')}/${(confirmedOrder ? confirmedOrder.total : finalTotal).toFixed(2)}`
      : null;

  const handleCopySummary = () => {
    navigator.clipboard?.writeText(orderSummaryText).catch(() => {});
    setCopiedSummary(true);
    showToast(t.cart.copiedSummary, 'info');
    setTimeout(() => setCopiedSummary(false), 1800);
  };

  return (
    <div
      onClick={() => setIsOpen(false)}
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#0B0B0F] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="h-5 w-5 text-[#B9FF38]" />
            <h2 className="font-display text-lg font-bold text-white">
              {t.cart.title} ({items.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              setConfirmedOrder(null);
              setIsOpen(false);
            }}
            aria-label="Close cart"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 pb-safe space-y-4">
          {confirmedOrder ? (
            <div className="space-y-4 rounded-2xl border border-[#B9FF38]/35 bg-[#B9FF38]/[0.06] p-5">
              <div>
                <span className="font-mono-tech text-xs font-bold text-[#B9FF38]">
                  {t.cart.orderConfirmed} • #{confirmedOrder.orderCode}
                </span>
                <h3 className="font-display mt-1 text-xl font-bold text-white">
                  {t.cart.completePaymentTitle}
                </h3>
                <p className="mt-1.5 text-xs text-zinc-300 leading-relaxed">
                  {settings.paymentInstructions ||
                    'Send your order below via Telegram, Instagram DM, or Email to receive current payment details (PayPal / Cash App / Apple Pay / Crypto). Clean files & License PDF are delivered immediately after payment.'}
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/50 p-3 font-mono-tech text-[11px] text-zinc-300 whitespace-pre-wrap">
                {orderSummaryText}
              </div>

              <div className="grid grid-cols-1 gap-2">
                {links?.telegramUrl && (
                  <a
                    href={links.telegramUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-accent inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold"
                  >
                    <Send className="h-3.5 w-3.5" /> {t.cart.sendTelegram}
                  </a>
                )}

                {links?.instagramUrl && (
                  <a
                    href={links.instagramUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={handleCopySummary}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/10 py-2.5 text-xs font-bold text-white hover:bg-white/20"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> {t.cart.sendInstagram}
                  </a>
                )}

                {links?.emailUrl && (
                  <a
                    href={links.emailUrl}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10"
                  >
                    <Mail className="h-3.5 w-3.5" /> {t.cart.sendEmail}
                  </a>
                )}

                {confirmedOrder.items.length > 0 && (
                  <a
                    href={getOrderContractPdfUrl(
                      confirmedOrder.id,
                      0,
                      false,
                      !user ? guestAccessToken : undefined
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-black/40 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10"
                  >
                    <FileText className="h-3.5 w-3.5" /> {t.cart.downloadContract}
                  </a>
                )}

                <button
                  type="button"
                  onClick={handleCopySummary}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-black/30 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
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

                {paypalCheckoutUrl && (
                  <a
                    href={paypalCheckoutUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0070BA] py-2.5 text-xs font-bold text-white hover:bg-[#005ea6]"
                  >
                    <CreditCard className="h-3.5 w-3.5" /> Pay {formatMoney(confirmedOrder.total)} with PayPal.me
                  </a>
                )}
              </div>

              {/* Post-purchase optional account creation prompt for guests */}
              {!user && (
                <div className="rounded-xl border border-white/10 bg-[#121217] p-3.5 space-y-2">
                  <p className="text-xs text-zinc-300">{t.cart.createAccountPrompt}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      openAuthModal('register', 'Create an account with the same email to access your orders & downloads anytime.');
                    }}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#B9FF38]/40 bg-[#B9FF38]/10 py-2 text-xs font-bold text-[#B9FF38] hover:bg-[#B9FF38]/20 cursor-pointer"
                  >
                    <UserPlus className="h-3.5 w-3.5" /> {t.cart.createAccountCta}
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setConfirmedOrder(null);
                  setIsOpen(false);
                }}
                className="w-full text-center text-xs text-zinc-400 hover:text-white cursor-pointer pt-1"
              >
                {t.cart.continueBrowsing}
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-[#121217] text-zinc-500">
                <ShoppingBag className="h-6 w-6" />
              </div>
              <h3 className="font-display mt-4 text-base font-bold text-white">
                {t.cart.emptyTitle}
              </h3>
              <p className="mt-1 max-w-xs text-xs text-zinc-400">{t.cart.emptyDesc}</p>
            </div>
          ) : (
            <>
              {/* Dynamic Bundle Deal Progress Banner */}
              {summary.upsellMessage && (
                <div className="rounded-2xl border border-[#B9FF38]/30 bg-[#B9FF38]/[0.07] p-3.5 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#B9FF38]">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span>{summary.upsellMessage}</span>
                  </div>
                  {summary.upsellProgress && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-[#B9FF38] transition-all duration-300"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round((summary.upsellProgress.current / summary.upsellProgress.target) * 100)
                          )}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Cart Items */}
              <div className="space-y-2.5">
                {summary.pricedItems.map((entry) => {
                  const showFree = !usePromo && entry.isFreeBogo;
                  return (
                    <div
                      key={entry.item.beat.id}
                      className="rounded-2xl border border-white/10 bg-[#121217] p-3"
                    >
                      <div className="flex items-center gap-3">
                        <img
                          src={entry.item.beat.coverUrl}
                          alt={entry.item.beat.title}
                          className="h-12 w-12 shrink-0 rounded-xl border border-white/10 object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="font-display truncate text-sm font-bold text-white">
                              {entry.item.beat.title}
                            </h4>
                            <button
                              type="button"
                              onClick={() => removeItem(entry.item.beat.id)}
                              aria-label="Remove item"
                              className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          <div className="mt-1.5 flex items-center justify-between gap-2">
                            <select
                              value={entry.item.licenseKey}
                              onChange={(e) =>
                                updateLicense(
                                  entry.item.beat.id,
                                  e.target.value as LeaseLicenseKey
                                )
                              }
                              className="rounded-lg border border-white/10 bg-black/50 px-2 py-1 text-[11px] text-zinc-200 outline-none cursor-pointer"
                            >
                              {leaseTiers.map((tier) => (
                                <option key={tier.key} value={tier.key}>
                                  {tier.name}
                                </option>
                              ))}
                            </select>

                            <div className="text-right font-mono-tech text-xs">
                              {showFree ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <span className="line-through text-zinc-500">
                                    {formatMoney(entry.unitPrice)}
                                  </span>
                                  <span className="font-bold text-[#B9FF38]">FREE</span>
                                </span>
                              ) : (
                                <span className="font-bold text-white">
                                  {formatMoney(entry.unitPrice)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Promo Code Input */}
              <div className="rounded-2xl border border-white/10 bg-[#121217] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                    <Tag className="h-3.5 w-3.5 text-zinc-400" /> {t.cart.promoLabel}
                  </span>
                  {appliedPromo && (
                    <button
                      type="button"
                      onClick={handleRemovePromo}
                      className="text-[11px] text-zinc-400 hover:text-rose-300 cursor-pointer"
                    >
                      {t.cart.remove}
                    </button>
                  )}
                </div>

                {appliedPromo ? (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between rounded-xl border border-[#B9FF38]/35 bg-[#B9FF38]/10 px-3 py-2 text-xs">
                      <span className="font-mono-tech font-bold text-[#B9FF38]">
                        {appliedPromo.code}{' '}
                        <span className="font-normal text-zinc-200">
                          (
                          {appliedPromo.discountType === 'percent'
                            ? `${appliedPromo.value}% OFF`
                            : `${formatMoney(appliedPromo.value)} OFF`}
                          )
                        </span>
                      </span>
                      <span className="font-mono-tech font-bold text-[#B9FF38]">
                        -{formatMoney(appliedPromo.discountAmount)}
                      </span>
                    </div>
                    {bundleDiscount > promoDiscount && (
                      <p className="text-[10px] text-zinc-400">
                        Bundle deal ({summary.dealLabel}) gives a bigger discount — applied automatically (discounts do not stack).
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      value={promoInput}
                      onChange={(e) => {
                        setPromoInput(e.target.value.toUpperCase());
                        if (promoError) setPromoError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleApplyPromo();
                        }
                      }}
                      placeholder={t.cart.promoPlaceholder}
                      className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/50 px-3 py-2 font-mono-tech text-xs text-white uppercase outline-none focus:border-[#B9FF38]/60"
                    />
                    <button
                      type="button"
                      disabled={validatingPromo || !promoInput.trim()}
                      onClick={handleApplyPromo}
                      className="rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40 cursor-pointer"
                    >
                      {validatingPromo ? '...' : t.cart.apply}
                    </button>
                  </div>
                )}

                {promoError && <p className="text-[11px] text-rose-300">{promoError}</p>}
              </div>

              {/* Totals */}
              <div className="space-y-1.5 rounded-2xl border border-white/10 bg-[#0A0A0D] p-4 text-xs">
                {effectiveDiscount > 0 && (
                  <>
                    <div className="flex justify-between text-zinc-400">
                      <span>{t.cart.subtotal}</span>
                      <span className="font-mono-tech">{formatMoney(summary.subtotal)}</span>
                    </div>
                    <div className="flex justify-between text-[#B9FF38]">
                      <span>
                        {usePromo
                          ? `Promo (${appliedPromo?.code})`
                          : summary.dealLabel || t.cart.discount}
                      </span>
                      <span className="font-mono-tech">-{formatMoney(effectiveDiscount)}</span>
                    </div>
                  </>
                )}
                <div className="flex justify-between text-sm font-bold text-white">
                  <span>{t.cart.total}</span>
                  <span className="font-mono-tech text-base text-[#B9FF38]">
                    {formatMoney(finalTotal)}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400">
                  {!user ? t.cart.guestNote : 'PayPal / Cash App / Apple Pay / Crypto via producer DM'}
                </p>
              </div>

              {/* Guest / User Checkout Form */}
              <form onSubmit={handleCheckoutSubmit} className="space-y-3">
                {/* Anti-spam honeypot */}
                <input
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  className="hidden"
                  aria-hidden="true"
                />

                {error && (
                  <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                    {error}
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    {t.cart.artistName}
                  </label>
                  <input
                    required
                    value={artistName}
                    onChange={(e) => setArtistName(e.target.value)}
                    placeholder="Your artist name"
                    className="w-full rounded-xl border border-white/10 bg-[#121217] px-3 py-2.5 text-sm text-white outline-none focus:border-[#B9FF38]/60"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    {t.cart.emailLabel}
                  </label>
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="artist@gmail.com"
                    className="w-full rounded-xl border border-white/10 bg-[#121217] px-3 py-2.5 text-sm text-white outline-none focus:border-[#B9FF38]/60"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.cart.handleLabel}
                    </label>
                    <input
                      value={socialHandle}
                      onChange={(e) => setSocialHandle(e.target.value)}
                      placeholder="@handle"
                      className="w-full rounded-xl border border-white/10 bg-[#121217] px-3 py-2.5 text-sm text-white outline-none focus:border-[#B9FF38]/60"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.cart.preferredDm}
                    </label>
                    <select
                      value={contactChannel}
                      onChange={(e) =>
                        setContactChannel(e.target.value as 'telegram' | 'instagram' | 'email')
                      }
                      className="w-full rounded-xl border border-white/10 bg-[#121217] px-3 py-2.5 text-sm text-white outline-none focus:border-[#B9FF38]/60 cursor-pointer"
                    >
                      <option value="telegram">Telegram DM</option>
                      <option value="instagram">Instagram DM</option>
                      <option value="email">Email</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    {t.cart.noteLabel}
                  </label>
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="PayPal, Cash App, Apple Pay, Crypto..."
                    className="w-full rounded-xl border border-white/10 bg-[#121217] px-3 py-2.5 text-sm text-white outline-none focus:border-[#B9FF38]/60"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-accent w-full min-h-[46px] rounded-xl py-3 text-sm font-bold disabled:opacity-50 cursor-pointer"
                >
                  {submitting
                    ? t.cart.creatingOrder
                    : `${t.cart.placeOrder} • ${formatMoney(finalTotal)}`}
                </button>
              </form>
            </>
          )}
        </div>
      </aside>
    </div>
  );
};
