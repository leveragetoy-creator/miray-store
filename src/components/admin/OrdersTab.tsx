import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Eye,
  FileText,
  History,
  Link2,
  Mail,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShoppingBag,
  Trash2,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  assignAdminOrderLink,
  confirmAdminOrderPayment,
  createAdminPayoutBatch,
  deleteOrder,
  fetchAdminExchangeOrders,
  fetchAdminOrderReadiness,
  fetchAdminReceiptBlobUrl,
  getOrderContractPdfUrl,
  markAdminOrderManualFulfillment,
  markAdminOrderWaitingPayout,
  recordAdminOrderNetPayout,
  remediateAdminOrderVerification,
  resendAdminOrderEmail,
  retryAdminOrderDelivery,
  transitionAdminOrder,
} from '../../api/client';
import type { FinanceOverview, Order, PayoutBatch, StoreSettings } from '../../types/store';

interface OrdersTabProps {
  orders: Order[];
  settings: StoreSettings;
  onRefresh: () => void;
}

function fmtCents(cents: number | null | undefined, currency = 'USD'): string {
  if (cents === null || cents === undefined) return '—';
  return `${(Number(cents) / 100).toFixed(2)} ${currency || 'USD'}`;
}

const STATE_LABELS: Record<string, { label: string; cls: string }> = {
  awaiting_link: { label: 'Ожидает ссылку', cls: 'bg-amber-500/20 text-amber-200 border-amber-500/40' },
  awaiting_payment: { label: 'Ожидает оплаты', cls: 'bg-white/10 text-zinc-200 border-white/20' },
  under_review: { label: 'На проверке', cls: 'bg-[var(--gold)]/20 text-[var(--gold)] border-[var(--gold)]/40' },
  needs_info: { label: 'Нужны сведения', cls: 'bg-amber-500/20 text-amber-200 border-amber-400/40' },
  on_hold: { label: 'Холд', cls: 'bg-orange-500/20 text-orange-200 border-orange-400/40' },
  paid: { label: 'Оплачен', cls: 'bg-[var(--gold)]/20 text-[var(--gold)] border-[var(--gold)]/40' },
  conflict: { label: 'Конфликт / разбор', cls: 'bg-rose-500/20 text-rose-200 border-rose-500/40' },
  rejected: { label: 'Отклонён', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  cancelled: { label: 'Отменён', cls: 'bg-zinc-700/40 text-zinc-400 border-zinc-600/40' },
};

const DELIVERY_LABELS: Record<string, string> = {
  not_started: 'Выдача не запускалась',
  preparing: 'Подготовка файлов...',
  ready: 'Файлы готовы (письмо не доставлено)',
  delivered: 'Файлы готовы · Письмо отправлено',
  failed: 'Ошибка выдачи (проверьте файлы)',
};

export const OrdersTab: React.FC<OrdersTabProps> = ({ onRefresh }) => {
  const [orders, setOrders] = useState<Array<Record<string, any>>>([]);
  const [pendingManualCount, setPendingManualCount] = useState(0);
  const [finance, setFinance] = useState<FinanceOverview | null>(null);
  const [payoutBatches, setPayoutBatches] = useState<PayoutBatch[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, { ok: boolean; msg: string }>>({});

  // Receipt modal state (authenticated private blob URL)
  const [receiptPreview, setReceiptPreview] = useState<{ url: string; title: string } | null>(null);

  // Per-order forms
  const [confirmForm, setConfirmForm] = useState<
    Record<string, { source: string; verifiedPaymentId: string; grossUsd: string; ownerNotes: string }>
  >({});
  const [payoutReviewById, setPayoutReviewById] = useState<
    Record<string, { loading: boolean; ready: boolean; unavailableItems: Array<{ beatTitle: string; licenseName: string; missingFiles: string[] }> }>
  >({});
  const [netPayoutForm, setNetPayoutForm] = useState<
    Record<string, { open: boolean; amount: string; currency: string; note: string }>
  >({});
  const [remediateForm, setRemediateForm] = useState<
    Record<string, { externalId: string; note: string }>
  >({});
  const [linkForm, setLinkForm] = useState<
    Record<string, { url: string; recipientName: string; amountMode: '' | 'fixed' | 'manual'; version: number }>
  >({});

  // Payout batch form
  const [showPayoutForm, setShowPayoutForm] = useState(false);
  const [payoutSource, setPayoutSource] = useState('stripe');
  const [payoutRef, setPayoutRef] = useState('');
  const [payoutNetUsd, setPayoutNetUsd] = useState('');
  const [payoutOrderIds, setPayoutOrderIds] = useState<string[]>([]);
  const [payoutNote, setPayoutNote] = useState('');
  const [savingPayout, setSavingPayout] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAdminExchangeOrders({
        q: search.trim() || undefined,
        state: stateFilter,
        method: methodFilter,
      });
      setOrders(res.orders || []);
      setPendingManualCount(Number(res.pendingManualCount) || 0);
      setFinance(res.finance || null);
      setPayoutBatches(res.payoutBatches || []);
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, [search, stateFilter, methodFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Support deep-link from Telegram bot (?tab=orders&order=MR-1042)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('order');
    if (code && orders.length > 0) {
      const found = orders.find((o) => String(o.orderCode || '').toUpperCase() === code.toUpperCase());
      if (found) setExpandedId(found.id);
    }
  }, [orders]);

  const setOrderMsg = (id: string, ok: boolean, msg: string) => {
    setFeedback((prev) => ({ ...prev, [id]: { ok, msg } }));
  };

  const handleCopyExchanger = (order: Record<string, any>) => {
    navigator.clipboard?.writeText(order.exchangerCopyText || '').catch(() => {});
    setCopiedId(order.id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleOpenReceipt = async (order: Record<string, any>, receiptId: string) => {
    try {
      const blobUrl = await fetchAdminReceiptBlobUrl(order.id, receiptId);
      setReceiptPreview({ url: blobUrl, title: `Чек по заказу ${order.orderCode}` });
    } catch (err) {
      setOrderMsg(order.id, false, err instanceof Error ? err.message : 'Ошибка загрузки чека');
    }
  };

  const closeReceiptPreview = () => {
    if (receiptPreview?.url) URL.revokeObjectURL(receiptPreview.url);
    setReceiptPreview(null);
  };

  const handleOpenPayoutReview = async (order: Record<string, any>) => {
    setPayoutReviewById((prev) => ({
      ...prev,
      [order.id]: { loading: true, ready: true, unavailableItems: [] },
    }));
    try {
      const check = await fetchAdminOrderReadiness(order.id);
      setPayoutReviewById((prev) => ({
        ...prev,
        [order.id]: {
          loading: false,
          ready: Boolean(check.ok),
          unavailableItems: check.unavailableItems || [],
        },
      }));
    } catch {
      setPayoutReviewById((prev) => ({
        ...prev,
        [order.id]: { loading: false, ready: true, unavailableItems: [] },
      }));
    }
  };

  const handleConfirmManualPayout = async (order: Record<string, any>, confirmWithoutDelivery: boolean) => {
    setBusyId(order.id);
    try {
      const res = await confirmAdminOrderPayment(order.id, {
        expectedVersion: order.version,
        expectedReceiptVersion: order.receiptVersion || null,
        source: order.paymentMethod === 'stripe' ? 'stripe' : 'paypal',
        verificationMode: 'manual_exchange_payout',
        ownerConfirmedPayout: true,
        grossCents: order.totalCents,
        currency: order.currency || 'USD',
        confirmWithoutDelivery,
      });
      setPayoutReviewById((prev) => {
        const next = { ...prev };
        delete next[order.id];
        return next;
      });
      setOrderMsg(
        order.id,
        true,
        res.deduplicated
          ? 'Этот заказ уже был подтверждён ранее (дубль не создан).'
          : confirmWithoutDelivery
          ? 'Оплата подтверждена без выдачи (загрузите недостающие файлы и нажмите «Проверить файлы и повторить выдачу»).'
          : res.deliveryResult?.emailSent
          ? 'Выплата подтверждена · Файлы готовы · Письмо отправлено!'
          : res.deliveryResult?.packageReady
          ? `Выплата подтверждена · Файлы готовы · Письмо: ${res.deliveryResult?.error || res.deliveryResult?.emailStatus}`
          : `Выплата подтверждена · Выдача: ${res.deliveryResult?.error || 'требует внимания'}`
      );
      await loadData();
      onRefresh();
    } catch (err) {
      setOrderMsg(order.id, false, err instanceof Error ? err.message : 'Ошибка подтверждения.');
      await loadData();
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkWaitingPayout = async (order: Record<string, any>) => {
    setBusyId(order.id);
    try {
      await markAdminOrderWaitingPayout(order.id, order.version);
      setOrderMsg(order.id, true, 'Отмечено «Жду выплату». Файлы остаются закрытыми.');
      await loadData();
    } catch (err) {
      setOrderMsg(order.id, false, err instanceof Error ? err.message : 'Ошибка.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkManualSent = async (
    order: Record<string, any>,
    opts: { target: 'all' | 'item' | 'format'; lineId?: string; format?: string; label: string }
  ) => {
    const confirmText =
      `Отметить отправку для ${order.orderCode} (${opts.label}) на ${order.email}?\n\n` +
      'Эта кнопка только записывает факт отправки в магазине. Она не рассылает файлы, не подтверждает оплату повторно и не перезапускает автовыдачу.';
    if (!window.confirm(confirmText)) return;
    setBusyId(order.id);
    try {
      const res = await markAdminOrderManualFulfillment(order.id, {
        expectedVersion: order.version,
        target: opts.target,
        lineId: opts.lineId || null,
        format: opts.format || null,
      });
      setOrderMsg(
        order.id,
        true,
        res.deduplicated
          ? 'Эти файлы уже были отмечены отправленными ранее.'
          : `Отмечено отправленным: ${(res.changedLabels || [opts.label]).join(', ')}.`
      );
      await loadData();
    } catch (err) {
      setOrderMsg(order.id, false, err instanceof Error ? err.message : 'Ошибка отметки отправки.');
      await loadData();
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveNetPayout = async (order: Record<string, any>) => {
    const f = netPayoutForm[order.id];
    const parsed = Number(String(f?.amount || '').replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setOrderMsg(order.id, false, 'Введите фактическую сумму выплаты больше 0.');
      return;
    }
    setBusyId(order.id);
    try {
      await recordAdminOrderNetPayout(order.id, {
        netPayoutCents: Math.round(parsed * 100),
        netPayoutCurrency: (f?.currency || order.currency || 'USD').toUpperCase(),
        note: f?.note || '',
      });
      setNetPayoutForm((prev) => ({
        ...prev,
        [order.id]: { open: false, amount: '', currency: order.currency || 'USD', note: '' },
      }));
      setOrderMsg(order.id, true, 'Фактическая выплата сохранена для финансового учёта.');
      await loadData();
    } catch (err) {
      setOrderMsg(order.id, false, err instanceof Error ? err.message : 'Ошибка записи выплаты.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemediate = async (
    order: Record<string, any>,
    mode: 'fix_manual_payout' | 'fix_external_id' | 'mark_test_no_payout'
  ) => {
    const rf = remediateForm[order.id] || { externalId: '', note: '' };
    if (mode === 'fix_external_id' && !rf.externalId.trim()) {
      setOrderMsg(order.id, false, 'Введите реальный внешний ID операции.');
      return;
    }
    const confirmText =
      mode === 'mark_test_no_payout'
        ? `Отметить ${order.orderCode} как ТЕСТОВУЮ запись без поступления? Она будет исключена из выручки и выдача будет отменена.`
        : `Исправить сверку заказа ${order.orderCode}? Новая продажа не создаётся, изменение запишется в журнал.`;
    if (!window.confirm(confirmText)) return;
    setBusyId(order.id);
    try {
      await remediateAdminOrderVerification(order.id, {
        mode,
        verifiedPaymentId: rf.externalId.trim(),
        ownerNotes: rf.note.trim(),
      });
      setOrderMsg(order.id, true, mode === 'mark_test_no_payout' ? 'Отмечено как тест без выплаты.' : 'Сверка исправлена (новая продажа не создавалась).');
      await loadData();
      onRefresh();
    } catch (err) {
      setOrderMsg(order.id, false, err instanceof Error ? err.message : 'Ошибка исправления сверки.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmPayment = async (order: Record<string, any>) => {
    const f = confirmForm[order.id] || {
      source: order.paymentMethod === 'paypal' ? 'paypal' : 'stripe',
      verifiedPaymentId: order.payerSubmission?.claimedTxId || '',
      grossUsd: ((Number(order.totalCents) || 0) / 100).toFixed(2),
      ownerNotes: '',
    };
    if (!f.verifiedPaymentId.trim()) {
      setOrderMsg(order.id, false, 'Введите проверенный уникальный ID транзакции или операции обменника.');
      return;
    }
    const grossCents = Math.round(Number(f.grossUsd) * 100);
    if (
      !window.confirm(
        `ПОДТВЕРДИТЬ И ВЫДАТЬ?\n\nЗаказ: ${order.orderCode}\nПокупатель: ${order.artistName} (${order.email})\nСумма до комиссии: ${fmtCents(grossCents, order.currency)}\nИсточник: ${f.source}\nПроверенный ID: ${f.verifiedPaymentId}\n\nПосле подтверждения сервер автоматически подготовит файлы, PDF и отправит письмо покупателю.`
      )
    ) {
      return;
    }
    setBusyId(order.id);
    try {
      const res = await confirmAdminOrderPayment(order.id, {
        expectedVersion: order.version,
        source: f.source,
        verifiedPaymentId: f.verifiedPaymentId.trim(),
        grossCents,
        currency: order.currency || 'USD',
        ownerNotes: f.ownerNotes.trim(),
      });
      setOrderMsg(
        order.id,
        true,
        res.deduplicated
          ? 'Этот платёж уже был подтверждён ранее (дубль не создан).'
          : res.deliveryResult?.emailSent
          ? 'Оплата подтверждена · Файлы готовы · Письмо отправлено!'
          : res.deliveryResult?.packageReady
          ? `Оплата подтверждена · Файлы готовы · Письмо: ${res.deliveryResult?.error || res.deliveryResult?.emailStatus}`
          : `Оплата подтверждена · Выдача: ${res.deliveryResult?.error || 'требует внимания'}`
      );
      await loadData();
      onRefresh();
    } catch (err) {
      setOrderMsg(order.id, false, err instanceof Error ? err.message : 'Ошибка подтверждения.');
      await loadData();
    } finally {
      setBusyId(null);
    }
  };

  const handleAssignLink = async (order: Record<string, any>) => {
    const f = linkForm[order.id];
    if (!f?.url.trim()) {
      setOrderMsg(order.id, false, 'Вставьте официальную HTTPS-ссылку Stripe или PayPal.');
      return;
    }
    if (!f.amountMode) {
      setOrderMsg(order.id, false, 'Укажите, кто вводит сумму на странице оплаты.');
      return;
    }
    setBusyId(order.id);
    try {
      await assignAdminOrderLink(order.id, {
        // A manual request has no provider yet. The server validates the payment URL.
        methodId: ['paypal', 'stripe'].includes(order.paymentMethod) ? order.paymentMethod : undefined,
        expectedVersion: f.version,
        url: f.url.trim(),
        recipientName: f.recipientName.trim(),
        amountMode: f.amountMode,
      });
      setOrderMsg(order.id, true, 'Реквизиты доступны на странице заказа.');
      setLinkForm((prev) => {
        const next = { ...prev };
        delete next[order.id];
        return next;
      });
      await loadData();
    } catch (err) {
      setOrderMsg(order.id, false, err instanceof Error ? err.message : 'Ошибка назначения ссылки.');
    } finally {
      setBusyId(null);
    }
  };

  const handleTransition = async (
    order: Record<string, any>,
    action: 'hold' | 'resume' | 'request_info' | 'reject' | 'release_reserve'
  ) => {
    let reason = '';
    if (action === 'request_info') {
      const input = window.prompt('Укажите, что нужно уточнить покупателю:', 'Пришлите более чёткий чек и ID транзакции.');
      if (input === null) return;
      reason = input;
    } else if (action === 'reject') {
      const input = window.prompt('Укажите причину отклонения заказа:', 'Поступление средств не подтверждено.');
      if (input === null) return;
      reason = input;
    } else if (action === 'hold') {
      const input = window.prompt('Комментарий к холду (необязательно):', 'Ожидает уточнения в обменнике');
      if (input === null) return;
      reason = input;
    } else if (action === 'release_reserve') {
      if (!window.confirm(`Снять резерв Exclusive по заказу ${order.orderCode}?`)) return;
      reason = 'Снято владельцем вручную';
    }

    setBusyId(order.id);
    try {
      await transitionAdminOrder(order.id, {
        action,
        expectedVersion: order.version,
        reason,
      });
      setOrderMsg(order.id, true, 'Статус заказа обновлён.');
      await loadData();
      onRefresh();
    } catch (err) {
      setOrderMsg(order.id, false, err instanceof Error ? err.message : 'Ошибка обновления.');
      await loadData();
    } finally {
      setBusyId(null);
    }
  };

  const handleRetryDelivery = async (order: Record<string, any>) => {
    setBusyId(order.id);
    try {
      const res = await retryAdminOrderDelivery(order.id);
      setOrderMsg(
        order.id,
        Boolean(res.ok),
        res.emailSent
          ? 'Выдача завершена: файлы готовы и письмо отправлено.'
          : res.error || 'Повтор выдачи выполнен.'
      );
      await loadData();
    } catch (err) {
      setOrderMsg(order.id, false, err instanceof Error ? err.message : 'Ошибка повтора выдачи.');
    } finally {
      setBusyId(null);
    }
  };

  const handleResendEmail = async (order: Record<string, any>) => {
    if (!window.confirm(`Повторно отправить письмо с готовыми файлами по ${order.orderCode} на ${order.email}? (Новая продажа или PDF созданы не будут)`)) {
      return;
    }
    setBusyId(order.id);
    try {
      const res = await resendAdminOrderEmail(order.id);
      setOrderMsg(order.id, Boolean(res.emailSent), res.emailSent ? 'Письмо повторно отправлено.' : res.error || 'Ошибка отправки.');
      await loadData();
    } catch (err) {
      setOrderMsg(order.id, false, err instanceof Error ? err.message : 'Ошибка отправки письма.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Удалить запись о заказе?')) return;
    await deleteOrder(id);
    await loadData();
    onRefresh();
  };

  const handleCreatePayout = async (e: React.FormEvent) => {
    e.preventDefault();
    const netCents = Math.round(Number(payoutNetUsd) * 100);
    if (!payoutRef.trim() || !Number.isInteger(netCents) || netCents <= 0) return;
    setSavingPayout(true);
    try {
      await createAdminPayoutBatch({
        source: payoutSource,
        payoutRef: payoutRef.trim(),
        netReceivedCents: netCents,
        currency: finance?.currency || 'USD',
        orderIds: payoutOrderIds,
        note: payoutNote.trim(),
      });
      setPayoutRef('');
      setPayoutNetUsd('');
      setPayoutOrderIds([]);
      setPayoutNote('');
      setShowPayoutForm(false);
      await loadData();
    } finally {
      setSavingPayout(false);
    }
  };

  const paidOrdersForPayout = orders.filter((o) => o.paymentState === 'paid');

  return (
    <div className="space-y-5">
      {/* Financial Accounting Overview */}
      {finance && (
        <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
                <Wallet className="h-4 w-4 text-[var(--gold)]" />
                Финансы: оплаты до комиссии и фактические выводы обменника
              </h3>
              <p className="mt-0.5 text-[11px] text-zinc-400">{finance.note}</p>
            </div>
            <button
              type="button"
              onClick={() => setShowPayoutForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--gold)]/40 bg-[var(--gold)]/10 px-3 py-2 text-xs font-bold text-[var(--gold)] hover:bg-[var(--gold)]/20 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Записать вывод обменника
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5">
            {[
              { label: 'Сумма заказов', val: fmtCents(finance.totalOrdersGrossCents, finance.currency), cls: 'text-white' },
              { label: 'Оплачено до комиссии', val: fmtCents(finance.confirmedGrossCents, finance.currency), cls: 'text-[var(--gold)]' },
              {
                label: 'Прогноз к получению',
                val: finance.estimatedNetCents !== null ? fmtCents(finance.estimatedNetCents, finance.currency) : 'Не задан',
                cls: 'text-zinc-300',
              },
              { label: 'Фактически получено', val: fmtCents(finance.actualReceivedNetCents, finance.currency), cls: 'text-emerald-300' },
              { label: 'Удержано обменником', val: fmtCents(finance.actualWithheldCents, finance.currency), cls: 'text-amber-300' },
              { label: 'Ожидает вывода (Gross)', val: fmtCents(finance.pendingPayoutGrossCents, finance.currency), cls: 'text-[var(--gold)]' },
            ].map((c, idx) => (
              <div key={idx} className="rounded-2xl border border-white/8 bg-black/40 p-3">
                <p className="text-[10px] text-zinc-400">{c.label}</p>
                <p className={`font-mono-tech mt-1 text-sm font-extrabold ${c.cls}`}>{c.val}</p>
              </div>
            ))}
          </div>

          {showPayoutForm && (
            <form onSubmit={handleCreatePayout} className="rounded-2xl border border-white/12 bg-black/50 p-4 space-y-3">
              <p className="text-xs font-bold text-white">
                Новый вывод средств (пакетная выплата — хранится отдельно от ID индивидуальных заказов)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <select
                  value={payoutSource}
                  onChange={(e) => setPayoutSource(e.target.value)}
                  className="rounded-xl border border-white/10 bg-[var(--bg-surface)] px-3 py-2 text-xs text-white"
                >
                  <option value="stripe">Stripe</option>
                  <option value="paypal">PayPal</option>
                </select>
                <input
                  required
                  value={payoutRef}
                  onChange={(e) => setPayoutRef(e.target.value)}
                  placeholder="Номер вывода обменника"
                  className="rounded-xl border border-white/10 bg-[var(--bg-surface)] px-3 py-2 text-xs text-white"
                />
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={payoutNetUsd}
                  onChange={(e) => setPayoutNetUsd(e.target.value)}
                  placeholder="Получено фактически (напр. 42.40)"
                  className="rounded-xl border border-white/10 bg-[var(--bg-surface)] px-3 py-2 text-xs text-white font-mono-tech"
                />
                <input
                  value={payoutNote}
                  onChange={(e) => setPayoutNote(e.target.value)}
                  placeholder="Комментарий (опционально)"
                  className="rounded-xl border border-white/10 bg-[var(--bg-surface)] px-3 py-2 text-xs text-white"
                />
              </div>

              {paidOrdersForPayout.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] text-zinc-400">Привязать подтверждённые заказы к этому выводу:</p>
                  <div className="flex flex-wrap gap-2">
                    {paidOrdersForPayout.map((po) => {
                      const active = payoutOrderIds.includes(po.id);
                      return (
                        <button
                          key={po.id}
                          type="button"
                          onClick={() =>
                            setPayoutOrderIds((prev) =>
                              active ? prev.filter((x) => x !== po.id) : [...prev, po.id]
                            )
                          }
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-mono-tech cursor-pointer ${
                            active
                              ? 'border-[var(--gold)] bg-[var(--gold)]/15 text-[var(--gold)]'
                              : 'border-white/10 bg-white/5 text-zinc-300'
                          }`}
                        >
                          {po.orderCode} ({fmtCents(po.verification?.grossCents || po.totalCents, po.currency)})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={savingPayout}
                  className="btn-accent rounded-xl px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {savingPayout ? 'Сохранение...' : 'Сохранить вывод'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowPayoutForm(false)}
                  className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs text-zinc-300 cursor-pointer"
                >
                  Отмена
                </button>
              </div>
            </form>
          )}

          {payoutBatches.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-zinc-400">История выводов ({payoutBatches.length}):</p>
              <div className="space-y-1 max-h-36 overflow-y-auto">
                {payoutBatches.map((b) => (
                  <div
                    key={b.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-black/35 px-3 py-1.5 text-[11px]"
                  >
                    <span className="font-mono-tech text-zinc-200">
                      [{b.source.toUpperCase()}] {b.payoutRef} · Получено: <strong className="text-emerald-300">{fmtCents(b.netReceivedCents, b.currency)}</strong> · Удержано: <strong className="text-amber-300">{fmtCents(b.withheldCents, b.currency)}</strong> ({b.orderIds.length} зак.)
                    </span>
                    <span className="text-zinc-500">{new Date(b.paidOutAt).toLocaleDateString()}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-3.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по MR-1042, email, артисту, ID транзакции, биту..."
            className="w-full rounded-xl border border-white/10 bg-black/50 pl-9 pr-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-[var(--gold)]/50"
          />
        </div>
        <button
          type="button"
          data-testid="admin-orders-filter-pending-manual"
          aria-pressed={stateFilter === 'pending_manual'}
          onClick={() => setStateFilter(stateFilter === 'pending_manual' ? 'all' : 'pending_manual')}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold cursor-pointer ${
            stateFilter === 'pending_manual'
              ? 'border-[var(--gold)] bg-[var(--gold)]/20 text-[var(--gold)]'
              : pendingManualCount > 0
              ? 'border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/20'
              : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
          }`}
        >
          📦 Ждут отправки ({pendingManualCount})
        </button>
        <select
          value={stateFilter}
          onChange={(e) => setStateFilter(e.target.value)}
          className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-zinc-200 cursor-pointer"
        >
          <option value="all">Все статусы</option>
          <option value="pending_manual">Ждут отправки WAV/ZIP ({pendingManualCount})</option>
          <option value="under_review">На проверке</option>
          <option value="awaiting_link">Ожидает ссылку</option>
          <option value="awaiting_payment">Ожидает оплаты</option>
          <option value="on_hold">Холд</option>
          <option value="needs_info">Нужны сведения</option>
          <option value="paid">Оплачен</option>
          <option value="conflict">Конфликт</option>
          <option value="rejected">Отклонён</option>
          <option value="cancelled">Отменён</option>
        </select>
        <select
          value={methodFilter}
          onChange={(e) => setMethodFilter(e.target.value)}
          className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-zinc-200 cursor-pointer"
        >
          <option value="all">Все методы</option>
          <option value="stripe">Stripe</option>
          <option value="paypal">PayPal</option>
          <option value="manual">Manual DM</option>
        </select>
        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-zinc-300 hover:text-white cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Обновить
        </button>
      </div>

      {/* Orders List */}
      {loading && orders.length === 0 ? (
        <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-10 text-center text-xs text-zinc-400">
          Загрузка заказов...
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-12 text-center">
          <ShoppingBag className="mx-auto h-8 w-8 text-zinc-500" />
          <h3 className="font-display mt-3 text-base font-bold text-white">Заказов пока нет</h3>
          <p className="mt-1 text-xs text-zinc-400">Новые заказы, заявки на ссылки и чеки появятся здесь.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {orders.map((order) => {
            const st = STATE_LABELS[order.paymentState] || STATE_LABELS.awaiting_payment;
            const expanded = expandedId === order.id;
            const sub = order.payerSubmission || {};
            const receipts = Array.isArray(sub.receipts) ? sub.receipts : [];
            const hasDupReceipt = receipts.some((r: any) => r.duplicateWarning);
            const job = order.deliveryJob;
            const cForm = confirmForm[order.id] || {
              source: order.paymentMethod === 'paypal' ? 'paypal' : 'stripe',
              verifiedPaymentId: sub.claimedTxId || '',
              grossUsd: ((Number(order.totalCents) || 0) / 100).toFixed(2),
              ownerNotes: '',
            };
            const draft = linkForm[order.id];
            const lForm = draft && draft.version === order.version ? draft : {
              url: '',
              recipientName: order.paymentLinkSnapshot?.recipientName || '',
              amountMode: '' as const,
              version: order.version,
            };

            return (
              <div
                key={order.id}
                className="rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3"
              >
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-tech text-sm font-extrabold text-white">
                        {order.orderCode}
                      </span>
                      <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${st.cls}`}>
                        {st.label}
                      </span>
                      <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 font-mono-tech text-[10px] uppercase text-zinc-300">
                        {order.paymentMethod || 'manual'}
                      </span>
                      <span className="text-[11px] text-zinc-400">
                        {DELIVERY_LABELS[order.deliveryState] || order.deliveryState}
                      </span>
                      {order.paymentState === 'paid' &&
                        !order.isTestOrder &&
                        (order.manualFulfillmentState === 'pending' || order.manualFulfillmentState === 'partial') && (
                          <span
                            data-testid={`admin-order-manual-badge-${order.orderCode}`}
                            className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-bold text-amber-200"
                          >
                            📦 Ждут отправки WAV/ZIP
                          </span>
                        )}
                      {order.paymentState === 'paid' &&
                        !order.isTestOrder &&
                        order.manualFulfillmentState === 'sent' && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-200">
                            📦 WAV/ZIP отмечены отправленными
                          </span>
                        )}
                      {hasDupReceipt && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-200">
                          <AlertTriangle className="h-3 w-3" /> Дубль чека!
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-300">
                      <strong>{order.artistName}</strong> · Доставка: <span className="font-mono-tech text-zinc-200">{order.email}</span>
                      {sub.payerEmail && sub.payerEmail !== order.email && (
                        <> · Отправитель: <span className="font-mono-tech text-amber-200">{sub.payerEmail}</span></>
                      )}
                    </p>
                    <p className="text-[11px] text-zinc-500">
                      Создан: {new Date(order.createdAt).toLocaleString()} · Версия v{order.version}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="font-mono-tech text-base font-extrabold text-[var(--gold)]">
                      {fmtCents(order.totalCents, order.currency)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setExpandedId(expanded ? null : order.id)}
                      className="rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/15 cursor-pointer"
                    >
                      {expanded ? 'Свернуть' : 'Управлять'}
                    </button>
                  </div>
                </div>

                {/* Items quick list */}
                <div className="flex flex-wrap gap-1.5">
                  {(order.items || []).map((it: any, idx: number) => (
                    <span
                      key={idx}
                      className="rounded-lg border border-white/8 bg-black/40 px-2.5 py-1 text-[11px] text-zinc-200"
                    >
                      {it.beatTitle} [{it.licenseName}] — {it.isFreeBogo ? 'FREE' : fmtCents(it.priceCents, order.currency)}
                    </span>
                  ))}
                </div>

                {feedback[order.id] && (
                  <div
                    className={`rounded-xl border px-3 py-2 text-xs ${
                      feedback[order.id].ok
                        ? 'border-[var(--gold)]/35 bg-[var(--gold)]/10 text-[var(--focus-gold)]'
                        : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                    }`}
                  >
                    {feedback[order.id].msg}
                  </div>
                )}

                {/* Expanded Management Drawer */}
                {expanded && (
                  <div className="border-t border-white/10 pt-4 space-y-4">
                    {/* Quick Action Bar */}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopyExchanger(order)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-bold text-white hover:bg-white/15 cursor-pointer"
                      >
                        {copiedId === order.id ? <Check className="h-3.5 w-3.5 text-[var(--gold)]" /> : <Copy className="h-3.5 w-3.5" />}
                        Данные для обменника
                      </button>

                      {receipts.map((r: any, idx: number) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => handleOpenReceipt(order, r.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--gold)]/35 bg-[var(--gold)]/10 px-3 py-2 text-xs font-bold text-[var(--gold)] hover:bg-[var(--gold)]/20 cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" /> Посмотреть чек #{idx + 1}
                        </button>
                      ))}

                      {order.paymentState === 'under_review' && (
                        <button
                          type="button"
                          disabled={busyId === order.id}
                          onClick={() => handleTransition(order, 'hold')}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-orange-400/35 bg-orange-500/10 px-3 py-2 text-xs font-bold text-orange-200 cursor-pointer"
                        >
                          <PauseCircle className="h-3.5 w-3.5" /> Холд
                        </button>
                      )}
                      {order.paymentState === 'on_hold' && (
                        <button
                          type="button"
                          disabled={busyId === order.id}
                          onClick={() => handleTransition(order, 'resume')}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--gold)]/35 bg-[var(--gold)]/10 px-3 py-2 text-xs font-bold text-[var(--gold)] cursor-pointer"
                        >
                          <PlayCircle className="h-3.5 w-3.5" /> Возобновить проверку
                        </button>
                      )}
                      {['under_review', 'on_hold'].includes(order.paymentState) && (
                        <button
                          type="button"
                          disabled={busyId === order.id}
                          onClick={() => handleTransition(order, 'request_info')}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-200 cursor-pointer"
                        >
                          <Send className="h-3.5 w-3.5" /> Запросить уточнение
                        </button>
                      )}
                      {!['paid', 'cancelled', 'rejected'].includes(order.paymentState) && (
                        <button
                          type="button"
                          disabled={busyId === order.id}
                          onClick={() => handleTransition(order, 'reject')}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-200 cursor-pointer"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Отклонить
                        </button>
                      )}
                      {order.exclusiveReserve && (
                        <button
                          type="button"
                          disabled={busyId === order.id}
                          onClick={() => handleTransition(order, 'release_reserve')}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-200 cursor-pointer"
                        >
                          <ShieldAlert className="h-3.5 w-3.5" /> Снять резерв Exclusive
                        </button>
                      )}
                      {order.paymentState === 'paid' && !order.isTestOrder && (
                        <>
                          {!order.suspiciousVerification && (
                            <button
                              type="button"
                              disabled={busyId === order.id}
                              onClick={() => handleRetryDelivery(order)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--gold)]/40 bg-[var(--gold)]/10 px-3 py-2 text-xs font-bold text-[var(--gold)] cursor-pointer"
                            >
                              <RefreshCw className="h-3.5 w-3.5" /> Проверить файлы и повторить выдачу
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === order.id}
                            onClick={() => handleResendEmail(order)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-bold text-white cursor-pointer"
                          >
                            <Mail className="h-3.5 w-3.5" /> Повторно отправить письмо
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setNetPayoutForm((prev) => ({
                                ...prev,
                                [order.id]: {
                                  open: !prev[order.id]?.open,
                                  amount: prev[order.id]?.amount || '',
                                  currency: prev[order.id]?.currency || order.currency || 'USD',
                                  note: prev[order.id]?.note || '',
                                },
                              }))
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-bold text-zinc-200 hover:text-white cursor-pointer"
                          >
                            <Wallet className="h-3.5 w-3.5 text-[var(--gold)]" /> Указать выплату
                          </button>
                        </>
                      )}
                      {(order.items || []).map((_: any, idx: number) => (
                        <a
                          key={idx}
                          href={getOrderContractPdfUrl(order.id, idx, true)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-zinc-300 hover:text-white"
                        >
                          <FileText className="h-3.5 w-3.5" /> PDF #{idx + 1}
                        </a>
                      ))}
                      <button
                        type="button"
                        onClick={() => handleDelete(order.id)}
                        className="ml-auto inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-2.5 py-2 text-xs text-zinc-400 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* Payer submission details */}
                    {sub.submittedAt && (
                      <div className="rounded-xl border border-white/8 bg-black/40 p-3.5 text-xs text-zinc-300 space-y-1">
                        <p className="font-bold text-white">Данные от покупателя (отправлено {new Date(sub.submittedAt).toLocaleString()}):</p>
                        <p>Время перевода: <strong>{sub.paidAt || '—'}</strong> {sub.timezone ? `(${sub.timezone})` : ''}</p>
                        {sub.payerEmail && <p>Email отправителя: <span className="font-mono-tech">{sub.payerEmail}</span></p>}
                        {sub.payerName && <p>Имя отправителя: {sub.payerName}</p>}
                        {sub.claimedTxId && <p>ID со слов покупателя: <code className="text-[var(--gold)]">{sub.claimedTxId}</code></p>}
                        {sub.comment && <p>Комментарий: {sub.comment}</p>}
                      </div>
                    )}

                    {/* Assign Custom Payment Link (for awaiting_link or unpaid link replacement) */}
                    {['awaiting_link', 'awaiting_payment'].includes(order.paymentState) && (
                      <div className="rounded-xl border border-amber-400/25 bg-amber-500/[0.04] p-3.5 space-y-2.5">
                        <p className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
                          <Link2 className="h-3.5 w-3.5" /> Назначить / заменить индивидуальную ссылку на оплату
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                          <input
                            aria-label="Индивидуальная ссылка на оплату"
                            value={lForm.url}
                            onChange={(e) =>
                              setLinkForm((prev) => ({
                                ...prev,
                                [order.id]: { ...lForm, url: e.target.value, amountMode: '' },
                              }))
                            }
                            placeholder="https://buy.stripe.com/... или paypal.com/ncp/payment/..."
                            className="sm:col-span-2 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white font-mono-tech"
                          />
                          <input
                            aria-label="Имя получателя"
                            value={lForm.recipientName}
                            onChange={(e) =>
                              setLinkForm((prev) => ({
                                ...prev,
                                [order.id]: { ...lForm, recipientName: e.target.value },
                              }))
                            }
                            placeholder="Имя получателя (опц.)"
                            className="sm:col-span-2 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white"
                          />
                          <select
                            aria-label="Режим суммы на странице оплаты"
                            className="min-w-0 sm:col-span-3 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white"
                            disabled={!lForm.url.trim() || busyId === order.id}
                            value={lForm.amountMode}
                            onChange={(e) => {
                              const mode = e.target.value;
                              if (mode === 'manual' || mode === 'fixed') {
                                setLinkForm((prev) => ({ ...prev, [order.id]: { ...lForm, amountMode: mode } }));
                              }
                            }}
                          >
                            <option value="" disabled>Выберите режим суммы</option>
                            <option value="manual">Покупатель вводит сумму сам</option>
                            <option value="fixed">Уже указано {(order.totalCents / 100).toFixed(2)} {order.currency}</option>
                          </select>
                          <button
                            type="button"
                            disabled={busyId === order.id || !lForm.url.trim() || !lForm.amountMode}
                            onClick={() => handleAssignLink(order)}
                            className="btn-accent rounded-xl px-3 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            Назначить и уведомить
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Legacy suspicious store-code verification remediation (e.g. paypal:MR-1045) */}
                    {order.suspiciousVerification && (
                      <div className="rounded-xl border border-rose-500/45 bg-rose-500/10 p-4 space-y-3">
                        <p className="text-xs font-bold text-rose-200 flex items-center gap-1.5">
                          <AlertTriangle className="h-4 w-4" /> Сверка требует исправления: указан номер заказа ({order.verification?.verifiedPaymentId}) вместо подтверждения выплаты
                        </p>
                        <p className="text-[11px] text-rose-100/90 leading-relaxed">
                          Новые попытки выдачи приостановлены до вашего решения. Новая продажа при исправлении не создаётся.
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            value={remediateForm[order.id]?.externalId || ''}
                            onChange={(e) =>
                              setRemediateForm((prev) => ({
                                ...prev,
                                [order.id]: { externalId: e.target.value, note: prev[order.id]?.note || '' },
                              }))
                            }
                            placeholder="Реальный внешний ID (если есть)"
                            className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white font-mono-tech"
                          />
                          <input
                            value={remediateForm[order.id]?.note || ''}
                            onChange={(e) =>
                              setRemediateForm((prev) => ({
                                ...prev,
                                [order.id]: { externalId: prev[order.id]?.externalId || '', note: e.target.value },
                              }))
                            }
                            placeholder="Комментарий к журналу (опц.)"
                            className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white"
                          />
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busyId === order.id}
                            onClick={() => handleRemediate(order, 'fix_manual_payout')}
                            className="btn-accent rounded-xl px-3.5 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            Исправить сверку (выплата обменника получена)
                          </button>
                          <button
                            type="button"
                            disabled={busyId === order.id || !(remediateForm[order.id]?.externalId || '').trim()}
                            onClick={() => handleRemediate(order, 'fix_external_id')}
                            className="rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-40"
                          >
                            Указать реальный внешний ID
                          </button>
                          <button
                            type="button"
                            disabled={busyId === order.id}
                            onClick={() => handleRemediate(order, 'mark_test_no_payout')}
                            className="rounded-xl border border-rose-400/40 bg-rose-500/20 px-3.5 py-2 text-xs font-bold text-rose-200 cursor-pointer disabled:opacity-50"
                          >
                            Отметить как тест (без выплаты)
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Manual WAV / Stems ZIP Sending Checklist (only for paid orders with manual items) */}
                    {order.paymentState === 'paid' &&
                      !order.isTestOrder &&
                      order.manualFulfillmentState &&
                      order.manualFulfillmentState !== 'not_required' && (() => {
                        const manualItems = (order.items || []).filter(
                          (it: any) => it.manualFulfillment?.required && it.manualFulfillment?.formats
                        );
                        const isPending =
                          order.manualFulfillmentState === 'pending' || order.manualFulfillmentState === 'partial';
                        return (
                          <div
                            data-testid={`admin-manual-fulfillment-box-${order.orderCode}`}
                            className={`rounded-xl border p-4 space-y-3 text-xs ${
                              isPending
                                ? 'border-amber-400/45 bg-amber-500/[0.06]'
                                : 'border-emerald-500/35 bg-emerald-500/[0.05]'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className={`font-bold ${isPending ? 'text-amber-200' : 'text-emerald-200'}`}>
                                  {isPending
                                    ? '📦 Нужно отправить файлы вручную (WAV / дорожки)'
                                    : '✅ Все ручные файлы отмечены отправленными'}
                                </p>
                                <p className="text-[11px] text-zinc-300 mt-0.5">
                                  Email доставки:{' '}
                                  <strong className="font-mono-tech text-white">{order.email}</strong>
                                  {' · '}Артист: <strong className="text-white">{order.artistName}</strong>
                                  {order.notes ? ` · Контакт/заметка: ${order.notes}` : ''}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard?.writeText(order.email || '').catch(() => {});
                                    setOrderMsg(order.id, true, `Email доставки скопирован: ${order.email}`);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
                                >
                                  <Copy className="h-3 w-3" /> Скопировать email
                                </button>
                                {isPending && (
                                  <button
                                    type="button"
                                    data-testid={`admin-mark-all-manual-sent-${order.orderCode}`}
                                    disabled={busyId === order.id}
                                    onClick={() =>
                                      handleMarkManualSent(order, {
                                        target: 'all',
                                        label: 'все оставшиеся WAV/ZIP',
                                      })
                                    }
                                    className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[11px] font-extrabold cursor-pointer disabled:opacity-50"
                                  >
                                    <Check className="h-3.5 w-3.5" /> Отметить всё отправленным
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="space-y-2">
                              {manualItems.map((it: any) => {
                                const fmtEntries = Object.entries(it.manualFulfillment.formats || {}).filter(
                                  ([, slot]: any) => slot && slot.required !== false
                                );
                                return (
                                  <div
                                    key={it.lineId}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/40 px-3 py-2"
                                  >
                                    <div>
                                      <p className="font-semibold text-white">
                                        {it.beatTitle}{' '}
                                        <span className="font-normal text-zinc-400">({it.licenseName})</span>
                                      </p>
                                      <div className="mt-1 flex flex-wrap gap-2">
                                        {fmtEntries.map(([fmt, slot]: any) => {
                                          const sent = slot.status === 'sent';
                                          const label = fmt === 'wav' ? 'WAV (мастер)' : fmt === 'stems' ? 'архив дорожек ZIP' : fmt.toUpperCase();
                                          return (
                                            <span
                                              key={fmt}
                                              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] ${
                                                sent
                                                  ? 'bg-emerald-500/15 text-emerald-200'
                                                  : 'bg-amber-500/15 text-amber-200'
                                              }`}
                                            >
                                              {sent ? '✅' : '⏳'} {label}
                                              {sent && slot.sentAt
                                                ? ` (${new Date(slot.sentAt).toLocaleDateString()})`
                                                : ''}
                                            </span>
                                          );
                                        })}
                                      </div>
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                      {fmtEntries
                                        .filter(([, slot]: any) => slot.status !== 'sent')
                                        .map(([fmt]) => {
                                          const shortLabel = fmt === 'wav' ? 'WAV' : fmt === 'stems' ? 'ZIP' : fmt.toUpperCase();
                                          return (
                                            <button
                                              key={fmt}
                                              type="button"
                                              data-testid={`admin-mark-format-sent-${it.lineId}-${fmt}`}
                                              disabled={busyId === order.id}
                                              onClick={() =>
                                                handleMarkManualSent(order, {
                                                  target: 'format',
                                                  lineId: it.lineId,
                                                  format: fmt,
                                                  label: `${it.beatTitle} (${shortLabel})`,
                                                })
                                              }
                                              className="rounded-lg border border-[var(--gold)]/45 bg-[var(--gold)]/10 px-2.5 py-1 text-[11px] font-bold text-[var(--gold)] hover:bg-[var(--gold)]/20 cursor-pointer disabled:opacity-50"
                                            >
                                              ✓ Отметить {shortLabel}
                                            </button>
                                          );
                                        })}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            {isPending && (
                              <p className="text-[11px] text-zinc-400">
                                Эта отметка только фиксирует факт отправки файлов в магазине. Она не рассылает файлы, не подтверждает оплату повторно и не перезапускает автовыдачу MP3/PDF.
                              </p>
                            )}
                          </div>
                        );
                      })()}

                    {/* Paid order financial summary + optional net payout recording ("Указать выплату") */}
                    {order.paymentState === 'paid' && !order.isTestOrder && order.verification && (
                      <div className="rounded-xl border border-white/10 bg-black/35 p-3 text-xs text-zinc-300 space-y-2">
                        <div className="flex flex-wrap gap-x-5 gap-y-1">
                          <span>
                            До комиссии: <strong className="text-white">{fmtCents(order.verification.grossCents ?? order.totalCents, order.verification.currency || order.currency)}</strong>
                          </span>
                          <span>
                            Фактическая выплата:{' '}
                            <strong className="text-[var(--gold)]">
                              {order.verification.netPayoutCents
                                ? fmtCents(order.verification.netPayoutCents, order.verification.netPayoutCurrency || order.currency)
                                : 'Не указана'}
                            </strong>
                          </span>
                          <span>
                            Способ сверки:{' '}
                            <span className="font-mono-tech text-zinc-200">
                              {order.verification.verificationMode === 'manual_exchange_payout'
                                ? 'manual_exchange_payout'
                                : `${order.verification.source}:${order.verification.verifiedPaymentId || '—'}`}
                            </span>
                          </span>
                        </div>
                        {netPayoutForm[order.id]?.open && (
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-white/10">
                            <input
                              type="number"
                              step="0.01"
                              placeholder="Напр. 42.40"
                              value={netPayoutForm[order.id]?.amount || ''}
                              onChange={(e) =>
                                setNetPayoutForm((prev) => ({
                                  ...prev,
                                  [order.id]: { ...prev[order.id], amount: e.target.value },
                                }))
                              }
                              className="rounded-xl border border-white/10 bg-black/50 px-3 py-1.5 text-xs text-white font-mono-tech"
                            />
                            <input
                              placeholder="USD / RUB"
                              value={netPayoutForm[order.id]?.currency || 'USD'}
                              onChange={(e) =>
                                setNetPayoutForm((prev) => ({
                                  ...prev,
                                  [order.id]: { ...prev[order.id], currency: e.target.value.toUpperCase() },
                                }))
                              }
                              className="rounded-xl border border-white/10 bg-black/50 px-3 py-1.5 text-xs text-white font-mono-tech"
                            />
                            <input
                              placeholder="Заметка (опц.)"
                              value={netPayoutForm[order.id]?.note || ''}
                              onChange={(e) =>
                                setNetPayoutForm((prev) => ({
                                  ...prev,
                                  [order.id]: { ...prev[order.id], note: e.target.value },
                                }))
                              }
                              className="rounded-xl border border-white/10 bg-black/50 px-3 py-1.5 text-xs text-white"
                            />
                            <button
                              type="button"
                              disabled={busyId === order.id}
                              onClick={() => handleSaveNetPayout(order)}
                              className="btn-accent rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              Сохранить выплату
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Primary 2-Click ExchangerBotAli Verification ("Жду выплату" / "Выплату получил" -> Final Summary) */}
                    {['under_review', 'awaiting_payment', 'needs_info'].includes(order.paymentState) && (
                      <div className="rounded-xl border border-[var(--gold)]/30 bg-[var(--gold)]/[0.05] p-4 space-y-3">
                        <p className="text-xs font-bold text-[var(--gold)] flex items-center gap-1.5">
                          <CheckCircle2 className="h-4 w-4" /> Сверка оплаты после выплаты ExchangerBotAli
                        </p>

                        {!payoutReviewById[order.id] ? (
                          <div className="flex flex-wrap items-center gap-2">
                            {order.paymentState === 'under_review' && !order.waitingPayout && (
                              <button
                                type="button"
                                disabled={busyId === order.id}
                                onClick={() => handleMarkWaitingPayout(order)}
                                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-bold text-zinc-200 hover:bg-white/10 cursor-pointer"
                              >
                                ⏳ Жду выплату
                              </button>
                            )}
                            <button
                              type="button"
                              data-testid={`admin-payout-received-${order.orderCode}`}
                              disabled={busyId === order.id}
                              onClick={() => handleOpenPayoutReview(order)}
                              className="btn-accent inline-flex h-10 items-center gap-2 rounded-xl px-5 text-xs font-extrabold cursor-pointer disabled:opacity-50"
                            >
                              <Check className="h-4 w-4" /> Выплату получил
                            </button>
                          </div>
                        ) : (
                          <div className="rounded-xl border border-white/15 bg-black/60 p-3.5 space-y-2.5 text-xs text-zinc-200">
                            <p className="font-bold text-white">
                              {order.orderCode} · {String(order.paymentMethod || '').toUpperCase()} · {(order.items || []).length} шт.
                            </p>
                            <p>
                              Покупатель должен был перевести{' '}
                              <strong className="text-[var(--gold)]">{fmtCents(order.totalCents, order.currency)}</strong> до комиссии.
                            </p>
                            <p className="text-zinc-300">
                              Обменник проверил полную сумму, ты получил выплату именно по этому чеку и ещё не зачёл её в другом заказе?
                            </p>
                            {Array.isArray(order.ambiguousOrders) && order.ambiguousOrders.length > 0 && (
                              <div className="rounded-lg border border-amber-400/40 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                                ⚠️ Есть другие заказы с такой же суммой ({order.ambiguousOrders.map((a: any) => a.orderCode).join(', ')}). Убедитесь, что выплата относится именно к {order.orderCode}.
                              </div>
                            )}
                            {!payoutReviewById[order.id].loading && !payoutReviewById[order.id].ready && (
                              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-[11px] text-rose-200 space-y-1">
                                <p className="font-bold">⚠️ Неполный комплект файлов — автовыдача будет заблокирована:</p>
                                {payoutReviewById[order.id].unavailableItems.map((u, idx) => (
                                  <p key={idx}>• {u.beatTitle} ({u.licenseName}): нет {u.missingFiles.join(', ')}</p>
                                ))}
                              </div>
                            )}
                            <div className="flex flex-wrap gap-2 pt-1">
                              <button
                                type="button"
                                disabled={busyId === order.id || payoutReviewById[order.id].loading}
                                onClick={() =>
                                  handleConfirmManualPayout(order, !payoutReviewById[order.id].ready)
                                }
                                className="btn-accent inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-extrabold cursor-pointer disabled:opacity-50"
                              >
                                <CreditCard className="h-4 w-4" />
                                {!payoutReviewById[order.id].ready
                                  ? 'Подтвердить оплату без выдачи'
                                  : 'Подтвердить и выдать'}
                              </button>
                              <button
                                type="button"
                                disabled={busyId === order.id}
                                onClick={() => {
                                  setPayoutReviewById((prev) => {
                                    const next = { ...prev };
                                    delete next[order.id];
                                    return next;
                                  });
                                  handleTransition(order, 'hold');
                                }}
                                className="rounded-xl border border-orange-400/40 bg-orange-500/10 px-3.5 py-2 text-xs font-bold text-orange-200 cursor-pointer"
                              >
                                Есть сомнения
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setPayoutReviewById((prev) => {
                                    const next = { ...prev };
                                    delete next[order.id];
                                    return next;
                                  })
                                }
                                className="rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-semibold text-zinc-300 cursor-pointer"
                              >
                                Назад
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Optional secondary: confirm using a real external transaction ID (Stripe / PayPal) */}
                        <details className="pt-1 text-xs text-zinc-400">
                          <summary className="cursor-pointer hover:text-zinc-200 select-none">
                            Дополнительно: подтвердить по внешнему ID операции (если известен)
                          </summary>
                          <div className="mt-2.5 space-y-2.5">
                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                              <div>
                                <label className="mb-1 block text-[10px] text-zinc-400">Источник оплаты</label>
                                <select
                                  value={cForm.source}
                                  onChange={(e) =>
                                    setConfirmForm((prev) => ({
                                      ...prev,
                                      [order.id]: { ...cForm, source: e.target.value },
                                    }))
                                  }
                                  className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white"
                                >
                                  <option value="stripe">Stripe (карта / Apple Pay / Link)</option>
                                  <option value="paypal">PayPal</option>
                                </select>
                              </div>
                              <div>
                                <label className="mb-1 block text-[10px] text-zinc-400">
                                  Внешний ID операции (не номер MR-...)
                                </label>
                                <input
                                  value={cForm.verifiedPaymentId}
                                  onChange={(e) =>
                                    setConfirmForm((prev) => ({
                                      ...prev,
                                      [order.id]: { ...cForm, verifiedPaymentId: e.target.value },
                                    }))
                                  }
                                  placeholder="Напр. pi_... / 4AB12345..."
                                  className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white font-mono-tech"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[10px] text-zinc-400">
                                  Сумма до комиссии ({order.currency})
                                </label>
                                <input
                                  type="number"
                                  step="0.01"
                                  value={cForm.grossUsd}
                                  onChange={(e) =>
                                    setConfirmForm((prev) => ({
                                      ...prev,
                                      [order.id]: { ...cForm, grossUsd: e.target.value },
                                    }))
                                  }
                                  className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white font-mono-tech"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[10px] text-zinc-400">Заметка владельца</label>
                                <input
                                  value={cForm.ownerNotes}
                                  onChange={(e) =>
                                    setConfirmForm((prev) => ({
                                      ...prev,
                                      [order.id]: { ...cForm, ownerNotes: e.target.value },
                                    }))
                                  }
                                  placeholder="Сверено в ExchangerBotAli"
                                  className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white"
                                />
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={busyId === order.id}
                              onClick={() => handleConfirmPayment(order)}
                              className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 text-xs font-bold text-white hover:bg-white/15 cursor-pointer disabled:opacity-50"
                            >
                              <CreditCard className="h-3.5 w-3.5" /> Подтвердить по внешнему ID
                            </button>
                          </div>
                        </details>
                      </div>
                    )}

                    {/* Delivery Job Diagnostics */}
                    {job && (
                      <div className="rounded-xl border border-white/8 bg-black/40 p-3 text-[11px] text-zinc-300 space-y-1">
                        <p className="font-bold text-white">
                          Задание выдачи: <span className="font-mono-tech text-[var(--gold)]">{job.status}</span> · Письмо:{' '}
                          <span className="font-mono-tech">{job.emailStatus}</span> (попыток: {job.attempts})
                        </p>
                        {job.lastError && <p className="text-rose-300">Ошибка: {job.lastError}</p>}
                      </div>
                    )}

                    {/* Conflict details */}
                    {order.conflictDetails && (
                      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-100">
                        <strong>Конфликт:</strong> {order.conflictDetails.note}
                      </div>
                    )}

                    {/* Audit History */}
                    {Array.isArray(order.history) && order.history.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-[11px] font-bold text-zinc-400 flex items-center gap-1">
                          <History className="h-3.5 w-3.5" /> История статусов и действий:
                        </p>
                        <div className="space-y-1 max-h-40 overflow-y-auto">
                          {order.history.map((h: any, idx: number) => (
                            <div
                              key={h.id || idx}
                              className="flex flex-wrap justify-between gap-2 rounded-lg border border-white/6 bg-black/30 px-2.5 py-1 text-[10px] text-zinc-400"
                            >
                              <span>
                                <strong className="text-zinc-200">{h.event}</strong> ({h.channel})
                                {h.toState ? ` → ${h.toState}` : ''}
                                {h.note ? ` · ${h.note}` : ''}
                              </span>
                              <span className="font-mono-tech">{new Date(h.at).toLocaleString()}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Private Receipt Lightbox */}
      {receiptPreview && (
        <div
          onClick={closeReceiptPreview}
          className="studio-modal fixed inset-0 z-[200] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90dvh] max-w-3xl overflow-auto rounded-3xl border border-white/15 bg-[var(--bg)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-bold text-white">{receiptPreview.title}</p>
              <button
                type="button"
                onClick={closeReceiptPreview}
                className="rounded-lg bg-white/10 p-1.5 text-zinc-300 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img src={receiptPreview.url} alt={receiptPreview.title} className="max-h-[75dvh] w-auto rounded-2xl mx-auto" />
          </div>
        </div>
      )}
    </div>
  );
};
