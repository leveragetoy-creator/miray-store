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
  Trash2,
  X,
} from 'lucide-react';
import { submitOrder } from '../api/client';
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
  const [checkoutTab, setCheckoutTab] = useState<'direct' | 'instant'>('direct');
  const [artistName, setArtistName] = useState(user?.artistName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [socialHandle, setSocialHandle] = useState(user?.socialHandle || '');
  const [contactChannel, setContactChannel] = useState<'telegram' | 'instagram' | 'email'>('telegram');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);

  useEffect(() => {
    if (user) {
      setArtistName((prev) => prev || user.artistName);
      setEmail((prev) => prev || user.email);
      setSocialHandle((prev) => prev || user.socialHandle || '');
    }
  }, [user]);

  if (!isOpen) return null;

  const summary = calculateCartSummary(items, licenses, settings.bulkDeal);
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
        discount: 0,
        total: summary.total,
      });

      setConfirmedOrder(order);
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
        storeName: settings.storeName,
        notes: confirmedOrder.notes,
      })
    : '';

  const links = confirmedOrder ? buildChannelLinks(settings, orderSummaryText) : null;
  const paypalCheckoutUrl = settings.paypalMeUrl
    ? `${settings.paypalMeUrl.replace(/\/$/, '')}/${(confirmedOrder ? confirmedOrder.total : summary.total).toFixed(2)}`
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
                  Ready for Delivery
                </h3>
                <p className="mt-1 text-xs text-zinc-300">
                  Send your order confirmation to the producer via your preferred channel or complete PayPal payment below.
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/40 p-3 font-mono-tech text-[11px] text-zinc-300 whitespace-pre-wrap">
                {orderSummaryText}
              </div>

              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={handleCopySummary}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/10 py-2.5 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer"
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

              {/* Totals */}
              <div className="space-y-1.5 rounded-2xl border border-white/10 bg-black/40 p-4 text-xs">
                <div className="flex justify-between text-sm font-bold text-white">
                  <span>Total</span>
                  <span className="font-mono-tech text-base">{formatMoney(summary.total)}</span>
                </div>
              </div>

              {/* Checkout Method Tabs */}
              <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-white/10 bg-black/40 p-1">
                <button
                  type="button"
                  onClick={() => setCheckoutTab('direct')}
                  className={`rounded-xl py-2 text-xs font-semibold transition-all cursor-pointer ${
                    checkoutTab === 'direct'
                      ? 'bg-white text-zinc-950'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Direct Order (DM/Email)
                </button>
                <button
                  type="button"
                  onClick={() => setCheckoutTab('instant')}
                  className={`rounded-xl py-2 text-xs font-semibold transition-all cursor-pointer ${
                    checkoutTab === 'instant'
                      ? 'bg-white text-zinc-950'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  PayPal / Stripe
                </button>
              </div>

              {checkoutTab === 'direct' ? (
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
                      Email (for WAV / Stems &amp; License PDF) *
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
                        Preferred Channel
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
                      Notes (optional)
                    </label>
                    <input
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Any custom request or payment note..."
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
                      : `Place Order • ${formatMoney(summary.total)}`}
                  </button>
                </form>
              ) : (
                <div className="space-y-3 rounded-2xl border border-white/10 bg-[#141417] p-4">
                  <p className="text-xs text-zinc-300 leading-relaxed">
                    Submit your Direct Order first to generate your <span className="font-mono-tech text-white">#MRY</span> reference code, or pay immediately via PayPal.me and include your email in the payment note.
                  </p>
                  {paypalCheckoutUrl && (
                    <a
                      href={paypalCheckoutUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0070BA] py-3 text-xs font-bold text-white hover:bg-[#005ea6]"
                    >
                      <CreditCard className="h-4 w-4" />
                      Pay {formatMoney(summary.total)} via PayPal.me
                    </a>
                  )}
                  <div className="rounded-xl border border-dashed border-white/15 bg-black/30 p-3 text-[11px] text-zinc-400">
                    <strong className="text-zinc-200">Stripe Checkout Ready:</strong>{' '}
                    {settings.stripeEnabled
                      ? 'Stripe Checkout session enabled.'
                      : 'Add your Stripe Secret Key on the backend (/api/orders) when ready to automate card checkout.'}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
};
