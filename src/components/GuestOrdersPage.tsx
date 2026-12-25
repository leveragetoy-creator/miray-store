import React, { useCallback, useEffect, useState } from 'react';
import '../orders.css';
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
      const res = await requestGuestHistoryCodeApi(emailInput.trim(), lang);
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
    <div className={`order-page mx-auto px-4 py-8 sm:py-12 pb-28 space-y-5 ${verifiedEmail ? 'max-w-3xl' : 'max-w-xl'}`}>
      <div className="order-toolbar">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-1.5 btn-night-outline px-3 py-2 text-xs font-semibold text-[var(--order-ink)] hover:text-[var(--fg)] cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {isRu ? 'Каталог' : 'Catalog'}
        </button>

        {verifiedEmail && !user && (
          <button
            type="button"
            onClick={handleSignOutGuest}
            className="inline-flex items-center gap-1.5 btn-night-outline px-3 py-2 text-xs font-semibold text-[var(--order-ink)] hover:text-[var(--fg)] cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            {isRu ? 'Выйти' : 'Sign out'}
          </button>
        )}
      </div>

      {!verifiedEmail ? (
        <div className="order-paper order-access space-y-5">
          <div className="order-access-head">
            <div className="order-icon">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-poster text-3xl">
                {isRu ? 'Мои заказы и восстановление покупок' : 'My Orders & Restore Purchase'}
              </h1>
              <p className="order-subtitle">
                {isRu
                  ? 'Подтвердите почту, указанную в заказе. Одноразовый код откроет историю покупок, статус проверки, файлы и PDF-лицензии.'
                  : 'Use a one-time code sent to your delivery email to view orders, payment updates, files and PDF licenses.'}
              </p>
            </div>
          </div>

          {errorMsg && (
            <div className="order-warning" role="alert">
              {errorMsg}
            </div>
          )}
          {infoMsg && (
            <div className="order-note" role="status">
              {infoMsg}
            </div>
          )}

          {!codeStep ? (
            <form onSubmit={handleRequestCode} className="space-y-3">
              <label htmlFor="order-emailInput" className="block text-xs font-semibold text-[var(--fg)]">
                {isRu ? 'Email доставки заказа' : 'Order delivery email'}
              </label>
              <input
                id="order-emailInput"
                autoComplete="email"
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder={isRu ? 'Почта из заказа' : 'Order email address'}
                className="order-field"
              />
              <button
                type="submit"
                disabled={loading}
                className="btn-accent inline-flex h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-control)] text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50"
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
              <label htmlFor="order-codeInput" className="block text-xs font-semibold text-[var(--fg)]">
                {isRu ? `Одноразовый 6-значный код (отправлен на ${emailInput})` : `6-digit one-time code sent to ${emailInput}`}
              </label>
              <input
                id="order-codeInput"
                autoComplete="one-time-code"
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="order-field order-otp"
              />
              <div className="flex flex-col-reverse sm:flex-row gap-2">
                <button
                  type="submit"
                  disabled={loading || codeInput.length !== 6}
                  className="btn-accent inline-flex min-h-11 flex-1 items-center justify-center gap-2 px-3 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4" />
                  {isRu ? 'Подтвердить и открыть заказы' : 'Verify & Open Orders'}
                </button>
                <button
                  type="button"
                  onClick={() => setCodeStep(false)}
                  className="h-11 btn-night-outline px-4 text-xs text-[var(--order-ink)] cursor-pointer"
                >
                  {isRu ? 'Назад' : 'Back'}
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="order-paper order-head">
            <div>
              <p className="order-eyebrow">
                {isRu ? 'ПОДТВЕРЖДЁННЫЙ ДОСТУП' : 'VERIFIED ACCESS'}
              </p>
              <h1 className="font-poster text-3xl">
                {isRu ? 'Мои заказы' : 'My Orders'}
              </h1>
              <p className="text-xs text-[var(--low)] font-mono-tech">{verifiedEmail}</p>
            </div>
            <span className="order-stamp">
              {orders.length} {isRu ? 'зак.' : 'order(s)'}
            </span>
          </div>

          {/* Personal Artist Discounts (only visible after verified email ownership!) */}
          {discounts.length > 0 && (
            <div className="order-note space-y-2">
              <p className="text-xs font-bold text-[var(--gold)] flex items-center gap-1.5">
                <Tag className="h-3.5 w-3.5" />
                {isRu ? 'Ваши персональные скидки' : 'Your Personal Discounts'}
              </p>
              <div className="flex flex-wrap gap-2">
                {discounts.map((d) => (
                  <div
                    key={d.id}
                    className="order-code"
                  >
                    <span className="font-mono-tech font-extrabold text-[var(--gold)]">{d.code}</span> ·{' '}
                    {d.discountType === 'percent' ? `-${d.value}%` : `-${d.value} ${d.currency}`}
                  </div>
                ))}
              </div>
            </div>
          )}

          {orders.length === 0 ? (
            <div className="order-paper text-center space-y-2">
              <ShoppingBag className="mx-auto h-8 w-8 text-[var(--low)]" />
              <p className="font-display text-base font-bold text-[var(--fg)]">
                {isRu ? 'Заказов по этому email пока нет' : 'No orders found for this email'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {orders.map((order) => (
                <div
                  key={order.id}
                  className="order-paper order-history space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="order-code-vhs text-xl sm:text-2xl text-[var(--fg)]">
                          {order.orderCode}
                        </span>
                        <span className="order-stamp">
                          {stateLabel(order.paymentState)}
                        </span>
                        {order.filesReady && (
                          <span className="order-stamp is-ready">
                            <CheckCircle2 className="h-3 w-3" />
                            {order.manualFulfillmentState === 'pending' || order.manualFulfillmentState === 'partial'
                              ? isRu
                                ? 'MP3 и PDF доступны'
                                : 'MP3 & PDF ready'
                              : isRu
                              ? 'Доступно для скачивания'
                              : 'Ready to Download'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[var(--low)] mt-1 flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {new Date(order.createdAt).toLocaleString()}
                      </p>
                    </div>

                    <div className="text-right">
                      <p className="order-price">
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
                        className="btn-night-outline mt-1 inline-flex items-center gap-1 px-3 py-2 text-xs font-bold cursor-pointer"
                      >
                        <ExternalLink className="h-3 w-3" />
                        {isRu ? 'Открыть заказ' : 'Open Order'}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {order.items.map((it) => {
                      const mf = it.manualFulfillment;
                      const hasManual = Boolean(mf?.required && mf.formats && Object.keys(mf.formats).length > 0);
                      const fmtKeys = hasManual
                        ? Object.keys(mf!.formats).filter((k) => mf!.formats[k]?.required !== false)
                        : [];
                      const wantsWav = fmtKeys.includes('wav');
                      const wantsStems = fmtKeys.includes('stems');
                      let manualBadge = '';
                      if (hasManual && order.paymentState === 'paid') {
                        if (mf!.status === 'sent') {
                          manualBadge = isRu
                            ? 'Продюсер отметил файлы как отправленные'
                            : 'Producer marked files as sent';
                        } else if (wantsWav && wantsStems) {
                          manualBadge = isRu
                            ? 'WAV и дорожки ожидают отправки на почту'
                            : 'WAV & stems awaiting email delivery';
                        } else if (wantsWav) {
                          manualBadge = isRu
                            ? 'WAV ожидает отправки на почту'
                            : 'WAV awaiting email delivery';
                        } else {
                          manualBadge = isRu
                            ? 'Дорожки ожидают отправки на почту'
                            : 'Stems awaiting email delivery';
                        }
                      }
                      return (
                        <div
                          key={it.lineId}
                          className="order-track flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="space-y-0.5">
                            <p className="font-poster text-xl">{it.beatTitle}</p>
                            <p className="text-xs text-[var(--low)]">{it.licenseName}</p>
                            {manualBadge && (
                              <p
                                className={`text-[11px] font-semibold ${
                                  mf?.status === 'sent' ? 'text-emerald-300' : 'text-[var(--gold)]'
                                }`}
                              >
                                {manualBadge}
                              </p>
                            )}
                          </div>

                          {order.filesReady && it.downloads ? (
                            <div className="flex flex-wrap gap-1.5">
                              {it.downloads.mp3 && (
                                <a
                                  href={it.downloads.mp3}
                                  className="inline-flex items-center gap-1 btn-accent px-2.5 py-1 text-xs font-extrabold text-[var(--fg)]"
                                >
                                  <Download className="h-3 w-3" /> MP3
                                </a>
                              )}
                              {it.downloads.wav && (
                                <a
                                  href={it.downloads.wav}
                                  className="inline-flex items-center gap-1 btn-accent px-2.5 py-1 text-xs font-extrabold text-[var(--fg)]"
                                >
                                  <Download className="h-3 w-3" /> WAV
                                </a>
                              )}
                              {it.downloads.stems && (
                                <a
                                  href={it.downloads.stems}
                                  className="inline-flex items-center gap-1 btn-accent px-2.5 py-1 text-xs font-extrabold text-[var(--fg)]"
                                >
                                  <Download className="h-3 w-3" /> Stems
                                </a>
                              )}
                              {it.downloads.pdf && (
                                <a
                                  href={it.downloads.pdf}
                                  className="inline-flex items-center gap-1 btn-night-outline px-2.5 py-1 text-xs font-bold text-[var(--fg)]"
                                >
                                  <FileText className="h-3 w-3 text-[var(--gold)]" /> PDF
                                </a>
                              )}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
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
