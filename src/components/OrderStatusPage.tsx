import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../orders.css';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  HelpCircle,
  ImagePlus,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  cancelExchangeOrder,
  fetchExchangeOrderStatus,
  recoverExchangeOrderAccess,
  submitExchangeOrderProof,
} from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type { BuyerExchangeOrder } from '../types/store';
import { translatePhrase } from '../utils/licenseI18n';

interface OrderStatusPageProps {
  orderCode: string;
  onNavigate: (path: string) => void;
}

function formatCents(cents: number, currency = 'USD'): string {
  return `${((Number(cents) || 0) / 100).toFixed(2)} ${currency || 'USD'}`;
}

function localDate(d = new Date()): string {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

function paymentTimezone(d: Date): string {
  const offset = -d.getTimezoneOffset();
  const minutes = Math.abs(offset) % 60;
  const utc = 'UTC' + (offset >= 0 ? '+' : '-') + Math.floor(Math.abs(offset) / 60)
    + (minutes ? ':' + String(minutes).padStart(2, '0') : '');
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone ? zone + ' (' + utc + ')' : utc;
  } catch {
    return utc;
  }
}

export const OrderStatusPage: React.FC<OrderStatusPageProps> = ({ orderCode, onNavigate }) => {
  const { lang } = useLanguage();
  const { showToast } = useToast();
  const isRu = lang === 'ru';

  const initialAccessToken = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('access') || '';
    const storageKey = `miray_order_access_${orderCode.toUpperCase()}`;
    if (fromUrl) {
      try {
        sessionStorage.setItem(storageKey, fromUrl);
      } catch {
        // ignore storage errors
      }
      return fromUrl;
    }
    try {
      return sessionStorage.getItem(storageKey) || '';
    } catch {
      return '';
    }
  }, [orderCode]);

  const [accessToken] = useState(initialAccessToken);
  const [order, setOrder] = useState<BuyerExchangeOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Access recovery state
  const [recoverEmail, setRecoverEmail] = useState('');
  const [recovering, setRecovering] = useState(false);
  const [recoverMessage, setRecoverMessage] = useState<string | null>(null);

  // Payment proof form ("Я оплатил")
  const [showProofForm, setShowProofForm] = useState(false);
  const [paidDate, setPaidDate] = useState(() => localDate());
  const [paidTime, setPaidTime] = useState('');
  const [payerName, setPayerName] = useState('');
  const [receipt, setReceipt] = useState<{ file: File; previewUrl: string } | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);
  const [submittingProof, setSubmittingProof] = useState(false);
  const [copiedAmount, setCopiedAmount] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const proofFormRef = useRef<HTMLFormElement | null>(null);

  const revealProofForm = () => {
    setShowProofForm(true);
    requestAnimationFrame(() => {
      proofFormRef.current?.focus({ preventScroll: true });
      proofFormRef.current?.scrollIntoView({ block: 'start' });
    });
  };

  const loadOrder = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await fetchExchangeOrderStatus(orderCode, accessToken);
        setOrder(res.order);
        setUnauthorized(false);
        if (res.order.paymentState === 'needs_info') {
          setShowProofForm(true);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load order.';
        if (/защищённая ссылка|access|unauthorized|401/i.test(msg)) {
          setUnauthorized(true);
        } else {
          setError(msg);
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [orderCode, accessToken]
  );

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  // Live status polling (no manual reload needed) while waiting for link, review, or files
  useEffect(() => {
    if (!order) return;
    const activeStates = ['awaiting_link', 'awaiting_payment', 'under_review', 'on_hold'];
    const waitingDelivery = order.paymentState === 'paid' && !order.filesReady;
    if (!activeStates.includes(order.paymentState) && !waitingDelivery) return;

    const timer = window.setInterval(() => {
      loadOrder(true);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [order, loadOrder]);

  useEffect(() => () => {
    if (receipt) URL.revokeObjectURL(receipt.previewUrl);
  }, [receipt]);

  const handleCopyAmount = async () => {
    if (!order) return;
    const amountText = (order.totalCents / 100).toFixed(2);
    try {
      await navigator.clipboard.writeText(amountText);
    } catch {
      setCopiedAmount(false);
      showToast(isRu
        ? `Не удалось скопировать. Введите ${amountText} вручную.`
        : `Unable to copy. Type ${amountText} manually.`, 'error');
      return;
    }
    setCopiedAmount(true);
    showToast(isRu ? `Сумма ${amountText} ${order.currency} скопирована` : `Amount ${amountText} copied`, 'success');
    setTimeout(() => setCopiedAmount(false), 1800);
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    setProofError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setProofError(isRu ? 'Выберите PNG, JPEG или WebP.' : 'Choose a PNG, JPEG or WebP image.');
      return;
    }
    if (!file.size || file.size > 8 * 1024 * 1024) {
      setProofError(isRu ? 'Выберите непустое изображение до 8 МБ.' : 'Choose a non-empty image up to 8 MB.');
      return;
    }
    setReceipt({ file, previewUrl: URL.createObjectURL(file) });
  };

  const handleSubmitProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order || submittingProof) return;
    setProofError(null);
    const paidAt = paidDate + 'T' + paidTime;
    const instant = new Date(paidAt);
    if (!paidDate || !paidTime || !Number.isFinite(instant.getTime()) ||
        localDate(instant) !== paidDate || instant.toTimeString().slice(0, 5) !== paidTime) {
      setProofError(isRu ? 'Проверьте местные дату и время перевода.' : 'Check your local transfer date and time.');
      return;
    }

    const requireReceipt = order.paymentLink?.requireReceipt !== false;
    const alreadyUploaded = order.payerSubmission?.receiptsCount || 0;
    if (requireReceipt && !receipt && alreadyUploaded === 0) {
      setProofError(
        isRu
          ? 'Прикрепите скриншот или чек об оплате (PNG, JPEG или WebP).'
          : 'Please attach a payment receipt screenshot (PNG, JPEG, or WebP).'
      );
      return;
    }

    setSubmittingProof(true);
    try {
      const fd = new FormData();
      fd.append('paidAt', paidAt);
      fd.append('timezone', paymentTimezone(instant));
      if (payerName.trim()) fd.append('payerName', payerName.trim());
      if (receipt) fd.append('receipts', receipt.file);

      const res = await submitExchangeOrderProof(order.orderCode, accessToken, fd);
      setOrder(res.order);
      setShowProofForm(false);
      setReceipt(null);
      showToast(
        isRu
          ? 'Чек отправлен на проверку владельцу. Статус обновится автоматически.'
          : 'Receipt submitted for owner review. Status updates automatically.',
        'success'
      );
    } catch (err) {
      setProofError(err instanceof Error ? err.message : 'Failed to submit receipt.');
    } finally {
      setSubmittingProof(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!order) return;
    const msg = isRu
      ? `Отменить неоплаченный заказ ${order.orderCode}? Если вы уже перевели деньги, НЕ отменяйте заказ — нажмите «Я оплатил».`
      : `Cancel unpaid order ${order.orderCode}? If you already paid, do NOT cancel — click "I Paid".`;
    if (!window.confirm(msg)) return;
    setCancelling(true);
    try {
      const res = await cancelExchangeOrder(order.orderCode, accessToken);
      setOrder(res.order);
      showToast(isRu ? 'Заказ отменён.' : 'Order cancelled.', 'info');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancel failed.');
    } finally {
      setCancelling(false);
    }
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoverEmail.trim()) return;
    setRecovering(true);
    setRecoverMessage(null);
    try {
      const res = await recoverExchangeOrderAccess(recoverEmail.trim(), orderCode, lang);
      setRecoverMessage(res.message);
    } catch (err) {
      setRecoverMessage(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setRecovering(false);
    }
  };

  const statusMeta = useMemo(() => {
    const st = order?.paymentState || 'awaiting_payment';
    const map: Record<string, { labelRu: string; labelEn: string; cls: string; descRu: string; descEn: string }> = {
      awaiting_link: {
        labelRu: 'Ожидает ссылку на оплату',
        labelEn: 'Awaiting Payment Link',
        cls: 'is-waiting',
        descRu: 'Заявка отправлена владельцу. Как только персональная ссылка будет готова, она появится здесь и придёт уведомление на email.',
        descEn: 'Request sent to the producer. Once your payment link is assigned, it will appear here and you will be notified by email.',
      },
      awaiting_payment: {
        labelRu: 'Ожидает оплаты',
        labelEn: 'Awaiting Payment',
        cls: 'is-waiting',
        descRu: 'Откройте страницу оплаты, совершите перевод на точную сумму, затем вернитесь сюда и нажмите «Я оплатил».',
        descEn: 'Open the payment page, complete the transfer for the exact amount, then return here and click "I Paid".',
      },
      under_review: {
        labelRu: 'На проверке у владельца',
        labelEn: 'Under Owner Review',
        cls: 'is-review',
        descRu: 'Ваши данные и чек получены. Владелец вручную сверяет поступление. Файлы и PDF-лицензия откроются автоматически сразу после подтверждения.',
        descEn: 'Your payment proof was received. The owner is manually verifying the transfer. Files and PDF license unlock automatically right after confirmation.',
      },
      needs_info: {
        labelRu: 'Нужны дополнительные сведения',
        labelEn: 'Additional Info Needed',
        cls: 'is-action',
        descRu: 'Владелец запросил уточнение по оплате. Дополните форму ниже.',
        descEn: 'The owner requested clarification about your payment. Please update the form below.',
      },
      on_hold: {
        labelRu: 'Проверка приостановлена (Холд)',
        labelEn: 'On Hold (Verification Pending)',
        cls: 'is-action',
        descRu: 'Платёж проверяется в обменнике. Не отправляйте повторную оплату, пока владелец не завершит проверку.',
        descEn: 'Payment is being checked with the payment processor. Do not pay again until verification completes.',
      },
      paid: {
        labelRu: order?.filesReady ? 'Файлы готовы' : 'Оплата подтверждена',
        labelEn: order?.filesReady ? 'Files Ready' : 'Payment Confirmed',
        cls: 'is-ready',
        descRu: order?.filesReady
          ? 'Оплата подтверждена владельцем. Ваши файлы и персональные PDF-лицензии готовы к скачиванию ниже.'
          : 'Оплата подтверждена. Готовим файлы. Повторно платить не нужно.',
        descEn: order?.filesReady
          ? 'Payment confirmed by the owner. Your files and personal PDF licenses are ready below.'
          : 'Payment confirmed. Preparing your files. No need to pay again.',
      },
      conflict: {
        labelRu: 'Требуется ручной разбор',
        labelEn: 'Manual Review Required',
        cls: 'is-closed',
        descRu: 'По заказу зафиксировано расхождение или конфликт прав. Свяжитесь с поддержкой — владелец уже получил уведомление.',
        descEn: 'A discrepancy or rights conflict was detected. Please contact support — the owner has been notified.',
      },
      rejected: {
        labelRu: 'Заказ отклонён',
        labelEn: 'Order Rejected',
        cls: 'is-closed',
        descRu: 'Оплата не была подтверждена.',
        descEn: 'Payment was not confirmed.',
      },
      cancelled: {
        labelRu: 'Заказ отменён',
        labelEn: 'Order Cancelled',
        cls: 'is-closed',
        descRu: 'Заказ отменён до оплаты.',
        descEn: 'Order was cancelled before payment.',
      },
    };
    return map[st] || map.awaiting_payment;
  }, [order]);

  const supportHref = useMemo(() => {
    const raw = order?.supportContact || '';
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.includes('@') && raw.includes('.')) return `mailto:${raw}`;
    return `https://t.me/${raw.replace(/^@/, '')}`;
  }, [order]);

  if (loading) {
    return (
      <div className="order-page mx-auto max-w-2xl px-4 py-16 text-center">
        <div className="inline-flex items-center gap-2 text-sm text-[var(--low)]">
          <RefreshCw className="h-4 w-4 animate-spin text-[var(--gold)]" />
          <span>{isRu ? 'Загрузка заказа...' : 'Loading order...'}</span>
        </div>
      </div>
    );
  }

  if (unauthorized || !order) {
    return (
      <div className="order-page mx-auto max-w-lg px-4 py-12 sm:py-16">
        <div className="order-paper order-access space-y-5">
          <div className="order-access-head">
            <div className="order-icon">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-poster text-3xl">
                {isRu ? `Доступ к заказу ${orderCode}` : `Access Order ${orderCode}`}
              </h1>
              <p className="order-subtitle">
                {isRu
                  ? 'Одного номера заказа недостаточно. Откройте ссылку из письма или восстановите доступ по email заказа.'
                  : 'Order code alone is not enough. Open the link from your email or restore access below.'}
              </p>
            </div>
          </div>

          {error && (
            <div className="order-warning" role="alert">
              {error}
            </div>
          )}

          <form onSubmit={handleRecoverSubmit} className="space-y-3">
            <label htmlFor="order-recoverEmail" className="block text-xs font-semibold text-[var(--fg)]">
              {isRu ? 'Email, указанный при оформлении заказа' : 'Order delivery email'}
            </label>
            <input
              id="order-recoverEmail"
              type="email"
              required
              value={recoverEmail}
              onChange={(e) => setRecoverEmail(e.target.value)}
              placeholder="artist@gmail.com"
              className="order-field"
            />
            <button
              type="submit"
              disabled={recovering}
              className="btn-accent inline-flex h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-control)] text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <Mail className="h-4 w-4" />
              {recovering
                ? isRu
                  ? 'Отправка...'
                  : 'Sending...'
                : isRu
                ? 'Восстановить доступ по email'
                : 'Send Access Link to Email'}
            </button>
          </form>

          {recoverMessage && (
            <div className="order-note" role="status">
              {recoverMessage}
            </div>
          )}

          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex items-center gap-1.5 text-xs text-[var(--low)] hover:text-[var(--fg)] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {isRu ? 'Вернуться в каталог' : 'Back to Catalog'}
          </button>
        </div>
      </div>
    );
  }

  const canOpenPayment =
    !order.paymentLinkBlocked &&
    order.paymentState === 'awaiting_payment' &&
    Boolean(order.paymentLink?.url && !order.paymentLink?.revoked);
  const manualPayPal = canOpenPayment && order.paymentMethod === 'paypal' && order.paymentLink?.amountMode === 'manual';
  const canSubmitProof =
    order.canSubmitReceipt !== undefined
      ? order.canSubmitReceipt
      : order.paymentState === 'awaiting_payment' || order.paymentState === 'needs_info';
  const canCancel = ['awaiting_link', 'awaiting_payment', 'needs_info'].includes(order.paymentState);
  const inPostPaymentFlow = ['under_review', 'on_hold', 'needs_info', 'paid'].includes(order.paymentState);
  const milestones = inPostPaymentFlow
    ? isRu
      ? ['Чек получен', 'Проверяем оплату', 'Подготавливаем файлы', 'Файлы готовы']
      : ['Receipt received', 'Verifying payment', 'Preparing files', 'Files ready']
    : isRu
    ? ['Оплата', 'Проверка', 'Файлы']
    : ['Payment', 'Review', 'Files'];
  const currentMilestone = inPostPaymentFlow
    ? order.paymentState === 'paid'
      ? order.filesReady
        ? 3
        : 2
      : order.waitingPayout || order.paymentState === 'on_hold'
      ? 1
      : 1
    : 0;

  return (
    <div className="order-page mx-auto max-w-3xl px-4 py-8 sm:py-12 pb-28 space-y-5">
      <div className="order-toolbar">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-1.5 btn-night-outline px-3 py-2 text-xs font-semibold text-[var(--order-ink)] hover:text-[var(--fg)] cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {isRu ? 'Каталог' : 'Catalog'}
        </button>

        <button
          type="button"
          onClick={() => loadOrder()}
          className="inline-flex items-center gap-1.5 btn-night-outline px-3 py-2 text-xs font-semibold text-[var(--order-ink)] hover:text-[var(--fg)] cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {isRu ? 'Обновить статус' : 'Refresh'}
        </button>
      </div>

      {/* Main Status Card */}
      <div className="order-paper space-y-5">
        <div className="order-head">
          <div>
            <p className="order-eyebrow">
              MIRAY STORE // {isRu ? 'ЗАКАЗ' : 'ORDER'}
            </p>
            <h1 className="order-code-vhs mt-1 text-3xl sm:text-4xl text-[var(--fg)]" data-testid="order-code-heading">
              {order.orderCode}
            </h1>
            <p className="mt-1 text-xs text-[var(--low)]">
              {isRu ? 'Доставка на:' : 'Delivery email:'}{' '}
              <span className="font-mono-tech text-[var(--fg)]">{order.email}</span>
            </p>
          </div>

          <div className="order-amount">
            <span
              data-testid="order-payment-state-badge"
              role="status"
              className={`order-stamp ${statusMeta.cls}`}
            >
              {order.paymentState === 'paid' ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : ['rejected', 'conflict', 'cancelled'].includes(order.paymentState) ? (
                <XCircle className="h-3.5 w-3.5" />
              ) : (
                <Clock className="h-3.5 w-3.5" />
              )}
              {isRu ? statusMeta.labelRu : statusMeta.labelEn}
            </span>
            <p className="order-price">
              {formatCents(order.totalCents, order.currency)}
            </p>
          </div>
        </div>

        {statusMeta.cls !== 'is-closed' && (
          <ol className="order-milestones" aria-label={isRu ? 'Этапы заказа' : 'Order progress'}>
            {milestones.map((name, index) => (
              <li
                key={index}
                aria-current={index === currentMilestone ? 'step' : undefined}
                data-reached={index <= currentMilestone}
              >
                <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                {name}
              </li>
            ))}
          </ol>
        )}

        <p className="order-description" aria-live="polite">
          {manualPayPal
            ? isRu
              ? `Скопируйте сумму, откройте PayPal и вставьте её в поле суммы. Проверьте валюту (${order.currency}) и получателя. После оплаты вернитесь сюда и нажмите «Я оплатил».`
              : `Copy the amount, open PayPal and paste it into the amount field. Check the currency (${order.currency}) and recipient. After payment, return here and click “I Paid”.`
            : isRu ? statusMeta.descRu : statusMeta.descEn}
        </p>

        {order.infoRequestMessage && order.paymentState === 'needs_info' && (
          <div className="order-note space-y-1">
            <p className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 text-[var(--gold)]" />
              {isRu ? 'Сообщение от владельца:' : 'Message from owner:'}
            </p>
            <p>{order.infoRequestMessage}</p>
          </div>
        )}

        {order.rejectReason && order.paymentState === 'rejected' && (
          <div className="order-warning" role="alert">
            <strong>{isRu ? 'Причина:' : 'Reason:'}</strong> {order.rejectReason}
          </div>
        )}

        {order.exclusiveReserve && (
          <div className="order-note flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--gold)]" />
            <span>
              {order.exclusiveReserve.status === 'under_review'
                ? isRu
                  ? 'Резерв Exclusive сохранён на время проверки оплаты владельцем.'
                  : 'Exclusive reservation is locked while the owner verifies your payment.'
                : isRu
                ? `Резерв Exclusive активен до ${order.exclusiveReserve.expiresAt ? new Date(order.exclusiveReserve.expiresAt).toLocaleTimeString() : '—'}.`
                : `Exclusive reservation active until ${order.exclusiveReserve.expiresAt ? new Date(order.exclusiveReserve.expiresAt).toLocaleTimeString() : '—'}.`}
            </span>
          </div>
        )}

        {order.paymentLinkBlocked && order.paymentLinkAvailabilityError && (
          <div
            data-testid="order-payment-link-blocked"
            className="order-warning space-y-1.5"
            role="alert"
          >
            <p className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {isRu
                ? 'Оплата временно приостановлена — файлы комплекта недоступны'
                : 'Payment paused — master files for this order are currently unavailable'}
            </p>
            <p className="text-xs">
              {isRu
                ? order.paymentLinkAvailabilityError.summaryRu
                : order.paymentLinkAvailabilityError.summaryEn}
            </p>
            {canSubmitProof && (
              <p className="text-xs opacity-90">
                {isRu
                  ? 'Не начинайте новый перевод. Если вы уже успели оплатить ранее, отправьте чек кнопкой ниже или напишите в поддержку.'
                  : 'Do not start a new transfer. If you already paid earlier, you can still submit your receipt below or contact support.'}
              </p>
            )}
          </div>
        )}

        {/* Payment Action Box (when awaiting_payment) */}
        {canOpenPayment && order.paymentLink && (
          <div className="order-payment space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--gold)]">
                  {order.paymentMethod === 'paypal'
                    ? 'PayPal (Goods & Services)'
                    : isRu
                    ? 'Карта через Stripe'
                    : 'Card via Stripe'}
                </p>
                {order.paymentLink.recipientName && (
                  <p className="mt-1 text-xs text-[var(--fg)]">
                    {isRu ? 'Получатель на странице оплаты:' : 'Recipient shown during payment:'}{' '}
                    <strong className="text-[var(--fg)]">{order.paymentLink.recipientName}</strong>
                  </p>
                )}
                {order.paymentMethod === 'paypal' && order.paymentLink.paypalEmail && (
                  <p className="mt-0.5 text-xs text-[var(--order-ink)]">
                    PayPal email: <span className="font-mono-tech text-[var(--fg)]">{order.paymentLink.paypalEmail}</span>
                  </p>
                )}
              </div>

              {order.paymentLink.amountMode === 'manual' && (
                <div className="order-copy flex flex-wrap items-center gap-2">
                  <div className="font-mono-tech select-text">
                    <span className="text-sm font-extrabold text-[var(--fg)]">
                      {(order.totalCents / 100).toFixed(2)}
                    </span>{' '}
                    <span className="text-xs font-bold text-[var(--gold)]">{order.currency}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyAmount}
                    data-testid="copy-exact-amount-btn"
                    className="btn-night-outline inline-flex min-h-11 items-center gap-1 px-3 py-2 text-sm font-bold cursor-pointer"
                  >
                    {copiedAmount ? <Check className="h-3.5 w-3.5 text-[var(--gold)]" /> : <Copy className="h-3.5 w-3.5" />}
                    {isRu ? 'Скопировать сумму' : 'Copy amount'}
                  </button>
                </div>
              )}
            </div>

            <p className="text-xs text-[var(--order-ink)] leading-relaxed">
              {isRu
                ? order.paymentLink.instructionsRu || order.paymentLink.instructions
                : order.paymentLink.instructions || order.paymentLink.instructionsRu}
            </p>

            {/* Important: rel="noopener noreferrer" prevents leaking guest access token in Referer! */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <a
                href={order.paymentLink.url}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                data-testid="open-external-payment-btn"
                className="btn-accent inline-flex h-12 items-center justify-center gap-2 rounded-[var(--radius-control)] text-sm font-extrabold"
              >
                <ExternalLink className="h-4 w-4" />
                {isRu ? 'Открыть оплату' : 'Open Payment'}
              </a>

              <button
                type="button"
                onClick={revealProofForm}
                aria-expanded={showProofForm}
                data-testid="i-paid-btn"
                className="inline-flex h-12 items-center justify-center gap-2 btn-night-outline text-sm font-bold text-[var(--fg)] cursor-pointer"
              >
                <Upload className="h-4 w-4 text-[var(--gold)]" />
                {isRu ? 'Я оплатил' : 'I Paid'}
              </button>
            </div>
          </div>
        )}

        {/* Secondary Actions (Support & Cancel) */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {canSubmitProof && !canOpenPayment && !showProofForm && (
            <button
              type="button"
              onClick={revealProofForm}
              aria-expanded={showProofForm}
              data-testid="i-paid-btn"
              className="btn-accent inline-flex h-10 items-center gap-2 rounded-[var(--radius-control)] px-4 text-xs font-bold cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              {isRu ? 'Отправить подтверждение оплаты' : 'Submit Payment Proof'}
            </button>
          )}
          {supportHref && (
            <a
              href={supportHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center gap-1.5 btn-night-outline px-3.5 text-xs font-semibold text-[var(--fg)]"
            >
              <HelpCircle className="h-3.5 w-3.5 text-[var(--gold)]" />
              {isRu ? 'Поддержка' : 'Support'}
            </a>
          )}
          {canCancel && (
            <button
              type="button"
              disabled={cancelling}
              onClick={handleCancelOrder}
              className="inline-flex h-10 items-center gap-1.5 order-danger px-3.5 text-xs font-semibold text-[var(--order-alert)] cursor-pointer disabled:opacity-50"
            >
              <XCircle className="h-3.5 w-3.5" />
              {isRu ? 'Отменить заказ' : 'Cancel Order'}
            </button>
          )}
        </div>
      </div>

      {/* Payment Proof Submission Form ("Я оплатил") */}
      {showProofForm && canSubmitProof && (
        <form
          onSubmit={handleSubmitProof}
          data-testid="payment-proof-form"
          ref={proofFormRef}
          tabIndex={-1}
          aria-labelledby="proof-heading"
          className="order-paper order-proof space-y-4"
        >
          <div className="order-subhead">
            <h2 className="font-poster text-2xl" id="proof-heading">
              {isRu ? 'Чек об оплате' : 'Payment receipt'}
            </h2>
            <span className="font-mono-tech text-xs text-[var(--gold)]">
              {order.orderCode} · {formatCents(order.totalCents, order.currency)} · {order.paymentMethod.toUpperCase()}
            </span>
          </div>

          {proofError && (
            <div className="order-warning" role="alert">
              {proofError}
            </div>
          )}

          <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
            <label className="min-w-0 text-sm" htmlFor="order-paidDate">
              {isRu ? 'Дата перевода' : 'Transfer date'}
              <input id="order-paidDate" className="order-field mt-1 block" type="date" required
                value={paidDate} onChange={(e) => setPaidDate(e.target.value)} />
            </label>
            <label className="min-w-0 text-sm" htmlFor="order-paidTime">
              {isRu ? 'Время перевода' : 'Transfer time'}
              <input id="order-paidTime" className="order-field mt-1 block" type="time" required
                value={paidTime} onChange={(e) => setPaidTime(e.target.value)} />
            </label>
          </div>
          <label className="block text-sm" htmlFor="order-payerName">
            {isRu ? 'Имя на аккаунте отправителя' : 'Name on the sending account'}
            <input id="order-payerName" type="text" maxLength={100} className="order-field mt-1 block"
              value={payerName} onChange={(e) => setPayerName(e.target.value)}
              placeholder={isRu ? 'Как в чеке, если указано' : 'As shown on the receipt, if available'} />
          </label>
          <div className="space-y-2">
            {(order.payerSubmission?.receiptsCount || 0) > 0 && (
              <p className="text-sm">{isRu ? 'Чек уже сохранён.' : 'Receipt already saved.'}</p>
            )}
            {(order.payerSubmission?.receiptsCount || 0) < 3 && (
              <>
                <input id="proof-files" ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp"
                  aria-label={isRu ? 'Скриншот перевода' : 'Transfer screenshot'}
                  onChange={handleFilePick} className="hidden" data-testid="receipt-file-input" />
                <button type="button" onClick={() => fileInputRef.current?.click()} disabled={submittingProof}
                  className="order-upload" aria-describedby="proof-hint">
                  <ImagePlus className="h-4 w-4 shrink-0 text-[var(--gold)]" />
                  <span>{receipt
                    ? (isRu ? 'Заменить скриншот' : 'Replace screenshot')
                    : (isRu ? 'Прикрепить скриншот' : 'Attach screenshot')}
                    {order.paymentLink?.requireReceipt === false || order.payerSubmission?.receiptsCount
                      ? (isRu ? ' (необязательно)' : ' (optional)') : ' *'}
                  </span>
                </button>
                {receipt && (
                  <div className="order-thumb flex items-center gap-3 p-2">
                    <img src={receipt.previewUrl} alt={isRu ? 'Чек' : 'Receipt'} className="h-16 w-16 object-contain" />
                    <span className="min-w-0 flex-1 truncate text-sm">{receipt.file.name}</span>
                    <button type="button" onClick={() => setReceipt(null)} disabled={submittingProof}
                      aria-label={isRu ? 'Удалить чек' : 'Remove receipt'} className="order-remove p-3">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
                <p id="proof-hint" className="text-xs leading-relaxed text-[var(--order-ink)]">
                  {isRu ? 'PNG, JPEG или WebP до 8 МБ. Скройте баланс и данные карты. Чек увидят владелец и обменник для сверки.'
                    : 'PNG, JPEG or WebP up to 8 MB. Hide your balance and card details. The owner and exchanger use the receipt to verify payment.'}
                </p>
              </>
            )}
          </div>

          <div className="flex flex-wrap gap-2.5 pt-2">
            <button
              type="submit"
              disabled={submittingProof}
              data-testid="submit-proof-btn"
              className="btn-accent inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-[var(--radius-control)] px-5 text-xs sm:text-sm font-extrabold cursor-pointer disabled:opacity-50"
            >
              {submittingProof
                ? isRu
                  ? 'Отправка на проверку...'
                  : 'Submitting...'
                : isRu
                ? 'Отправить на проверку'
                : 'Submit for Review'}
            </button>
            <button
              type="button"
              onClick={() => setShowProofForm(false)}
              className="inline-flex h-11 items-center justify-center btn-night-outline px-4 text-xs font-semibold text-[var(--order-ink)] hover:text-[var(--fg)] cursor-pointer"
            >
              {isRu ? 'Свернуть' : 'Close'}
            </button>
          </div>
        </form>
      )}

      {/* Items & Purchased Downloads (ONLY shown after owner confirmation & package ready!) */}
      <div className="order-paper order-delivery space-y-4">
        <div className="order-subhead">
          <h2 className="font-poster text-2xl">
            {isRu ? 'Состав заказа и файлы' : 'Order Items & Files'}
          </h2>
          {order.filesReady && (
            <span className="order-stamp is-ready" data-testid="order-files-ready-badge">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {order.manualFulfillmentState === 'pending' || order.manualFulfillmentState === 'partial'
                ? isRu
                  ? 'MP3 и PDF доступны'
                  : 'MP3 & PDF ready'
                : isRu
                ? 'Доступ открыт'
                : 'Ready to Download'}
            </span>
          )}
        </div>

        <div className="space-y-3">
          {order.items.map((item) => {
            const mf = item.manualFulfillment;
            const hasManual = Boolean(mf?.required && mf.formats && Object.keys(mf.formats).length > 0);
            const fmtKeys = hasManual
              ? Object.keys(mf!.formats).filter((k) => mf!.formats[k]?.required !== false)
              : [];
            const wantsWav = fmtKeys.includes('wav');
            const wantsStems = fmtKeys.includes('stems');
            const wavSent = mf?.formats?.wav?.status === 'sent';
            const stemsSent = mf?.formats?.stems?.status === 'sent';

            let manualStatusText = '';
            if (hasManual) {
              if (order.paymentState !== 'paid') {
                const whatRu =
                  wantsWav && wantsStems
                    ? 'Мастер WAV и архив дорожек (ZIP)'
                    : wantsWav
                    ? 'Мастер WAV'
                    : 'Архив дорожек (ZIP)';
                const whatEn =
                  wantsWav && wantsStems
                    ? 'Master WAV and Stems ZIP'
                    : wantsWav
                    ? 'Master WAV'
                    : 'Stems ZIP';
                manualStatusText = isRu
                  ? `${whatRu} продюсер отправит отдельно на ${order.email} после подтверждения оплаты.`
                  : `${whatEn} will be sent separately by the producer to ${order.email} after payment confirmation.`;
              } else if (mf!.status === 'sent') {
                manualStatusText = isRu
                  ? 'Продюсер отметил файлы как отправленные'
                  : 'Producer marked files as sent';
              } else if (mf!.status === 'partial') {
                const parts = fmtKeys.map((k) => {
                  const sent = mf!.formats[k]?.status === 'sent';
                  if (k === 'wav') {
                    return isRu
                      ? `WAV: ${sent ? 'отмечен отправленным' : 'ожидает отправки на почту'}`
                      : `WAV: ${sent ? 'marked sent' : 'awaiting email delivery'}`;
                  }
                  return isRu
                    ? `Дорожки (ZIP): ${sent ? 'отмечены отправленными' : 'ожидают отправки на почту'}`
                    : `Stems (ZIP): ${sent ? 'marked sent' : 'awaiting email delivery'}`;
                });
                manualStatusText = parts.join(' · ');
              } else if (wantsWav && wantsStems && !wavSent && !stemsSent) {
                manualStatusText = isRu
                  ? `WAV и дорожки ожидают отправки на почту (${order.email})`
                  : `WAV and stems awaiting email delivery (${order.email})`;
              } else if (wantsWav) {
                manualStatusText = isRu
                  ? `WAV ожидает отправки на почту (${order.email})`
                  : `WAV awaiting email delivery (${order.email})`;
              } else {
                manualStatusText = isRu
                  ? `Дорожки ожидают отправки на почту (${order.email})`
                  : `Stems awaiting email delivery (${order.email})`;
              }
            }

            return (
              <div
                key={item.lineId}
                className="order-track space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-poster text-xl">{item.beatTitle}</p>
                    <p className="text-xs text-[var(--low)]">
                      {translatePhrase(item.licenseName, lang)} ·{' '}
                      <span className="font-mono-tech uppercase text-[var(--order-ink)]">
                        {item.expectedFiles.join(' + ')} + PDF
                      </span>
                    </p>
                  </div>
                  <span className="font-mono-tech text-sm font-bold text-[var(--gold)]">
                    {item.isFreeBogo ? (isRu ? 'БЕСПЛАТНО' : 'FREE') : formatCents(item.priceCents, order.currency)}
                  </span>
                </div>

                {order.filesReady && item.downloads ? (
                  <div className="space-y-2 pt-1">
                    {hasManual && (
                      <p className="text-xs font-semibold text-emerald-300" data-testid={`order-auto-ready-${item.lineId}`}>
                        {isRu ? 'MP3 и PDF доступны' : 'MP3 & PDF ready'}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2" data-testid={`order-downloads-${item.lineId}`}>
                      {item.downloads.mp3 && (
                        <a
                          href={item.downloads.mp3}
                          className="inline-flex items-center gap-1.5 btn-accent px-3 py-2 text-xs font-extrabold text-[var(--fg)]"
                        >
                          <Download className="h-3.5 w-3.5" /> MP3
                        </a>
                      )}
                      {item.downloads.wav && (
                        <a
                          href={item.downloads.wav}
                          className="inline-flex items-center gap-1.5 btn-accent px-3 py-2 text-xs font-extrabold text-[var(--fg)]"
                        >
                          <Download className="h-3.5 w-3.5" /> WAV
                        </a>
                      )}
                      {item.downloads.stems && (
                        <a
                          href={item.downloads.stems}
                          className="inline-flex items-center gap-1.5 btn-accent px-3 py-2 text-xs font-extrabold text-[var(--fg)]"
                        >
                          <Download className="h-3.5 w-3.5" /> Stems
                        </a>
                      )}
                      {item.downloads.pdf && (
                        <a
                          href={item.downloads.pdf}
                          className="inline-flex items-center gap-1.5 btn-night-outline px-3 py-2 text-xs font-bold text-[var(--fg)]"
                        >
                          <FileText className="h-3.5 w-3.5 text-[var(--gold)]" />
                          {isRu ? 'PDF-лицензия' : 'License PDF'}
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="order-locked">
                    <Lock size={14} aria-hidden="true" />
                    {hasManual
                      ? isRu
                        ? 'Чистый MP3 и персональный PDF откроются здесь автоматически сразу после подтверждения оплаты владельцем.'
                        : 'Clean MP3 and your personal PDF will unlock here automatically right after the owner confirms payment.'
                      : isRu
                      ? 'Файлы и персональный PDF откроются здесь автоматически сразу после подтверждения оплаты владельцем.'
                      : 'Clean files and personal PDF will unlock here automatically right after the owner confirms payment.'}
                  </p>
                )}

                {hasManual && manualStatusText && (
                  <p
                    data-testid={`order-manual-status-${item.lineId}`}
                    className={`rounded-[var(--radius-control)] border px-3 py-2 text-xs leading-snug ${
                      mf?.status === 'sent'
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                        : 'border-[var(--gold)]/35 bg-[var(--gold)]/10 text-[var(--gold)]'
                    }`}
                  >
                    {manualStatusText}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <div className="order-total">
          <span>{isRu ? 'Итого по заказу' : 'Order Total'}</span>
          <span className="font-mono-tech text-sm font-extrabold text-[var(--fg)]">
            {formatCents(order.totalCents, order.currency)}
          </span>
        </div>
      </div>
    </div>
  );
};
