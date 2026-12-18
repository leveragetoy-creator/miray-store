import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  FileText,
  RefreshCw,
  ShoppingBag,
  XCircle,
} from 'lucide-react';
import {
  completeSandboxPayment,
  fetchPaymentOrderStatus,
  getOrderContractPdfUrl,
} from '../api/client';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import type { Order } from '../types/store';
import { formatMoney } from '../utils/cartDeals';

interface CheckoutPageProps {
  mode: 'success' | 'cancel' | 'sandbox';
  onNavigate: (path: string) => void;
}

export const CheckoutPage: React.FC<CheckoutPageProps> = ({ mode, onNavigate }) => {
  const { t } = useLanguage();
  const { clearCart, setIsOpen } = useCart();

  const params = new URLSearchParams(window.location.search);
  const orderId = params.get('orderId') || '';
  const guestToken = params.get('guestToken') || '';
  const sessionId = params.get('sessionId') || '';
  const sandboxToken = params.get('token') || '';

  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(Boolean(orderId));
  const [error, setError] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);

  const loadOrder = useCallback(async () => {
    if (!orderId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPaymentOrderStatus(orderId, guestToken);
      setOrder(res.order);
      if (res.order.status === 'paid' || res.order.status === 'delivered') {
        clearCart();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load order status.');
    } finally {
      setLoading(false);
    }
  }, [orderId, guestToken, clearCart]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder, mode]);

  const handleSandboxOutcome = async (outcome: 'paid' | 'failed' | 'cancelled') => {
    setSimulating(true);
    setError(null);
    try {
      await completeSandboxPayment({
        orderId,
        sessionId,
        token: sandboxToken,
        outcome,
      });
      if (outcome === 'paid') {
        clearCart();
        onNavigate(
          `/checkout/success?orderId=${encodeURIComponent(orderId)}&guestToken=${encodeURIComponent(guestToken)}`
        );
      } else {
        onNavigate(
          `/checkout/cancel?orderId=${encodeURIComponent(orderId)}&guestToken=${encodeURIComponent(guestToken)}`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sandbox webhook failed.');
    } finally {
      setSimulating(false);
    }
  };

  if (mode === 'sandbox') {
    return (
      <div className="mx-auto max-w-xl px-4 py-12 sm:py-16">
        <div className="rounded-3xl border border-amber-400/35 bg-[#101014] p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/35 bg-amber-500/10 px-3 py-1 font-mono-tech text-[10px] font-bold uppercase text-amber-300">
            <CreditCard className="h-3.5 w-3.5" />
            <span>{t.checkout.sandboxBanner}</span>
          </div>

          {loading ? (
            <p className="text-xs text-zinc-400">{t.account.loading}</p>
          ) : order ? (
            <>
              <div>
                <h1 className="font-display text-2xl font-bold text-white">
                  {t.checkout.orderCodeLabel} #{order.orderCode}
                </h1>
                <p className="mt-1 font-mono-tech text-lg font-bold text-[#B9FF38]">
                  {formatMoney(order.total)}
                </p>
              </div>

              <div className="space-y-1.5 rounded-2xl border border-white/10 bg-black/40 p-4 text-xs">
                {order.items.map((it, idx) => (
                  <div key={idx} className="flex justify-between text-zinc-300">
                    <span>
                      {it.beatTitle} ({it.licenseName})
                    </span>
                    <span className="font-mono-tech text-white">
                      {it.isFreeBogo ? 'FREE' : formatMoney(it.price)}
                    </span>
                  </div>
                ))}
              </div>

              {error && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={simulating}
                  onClick={() => handleSandboxOutcome('paid')}
                  className="btn-accent h-12 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {t.checkout.simulatePaid}
                </button>
                <button
                  type="button"
                  disabled={simulating}
                  onClick={() => handleSandboxOutcome('failed')}
                  className="h-11 rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 cursor-pointer disabled:opacity-50"
                >
                  {t.checkout.simulateFailed}
                </button>
                <button
                  type="button"
                  disabled={simulating}
                  onClick={() => handleSandboxOutcome('cancelled')}
                  className="h-11 rounded-xl border border-white/15 bg-white/5 text-xs font-semibold text-zinc-300 hover:bg-white/10 cursor-pointer disabled:opacity-50"
                >
                  {t.checkout.simulateCancelled}
                </button>
              </div>
            </>
          ) : (
            <p className="text-xs text-rose-300">{error || 'Session not found.'}</p>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'cancel') {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="rounded-3xl border border-white/10 bg-[#101014] p-8 shadow-2xl">
          <XCircle className="mx-auto h-12 w-12 text-rose-400" />
          <h1 className="font-display mt-4 text-2xl font-bold text-white">
            {t.checkout.cancelTitle}
          </h1>
          <p className="mt-2 text-sm text-zinc-400">{t.checkout.cancelDesc}</p>
          {order && (
            <p className="mt-3 font-mono-tech text-xs text-zinc-500">
              {t.checkout.orderCodeLabel} #{order.orderCode} • {t.checkout.statusLabel}:{' '}
              <span className="uppercase text-zinc-300">{order.status}</span>
            </p>
          )}
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                onNavigate('/');
                setIsOpen(true);
              }}
              className="btn-accent inline-flex h-11 items-center gap-2 rounded-xl px-5 text-xs font-bold cursor-pointer"
            >
              <ShoppingBag className="h-4 w-4" /> {t.checkout.openCart}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" /> {t.checkout.backToStore}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Success page — NEVER assumes paid from URL alone; verifies authoritative server order status!
  const isPaid = order?.status === 'paid' || order?.status === 'delivered';

  return (
    <div className="mx-auto max-w-2xl px-4 py-12 sm:py-16">
      <div className="rounded-3xl border border-white/12 bg-[#101014] p-6 sm:p-8 shadow-2xl space-y-5">
        {loading ? (
          <p className="py-10 text-center text-sm text-zinc-400">{t.account.loading}</p>
        ) : error ? (
          <div className="text-center space-y-3">
            <AlertTriangle className="mx-auto h-10 w-10 text-amber-400" />
            <p className="text-sm text-rose-300">{error}</p>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="btn-accent rounded-xl px-5 py-2.5 text-xs font-bold cursor-pointer"
            >
              {t.checkout.backToStore}
            </button>
          </div>
        ) : order ? (
          <>
            <div className="flex items-start gap-3.5">
              {isPaid ? (
                <CheckCircle2 className="h-9 w-9 shrink-0 text-[#B9FF38]" />
              ) : (
                <Clock className="h-9 w-9 shrink-0 text-amber-400" />
              )}
              <div>
                <span className="font-mono-tech text-[11px] uppercase text-[#B9FF38]">
                  {t.checkout.orderCodeLabel} #{order.orderCode} • {order.status}
                </span>
                <h1 className="font-display mt-1 text-2xl font-bold text-white">
                  {isPaid ? t.checkout.successTitle : t.checkout.successPendingTitle}
                </h1>
                <p className="mt-1.5 text-xs sm:text-sm text-zinc-400">
                  {isPaid ? t.checkout.successPaidDesc : t.checkout.successPendingDesc}
                </p>
              </div>
            </div>

            {!isPaid && (
              <button
                type="button"
                onClick={loadOrder}
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" /> {t.checkout.refreshStatus}
              </button>
            )}

            <div className="space-y-3">
              {order.items.map((it, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl border border-white/10 bg-black/40 p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-display text-sm font-bold text-white">{it.beatTitle}</p>
                      <p className="text-xs text-zinc-400">{it.licenseName}</p>
                    </div>
                    <span className="font-mono-tech text-xs font-bold text-[#B9FF38]">
                      {it.isFreeBogo ? 'FREE' : formatMoney(it.price)}
                    </span>
                  </div>

                  {isPaid && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <a
                        href={getOrderContractPdfUrl(order.id, idx, false, guestToken)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#B9FF38]/35 bg-[#B9FF38]/12 px-3 py-2 text-xs font-bold text-[#B9FF38] hover:bg-[#B9FF38]/20"
                      >
                        <FileText className="h-3.5 w-3.5" /> {t.cart.downloadContract}
                      </a>
                      {it.downloads?.mp3Url && (
                        <a
                          href={it.downloads.mp3Url}
                          target="_blank"
                          rel="noreferrer"
                          className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                        >
                          <Download className="h-3.5 w-3.5" /> Untagged MP3
                        </a>
                      )}
                      {it.downloads?.wavUrl && (
                        <a
                          href={it.downloads.wavUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                        >
                          <Download className="h-3.5 w-3.5" /> 24-Bit WAV
                        </a>
                      )}
                      {it.downloads?.stemsUrl && (
                        <a
                          href={it.downloads.stemsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                        >
                          <Download className="h-3.5 w-3.5" /> Stems ZIP
                        </a>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" /> {t.checkout.backToStore}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
};
