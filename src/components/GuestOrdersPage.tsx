import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  ShoppingBag,
  Tag,
} from 'lucide-react';
import {
  fetchGuestHistoryOrdersApi,
  requestGuestHistoryCodeApi,
  verifyGuestHistoryCodeApi,
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { BuyerExchangeOrder } from '../types/store';

interface GuestOrdersPageProps {
  onNavigate: (path: string) => void;
}

const SESSION_KEY = 'miray_guest_history_session_v1';

function fmtCents(cents: number, currency = 'USD'): string {
  return `${((Number(cents) || 0) / 100).toFixed(2)} ${currency || 'USD'}`;
}

export const GuestOrdersPage: React.FC<GuestOrdersPageProps> = ({ onNavigate }) => {
  const { lang } = useLanguage();
  const { user } = useAuth();
  const isRu = lang === 'ru';

  const [sessionToken, setSessionToken] = useState<string>(() => {
    try {
      return sessionStorage.getItem(SESSION_KEY) || '';
    } catch {
      return '';
    }
  });
  const [verifiedEmail, setVerifiedEmail] = useState('');
  const [orders, setOrders] = useState<Array<BuyerExchangeOrder & { accessToken?: string | null }>>([]);
  const [discounts, setDiscounts] = useState<Array<Record<string, any>>>([]);
  const [loading, setLoading] = useState(false);

  const [emailInput, setEmailInput] = useState(user?.email || '');
  const [codeStep, setCodeStep] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadOrders = useCallback(
    async (tok?: string) => {
      const effectiveTok = tok !== undefined ? tok : sessionToken;
      if (!effectiveTok && !user?.email) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetchGuestHistoryOrdersApi(effectiveTok || undefined);
        setVerifiedEmail(res.email);
        setOrders(res.orders || []);
        setDiscounts(res.personalDiscounts || []);
      } catch {
        if (effectiveTok) {
          try {
            sessionStorage.removeItem(SESSION_KEY);
          } catch {}
          setSessionToken('');
        }
      } finally {
        setLoading(false);
      }
    },
    [sessionToken, user?.email]
  );

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailInput.trim()) return;
    setLoading(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const res = await requestGuestHistoryCodeApi(emailInput.trim());
      setInfoMsg(res.message);
      setCodeStep(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailInput.trim() || !codeInput.trim()) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await verifyGuestHistoryCodeApi(emailInput.trim(), codeInput.trim());
      try {
        sessionStorage.setItem(SESSION_KEY, res.sessionToken);
      } catch {}
      setSessionToken(res.sessionToken);
      setCodeStep(false);
      setCodeInput('');
      await loadOrders(res.sessionToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid code.');
    } finally {
      setLoading(false);
    }
  };

  const handleSignOutGuest = () => {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {}
    setSessionToken('');
    setVerifiedEmail('');
    setOrders([]);
    setDiscounts([]);
  };

  const stateLabel = (st: string) => {
    const ru: Record<string, string> = {
      awaiting_link: 'Ждём ссылку',
      awaiting_payment: 'Ожидаем оплату',
      under_review: 'На проверке',
      needs_info: 'Нужно уточнение',
      on_hold: 'Холд',
      paid: 'Оплата подтверждена',
      conflict: 'Разбор',
      rejected: 'Отклонён',
      cancelled: 'Отменён',
    };
    const en: Record<string, string> = {
      awaiting_link: 'Awaiting Link',
      awaiting_payment: 'Awaiting Payment',
      under_review: 'Under Review',
      needs_info: 'Info Needed',
      on_hold: 'On Hold',
      paid: 'Payment Confirmed',
      conflict: 'In Review',
      rejected: 'Rejected',
      cancelled: 'Cancelled',
    };
    return (isRu ? ru : en)[st] || st;
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12 pb-28 space-y-5">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {isRu ? 'Каталог' : 'Catalog'}
        </button>

        {verifiedEmail && !user && (
          <button
            type="button"
            onClick={handleSignOutGuest}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            {isRu ? 'Выйти' : 'Sign out'}
          </button>
        )}
      </div>

      {!verifiedEmail ? (
        <div className="rounded-3xl border border-white/12 bg-[#101015] p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#B9FF38]/30 bg-[#B9FF38]/10 text-[#B9FF38]">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-xl font-extrabold text-white">
                {isRu ? 'Мои заказы и восстановление покупок' : 'My Orders & Restore Purchase'}
              </h1>
              <p className="text-xs text-zinc-400">
                {isRu
                  ? 'Без регистрации: подтвердите email доставки одноразовым кодом, чтобы увидеть ваши заказы, статус проверки, файлы и PDF-лицензии.'
                  : 'No account needed: verify your delivery email with a one-time code to view your orders, files, and PDF licenses.'}
              </p>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}
          {infoMsg && (
            <div className="rounded-xl border border-[#B9FF38]/30 bg-[#B9FF38]/10 px-3.5 py-2.5 text-xs text-[#D9FF8C]">
              {infoMsg}
            </div>
          )}

          {!codeStep ? (
            <form onSubmit={handleRequestCode} className="space-y-3">
              <label className="block text-xs font-semibold text-zinc-200">
                {isRu ? 'Email доставки заказа' : 'Order delivery email'}
              </label>
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="artist@gmail.com"
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none focus:border-[#B9FF38]/60"
              />
              <button
                type="submit"
                disabled={loading}
                className="btn-accent inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50"
              >
                <Mail className="h-4 w-4" />
                {loading
                  ? isRu
                    ? 'Отправка...'
                    : 'Sending...'
                  : isRu
                  ? 'Получить одноразовый код'
                  : 'Send One-Time Code'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyCode} className="space-y-3">
              <label className="block text-xs font-semibold text-zinc-200">
                {isRu ? `Одноразовый 6-значный код (отправлен на ${emailInput})` : `6-digit one-time code sent to ${emailInput}`}
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 font-mono-tech text-lg tracking-[0.4em] text-center text-[#B9FF38] outline-none focus:border-[#B9FF38]/60"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={loading || codeInput.length !== 6}
                  className="btn-accent inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4" />
                  {isRu ? 'Подтвердить и открыть заказы' : 'Verify & Open Orders'}
                </button>
                <button
                  type="button"
                  onClick={() => setCodeStep(false)}
                  className="h-11 rounded-xl border border-white/12 bg-white/5 px-4 text-xs text-zinc-300 cursor-pointer"
                >
                  {isRu ? 'Назад' : 'Back'}
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="rounded-3xl border border-white/10 bg-[#101015] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono-tech text-[10px] uppercase tracking-widest text-[#B9FF38]">
                {isRu ? 'ПОДТВЕРЖДЁННЫЙ ДОСТУП' : 'VERIFIED ACCESS'}
              </p>
              <h1 className="font-display text-2xl font-extrabold text-white mt-0.5">
                {isRu ? 'Мои заказы' : 'My Orders'}
              </h1>
              <p className="text-xs text-zinc-400 font-mono-tech">{verifiedEmail}</p>
            </div>
            <span className="rounded-xl border border-white/10 bg-black/40 px-3 py-1.5 font-mono-tech text-xs text-zinc-200">
              {orders.length} {isRu ? 'зак.' : 'order(s)'}
            </span>
          </div>

          {/* Personal Artist Discounts (only visible after verified email ownership!) */}
          {discounts.length > 0 && (
            <div className="rounded-2xl border border-[#B9FF38]/30 bg-[#B9FF38]/[0.06] p-4 space-y-2">
              <p className="text-xs font-bold text-[#B9FF38] flex items-center gap-1.5">
                <Tag className="h-3.5 w-3.5" />
                {isRu ? 'Ваши персональные скидки' : 'Your Personal Discounts'}
              </p>
              <div className="flex flex-wrap gap-2">
                {discounts.map((d) => (
                  <div
                    key={d.id}
                    className="rounded-xl border border-[#B9FF38]/30 bg-black/50 px-3 py-2 text-xs text-zinc-200"
                  >
                    <span className="font-mono-tech font-extrabold text-[#B9FF38]">{d.code}</span> ·{' '}
                    {d.discountType === 'percent' ? `-${d.value}%` : `-${d.value} ${d.currency}`}
                  </div>
                ))}
              </div>
            </div>
          )}

          {orders.length === 0 ? (
            <div className="rounded-3xl border border-white/10 bg-[#101015] p-10 text-center space-y-2">
              <ShoppingBag className="mx-auto h-8 w-8 text-zinc-500" />
              <p className="font-display text-base font-bold text-white">
                {isRu ? 'Заказов по этому email пока нет' : 'No orders found for this email'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {orders.map((order) => (
                <div
                  key={order.id}
                  className="rounded-2xl border border-white/10 bg-[#101015] p-4 sm:p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tech text-sm font-extrabold text-white">
                          {order.orderCode}
                        </span>
                        <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[10px] font-bold text-zinc-200">
                          {stateLabel(order.paymentState)}
                        </span>
                        {order.filesReady && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#B9FF38]/15 px-2 py-0.5 text-[10px] font-bold text-[#B9FF38]">
                            <CheckCircle2 className="h-3 w-3" />
                            {isRu ? 'Доступно для скачивания' : 'Ready to Download'}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-500 mt-1 flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {new Date(order.createdAt).toLocaleString()}
                      </p>
                    </div>

                    <div className="text-right">
                      <p className="font-mono-tech text-sm font-extrabold text-[#B9FF38]">
                        {fmtCents(order.totalCents, order.currency)}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          if (order.accessToken) {
                            try {
                              sessionStorage.setItem(
                                `miray_order_access_${order.orderCode.toUpperCase()}`,
                                order.accessToken
                              );
                            } catch {}
                          }
                          onNavigate(
                            `/order/${encodeURIComponent(order.orderCode)}${
                              order.accessToken ? `?access=${encodeURIComponent(order.accessToken)}` : ''
                            }`
                          );
                        }}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-white hover:text-[#B9FF38] cursor-pointer"
                      >
                        <ExternalLink className="h-3 w-3" />
                        {isRu ? 'Открыть заказ' : 'Open Order'}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {order.items.map((it) => (
                      <div
                        key={it.lineId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-black/40 px-3 py-2.5 text-xs"
                      >
                        <div>
                          <p className="font-bold text-white">{it.beatTitle}</p>
                          <p className="text-[11px] text-zinc-400">{it.licenseName}</p>
                        </div>

                        {order.filesReady && it.downloads ? (
                          <div className="flex flex-wrap gap-1.5">
                            {it.downloads.mp3 && (
                              <a
                                href={it.downloads.mp3}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#B9FF38] px-2.5 py-1 text-[11px] font-extrabold text-[#070709]"
                              >
                                <Download className="h-3 w-3" /> MP3
                              </a>
                            )}
                            {it.downloads.wav && (
                              <a
                                href={it.downloads.wav}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#B9FF38] px-2.5 py-1 text-[11px] font-extrabold text-[#070709]"
                              >
                                <Download className="h-3 w-3" /> WAV
                              </a>
                            )}
                            {it.downloads.stems && (
                              <a
                                href={it.downloads.stems}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#B9FF38] px-2.5 py-1 text-[11px] font-extrabold text-[#070709]"
                              >
                                <Download className="h-3 w-3" /> Stems
                              </a>
                            )}
                            {it.downloads.pdf && (
                              <a
                                href={it.downloads.pdf}
                                className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-bold text-white"
                              >
                                <FileText className="h-3 w-3 text-[#B9FF38]" /> PDF
                              </a>
                            )}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
