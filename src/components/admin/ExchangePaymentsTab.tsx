import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  History,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  cleanupAdminExpiredReceipts,
  fetchAdminExchangeSettings,
  fetchAdminTelegramDiagnostics,
  flushAdminTelegramOutbox,
  revokeAdminPaymentLinks,
  saveAdminExchangeSettings,
  syncAdminTelegramWebhook,
  type AdminExchangeSettingsResponse,
  type AdminTelegramDiagnostics,
} from '../../api/client';
import type { ExchangeMethodId, ExchangeSettingsAdmin } from '../../types/store';

interface ExchangePaymentsTabProps {
  onStoreUpdated: () => void;
}

function previewHost(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    return `${u.protocol}//${u.hostname}${u.pathname}`;
  } catch {
    return '';
  }
}

export const ExchangePaymentsTab: React.FC<ExchangePaymentsTabProps> = ({ onStoreUpdated }) => {
  const [data, setData] = useState<AdminExchangeSettingsResponse | null>(null);
  const [draft, setDraft] = useState<ExchangeSettingsAdmin | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [tgDiag, setTgDiag] = useState<AdminTelegramDiagnostics | null>(null);
  const [tgDiagLoading, setTgDiagLoading] = useState(false);
  const [tgSyncLoading, setTgSyncLoading] = useState(false);

  const handleCheckTelegramWebhook = async () => {
    setTgDiagLoading(true);
    setFeedback(null);
    try {
      const res = await fetchAdminTelegramDiagnostics();
      setTgDiag(res);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось проверить Telegram Webhook.',
      });
    } finally {
      setTgDiagLoading(false);
    }
  };

  const handleSyncTelegramWebhook = async () => {
    setTgSyncLoading(true);
    setFeedback(null);
    try {
      const res = await syncAdminTelegramWebhook();
      setFeedback({
        type: 'ok',
        text: `Telegram Webhook привязан: https://${res.webhookHost}${res.webhookPath} (ожидающих обновлений: ${res.pendingUpdateCount}).`,
      });
      const fresh = await fetchAdminTelegramDiagnostics();
      setTgDiag(fresh);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось привязать Telegram Webhook.',
      });
    } finally {
      setTgSyncLoading(false);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAdminExchangeSettings();
      setData(res);
      setDraft(res.exchangeSettings);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось загрузить настройки оплаты.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const updateMethod = (
    id: ExchangeMethodId,
    patch: Partial<ExchangeSettingsAdmin['methods']['stripe']>
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        methods: {
          ...prev.methods,
          [id]: {
            ...prev.methods[id],
            ...patch,
          },
        },
      };
    });
  };

  const updateFeeEstimate = (
    id: ExchangeMethodId,
    patch: Partial<ExchangeSettingsAdmin['methods']['stripe']['feeEstimate']>
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        methods: {
          ...prev.methods,
          [id]: {
            ...prev.methods[id],
            feeEstimate: {
              ...prev.methods[id].feeEstimate,
              ...patch,
            },
          },
        },
      };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setSaving(true);
    setFeedback(null);
    try {
      await saveAdminExchangeSettings(draft);
      setFeedback({ type: 'ok', text: 'Настройки оплаты сохранены и применены без перезапуска.' });
      await load();
      onStoreUpdated();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка сохранения настроек.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeUnpaid = async (methodId: ExchangeMethodId) => {
    const reason = window.prompt(
      `Отозвать текущую ссылку ${methodId.toUpperCase()} для всех неоплаченных заказов? Укажите причину (история оплаченных заказов не изменится):`,
      'Обновлены реквизиты обменника'
    );
    if (reason === null) return;
    try {
      const res = await revokeAdminPaymentLinks({ methodId, reason });
      setFeedback({
        type: 'ok',
        text: `Отозвано ссылок у неоплаченных заказов: ${res.affected}.`,
      });
      await load();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка отзыва ссылок.',
      });
    }
  };

  const handleFlushOutbox = async () => {
    try {
      const res = await flushAdminTelegramOutbox();
      setFeedback({ type: 'ok', text: `Повторно отправлено уведомлений из очереди Telegram: ${res.flushed}.` });
      await load();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Ошибка отправки.' });
    }
  };

  const handleCleanupReceipts = async () => {
    try {
      const res = await cleanupAdminExpiredReceipts();
      setFeedback({ type: 'ok', text: `Удалено просроченных чеков: ${res.purgedCount}.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Ошибка очистки.' });
    }
  };

  if (loading || !draft || !data) {
    return (
      <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-8 text-center text-xs text-zinc-400">
        Загрузка настроек оплаты...
      </div>
    );
  }

  const inputCls =
    'w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-[var(--gold)]/60';

  return (
    <form onSubmit={handleSave} className="space-y-5">
      {/* Important Compliance Reminder */}
      <div className="rounded-2xl border border-amber-400/30 bg-amber-500/[0.07] p-4 text-xs text-amber-100 space-y-1.5">
        <p className="font-bold flex items-center gap-2 text-amber-200">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          Перед включением методов оплаты проверьте вручную
        </p>
        <p className="text-amber-100/90 leading-relaxed">
          Сверьте фактическое имя получателя на страницах PayPal и Stripe и уточните у ExchangerBotAli, разрешён ли приём коммерческих платежей за лицензии на биты с сайта по этим ссылкам. Для PayPal допускается только коммерческая оплата (Goods &amp; Services), без Friends &amp; Family.
        </p>
      </div>

      {/* System Readiness Checklist */}
      <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--gold)]" />
            Проверка готовности инфраструктуры
          </h3>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={tgDiagLoading}
              onClick={handleCheckTelegramWebhook}
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 hover:text-white cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${tgDiagLoading ? 'animate-spin' : ''}`} />
              {tgDiagLoading ? 'Проверка TG...' : 'Проверить Webhook TG'}
            </button>
            <button
              type="button"
              disabled={tgSyncLoading}
              onClick={handleSyncTelegramWebhook}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--gold)]/45 bg-[var(--gold)]/10 px-2.5 py-1 text-[11px] font-semibold text-[var(--gold)] hover:bg-[var(--gold)]/20 cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck className="h-3 w-3" />
              {tgSyncLoading ? 'Привязка...' : 'Привязать Webhook TG'}
            </button>
            {data.telegramBotStatus.outboxCount > 0 && (
              <button
                type="button"
                onClick={handleFlushOutbox}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-200 cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" /> Повторить очередь TG ({data.telegramBotStatus.outboxCount})
              </button>
            )}
            <button
              type="button"
              onClick={handleCleanupReceipts}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-zinc-300 hover:text-white cursor-pointer"
            >
              <Trash2 className="h-3 w-3" /> Очистить старые чеки
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          {[
            {
              label: 'Личный бот Telegram MIRAY',
              ok: data.telegramBotStatus.enabled,
              sub: data.telegramBotStatus.enabled
                ? 'ID владельца и чат заданы'
                : 'Задайте TELEGRAM_OWNER_ID и TELEGRAM_OWNER_CHAT_ID в Env',
            },
            {
              label: 'Секрет Webhook Telegram',
              ok: data.telegramBotStatus.webhookSecretSet,
              sub: data.telegramBotStatus.webhookSecretSet ? 'Задан в секретах сервера' : 'Задайте TELEGRAM_WEBHOOK_SECRET',
            },
            {
              label: 'Отправка почты (доставка)',
              ok: data.readiness.emailConfigured,
              sub: data.readiness.emailConfigured ? 'Почтовый канал готов' : 'Настройте EMAIL_WEBHOOK_URL или SMTP',
            },
            {
              label: 'Приватное хранилище',
              ok: data.readiness.privateStorageReady,
              sub:
                data.storageStatus.mode === 'supabase_private_and_local'
                  ? 'Supabase Private + диск'
                  : data.storageStatus.dataRootConfigured
                  ? 'Render Persistent Disk (DATA_ROOT)'
                  : 'Локальный диск (для Render задайте DATA_ROOT или Supabase)',
            },
          ].map((item, i) => (
            <div
              key={i}
              className={`rounded-2xl border p-3 ${
                item.ok ? 'border-[var(--gold)]/25 bg-[var(--gold)]/[0.04]' : 'border-amber-400/25 bg-amber-500/[0.04]'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold text-white">
                {item.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--gold)] shrink-0" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-300 shrink-0" />
                )}
                <span className="truncate">{item.label}</span>
              </div>
              <p className="mt-1 text-[10px] text-zinc-400 leading-snug">{item.sub}</p>
            </div>
          ))}
        </div>

        {tgDiag && (
          <div className="rounded-2xl border border-white/10 bg-black/30 p-3.5 text-xs space-y-1.5 font-mono-tech">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-white">
                Telegram Bot: {tgDiag.getMe ? `@${tgDiag.getMe.username}` : 'не подключён'}
              </span>
              <span className={tgDiag.webhookInfo?.isSet && tgDiag.webhookInfo.path === '/api/telegram/miray-webhook' ? 'text-[var(--gold)]' : 'text-amber-300'}>
                {tgDiag.webhookInfo?.isSet
                  ? `${tgDiag.webhookInfo.host}${tgDiag.webhookInfo.path}`
                  : 'Webhook НЕ привязан'}
              </span>
            </div>
            {tgDiag.webhookInfo && (
              <div className="text-[11px] text-zinc-400 space-y-0.5">
                <p>
                  pending_update_count: <span className="text-white">{tgDiag.webhookInfo.pendingUpdateCount}</span> ·
                  message: <span className="text-white">{tgDiag.webhookInfo.includesMessage ? 'да' : 'НЕТ'}</span> ·
                  callback_query: <span className="text-white">{tgDiag.webhookInfo.includesCallbackQuery ? 'да' : 'НЕТ'}</span>
                </p>
                {tgDiag.webhookInfo.lastErrorMessage && (
                  <p className="text-rose-300">
                    last_error_message: {tgDiag.webhookInfo.lastErrorMessage}
                  </p>
                )}
              </div>
            )}
            {tgDiag.error && <p className="text-rose-300">{tgDiag.error}</p>}
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`rounded-2xl border px-4 py-3 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-[var(--gold)]/40 bg-[var(--gold)]/10 text-[var(--focus-gold)]'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* General Exchange Settings */}
      <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-5 space-y-4">
        <h3 className="font-display text-sm font-bold text-white">Общие параметры обменника и резервов</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Валюта витрины</label>
            <input
              value={draft.currency}
              onChange={(e) => setDraft({ ...draft, currency: e.target.value.toUpperCase().slice(0, 3) })}
              className={`${inputCls} font-mono-tech uppercase`}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Ссылка на ExchangerBotAli (https://t.me/...)</label>
            <input
              value={draft.exchangerBotUrl}
              onChange={(e) => setDraft({ ...draft, exchangerBotUrl: e.target.value })}
              placeholder="https://t.me/ExchangerBotAli"
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Контакт поддержки для покупателя</label>
            <input
              value={draft.supportContact}
              onChange={(e) => setDraft({ ...draft, supportContact: e.target.value })}
              placeholder="@miraystore или email"
              className={inputCls}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Резерв Exclusive (мин)</label>
              <input
                type="number"
                min={5}
                max={1440}
                value={draft.exclusiveReserveMinutes}
                onChange={(e) =>
                  setDraft({ ...draft, exclusiveReserveMinutes: Math.max(5, Number(e.target.value) || 30) })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Хранение чеков (дн)</label>
              <input
                type="number"
                min={7}
                max={365}
                value={draft.receiptRetentionDays}
                onChange={(e) =>
                  setDraft({ ...draft, receiptRetentionDays: Math.max(7, Number(e.target.value) || 90) })
                }
                className={inputCls}
              />
            </div>
          </div>
        </div>
        <label className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-black/35 px-3.5 py-2.5 text-xs text-zinc-200 cursor-pointer">
          <input
            type="checkbox"
            checked={draft.allowManualLinkRequest !== false}
            onChange={(e) => setDraft({ ...draft, allowManualLinkRequest: e.target.checked })}
            className="h-4 w-4 accent-[var(--gold)]"
          />
          <span>
            Разрешить запрос ссылки у меня в Telegram, если покупателю не подходит ни одна прямая ссылка
          </span>
        </label>
      </div>

      {/* Method Cards: Stripe & PayPal */}
      {(['stripe', 'paypal'] as ExchangeMethodId[]).map((methodId) => {
        const m = draft.methods[methodId];
        const ready = data.readiness.methods[methodId];
        const cleanPreview = previewHost(m.url);

        return (
          <div
            key={methodId}
            className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 pb-3">
              <div className="flex items-center gap-2.5">
                <CreditCard className="h-4 w-4 text-[var(--gold)]" />
                <div>
                  <h3 className="font-display text-sm font-bold text-white">
                    {methodId === 'stripe' ? 'Карта через Stripe (Apple Pay / Link на странице Stripe)' : 'PayPal (Goods & Services)'}
                  </h3>
                  <p className="font-mono-tech text-[10px] text-zinc-500">
                    Версия ссылки: v{m.urlVersion || 0} · Разрешённый домен:{' '}
                    {methodId === 'stripe' ? 'buy.stripe.com' : 'www.paypal.com/ncp/payment/...'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleRevokeUnpaid(methodId)}
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                >
                  Отозвать у неоплаченных
                </button>
                <label className="inline-flex items-center gap-2 text-xs font-bold text-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={m.enabled}
                    onChange={(e) => updateMethod(methodId, { enabled: e.target.checked })}
                    className="h-4 w-4 accent-[var(--gold)]"
                  />
                  <span>{m.enabled ? 'Включён' : 'Выключен'}</span>
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  Официальная HTTPS-ссылка обменника
                </label>
                <input
                  value={m.url}
                  onChange={(e) => updateMethod(methodId, { url: e.target.value })}
                  placeholder={
                    methodId === 'stripe'
                      ? 'https://buy.stripe.com/...'
                      : 'https://www.paypal.com/ncp/payment/...'
                  }
                  className={`${inputCls} font-mono-tech`}
                />
                {cleanPreview && (
                  <div className="mt-1.5 flex items-center justify-between rounded-lg border border-white/10 bg-black/40 px-2.5 py-1 text-[10px] text-zinc-300">
                    <span className="truncate font-mono-tech">Предпросмотр: {cleanPreview}</span>
                    <a
                      href={cleanPreview}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-2 inline-flex items-center gap-1 text-[var(--gold)] shrink-0"
                    >
                      Открыть <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    Имя получателя (как увидит клиент)
                  </label>
                  <input
                    value={m.recipientName}
                    onChange={(e) => updateMethod(methodId, { recipientName: e.target.value })}
                    placeholder="Оставьте пустым, если не сверено"
                    className={inputCls}
                  />
                </div>

                {methodId === 'paypal' ? (
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">
                      Email получателя PayPal (опционально)
                    </label>
                    <input
                      type="email"
                      value={m.paypalEmail}
                      onChange={(e) => updateMethod(methodId, { paypalEmail: e.target.value })}
                      placeholder="payments@example.com"
                      className={inputCls}
                    />
                  </div>
                ) : (
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">Валюта ссылки</label>
                    <input
                      value={m.currency}
                      onChange={(e) =>
                        updateMethod(methodId, { currency: e.target.value.toUpperCase().slice(0, 3) })
                      }
                      className={`${inputCls} font-mono-tech uppercase`}
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Режим суммы на ссылке</label>
                <select
                  value={m.amountMode}
                  onChange={(e) =>
                    updateMethod(methodId, {
                      amountMode: e.target.value as 'manual' | 'fixed' | 'unknown',
                    })
                  }
                  className={`${inputCls} cursor-pointer`}
                >
                  <option value="manual">Клиент вводит сумму сам (покажем точную сумму + «Скопировать»)</option>
                  <option value="fixed">Фиксированная сумма (только при точном совпадении суммы и валюты)</option>
                  <option value="unknown">Неизвестно (всегда «Запросить ссылку на оплату»)</option>
                </select>
              </div>

              {m.amountMode === 'fixed' && (
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    Фиксированная сумма ({m.currency})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={m.fixedAmountCents ? (m.fixedAmountCents / 100).toFixed(2) : ''}
                    onChange={(e) =>
                      updateMethod(methodId, {
                        fixedAmountCents: e.target.value ? Math.round(Number(e.target.value) * 100) : null,
                      })
                    }
                    placeholder="49.99"
                    className={`${inputCls} font-mono-tech`}
                  />
                </div>
              )}

              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={m.requireReceipt}
                    onChange={(e) => updateMethod(methodId, { requireReceipt: e.target.checked })}
                    className="h-4 w-4 accent-[var(--gold)]"
                  />
                  <span>Требовать скриншот/чек при «Я оплатил»</span>
                </label>
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-white/10 bg-black/30 p-3 text-xs leading-relaxed">
              {methodId === 'paypal' && (
                <label className="flex items-center gap-3 text-zinc-200">
                  Валюта ссылки PayPal
                  <input
                    value={m.currency}
                    maxLength={3}
                    onChange={(e) => updateMethod(methodId, { currency: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })}
                    className={`${inputCls} max-w-24 font-mono-tech`}
                  />
                </label>
              )}
              <p role="status" className="text-[var(--gold)]">
                {!m.enabled || !m.url.trim()
                  ? 'Для прямой оплаты вставьте проверенную ссылку и включите способ.'
                  : m.amountMode === 'unknown'
                  ? 'Выберите режим суммы. Пока он неизвестен, прямая оплата недоступна.'
                  : m.currency !== draft.currency
                  ? 'Валюта ссылки отличается от валюты магазина. Прямая оплата недоступна.'
                  : m.amountMode === 'manual'
                  ? 'После сохранения покупатель сразу увидит ссылку и сможет скопировать сумму заказа.'
                  : 'После сохранения ссылка доступна только при точном совпадении суммы и валюты.'}
              </p>
              <p className="text-zinc-300">
                Сверьте получателя и убедитесь, что обменник разрешает принимать по этой ссылке несколько покупок лицензий.
                Для страницы с пустым полем суммы выберите «Клиент вводит сумму сам». Поступление денег по-прежнему подтверждаете вы.
              </p>
            </div>

            {/* Fee Estimate (clearly separated from actual payouts & never called profit) */}
            <div className="rounded-2xl border border-white/8 bg-black/35 p-3.5 space-y-2.5">
              <p className="text-[11px] font-bold text-zinc-300">
                Прогнозная оценка комиссии обменника (только для справки; не добавляется к цене покупателя и не является прибылью)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="mb-1 block text-[10px] text-zinc-500">Ставка (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="99"
                    value={m.feeEstimate.percent ?? ''}
                    onChange={(e) =>
                      updateFeeEstimate(methodId, {
                        percent: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                    placeholder="Не задано"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-zinc-500">Фикс. сбор ({m.currency})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={m.feeEstimate.fixedCents !== null && m.feeEstimate.fixedCents !== undefined ? (m.feeEstimate.fixedCents / 100).toFixed(2) : ''}
                    onChange={(e) =>
                      updateFeeEstimate(methodId, {
                        fixedCents: e.target.value === '' ? null : Math.round(Number(e.target.value) * 100),
                      })
                    }
                    placeholder="0.00"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-zinc-500">Уровень применения фикс. сбора</label>
                  <select
                    value={m.feeEstimate.scope}
                    onChange={(e) =>
                      updateFeeEstimate(methodId, {
                        scope: e.target.value as 'per_payment' | 'per_payout',
                      })
                    }
                    className={`${inputCls} cursor-pointer`}
                  >
                    <option value="per_payment">За отдельную операцию</option>
                    <option value="per_payout">За общую заявку на вывод</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-zinc-500">Комментарий к оценке</label>
                  <input
                    value={m.feeEstimate.note || ''}
                    onChange={(e) => updateFeeEstimate(methodId, { note: e.target.value })}
                    placeholder="Оценка по тарифам обменника"
                    className={inputCls}
                  />
                </div>
              </div>
            </div>

            {/* Readiness Warnings */}
            {ready && (!ready.urlValid || ready.warnings.length > 0) && (
              <div className="space-y-1 text-[11px]">
                {!ready.urlValid && (
                  <p className="flex items-center gap-1.5 text-rose-300">
                    <XCircle className="h-3.5 w-3.5 shrink-0" /> {ready.urlError}
                  </p>
                )}
                {ready.warnings.map((w, idx) => (
                  <p key={idx} className="flex items-center gap-1.5 text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {w}
                  </p>
                ))}
              </div>
            )}
          </div>
        );
      })}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="btn-accent inline-flex h-11 items-center gap-2 rounded-xl px-6 text-xs font-extrabold cursor-pointer disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? 'Сохранение...' : 'Сохранить настройки оплаты'}
        </button>
      </div>

      {/* Audit Log */}
      <div className="rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-5 space-y-3">
        <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
          <History className="h-4 w-4 text-[var(--gold)]" />
          Журнал изменений реквизитов ({draft.auditLog.length})
        </h3>
        {draft.auditLog.length === 0 ? (
          <p className="text-xs text-zinc-500">Изменений реквизитов пока не было.</p>
        ) : (
          <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
            {draft.auditLog.slice(0, 30).map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-black/35 px-3 py-2 text-[11px]"
              >
                <span className="text-zinc-200">
                  <strong className="uppercase text-[var(--gold)]">{entry.method}</strong> — {entry.summary}
                </span>
                <span className="font-mono-tech text-zinc-500">
                  {new Date(entry.at).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </form>
  );
};
