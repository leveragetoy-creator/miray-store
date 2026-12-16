import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  Lock,
  Mail,
  Send,
  ShoppingBag,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { submitOrder, validatePromoCode, type ValidatePromoResponse } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import type { LicenseKey, LicenseTier, Order, StoreSettings } from '../types/store';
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
  const [artistName, setArtistName] = useState(user?.artistName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [socialHandle, setSocialHandle] = useState(user?.socialHandle || '');
  const [contactChannel, setContactChannel] = useState<'telegram' | 'instagram' | 'email'>('telegram');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);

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

  const summary = calculateCartSummary(items, licenses, settings.bulkDeal);

  // Re-validate promo automatically if cart subtotal changes while a promo is applied
  useEffect(() => {
    if (!appliedPromo) return;
    if (summary.subtotal <= 0) {
      setAppliedPromo(null);
      return;
    }
    let active = true;
    validatePromoCode(appliedPromo.code, summary.subtotal)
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

  const promoDiscount = appliedPromo ? appliedPromo.discountAmount : 0;
  const finalTotal = Math.max(0, Number((summary.subtotal - promoDiscount).toFixed(2)));

  const handleApplyPromo = async () => {
    const clean = promoInput.trim().toUpperCase();
    if (!clean) return;
    setPromoError(null);
    setValidatingPromo(true);
    try {
      const res = await validatePromoCode(clean, summary.subtotal);
      setAppliedPromo(res);
      setPromoInput(res.code);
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
    (l): l is LicenseTier & { key: Exclude<LicenseKey, 'exclusive'> } => l.key !== 'exclusive'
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
        isFreeBogo: false,
      }));

      const { order } = await submitOrder({
        type: 'order',
        artistName,
        email,
        socialHandle,
        contactChannel,
        notes,
        items: orderItems,
        subtotal: summary.subtotal,
        discount: promoDiscount,
        total: finalTotal,
        promoCode: appliedPromo?.code,
      });

      setConfirmedOrder(order);
      setAppliedPromo(null);
      setPromoInput('');
      setPromoError(null);
      clearCart();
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
    setTimeout(() => setCopiedSummary(false), 1800);
  };

  return (
    <div
      onClick={() => setIsOpen(false)}
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm"
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#0D0D0F] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="h-5 w-5 text-white" />
            <h2 className="font-display text-lg font-bold text-white">
              Your Cart ({items.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              setConfirmedOrder(null);
              setIsOpen(false);
            }}
            aria-label="Close cart"
            className="rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {!user ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-white">
                <Lock className="h-6 w-6" />
              </div>
              <h3 className="font-display mt-4 text-base font-bold text-white">
                Account Required
              </h3>
              <p className="mt-1 max-w-xs text-xs text-zinc-400">
                Please register or sign in first to add beats to your cart and message the producer about purchasing.
              </p>
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  openAuthModal(
                    'register',
                    'Create an account first to add beats to cart and contact the producer.'
                  );
                }}
                className="mt-5 rounded-xl bg-white px-5 py-2.5 text-xs font-bold text-zinc-950 hover:bg-zinc-200 cursor-pointer"
              >
                Register / Sign In
              </button>
            </div>
          ) : confirmedOrder ? (
            <div className="space-y-4 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-5">
              <div>
                <span className="font-mono-tech text-xs font-semibold text-emerald-300">
                  ORDER CONFIRMED • #{confirmedOrder.orderCode}
                </span>
                <h3 className="font-display mt-1 text-xl font-bold text-white">
                  Message to Complete Payment
                </h3>
                <p className="mt-1.5 text-xs text-zinc-300 leading-relaxed">
                  {settings.paymentInstructions ||
                    'Send your order below via Telegram, Instagram DM, or Email to receive current payment details (PayPal / Cash App / Apple Pay / Crypto). Clean files & License PDF are delivered immediately after payment.'}
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/40 p-3 font-mono-tech text-[11px] text-zinc-300 whitespace-pre-wrap">
                {orderSummaryText}
              </div>

              <div className="grid grid-cols-1 gap-2">
                {links?.telegramUrl && (
                  <a
                    href={links.telegramUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-xs font-bold text-zinc-950 hover:bg-zinc-200"
                  >
                    <Send className="h-3.5 w-3.5" /> Send Order in Telegram DM
                  </a>
                )}

                {links?.instagramUrl && (
                  <a
                    href={links.instagramUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={handleCopySummary}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/10 py-2.5 text-xs font-bold text-white hover:bg-white/20"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Copy &amp; Open Instagram DM
                  </a>
                )}

                {links?.emailUrl && (
                  <a
                    href={links.emailUrl}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10"
                  >
                    <Mail className="h-3.5 w-3.5" /> Send via Email
                  </a>
                )}

                <button
                  type="button"
                  onClick={handleCopySummary}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-black/30 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
                >
                  {copiedSummary ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" /> Copied Order Summary!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" /> Copy Order Summary
                    </>
                  )}
                </button>

                {paypalCheckoutUrl && (
                  <a
                    href={paypalCheckoutUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0070BA] py-2.5 text-xs font-bold text-white hover:bg-[#005ea6]"
                  >
                    <CreditCard className="h-3.5 w-3.5" /> Pay {formatMoney(confirmedOrder.total)} with PayPal.me
                  </a>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setConfirmedOrder(null);
                  setIsOpen(false);
                }}
                className="w-full text-center text-xs text-zinc-400 hover:text-white cursor-pointer pt-1"
              >
                Continue Browsing Beats
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-zinc-500">
                <ShoppingBag className="h-6 w-6" />
              </div>
              <h3 className="font-display mt-4 text-base font-bold text-white">
                Your Cart is Empty
              </h3>
              <p className="mt-1 max-w-xs text-xs text-zinc-400">
                Pick a beat from the catalog and select a license tier.
              </p>
            </div>
          ) : (
            <>
              {/* Cart Items */}
              <div className="space-y-2.5">
                {summary.pricedItems.map((entry) => (
                  <div
                    key={entry.item.beat.id}
                    className="rounded-2xl border border-white/10 bg-[#141417] p-3"
                  >
                    <div className="flex items-center gap-3">
                      <img
                        src={entry.item.beat.coverUrl}
                        alt={entry.item.beat.title}
                        className="h-12 w-12 rounded-xl border border-white/10 object-cover"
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
                            className="text-zinc-500 hover:text-rose-400 cursor-pointer"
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
                                e.target.value as Exclude<LicenseKey, 'exclusive'>
                              )
                            }
                            className="rounded-lg border border-white/10 bg-black/50 px-2 py-1 text-[11px] text-zinc-200 outline-none cursor-pointer"
                          >
                            {leaseTiers.map((t) => (
                              <option key={t.key} value={t.key}>
                                {t.name}
                              </option>
                            ))}
                          </select>

                          <div className="text-right font-mono-tech text-xs">
                            <span className="font-bold text-white">
                              {formatMoney(entry.finalPrice)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Promo Code Input */}
              <div className="rounded-2xl border border-white/10 bg-[#141417] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                    <Tag className="h-3.5 w-3.5 text-zinc-400" /> Promo Code
                  </span>
                  {appliedPromo && (
                    <button
                      type="button"
                      onClick={handleRemovePromo}
                      className="text-[11px] text-zinc-400 hover:text-rose-300 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>

                {appliedPromo ? (
                  <div className="flex items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs">
                    <span className="font-mono-tech font-bold text-emerald-300">
                      {appliedPromo.code}{' '}
                      <span className="font-normal text-emerald-200/80">
                        (
                        {appliedPromo.discountType === 'percent'
                          ? `${appliedPromo.value}% OFF`
                          : `${formatMoney(appliedPromo.value)} OFF`}
                        )
                      </span>
                    </span>
                    <span className="font-mono-tech font-bold text-emerald-300">
                      -{formatMoney(appliedPromo.discountAmount)}
                    </span>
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
                      placeholder="Enter code (e.g. MIRAY20)"
                      className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/45 px-3 py-2 font-mono-tech text-xs text-white uppercase outline-none focus:border-white/40"
                    />
                    <button
                      type="button"
                      disabled={validatingPromo || !promoInput.trim()}
                      onClick={handleApplyPromo}
                      className="rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40 cursor-pointer"
                    >
                      {validatingPromo ? '...' : 'Apply'}
                    </button>
                  </div>
                )}

                {promoError && <p className="text-[11px] text-rose-300">{promoError}</p>}
              </div>

              {/* Totals */}
              <div className="space-y-1.5 rounded-2xl border border-white/10 bg-black/40 p-4 text-xs">
                {promoDiscount > 0 && (
                  <>
                    <div className="flex justify-between text-zinc-400">
                      <span>Subtotal</span>
                      <span className="font-mono-tech">{formatMoney(summary.subtotal)}</span>
                    </div>
                    <div className="flex justify-between text-emerald-400">
                      <span>Promo ({appliedPromo?.code})</span>
                      <span className="font-mono-tech">-{formatMoney(promoDiscount)}</span>
                    </div>
                  </>
                )}
                <div className="flex justify-between text-sm font-bold text-white">
                  <span>Total</span>
                  <span className="font-mono-tech text-base">{formatMoney(finalTotal)}</span>
                </div>
                <p className="text-[11px] text-zinc-400">
                  Direct purchase • PayPal / Cash App / Apple Pay / Crypto via producer DM
                </p>
              </div>

              {/* Checkout Form */}
              <form onSubmit={handleCheckoutSubmit} className="space-y-3">
                {error && (
                  <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                    {error}
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    Artist / Stage Name *
                  </label>
                  <input
                    required
                    value={artistName}
                    onChange={(e) => setArtistName(e.target.value)}
                    placeholder="Your artist name"
                    className="w-full rounded-xl border border-white/10 bg-[#141417] px-3 py-2 text-sm text-white outline-none focus:border-white/40"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    Email (for Clean Files &amp; License PDF) *
                  </label>
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="artist@gmail.com"
                    className="w-full rounded-xl border border-white/10 bg-[#141417] px-3 py-2 text-sm text-white outline-none focus:border-white/40"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      IG / TG Handle
                    </label>
                    <input
                      value={socialHandle}
                      onChange={(e) => setSocialHandle(e.target.value)}
                      placeholder="@handle"
                      className="w-full rounded-xl border border-white/10 bg-[#141417] px-3 py-2 text-sm text-white outline-none focus:border-white/40"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      Preferred DM
                    </label>
                    <select
                      value={contactChannel}
                      onChange={(e) =>
                        setContactChannel(e.target.value as 'telegram' | 'instagram' | 'email')
                      }
                      className="w-full rounded-xl border border-white/10 bg-[#141417] px-3 py-2 text-sm text-white outline-none focus:border-white/40 cursor-pointer"
                    >
                      <option value="telegram">Telegram DM</option>
                      <option value="instagram">Instagram DM</option>
                      <option value="email">Email</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    Preferred Payment Method / Note (optional)
                  </label>
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. PayPal, Cash App, Apple Pay, Crypto..."
                    className="w-full rounded-xl border border-white/10 bg-[#141417] px-3 py-2 text-sm text-white outline-none focus:border-white/40"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-xl bg-white py-3 text-sm font-bold text-zinc-950 transition-all hover:bg-zinc-200 disabled:opacity-50 cursor-pointer"
                >
                  {submitting
                    ? 'Creating Order...'
                    : `Place Order & Get Payment Details • ${formatMoney(finalTotal)}`}
                </button>
              </form>
            </>
          )}
        </div>
      </aside>
    </div>
  );
};
