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

function defaultLocalDateTime(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const offsetMin = -new Date().getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const hrs = Math.floor(Math.abs(offsetMin) / 60);
    const mins = Math.abs(offsetMin) % 60;
    const utcStr = `UTC${sign}${hrs}${mins ? `:${String(mins).padStart(2, '0')}` : ''}`;
    return tz ? `${tz} (${utcStr})` : utcStr;
  } catch {
    return 'UTC+0';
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
  const [differentPayerEmail, setDifferentPayerEmail] = useState(false);
  const [payerEmail, setPayerEmail] = useState('');
  const [paidAt, setPaidAt] = useState(defaultLocalDateTime);
  const [timezone, setTimezone] = useState(defaultTimezone);
  const [claimedTxId, setClaimedTxId] = useState('');
  const [payerName, setPayerName] = useState('');
  const [comment, setComment] = useState('');
  const [files, setFiles] = useState<Array<{ file: File; previewUrl: string }>>([]);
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

  // Cleanup object URLs
  useEffect(() => {
    return () => {
      for (const f of files) {
        URL.revokeObjectURL(f.previewUrl);
      }
    };
  }, [files]);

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
    const picked = Array.from(e.target.files || []);
    if (!picked.length) return;
    if (files.length + picked.length > 3) {
      setProofError(isRu ? 'Можно прикрепить не более 3 изображений.' : 'Maximum 3 receipt images allowed.');
      return;
    }
    const next: Array<{ file: File; previewUrl: string }> = [];
    for (const f of picked) {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) {
        setProofError(isRu ? 'Разрешены только PNG, JPEG или WebP.' : 'Only PNG, JPEG, or WebP images are allowed.');
        return;
      }
      if (f.size > 8 * 1024 * 1024) {
        setProofError(isRu ? 'Размер файла не должен превышать 8 МБ.' : 'Each receipt image must be under 8 MB.');
        return;
      }
      next.push({ file: f, previewUrl: URL.createObjectURL(f) });
    }
    setFiles((prev) => [...prev, ...next]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeFileAt = (idx: number) => {
    setFiles((prev) => {
      const target = prev[idx];
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((_, i) => i !== idx);
    });
  };

  const handleSubmitProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setProofError(null);

    const requireReceipt = order.paymentLink?.requireReceipt !== false;
    const alreadyUploaded = order.payerSubmission?.receiptsCount || 0;
    if (requireReceipt && files.length === 0 && alreadyUploaded === 0) {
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
      fd.append('payerEmail', differentPayerEmail ? payerEmail.trim() : order.email);
      fd.append('paidAt', paidAt.trim());
      fd.append('timezone', timezone.trim());
      fd.append('claimedTxId', claimedTxId.trim());
      fd.append('payerName', payerName.trim());
      fd.append('comment', comment.trim());
      for (const item of files) {
        fd.append('receipts', item.file);
      }

      const res = await submitExchangeOrderProof(order.orderCode, accessToken, fd);
      setOrder(res.order);
      setShowProofForm(false);
      setFiles([]);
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
        labelRu: 'Оплата подтверждена',
        labelEn: 'Payment Confirmed',
        cls: 'is-ready',
        descRu: order?.filesReady
          ? 'Оплата подтверждена владельцем. Ваши файлы и персональные PDF-лицензии готовы к скачиванию ниже.'
          : 'Оплата подтверждена владельцем. Сервер подготавливает ваши файлы и персональные PDF-лицензии...',
        descEn: order?.filesReady
          ? 'Payment confirmed by the owner. Your files and personal PDF licenses are ready below.'
          : 'Payment confirmed by the owner. Preparing your files and personal PDF licenses...',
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

  const canOpenPayment = order.paymentState === 'awaiting_payment' && Boolean(order.paymentLink?.url && !order.paymentLink?.revoked);
  const manualPayPal = canOpenPayment && order.paymentMethod === 'paypal' && order.paymentLink?.amountMode === 'manual';
  const canSubmitProof = order.paymentState === 'awaiting_payment' || order.paymentState === 'needs_info';
  const canCancel = ['awaiting_link', 'awaiting_payment', 'needs_info'].includes(order.paymentState);
  const milestones = isRu ? ['Оплата', 'Проверка', 'Файлы'] : ['Payment', 'Review', 'Files'];
  const currentMilestone = order.paymentState === 'paid'
    ? 2
    : ['under_review', 'on_hold', 'needs_info'].includes(order.paymentState) ? 1 : 0;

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
            <h1 className="font-poster mt-1 text-4xl sm:text-5xl" data-testid="order-code-heading">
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
              {isRu ? 'Подтверждение оплаты' : 'Submit Payment Proof'}
            </h2>
            <span className="font-mono-tech text-xs text-[var(--gold)]">
              {order.orderCode} · {formatCents(order.totalCents, order.currency)} · {order.paymentMethod.toUpperCase()}
            </span>
          </div>

          <div className="order-note">
            {isRu
              ? 'Сведения о переводе и чек передаются владельцу и обменнику исключительно для сверки платежа. Пожалуйста, закройте на скриншоте лишние личные данные, баланс и посторонние операции. Отправка формы переводит заказ только в статус «На проверке».'
              : 'Your transfer details and receipt are shared with the owner and payment processor solely to verify payment. Please hide unrelated personal or banking info on the screenshot. Submitting moves the order to "Under Review" only.'}
          </div>

          {proofError && (
            <div className="order-warning" role="alert">
              {proofError}
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-[var(--fg)] cursor-pointer">
            <input
              type="checkbox"
              checked={differentPayerEmail}
              onChange={(e) => setDifferentPayerEmail(e.target.checked)}
              className="h-4 w-4 shrink-0 accent-[var(--accent)]"
            />
            <span>
              {isRu
                ? `Email отправителя отличается от email доставки (${order.email})`
                : `Payer email differs from delivery email (${order.email})`}
            </span>
          </label>

          {differentPayerEmail && (
            <div>
              <label htmlFor="order-payerEmail" className="mb-1 block text-xs font-medium text-[var(--order-ink)]">
                {isRu ? 'Email отправителя платежа' : 'Payer Email'}
              </label>
              <input
                id="order-payerEmail"
                type="email"
                required
                value={payerEmail}
                onChange={(e) => setPayerEmail(e.target.value)}
                placeholder="payer@gmail.com"
                className="order-field"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="order-paidAt" className="mb-1 block text-xs font-medium text-[var(--order-ink)]">
                {isRu ? 'Фактические дата и время перевода' : 'Actual Payment Date & Time'}
              </label>
              <input
                id="order-paidAt"
                type="datetime-local"
                required
                value={paidAt}
                onChange={(e) => setPaidAt(e.target.value)}
                className="order-field"
              />
            </div>
            <div>
              <label htmlFor="order-timezone" className="mb-1 block text-xs font-medium text-[var(--order-ink)]">
                {isRu ? 'Часовой пояс' : 'Timezone'}
              </label>
              <input
                id="order-timezone"
                type="text"
                required
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                placeholder="UTC+3"
                className="order-field"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="order-claimedTxId" className="mb-1 block text-xs font-medium text-[var(--order-ink)]">
                {isRu ? 'ID транзакции (если есть)' : 'Transaction ID (if shown)'}
              </label>
              <input
                id="order-claimedTxId"
                type="text"
                value={claimedTxId}
                onChange={(e) => setClaimedTxId(e.target.value)}
                placeholder="pi_... / 4AB12345..."
                className="order-field font-mono-tech"
              />
            </div>
            <div>
              <label htmlFor="order-payerName" className="mb-1 block text-xs font-medium text-[var(--order-ink)]">
                {isRu ? 'Имя отправителя (необязательно)' : 'Payer Name (optional)'}
              </label>
              <input
                id="order-payerName"
                type="text"
                value={payerName}
                onChange={(e) => setPayerName(e.target.value)}
                placeholder={isRu ? 'Как указано в чеке' : 'Name shown on receipt'}
                className="order-field"
              />
            </div>
          </div>

          <div>
            <label htmlFor="order-comment" className="mb-1 block text-xs font-medium text-[var(--order-ink)]">
              {isRu ? 'Комментарий (необязательно)' : 'Comment (optional)'}
            </label>
            <textarea
              id="order-comment"
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={isRu ? 'Любые детали, которые помогут быстрее сверить платёж' : 'Any helpful details for verification'}
              className="order-field"
            />
          </div>

          {/* Receipt Upload with preview & removal */}
          <div className="space-y-2">
            <label className="block text-xs font-medium" htmlFor="proof-files" id="proof-label">
              {isRu ? 'Скриншот / чек оплаты' : 'Payment Receipt Screenshot'}{' '}
              {order.paymentLink?.requireReceipt !== false ? (
                <span className="text-[var(--gold)]">({isRu ? 'обязательно' : 'required'})</span>
              ) : (
                <span className="text-[var(--low)]">({isRu ? 'необязательно' : 'optional'})</span>
              )}
            </label>

            <input
              id="proof-files"
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              onChange={handleFilePick}
              className="hidden"
              data-testid="receipt-file-input"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="order-upload"
              aria-describedby="proof-label"
            >
              <ImagePlus className="h-4 w-4 text-[var(--gold)]" />
              <span>
                {isRu ? 'Выбрать PNG, JPEG или WebP (до 8 МБ, макс. 3 файла)' : 'Choose PNG, JPEG, or WebP (up to 8 MB, max 3 files)'}
              </span>
            </button>

            {files.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                {files.map((item, idx) => (
                  <div key={idx} className="order-thumb relative p-1.5">
                    <img
                      src={item.previewUrl}
                      alt={`${isRu ? 'Чек' : 'Receipt'} ${idx + 1}`}
                      className="h-28 w-full rounded-lg object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => removeFileAt(idx)}
                      aria-label={`${isRu ? 'Удалить чек' : 'Remove receipt'} ${idx + 1}`}
                      className="order-remove absolute top-2 right-2 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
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
            <span className="order-stamp is-ready">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {isRu ? 'Доступ открыт' : 'Ready to Download'}
            </span>
          )}
        </div>

        <div className="space-y-3">
          {order.items.map((item) => (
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
                <div className="flex flex-wrap gap-2 pt-1" data-testid={`order-downloads-${item.lineId}`}>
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
              ) : (
                <p className="order-locked">
                  <Lock size={14} aria-hidden="true" />
                  {isRu
                    ? 'Файлы и персональный PDF откроются здесь автоматически сразу после подтверждения оплаты владельцем.'
                    : 'Clean files and personal PDF will unlock here automatically right after the owner confirms payment.'}
                </p>
              )}
            </div>
          ))}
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
