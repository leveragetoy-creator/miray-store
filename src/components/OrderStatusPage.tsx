import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

  const handleCopyAmount = () => {
    if (!order) return;
    const amountText = (order.totalCents / 100).toFixed(2);
    navigator.clipboard?.writeText(amountText).catch(() => {});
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
      const res = await recoverExchangeOrderAccess(recoverEmail.trim(), orderCode);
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
        cls: 'border-amber-400/35 bg-amber-500/10 text-amber-200',
        descRu: 'Заявка отправлена владельцу. Как только персональная ссылка будет готова, она появится здесь и придёт уведомление на email.',
        descEn: 'Request sent to the producer. Once your payment link is assigned, it will appear here and you will be notified by email.',
      },
      awaiting_payment: {
        labelRu: 'Ожидает оплаты',
        labelEn: 'Awaiting Payment',
        cls: 'border-[#B9FF38]/35 bg-[#B9FF38]/10 text-[#B9FF38]',
        descRu: 'Откройте страницу оплаты, совершите перевод на точную сумму, затем вернитесь сюда и нажмите «Я оплатил».',
        descEn: 'Open the payment page, complete the transfer for the exact amount, then return here and click "I Paid".',
      },
      under_review: {
        labelRu: 'На проверке у владельца',
        labelEn: 'Under Owner Review',
        cls: 'border-sky-400/35 bg-sky-500/10 text-sky-200',
        descRu: 'Ваши данные и чек получены. Владелец вручную сверяет поступление. Файлы и PDF-лицензия откроются автоматически сразу после подтверждения.',
        descEn: 'Your payment proof was received. The owner is manually verifying the transfer. Files and PDF license unlock automatically right after confirmation.',
      },
      needs_info: {
        labelRu: 'Нужны дополнительные сведения',
        labelEn: 'Additional Info Needed',
        cls: 'border-amber-400/45 bg-amber-500/15 text-amber-200',
        descRu: 'Владелец запросил уточнение по оплате. Дополните форму ниже.',
        descEn: 'The owner requested clarification about your payment. Please update the form below.',
      },
      on_hold: {
        labelRu: 'Проверка приостановлена (Холд)',
        labelEn: 'On Hold (Verification Pending)',
        cls: 'border-orange-400/35 bg-orange-500/10 text-orange-200',
        descRu: 'Платёж проверяется в обменнике. Не отправляйте повторную оплату, пока владелец не завершит проверку.',
        descEn: 'Payment is being checked with the payment processor. Do not pay again until verification completes.',
      },
      paid: {
        labelRu: 'Оплата подтверждена',
        labelEn: 'Payment Confirmed',
        cls: 'border-[#B9FF38]/50 bg-[#B9FF38]/15 text-[#B9FF38]',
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
        cls: 'border-rose-400/40 bg-rose-500/10 text-rose-200',
        descRu: 'По заказу зафиксировано расхождение или конфликт прав. Свяжитесь с поддержкой — владелец уже получил уведомление.',
        descEn: 'A discrepancy or rights conflict was detected. Please contact support — the owner has been notified.',
      },
      rejected: {
        labelRu: 'Заказ отклонён',
        labelEn: 'Order Rejected',
        cls: 'border-rose-400/40 bg-rose-500/10 text-rose-200',
        descRu: 'Оплата не была подтверждена.',
        descEn: 'Payment was not confirmed.',
      },
      cancelled: {
        labelRu: 'Заказ отменён',
        labelEn: 'Order Cancelled',
        cls: 'border-zinc-500/40 bg-zinc-500/10 text-zinc-300',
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
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <div className="inline-flex items-center gap-2 text-sm text-zinc-400">
          <RefreshCw className="h-4 w-4 animate-spin text-[#B9FF38]" />
          <span>{isRu ? 'Загрузка заказа...' : 'Loading order...'}</span>
        </div>
      </div>
    );
  }

  if (unauthorized || !order) {
    return (
      <div className="mx-auto max-w-lg px-4 py-12 sm:py-16">
        <div className="rounded-3xl border border-white/12 bg-[#101015] p-6 sm:p-8 space-y-5 shadow-2xl">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#B9FF38]/30 bg-[#B9FF38]/10 text-[#B9FF38]">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-lg font-bold text-white">
                {isRu ? `Доступ к заказу ${orderCode}` : `Access Order ${orderCode}`}
              </h1>
              <p className="text-xs text-zinc-400">
                {isRu
                  ? 'Одного номера заказа недостаточно. Откройте ссылку из письма или восстановите доступ по email заказа.'
                  : 'Order code alone is not enough. Open the link from your email or restore access below.'}
              </p>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          <form onSubmit={handleRecoverSubmit} className="space-y-3">
            <label className="block text-xs font-semibold text-zinc-200">
              {isRu ? 'Email, указанный при оформлении заказа' : 'Order delivery email'}
            </label>
            <input
              type="email"
              required
              value={recoverEmail}
              onChange={(e) => setRecoverEmail(e.target.value)}
              placeholder="artist@gmail.com"
              className="w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none focus:border-[#B9FF38]/60"
            />
            <button
              type="submit"
              disabled={recovering}
              className="btn-accent inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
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
            <div className="rounded-xl border border-[#B9FF38]/30 bg-[#B9FF38]/10 px-3.5 py-2.5 text-xs text-[#D9FF8C]">
              {recoverMessage}
            </div>
          )}

          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {isRu ? 'Вернуться в каталог' : 'Back to Catalog'}
          </button>
        </div>
      </div>
    );
  }

  const canOpenPayment = order.paymentState === 'awaiting_payment' && Boolean(order.paymentLink?.url && !order.paymentLink?.revoked);
  const canSubmitProof = order.paymentState === 'awaiting_payment' || order.paymentState === 'needs_info';
  const canCancel = ['awaiting_link', 'awaiting_payment', 'needs_info'].includes(order.paymentState);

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

        <button
          type="button"
          onClick={() => loadOrder()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {isRu ? 'Обновить статус' : 'Refresh'}
        </button>
      </div>

      {/* Main Status Card */}
      <div className="rounded-3xl border border-white/12 bg-[#101015] p-5 sm:p-7 shadow-2xl space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono-tech text-[11px] uppercase tracking-widest text-zinc-400">
              MIRAY STORE // {isRu ? 'ЗАКАЗ' : 'ORDER'}
            </p>
            <h1 className="font-display mt-1 text-2xl sm:text-3xl font-extrabold text-white" data-testid="order-code-heading">
              {order.orderCode}
            </h1>
            <p className="mt-1 text-xs text-zinc-400">
              {isRu ? 'Доставка на:' : 'Delivery email:'}{' '}
              <span className="font-mono-tech text-zinc-200">{order.email}</span>
            </p>
          </div>

          <div className="text-right">
            <span
              data-testid="order-payment-state-badge"
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${statusMeta.cls}`}
            >
              {order.paymentState === 'paid' ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : order.paymentState === 'rejected' || order.paymentState === 'conflict' ? (
                <XCircle className="h-3.5 w-3.5" />
              ) : (
                <Clock className="h-3.5 w-3.5" />
              )}
              {isRu ? statusMeta.labelRu : statusMeta.labelEn}
            </span>
            <p className="font-mono-tech mt-2 text-xl font-extrabold text-[#B9FF38]">
              {formatCents(order.totalCents, order.currency)}
            </p>
          </div>
        </div>

        <p className="rounded-2xl border border-white/8 bg-black/35 px-4 py-3 text-xs sm:text-sm text-zinc-300 leading-relaxed">
          {isRu ? statusMeta.descRu : statusMeta.descEn}
        </p>

        {order.infoRequestMessage && order.paymentState === 'needs_info' && (
          <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 text-xs text-amber-100 space-y-1">
            <p className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 text-amber-300" />
              {isRu ? 'Сообщение от владельца:' : 'Message from owner:'}
            </p>
            <p>{order.infoRequestMessage}</p>
          </div>
        )}

        {order.rejectReason && order.paymentState === 'rejected' && (
          <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-100">
            <strong>{isRu ? 'Причина:' : 'Reason:'}</strong> {order.rejectReason}
          </div>
        )}

        {order.exclusiveReserve && (
          <div className="rounded-2xl border border-amber-400/25 bg-amber-500/[0.06] px-4 py-2.5 text-xs text-amber-200 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-amber-300" />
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
          <div className="rounded-2xl border border-[#B9FF38]/30 bg-[#B9FF38]/[0.05] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#B9FF38]">
                  {order.paymentMethod === 'paypal'
                    ? 'PayPal (Goods & Services)'
                    : isRu
                    ? 'Карта через Stripe'
                    : 'Card via Stripe'}
                </p>
                {order.paymentLink.recipientName && (
                  <p className="mt-1 text-xs text-zinc-200">
                    {isRu ? 'Получатель на странице оплаты:' : 'Recipient shown during payment:'}{' '}
                    <strong className="text-white">{order.paymentLink.recipientName}</strong>
                  </p>
                )}
                {order.paymentMethod === 'paypal' && order.paymentLink.paypalEmail && (
                  <p className="mt-0.5 text-xs text-zinc-300">
                    PayPal email: <span className="font-mono-tech text-white">{order.paymentLink.paypalEmail}</span>
                  </p>
                )}
              </div>

              {order.paymentLink.amountMode === 'manual' && (
                <div className="flex items-center gap-2 rounded-xl border border-white/12 bg-black/50 px-3 py-2">
                  <div className="font-mono-tech">
                    <span className="text-sm font-extrabold text-white">
                      {(order.totalCents / 100).toFixed(2)}
                    </span>{' '}
                    <span className="text-xs font-bold text-[#B9FF38]">{order.currency}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyAmount}
                    data-testid="copy-exact-amount-btn"
                    className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-white/20 cursor-pointer"
                  >
                    {copiedAmount ? <Check className="h-3.5 w-3.5 text-[#B9FF38]" /> : <Copy className="h-3.5 w-3.5" />}
                    {isRu ? 'Скопировать сумму' : 'Copy amount'}
                  </button>
                </div>
              )}
            </div>

            <p className="text-xs text-zinc-300 leading-relaxed">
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
                className="btn-accent inline-flex h-12 items-center justify-center gap-2 rounded-xl text-sm font-extrabold"
              >
                <ExternalLink className="h-4 w-4" />
                {isRu ? 'Открыть оплату' : 'Open Payment'}
              </a>

              <button
                type="button"
                onClick={() => setShowProofForm(true)}
                data-testid="i-paid-btn"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 text-sm font-bold text-white hover:bg-white/15 cursor-pointer"
              >
                <Upload className="h-4 w-4 text-[#B9FF38]" />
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
              onClick={() => setShowProofForm(true)}
              data-testid="i-paid-btn"
              className="btn-accent inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-bold cursor-pointer"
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
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/12 bg-white/5 px-3.5 text-xs font-semibold text-zinc-200 hover:bg-white/10"
            >
              <HelpCircle className="h-3.5 w-3.5 text-[#B9FF38]" />
              {isRu ? 'Поддержка' : 'Support'}
            </a>
          )}
          {canCancel && (
            <button
              type="button"
              disabled={cancelling}
              onClick={handleCancelOrder}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 cursor-pointer disabled:opacity-50"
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
          className="rounded-3xl border border-[#B9FF38]/30 bg-[#101015] p-5 sm:p-7 space-y-4 shadow-2xl"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-white">
              {isRu ? 'Подтверждение оплаты' : 'Submit Payment Proof'}
            </h2>
            <span className="font-mono-tech text-xs text-[#B9FF38]">
              {order.orderCode} · {formatCents(order.totalCents, order.currency)} · {order.paymentMethod.toUpperCase()}
            </span>
          </div>

          <div className="rounded-xl border border-amber-400/25 bg-amber-500/[0.06] px-3.5 py-2.5 text-[11px] text-amber-100 leading-relaxed">
            {isRu
              ? 'Сведения о переводе и чек передаются владельцу и обменнику исключительно для сверки платежа. Пожалуйста, закройте на скриншоте лишние личные данные, баланс и посторонние операции. Отправка формы переводит заказ только в статус «На проверке».'
              : 'Your transfer details and receipt are shared with the owner and payment processor solely to verify payment. Please hide unrelated personal or banking info on the screenshot. Submitting moves the order to "Under Review" only.'}
          </div>

          {proofError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {proofError}
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={differentPayerEmail}
              onChange={(e) => setDifferentPayerEmail(e.target.checked)}
              className="rounded border-white/20 bg-black/50 accent-[#B9FF38]"
            />
            <span>
              {isRu
                ? `Email отправителя отличается от email доставки (${order.email})`
                : `Payer email differs from delivery email (${order.email})`}
            </span>
          </label>

          {differentPayerEmail && (
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                {isRu ? 'Email отправителя платежа' : 'Payer Email'}
              </label>
              <input
                type="email"
                required
                value={payerEmail}
                onChange={(e) => setPayerEmail(e.target.value)}
                placeholder="payer@gmail.com"
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-[#B9FF38]/60"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                {isRu ? 'Фактические дата и время перевода' : 'Actual Payment Date & Time'}
              </label>
              <input
                type="datetime-local"
                required
                value={paidAt}
                onChange={(e) => setPaidAt(e.target.value)}
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-xs text-white outline-none focus:border-[#B9FF38]/60"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                {isRu ? 'Часовой пояс' : 'Timezone'}
              </label>
              <input
                type="text"
                required
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                placeholder="UTC+3"
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-xs text-white outline-none focus:border-[#B9FF38]/60"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                {isRu ? 'ID транзакции (если есть)' : 'Transaction ID (if shown)'}
              </label>
              <input
                type="text"
                value={claimedTxId}
                onChange={(e) => setClaimedTxId(e.target.value)}
                placeholder="pi_... / 4AB12345..."
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-[#B9FF38]/60 font-mono-tech"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                {isRu ? 'Имя отправителя (необязательно)' : 'Payer Name (optional)'}
              </label>
              <input
                type="text"
                value={payerName}
                onChange={(e) => setPayerName(e.target.value)}
                placeholder={isRu ? 'Как указано в чеке' : 'Name shown on receipt'}
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-[#B9FF38]/60"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              {isRu ? 'Комментарий (необязательно)' : 'Comment (optional)'}
            </label>
            <textarea
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={isRu ? 'Любые детали, которые помогут быстрее сверить платёж' : 'Any helpful details for verification'}
              className="w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-[#B9FF38]/60"
            />
          </div>

          {/* Receipt Upload with preview & removal */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-zinc-300">
              {isRu ? 'Скриншот / чек оплаты' : 'Payment Receipt Screenshot'}{' '}
              {order.paymentLink?.requireReceipt !== false ? (
                <span className="text-[#B9FF38]">({isRu ? 'обязательно' : 'required'})</span>
              ) : (
                <span className="text-zinc-500">({isRu ? 'необязательно' : 'optional'})</span>
              )}
            </label>

            <input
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
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/20 bg-black/40 px-4 py-5 text-xs font-semibold text-zinc-300 hover:border-[#B9FF38]/50 hover:text-white cursor-pointer"
            >
              <ImagePlus className="h-4 w-4 text-[#B9FF38]" />
              <span>
                {isRu ? 'Выбрать PNG, JPEG или WebP (до 8 МБ, макс. 3 файла)' : 'Choose PNG, JPEG, or WebP (up to 8 MB, max 3 files)'}
              </span>
            </button>

            {files.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                {files.map((item, idx) => (
                  <div key={idx} className="relative rounded-xl border border-white/12 bg-black/50 p-1.5">
                    <img
                      src={item.previewUrl}
                      alt={`Receipt ${idx + 1}`}
                      className="h-28 w-full rounded-lg object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => removeFileAt(idx)}
                      aria-label={isRu ? 'Удалить чек' : 'Remove receipt'}
                      className="absolute top-2.5 right-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/80 text-rose-300 hover:bg-rose-500 hover:text-white cursor-pointer"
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
              className="btn-accent inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl px-5 text-xs sm:text-sm font-extrabold cursor-pointer disabled:opacity-50"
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
              className="inline-flex h-11 items-center justify-center rounded-xl border border-white/12 bg-white/5 px-4 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
            >
              {isRu ? 'Свернуть' : 'Close'}
            </button>
          </div>
        </form>
      )}

      {/* Items & Purchased Downloads (ONLY shown after owner confirmation & package ready!) */}
      <div className="rounded-3xl border border-white/10 bg-[#101015] p-5 sm:p-7 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-white">
            {isRu ? 'Состав заказа и файлы' : 'Order Items & Files'}
          </h2>
          {order.filesReady && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#B9FF38]/15 px-2.5 py-0.5 text-[11px] font-bold text-[#B9FF38]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {isRu ? 'Доступ открыт' : 'Ready to Download'}
            </span>
          )}
        </div>

        <div className="space-y-3">
          {order.items.map((item) => (
            <div
              key={item.lineId}
              className="rounded-2xl border border-white/10 bg-black/40 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-display text-sm font-bold text-white">{item.beatTitle}</p>
                  <p className="text-xs text-zinc-400">
                    {item.licenseName} ·{' '}
                    <span className="font-mono-tech uppercase text-zinc-300">
                      {item.expectedFiles.join(' + ')} + PDF
                    </span>
                  </p>
                </div>
                <span className="font-mono-tech text-xs font-bold text-white">
                  {item.isFreeBogo ? 'FREE' : formatCents(item.priceCents, order.currency)}
                </span>
              </div>

              {order.filesReady && item.downloads ? (
                <div className="flex flex-wrap gap-2 pt-1" data-testid={`order-downloads-${item.lineId}`}>
                  {item.downloads.mp3 && (
                    <a
                      href={item.downloads.mp3}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#B9FF38] px-3 py-2 text-xs font-extrabold text-[#070709]"
                    >
                      <Download className="h-3.5 w-3.5" /> MP3
                    </a>
                  )}
                  {item.downloads.wav && (
                    <a
                      href={item.downloads.wav}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#B9FF38] px-3 py-2 text-xs font-extrabold text-[#070709]"
                    >
                      <Download className="h-3.5 w-3.5" /> WAV
                    </a>
                  )}
                  {item.downloads.stems && (
                    <a
                      href={item.downloads.stems}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#B9FF38] px-3 py-2 text-xs font-extrabold text-[#070709]"
                    >
                      <Download className="h-3.5 w-3.5" /> Stems
                    </a>
                  )}
                  {item.downloads.pdf && (
                    <a
                      href={item.downloads.pdf}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-bold text-white hover:bg-white/20"
                    >
                      <FileText className="h-3.5 w-3.5 text-[#B9FF38]" />
                      {isRu ? 'PDF-лицензия' : 'License PDF'}
                    </a>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-zinc-500">
                  {isRu
                    ? 'Файлы и персональный PDF откроются здесь автоматически сразу после подтверждения оплаты владельцем.'
                    : 'Clean files and personal PDF will unlock here automatically right after the owner confirms payment.'}
                </p>
              )}
            </div>
          ))}
        </div>

        <div className="border-t border-white/10 pt-3 flex items-center justify-between text-xs text-zinc-400">
          <span>{isRu ? 'Итого по заказу' : 'Order Total'}</span>
          <span className="font-mono-tech text-sm font-extrabold text-white">
            {formatCents(order.totalCents, order.currency)}
          </span>
        </div>
      </div>
    </div>
  );
};
