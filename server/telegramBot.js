import crypto from 'node:crypto';
import { resolveSiteUrl } from './commerce.js';
import {
  formatExchangerCopyText,
  formatMoneyCents,
  validateExchangerBotUrl,
} from './exchange.js';
import {
  assignOrderPaymentLink,
  confirmOrderPaymentByOwner,
  dispatchDeliveryEmail,
  normalizePaymentSource,
  processDeliveryJob,
  transitionOrderByOwner,
} from './orderEngine.js';
import { escapeHtml, safeEqualStrings } from './security.js';
import { mutateStore, readPrivateObject, readStore, resolveTelegramOrdersConfig } from './storage.js';

// Pluggable Telegram Bot API transport (real fetch in prod, mockable in automated tests)
let telegramTransport = null;

// Prevents concurrent duplicate execution of the exact same update_id while allowing retry on transient failure
const inFlightUpdateIds = new Set();

const LINK_MODE_HINT = [
  'Скопируйте нужное слово и через пробел добавьте проверенную HTTPS-ссылку.',
  '<code>manual</code> — покупатель сам вводит сумму.',
  '<code>fixed</code> — на странице уже указана точная сумма заказа в нужной валюте.',
].join('\n');

export function setTelegramTransport(fn) {
  telegramTransport = fn;
}

async function callTelegramApi(botToken, method, body, timeoutMs = 12000) {
  if (telegramTransport) {
    return telegramTransport(method, body, botToken);
  }
  let res;
  if (method === 'sendPhoto' && Buffer.isBuffer(body?.photoBuffer)) {
    const fd = new FormData();
    fd.append('chat_id', String(body.chat_id));
    if (body.caption) fd.append('caption', String(body.caption).slice(0, 1024));
    if (body.parse_mode) fd.append('parse_mode', String(body.parse_mode));
    if (body.reply_to_message_id) fd.append('reply_to_message_id', String(body.reply_to_message_id));
    const blob = new Blob([body.photoBuffer], { type: body.mime || 'image/png' });
    fd.append('photo', blob, body.filename || 'receipt.png');
    res = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
      method: 'POST',
      body: fd,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } else {
    res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.description || `Telegram API ${method} failed (${res.status})`);
  }
  return data.result;
}

function stateLabelRu(state) {
  const map = {
    awaiting_link: 'Ожидает ссылку',
    awaiting_payment: 'Ожидает оплаты',
    under_review: 'На проверке',
    needs_info: 'Нужны сведения',
    on_hold: 'Холд',
    paid: 'Оплачен',
    conflict: 'Конфликт / разбор',
    rejected: 'Отклонён',
    cancelled: 'Отменён',
  };
  return map[state] || state || 'Новый';
}

function deliveryLabelRu(deliveryState, job) {
  if (deliveryState === 'delivered' || job?.emailStatus === 'sent') {
    return '✅ Файлы готовы · ✅ Письмо отправлено';
  }
  if (deliveryState === 'ready' || job?.status === 'ready') {
    if (job?.emailStatus === 'uncertain') {
      return '✅ Файлы готовы · ⚠️ Статус письма не определён';
    }
    return '✅ Файлы готовы · ⚠️ Письмо не отправлено';
  }
  if (deliveryState === 'failed' || job?.status === 'failed') {
    return `❌ Ошибка выдачи: ${escapeHtml(String(job?.lastError || 'проверьте файлы').slice(0, 140))}`;
  }
  if (deliveryState === 'preparing') return '⏳ Подготовка файлов и PDF...';
  return '— Выдача не запускалась';
}

function registerTelegramAction(store, { ownerId, chatId, orderId, orderVersion, action, payload = null, ttlMs = 7 * 24 * 3600 * 1000 }) {
  const key = `m:${crypto.randomBytes(6).toString('hex')}`;
  if (!store.telegramState) {
    store.telegramState = { processedUpdateIds: [], actions: {}, pendingPrompts: {}, outbox: [] };
  }
  // Prune expired actions to keep store lean
  const now = Date.now();
  const entries = Object.entries(store.telegramState.actions || {});
  if (entries.length > 400) {
    for (const [k, v] of entries) {
      if (!v || now > Number(v.expiresAt || 0)) {
        delete store.telegramState.actions[k];
      }
    }
  }
  store.telegramState.actions[key] = {
    ownerId,
    chatId,
    orderId,
    orderVersion,
    action,
    payload,
    expiresAt: now + ttlMs,
  };
  return key;
}

export function formatOrderCardHtml(order, store) {
  const job = (store.deliveryJobs || []).find((j) => j.orderId === order.id);
  const sub = order.payerSubmission || {};
  const methodLabel =
    order.paymentMethod === 'paypal'
      ? 'PayPal'
      : order.paymentMethod === 'stripe'
      ? 'Stripe (карта / кошельки)'
      : order.paymentMethod === 'manual_request'
      ? 'Запрос платёжной ссылки (Stripe / PayPal)'
      : escapeHtml(order.paymentMethod || 'Manual');

  const itemsText = (order.items || [])
    .slice(0, 8)
    .map((it) => `• ${escapeHtml(it.beatTitle)} [${escapeHtml(it.licenseName)}] — ${escapeHtml(formatMoneyCents(it.priceCents, order.currency))}`)
    .join('\n');

  const lines = [
    `<b>${escapeHtml(order.orderCode)} · ${escapeHtml(stateLabelRu(order.paymentState))}</b>`,
    '',
    `<b>Сумма до комиссии:</b> ${escapeHtml(formatMoneyCents(order.totalCents, order.currency))}`,
    `<b>Способ:</b> ${methodLabel}`,
    `<b>Покупатель (лицензиат):</b> ${escapeHtml(order.artistName)}`,
    `<b>Email доставки:</b> <code>${escapeHtml(order.email)}</code>`,
    '',
    '<b>Состав заказа:</b>',
    itemsText || '—',
  ];

  if (sub.submittedAt) {
    lines.push('');
    lines.push('<b>Данные от покупателя:</b>');
    if (sub.payerEmail) lines.push(`• Email отправителя: <code>${escapeHtml(sub.payerEmail)}</code>`);
    if (sub.payerName) lines.push(`• Имя отправителя: ${escapeHtml(sub.payerName)}`);
    if (sub.paidAt) {
      lines.push(`• Время перевода: ${escapeHtml(sub.paidAt)}${sub.timezone ? ` (${escapeHtml(sub.timezone)})` : ''}`);
    }
    if (sub.claimedTxId) lines.push(`• ID со слов покупателя: <code>${escapeHtml(sub.claimedTxId)}</code>`);
    if (sub.comment) lines.push(`• Комментарий: ${escapeHtml(String(sub.comment).slice(0, 200))}`);
    const receipts = sub.receipts || [];
    const hasDup = receipts.some((r) => r.duplicateWarning);
    lines.push(`• Чеков прикреплено: ${receipts.length}${hasDup ? ' ⚠️ <b>ВНИМАНИЕ: найден дубль чека в другом заказе!</b>' : ''}`);
  }

  if (order.paymentLinkSnapshot?.revoked) {
    lines.push('', '⚠️ <i>Прежняя платёжная ссылка отозвана.</i>');
  }

  if (order.verification) {
    lines.push(
      '',
      `✅ <b>Оплата подтверждена:</b> ${escapeHtml(formatMoneyCents(order.verification.grossCents, order.verification.currency))} (${escapeHtml(order.verification.source)}:${escapeHtml(order.verification.verifiedPaymentId)})`,
      deliveryLabelRu(order.deliveryState, job)
    );
  } else if (order.paymentState === 'conflict' && order.conflictDetails) {
    lines.push('', `🛑 <b>Конфликт:</b> ${escapeHtml(order.conflictDetails.note || 'Требуется ручной разбор')}`);
  } else if (order.paymentState === 'on_hold' && order.holdReason) {
    lines.push('', `⏸ <b>Холд:</b> ${escapeHtml(order.holdReason)}`);
  } else if (order.paymentState === 'rejected' && order.rejectReason) {
    lines.push('', `❌ <b>Отклонён:</b> ${escapeHtml(order.rejectReason)}`);
  }

  return lines.join('\n').slice(0, 3900);
}

function buildOrderCardKeyboard(store, order, cfg, siteUrl) {
  const rows = [];
  const adminOrderUrl = `${resolveSiteUrl(siteUrl)}/admin?tab=orders&order=${encodeURIComponent(order.orderCode)}`;
  const mk = (action, payload = null) =>
    registerTelegramAction(store, {
      ownerId: cfg.ownerId,
      chatId: cfg.ownerChatId,
      orderId: order.id,
      orderVersion: order.version,
      action,
      payload,
    });

  if (order.paymentState === 'awaiting_link') {
    rows.push([{ text: '🔗 Добавить ссылку', callback_data: mk('prompt_link') }]);
    rows.push([
      { text: '❌ Отклонить', callback_data: mk('prompt_reject') },
      { text: '📂 Открыть заказ', url: adminOrderUrl },
    ]);
    return { inline_keyboard: rows };
  }

  if (order.paymentState === 'awaiting_payment') {
    rows.push([
      { text: '❌ Отклонить', callback_data: mk('prompt_reject') },
      { text: '📂 Открыть заказ', url: adminOrderUrl },
    ]);
    return { inline_keyboard: rows };
  }

  if (order.paymentState === 'under_review') {
    rows.push([
      { text: '📋 Данные для обменника', callback_data: mk('exchanger_text') },
      { text: '🖼 Посмотреть чек', url: `${adminOrderUrl}&view=receipt` },
    ]);
    const exUrlCheck = validateExchangerBotUrl(store.exchangeSettings?.exchangerBotUrl || '');
    if (exUrlCheck.ok && exUrlCheck.normalizedUrl) {
      rows.push([{ text: '🤖 Открыть ExchangerBotAli', url: exUrlCheck.normalizedUrl }]);
    }
    rows.push([
      { text: '✅ Подтвердить оплату', callback_data: mk('prompt_confirm') },
    ]);
    rows.push([
      { text: '⏸ Холд', callback_data: mk('hold') },
      { text: '❓ Запросить уточнение', callback_data: mk('prompt_info') },
    ]);
    rows.push([
      { text: '❌ Отклонить', callback_data: mk('prompt_reject') },
      { text: '📂 Открыть заказ', url: adminOrderUrl },
    ]);
    return { inline_keyboard: rows };
  }

  if (order.paymentState === 'on_hold') {
    rows.push([{ text: '▶️ Возобновить проверку', callback_data: mk('resume') }]);
    rows.push([
      { text: '❓ Запросить уточнение', callback_data: mk('prompt_info') },
      { text: '❌ Отклонить', callback_data: mk('prompt_reject') },
    ]);
    rows.push([{ text: '📂 Открыть заказ', url: adminOrderUrl }]);
    return { inline_keyboard: rows };
  }

  if (order.paymentState === 'paid') {
    const job = (store.deliveryJobs || []).find((j) => j.orderId === order.id);
    if (job && (job.status === 'failed' || job.status === 'queued' || (job.status === 'ready' && job.emailStatus === 'failed'))) {
      rows.push([{ text: '🔁 Повторить выдачу', callback_data: mk('retry_delivery') }]);
    } else if (job && (job.status === 'ready' || job.status === 'delivered')) {
      rows.push([{ text: '✉️ Повторно отправить письмо', callback_data: mk('resend_email') }]);
    }
    rows.push([{ text: '📂 Открыть заказ', url: adminOrderUrl }]);
    return { inline_keyboard: rows };
  }

  rows.push([{ text: '📂 Открыть заказ', url: adminOrderUrl }]);
  return { inline_keyboard: rows };
}

/**
 * Sends or updates the owner order card in private Telegram chat.
 * If Telegram is temporarily unreachable, queues the notification in store.telegramState.outbox!
 */
export async function notifyOwnerTelegram(eventType, order, extra = {}, siteUrl = '') {
  const store = readStore();
  const cfg = resolveTelegramOrdersConfig(store);
  if (!cfg.enabled) {
    return { ok: false, skipped: true, reason: 'Telegram owner bot not configured' };
  }

  let text = formatOrderCardHtml(order, store);
  if (eventType === 'order_created') {
    text = `💳 <b>Новый заказ — клиент перешёл к оплате</b>\n<i>Как только покупатель оплатит и отправит чек через «Я оплатил», скриншот придёт сюда на проверку.</i>\n\n${text}`;
  } else if (eventType === 'link_requested') {
    text = `🔔 <b>Запрос индивидуальной ссылки на оплату</b>\n\n${text}`;
  } else if (eventType === 'proof_submitted') {
    text = `🧾 <b>Покупатель отправил чек на проверку</b>\n\n${text}`;
  } else if (eventType === 'delivery_failed') {
    text = `🚨 <b>Ошибка автовыдачи (оплата сохранена)</b>\n${escapeHtml(extra.error || '')}\n\n${text}`;
  }

  let replyMarkup = null;
  await mutateStore((s) => {
    const fresh = s.orders.find((o) => o.id === order.id) || order;
    replyMarkup = buildOrderCardKeyboard(s, fresh, cfg, siteUrl);
    return s;
  });

  try {
    const existingMsgId = order.telegramCardMessageId;
    if (existingMsgId && (eventType === 'delivery_updated' || eventType === 'delivery_failed')) {
      try {
        await callTelegramApi(cfg.botToken, 'editMessageText', {
          chat_id: cfg.ownerChatId,
          message_id: existingMsgId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: replyMarkup,
        });
        return { ok: true, edited: true, messageId: existingMsgId };
      } catch {
        // Fallback to sending fresh message if original cannot be edited
      }
    }

    const sent = await callTelegramApi(cfg.botToken, 'sendMessage', {
      chat_id: cfg.ownerChatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: replyMarkup,
    });

    if (sent?.message_id) {
      await mutateStore((s) => {
        const target = s.orders.find((o) => o.id === order.id);
        if (target) target.telegramCardMessageId = sent.message_id;
        return s;
      });
    }

    // Forward sanitized receipt screenshot(s) directly to owner's Telegram chat on proof submission
    if (eventType === 'proof_submitted') {
      const sub = order.payerSubmission || {};
      const receipts = Array.isArray(sub.receipts) ? sub.receipts.slice(0, 3) : [];
      for (let i = 0; i < receipts.length; i++) {
        const r = receipts[i];
        const storageKey = r?.key || r?.storageKey;
        if (!storageKey) continue;
        try {
          const photoBuffer = await readPrivateObject(storageKey);
          if (!photoBuffer || !photoBuffer.length) continue;
          const captionLines = [
            `🧾 <b>Чек ${receipts.length > 1 ? `${i + 1}/${receipts.length} ` : ''}· ${escapeHtml(order.orderCode)}</b>`,
            `Сумма: <b>${escapeHtml(formatMoneyCents(order.totalCents, order.currency))}</b>`,
          ];
          if (sub.paidAt) {
            captionLines.push(`Время: ${escapeHtml(sub.paidAt)}${sub.timezone ? ` (${escapeHtml(sub.timezone)})` : ''}`);
          }
          if (sub.payerName) {
            captionLines.push(`Отправитель: ${escapeHtml(sub.payerName)}`);
          }
          if (r.duplicateWarning) {
            captionLines.push('⚠️ <b>ВНИМАНИЕ: найден дубль чека в другом заказе!</b>');
          }
          const ext = r.mime === 'image/jpeg' ? 'jpg' : r.mime === 'image/webp' ? 'webp' : 'png';
          await callTelegramApi(
            cfg.botToken,
            'sendPhoto',
            {
              chat_id: cfg.ownerChatId,
              photoBuffer,
              mime: r.mime || 'image/png',
              filename: `${order.orderCode}-receipt-${i + 1}.${ext}`,
              caption: captionLines.join('\n'),
              parse_mode: 'HTML',
              ...(sent?.message_id ? { reply_to_message_id: sent.message_id } : {}),
            },
            20000
          );
        } catch (photoErr) {
          console.warn('[MIRAY TG] Failed to forward receipt photo:', photoErr?.message || photoErr);
        }
      }
    }

    return { ok: true, messageId: sent?.message_id || null };
  } catch (err) {
    // Queue in durable outbox for retry when Telegram comes back
    await mutateStore((s) => {
      if (!s.telegramState) s.telegramState = { processedUpdateIds: [], actions: {}, pendingPrompts: {}, outbox: [] };
      s.telegramState.outbox.push({
        id: crypto.randomUUID(),
        eventType,
        orderId: order.id,
        extra,
        siteUrl,
        attempts: 1,
        lastError: err instanceof Error ? err.message : 'Telegram unreachable',
        createdAt: new Date().toISOString(),
      });
      return s;
    });
    return { ok: false, queued: true, error: err instanceof Error ? err.message : 'Telegram error' };
  }
}

export async function flushTelegramOutbox() {
  const store = readStore();
  const cfg = resolveTelegramOrdersConfig(store);
  if (!cfg.enabled) return { flushed: 0 };
  const queued = [...(store.telegramState?.outbox || [])];
  if (queued.length === 0) return { flushed: 0 };

  let flushed = 0;
  for (const item of queued) {
    const freshStore = readStore();
    const order = freshStore.orders.find((o) => o.id === item.orderId);
    if (!order) {
      await mutateStore((s) => {
        s.telegramState.outbox = (s.telegramState.outbox || []).filter((x) => x.id !== item.id);
        return s;
      });
      continue;
    }
    // Remove item first, re-add if send still fails
    await mutateStore((s) => {
      s.telegramState.outbox = (s.telegramState.outbox || []).filter((x) => x.id !== item.id);
      return s;
    });
    const res = await notifyOwnerTelegram(item.eventType, order, item.extra || {}, item.siteUrl || '');
    if (res.ok) flushed++;
  }
  return { flushed };
}

/**
 * Verifies webhook secret header strictly in constant time.
 */
export function verifyTelegramWebhookSecret(req, store) {
  const cfg = resolveTelegramOrdersConfig(store);
  if (!cfg.webhookSecret) return false;
  const headerVal = String(req.headers['x-telegram-bot-api-secret-token'] || '');
  return safeEqualStrings(headerVal, cfg.webhookSecret);
}

function isAuthorizedOwnerEvent(fromId, chatId, chatType, cfg) {
  if (!cfg.enabled) return false;
  if (chatType !== 'private') return false;
  return Number(fromId) === Number(cfg.ownerId) && Number(chatId) === Number(cfg.ownerChatId);
}

async function refreshCardMessage(cfg, order, siteUrl, messageId) {
  const store = readStore();
  const freshOrder = store.orders.find((o) => o.id === order.id) || order;
  let kb = null;
  await mutateStore((s) => {
    kb = buildOrderCardKeyboard(s, freshOrder, cfg, siteUrl);
    return s;
  });
  const text = formatOrderCardHtml(freshOrder, readStore());
  if (messageId) {
    try {
      await callTelegramApi(cfg.botToken, 'editMessageText', {
        chat_id: cfg.ownerChatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: kb,
      });
      return;
    } catch {
      // Fallback to new message without rolling back DB state!
    }
  }
  await callTelegramApi(cfg.botToken, 'sendMessage', {
    chat_id: cfg.ownerChatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: kb,
  }).catch(() => {});
}

async function markUpdateProcessed(updateId) {
  await mutateStore((s) => {
    if (!s.telegramState) {
      s.telegramState = { processedUpdateIds: [], actions: {}, pendingPrompts: {}, outbox: [] };
    }
    const list = s.telegramState.processedUpdateIds || [];
    if (!list.includes(updateId)) {
      list.push(updateId);
      s.telegramState.processedUpdateIds = list.slice(-1000);
    }
    return s;
  });
}

/**
 * Main Telegram Webhook update processor.
 * Enforces owner authorization, immediate answerCallbackQuery BEFORE slow I/O,
 * safe deduplication without losing failed deliveries, opaque action validation,
 * version checking, parallel prompt isolation, and two-step final confirmation.
 */
export async function handleTelegramWebhookUpdate(update, { siteUrl = '' } = {}) {
  const store = readStore();
  const cfg = resolveTelegramOrdersConfig(store);
  if (!cfg.enabled) {
    return { ok: false, ignored: true, reason: 'bot_not_configured' };
  }

  const updateId = Number(update?.update_id);
  if (!Number.isInteger(updateId)) {
    return { ok: false, ignored: true, reason: 'invalid_update_id' };
  }

  const alreadyRecorded = (store.telegramState?.processedUpdateIds || []).includes(updateId);
  const isDuplicate = alreadyRecorded || inFlightUpdateIds.has(updateId);

  // ==================== 1. CALLBACK QUERIES ====================
  if (update.callback_query) {
    const cq = update.callback_query;
    const fromId = cq.from?.id;
    const chatId = cq.message?.chat?.id;
    const chatType = cq.message?.chat?.type;
    const msgId = cq.message?.message_id;

    if (!isAuthorizedOwnerEvent(fromId, chatId, chatType, cfg)) {
      // Unauthorized user or group chat: zero disclosure, no state change!
      await markUpdateProcessed(updateId);
      return { ok: false, unauthorized: true };
    }

    // Short bounded timeout so answerCallbackQuery never stalls the webhook
    const answerCb = (text = '', showAlert = false) =>
      callTelegramApi(
        cfg.botToken,
        'answerCallbackQuery',
        {
          callback_query_id: cq.id,
          text: String(text || '').slice(0, 180),
          ...(showAlert ? { show_alert: true } : {}),
        },
        5000
      ).catch(() => {});

    // On duplicate retry, STILL answer callback query so Telegram clears the loading spinner!
    if (isDuplicate) {
      await answerCb('Запрос уже обработан');
      return { ok: true, deduplicated: true };
    }

    const actionKey = String(cq.data || '');
    const currentStore = readStore();
    const act = currentStore.telegramState?.actions?.[actionKey];
    if (
      !act ||
      Date.now() > Number(act.expiresAt || 0) ||
      Number(act.ownerId) !== cfg.ownerId ||
      Number(act.chatId) !== cfg.ownerChatId
    ) {
      await answerCb('Кнопка устарела. Откройте актуальный список через /orders.', true);
      await markUpdateProcessed(updateId);
      return { ok: true, stale: true, reason: 'expired_or_missing_action' };
    }

    const order = currentStore.orders.find((o) => o.id === act.orderId);
    if (!order) {
      await answerCb('Заказ не найден.', true);
      await markUpdateProcessed(updateId);
      return { ok: true, stale: true, reason: 'order_not_found' };
    }

    inFlightUpdateIds.add(updateId);
    try {
      // Read-only actions don't require matching version, mutating actions DO!
      if (act.action === 'exchanger_text') {
        await answerCb('Отправляю данные для обменника...');
        const copyText = formatExchangerCopyText(order);
        await callTelegramApi(cfg.botToken, 'sendMessage', {
          chat_id: cfg.ownerChatId,
          text: `<b>Данные для ExchangerBotAli (${escapeHtml(order.orderCode)}):</b>\n\n<pre>${escapeHtml(copyText)}</pre>`,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        });
        await markUpdateProcessed(updateId);
        return { ok: true, action: 'exchanger_text' };
      }

      if (act.action === 'back_to_card') {
        await answerCb('Возврат к карточке заказа');
        await refreshCardMessage(cfg, order, siteUrl, msgId);
        await markUpdateProcessed(updateId);
        return { ok: true, action: 'back_to_card' };
      }

      // Version check for all state-changing actions!
      if (Number(order.version) !== Number(act.orderVersion)) {
        await answerCb('Статус заказа уже изменился — обновляю карточку.');
        await refreshCardMessage(cfg, order, siteUrl, msgId);
        await markUpdateProcessed(updateId);
        return { ok: true, stale: true, refreshed: true };
      }

      if (act.action === 'hold' || act.action === 'resume') {
        // Answer callback IMMEDIATELY before DB mutation & card edit
        await answerCb(act.action === 'hold' ? 'Ставлю на холд...' : 'Возобновляю проверку...');
        const res = await transitionOrderByOwner({
          orderId: order.id,
          action: act.action,
          expectedVersion: act.orderVersion,
          actor: `tg:${cfg.ownerId}`,
          channel: 'owner_telegram',
        });
        await markUpdateProcessed(updateId);
        await refreshCardMessage(cfg, res.order || order, siteUrl, msgId);
        return { ok: res.ok, action: act.action };
      }

      if (act.action === 'retry_delivery') {
        await answerCb('Запускаю повтор выдачи...');
        await markUpdateProcessed(updateId);
        const job = (currentStore.deliveryJobs || []).find((j) => j.orderId === order.id);
        if (job) {
          await processDeliveryJob(job.id, { siteUrl });
        }
        await refreshCardMessage(cfg, readStore().orders.find((o) => o.id === order.id) || order, siteUrl, msgId);
        return { ok: true, action: 'retry_delivery' };
      }

      if (act.action === 'resend_email') {
        await answerCb('Отправляю письмо повторно...');
        await markUpdateProcessed(updateId);
        await dispatchDeliveryEmail(order.id, {
          siteUrl,
          isResend: true,
          actor: `tg:${cfg.ownerId}`,
        });
        await refreshCardMessage(cfg, readStore().orders.find((o) => o.id === order.id) || order, siteUrl, msgId);
        return { ok: true, action: 'resend_email' };
      }

      // Prompts that bind owner's text reply to THIS exact order & prompt message ID
      if (['prompt_link', 'prompt_confirm', 'prompt_info', 'prompt_reject'].includes(act.action)) {
        const methodHint =
          order.paymentMethod === 'paypal'
            ? 'PayPal (https://www.paypal.com/ncp/payment/...)'
            : order.paymentMethod === 'stripe'
            ? 'Stripe (https://buy.stripe.com/...)'
            : 'Stripe (https://buy.stripe.com/...) или PayPal (https://www.paypal.com/ncp/payment/...)';
        const promptMap = {
          prompt_link: [
            `🔗 <b>Добавить ссылку для заказа ${escapeHtml(order.orderCode)}</b>`,
            `Сумма: <b>${escapeHtml(formatMoneyCents(order.totalCents, order.currency))}</b>`,
            '',
            `Ответьте на это сообщение. Подходит ${escapeHtml(methodHint)}.`,
            LINK_MODE_HINT,
            '<i>Оплата и выдача файлов требуют отдельного подтверждения.</i>',
          ].join('\n'),
          prompt_confirm: [
            `🔍 <b>Сверка оплаты по заказу ${escapeHtml(order.orderCode)}</b>`,
            `Сумма до комиссии: <b>${escapeHtml(formatMoneyCents(order.totalCents, order.currency))}</b> · Метод: <b>${escapeHtml(order.paymentMethod)}</b>`,
            order.payerSubmission?.claimedTxId
              ? `ID со слов покупателя: <code>${escapeHtml(order.payerSubmission.claimedTxId)}</code>`
              : 'Сверьте сумму, время и чек с поступлением.',
            '',
            'Ответьте на это сообщение <b>проверенным уникальным ID транзакции или операции обменника</b> (номер общего вывода не подходит).',
          ].join('\n'),
          prompt_info: `❓ Ответьте на это сообщение текстом запроса уточнения для покупателя по заказу <b>${escapeHtml(order.orderCode)}</b>:`,
          prompt_reject: `❌ Ответьте на это сообщение причиной отклонения заказа <b>${escapeHtml(order.orderCode)}</b>:`,
        };

        // ALWAYS answer callback query FIRST before sending prompt & writing store!
        await answerCb(`Жду ввод по заказу ${order.orderCode}`);
        const sent = await callTelegramApi(cfg.botToken, 'sendMessage', {
          chat_id: cfg.ownerChatId,
          text: promptMap[act.action],
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: { force_reply: true, selective: true },
        });

        if (sent?.message_id) {
          await mutateStore((s) => {
            if (!s.telegramState) {
              s.telegramState = { processedUpdateIds: [], actions: {}, pendingPrompts: {}, outbox: [] };
            }
            s.telegramState.pendingPrompts[String(sent.message_id)] = {
              promptMessageId: sent.message_id,
              cardMessageId: msgId,
              orderId: order.id,
              orderCode: order.orderCode,
              orderVersion: order.version,
              mode: act.action,
              createdAt: Date.now(),
            };
            const list = s.telegramState.processedUpdateIds || [];
            if (!list.includes(updateId)) {
              list.push(updateId);
              s.telegramState.processedUpdateIds = list.slice(-1000);
            }
            return s;
          });
        } else {
          await markUpdateProcessed(updateId);
        }
        return { ok: true, action: act.action, promptMessageId: sent?.message_id || null };
      }

      // FINAL STEP: "Подтвердить и выдать" (explicitly bound to reviewed summary & verifiedPaymentId)
      if (act.action === 'final_confirm_deliver') {
        const payload = act.payload || {};
        await answerCb('Подтверждаю оплату и запускаю выдачу...');
        const confirmRes = await confirmOrderPaymentByOwner({
          orderId: order.id,
          expectedVersion: act.orderVersion,
          channel: 'owner_telegram',
          actorId: `tg:${cfg.ownerId}`,
          source: payload.source || normalizePaymentSource(order.paymentMethod),
          verifiedPaymentId: payload.verifiedPaymentId || '',
          grossCents: payload.grossCents ?? order.totalCents,
          currency: payload.currency || order.currency,
          autoRunDelivery: true,
          siteUrl,
        });
        await markUpdateProcessed(updateId);

        if (!confirmRes.ok) {
          await callTelegramApi(cfg.botToken, 'sendMessage', {
            chat_id: cfg.ownerChatId,
            text: `⚠️ <b>Не удалось подтвердить ${escapeHtml(order.orderCode)}:</b>\n${escapeHtml(confirmRes.error || 'Ошибка')}`,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
          }).catch(() => {});
          await refreshCardMessage(cfg, confirmRes.order || order, siteUrl, msgId);
          return { ok: false, error: confirmRes.error, code: confirmRes.code };
        }

        await refreshCardMessage(cfg, confirmRes.order, siteUrl, msgId);
        return { ok: true, action: 'final_confirm_deliver', deduplicated: Boolean(confirmRes.deduplicated) };
      }

      await answerCb('Неизвестное действие');
      await markUpdateProcessed(updateId);
      return { ok: false, reason: 'unknown_action' };
    } catch (err) {
      // Do NOT mark update_id as processed on retryable send/downstream failure so the event is never lost!
      console.error(
        `[MIRAY TG CALLBACK] stage=error updateId=${updateId} action=${act.action} errName=${err?.name || 'Error'}`
      );
      return { ok: false, retryable: true, action: act.action, error: err?.name || 'Error' };
    } finally {
      inFlightUpdateIds.delete(updateId);
    }
  }

  // ==================== 2. TEXT MESSAGES & COMMANDS ====================
  if (isDuplicate) {
    return { ok: true, deduplicated: true };
  }
  if (update.message) {
    const msg = update.message;
    const fromId = msg.from?.id;
    const chatId = msg.chat?.id;
    const chatType = msg.chat?.type;

    if (!isAuthorizedOwnerEvent(fromId, chatId, chatType, cfg)) {
      await markUpdateProcessed(updateId);
      return { ok: false, unauthorized: true };
    }
    inFlightUpdateIds.add(updateId);
    try {
      const text = String(msg.text || '').trim();
      const cmdNormalized = text.replace(/^(\/[a-zA-Z0-9_]+)@[a-zA-Z0-9_]+(?=\s|$)/, '$1');

      if (cmdNormalized === '/start' || cmdNormalized === '/help') {
        await callTelegramApi(cfg.botToken, 'sendMessage', {
          chat_id: cfg.ownerChatId,
          text: [
            '🎛 <b>MIRAY STORE — Личный бот владельца</b>',
            '',
            'Команды:',
            '• /orders — заказы, требующие проверки или ссылки',
            '• /order MR-1042 — открыть карточку конкретного заказа',
            '',
            'Доступ разрешён только владельцу в этом личном чате.',
          ].join('\n'),
          parse_mode: 'HTML',
        });
        await markUpdateProcessed(updateId);
        return { ok: true, command: 'start' };
      }

      if (cmdNormalized === '/orders') {
        const pending = (store.orders || []).filter((o) =>
          ['awaiting_link', 'under_review', 'on_hold', 'conflict'].includes(o.paymentState)
        );
        if (pending.length === 0) {
          await callTelegramApi(cfg.botToken, 'sendMessage', {
            chat_id: cfg.ownerChatId,
            text: '✅ Нет заказов, ожидающих проверки или ссылки.',
          });
          await markUpdateProcessed(updateId);
          return { ok: true, command: 'orders', count: 0 };
        }
        let deliveredAny = 0;
        for (const ord of pending.slice(0, 5)) {
          const sent = await notifyOwnerTelegram('manual_list', ord, {}, siteUrl);
          if (!sent?.ok) {
            return { ok: false, retryable: true, action: 'orders_send_failed', deliveredAny };
          }
          deliveredAny += 1;
        }
        await markUpdateProcessed(updateId);
        return { ok: true, command: 'orders', count: pending.length };
      }

      const orderCmdMatch = /^\/order\s+([A-Za-z0-9-]+)$/i.exec(cmdNormalized);
      if (orderCmdMatch) {
        const code = orderCmdMatch[1].toUpperCase();
        const found = (store.orders || []).find((o) => String(o.orderCode || '').toUpperCase() === code);
        if (!found) {
          await callTelegramApi(cfg.botToken, 'sendMessage', {
            chat_id: cfg.ownerChatId,
            text: `Заказ ${escapeHtml(code)} не найден.`,
            parse_mode: 'HTML',
          });
          await markUpdateProcessed(updateId);
          return { ok: true, command: 'order', found: false };
        }
        const sent = await notifyOwnerTelegram('manual_lookup', found, {}, siteUrl);
        if (!sent?.ok) {
          return { ok: false, retryable: true, action: 'order_lookup_send_failed' };
        }
        await markUpdateProcessed(updateId);
        return { ok: true, command: 'order', found: true };
      }

      // Match owner reply to the EXACT prompt message ID (prevents mixing parallel dialogs!)
      const replyToId = msg.reply_to_message?.message_id ? String(msg.reply_to_message.message_id) : null;
      const prompts = store.telegramState?.pendingPrompts || {};
      let prompt = replyToId ? prompts[replyToId] : null;

      if (!prompt) {
        const activePrompts = Object.values(prompts).filter((p) => Date.now() - p.createdAt < 3600_000);
        if (
          activePrompts.length === 1 &&
          activePrompts[0].mode !== 'prompt_link' &&
          /^(?:(?:manual|fixed)\s+)?https:\/\//i.test(text)
        ) {
          // A late link reply must not become the reason for an unrelated rejection or a transaction ID.
          await callTelegramApi(cfg.botToken, 'sendMessage', {
            chat_id: cfg.ownerChatId,
            text: 'Откройте нужный заказ и ответьте на его запрос «Добавить ссылку».',
          });
          await markUpdateProcessed(updateId);
          return { ok: true, ignored: true };
        }
        if (activePrompts.length === 1) {
          prompt = activePrompts[0];
        } else if (activePrompts.length > 1) {
          await callTelegramApi(cfg.botToken, 'sendMessage', {
            chat_id: cfg.ownerChatId,
            text: '⚠️ Открыто несколько запросов по разным заказам. Пожалуйста, используйте «Ответить» (Reply) именно на нужное сообщение с номером заказа.',
          });
          await markUpdateProcessed(updateId);
          return { ok: true, ambiguousPrompt: true };
        }
      }

      if (!prompt) {
        await markUpdateProcessed(updateId);
        return { ok: true, ignored: true };
      }

      const consumePrompt = () =>
        mutateStore((s) => {
          if (s.telegramState?.pendingPrompts) {
            delete s.telegramState.pendingPrompts[String(prompt.promptMessageId)];
          }
          return s;
        });

      // Keep a link prompt available for corrections. A bare URL says nothing about the amount mode.
      if (prompt.mode !== 'prompt_link') await consumePrompt();
      const freshOrder = readStore().orders.find((o) => o.id === prompt.orderId);
      if (!freshOrder) {
        if (prompt.mode === 'prompt_link') await consumePrompt();
        await callTelegramApi(cfg.botToken, 'sendMessage', {
          chat_id: cfg.ownerChatId,
          text: 'Заказ не найден.',
        });
        await markUpdateProcessed(updateId);
        return { ok: false, reason: 'order_not_found' };
      }

      if (prompt.mode === 'prompt_link') {
        if (
          Date.now() - prompt.createdAt >= 3600_000 ||
          (prompt.orderVersion !== undefined && Number(prompt.orderVersion) !== Number(freshOrder.version)) ||
          freshOrder.paymentState !== 'awaiting_link'
        ) {
          await consumePrompt();
          await callTelegramApi(cfg.botToken, 'sendMessage', {
            chat_id: cfg.ownerChatId,
            text: `Запрос устарел. Откройте актуальную карточку командой /order ${freshOrder.orderCode}.`,
          });
          await markUpdateProcessed(updateId);
          return { ok: true, stale: true, mode: 'prompt_link' };
        }
        const retryLink = async (reason) => {
          await callTelegramApi(cfg.botToken, 'sendMessage', {
            chat_id: cfg.ownerChatId,
            reply_parameters: { message_id: prompt.promptMessageId, allow_sending_without_reply: true },
            text: [
              `⚠️ ${escapeHtml(reason)}`,
              `Ответьте ещё раз на исходное сообщение «Добавить ссылку» для <b>${escapeHtml(freshOrder.orderCode)}</b>.`,
              LINK_MODE_HINT,
            ].join('\n'),
            parse_mode: 'HTML',
            disable_web_page_preview: true,
          });
          await markUpdateProcessed(updateId);
          return { ok: true, mode: 'prompt_link', retry: true };
        };
        if (replyToId !== String(prompt.promptMessageId)) {
          return await retryLink('Нужен ответ на конкретный запрос.');
        }
        const parts = /^(manual|fixed)\s+(https:\/\/\S+)$/i.exec(text);
        if (!parts) return await retryLink('Укажите режим суммы и одну ссылку.');
        const res = await assignOrderPaymentLink({
          orderId: freshOrder.id,
          expectedVersion: prompt.orderVersion,
          methodId: freshOrder.paymentMethod,
          rawUrl: parts[2],
          amountMode: parts[1].toLowerCase(),
          actor: `tg:${cfg.ownerId}`,
          channel: 'owner_telegram',
          siteUrl,
        });
        if (!res.ok && res.status === 400) return await retryLink('Проверьте ссылку и режим суммы.');
        await consumePrompt();
        await markUpdateProcessed(updateId);
        await callTelegramApi(cfg.botToken, 'sendMessage', {
          chat_id: cfg.ownerChatId,
          text: res.ok
            ? `✅ Заказ <b>${escapeHtml(freshOrder.orderCode)}</b>. Реквизиты доступны на странице заказа.`
            : `⚠️ Ошибка проверки ссылки: ${escapeHtml(res.error || 'Некорректный URL')}`,
          parse_mode: 'HTML',
        }).catch(() => {});
        if (res.ok) await refreshCardMessage(cfg, res.order, siteUrl, prompt.cardMessageId);
        return { ok: res.ok, mode: 'prompt_link' };
      }

      if (prompt.mode === 'prompt_info') {
        const res = await transitionOrderByOwner({
          orderId: freshOrder.id,
          action: 'request_info',
          expectedVersion: freshOrder.version,
          reason: text,
          actor: `tg:${cfg.ownerId}`,
          channel: 'owner_telegram',
        });
        await markUpdateProcessed(updateId);
        await callTelegramApi(cfg.botToken, 'sendMessage', {
          chat_id: cfg.ownerChatId,
          text: res.ok
            ? `📨 Запрос уточнения отправлен покупателю по заказу <b>${escapeHtml(freshOrder.orderCode)}</b>.`
            : `⚠️ ${escapeHtml(res.error || 'Ошибка')}`,
          parse_mode: 'HTML',
        }).catch(() => {});
        if (res.ok) await refreshCardMessage(cfg, res.order, siteUrl, prompt.cardMessageId);
        return { ok: res.ok, mode: 'prompt_info' };
      }

      if (prompt.mode === 'prompt_reject') {
        const res = await transitionOrderByOwner({
          orderId: freshOrder.id,
          action: 'reject',
          expectedVersion: freshOrder.version,
          reason: text,
          actor: `tg:${cfg.ownerId}`,
          channel: 'owner_telegram',
        });
        await markUpdateProcessed(updateId);
        await callTelegramApi(cfg.botToken, 'sendMessage', {
          chat_id: cfg.ownerChatId,
          text: res.ok
            ? `❌ Заказ <b>${escapeHtml(freshOrder.orderCode)}</b> отклонён.`
            : `⚠️ ${escapeHtml(res.error || 'Ошибка')}`,
          parse_mode: 'HTML',
        }).catch(() => {});
        if (res.ok) await refreshCardMessage(cfg, res.order, siteUrl, prompt.cardMessageId);
        return { ok: res.ok, mode: 'prompt_reject' };
      }

      if (prompt.mode === 'prompt_confirm') {
        const verifiedPaymentId = text.replace(/\s+/g, '').slice(0, 120);
        if (verifiedPaymentId.length < 3) {
          await callTelegramApi(cfg.botToken, 'sendMessage', {
            chat_id: cfg.ownerChatId,
            text: '⚠️ Слишком короткий ID операции. Нажмите «Подтвердить оплату» ещё раз и введите реальный уникальный ID платежа.',
          });
          await markUpdateProcessed(updateId);
          return { ok: false, mode: 'prompt_confirm', reason: 'short_id' };
        }

        const source = normalizePaymentSource(freshOrder.paymentMethod);
        const summaryLines = [
          `🧾 <b>Финальная сверка перед выдачей — ${escapeHtml(freshOrder.orderCode)}</b>`,
          '',
          `• Покупатель: ${escapeHtml(freshOrder.artistName)} (<code>${escapeHtml(freshOrder.email)}</code>)`,
          `• Сумма до комиссии: <b>${escapeHtml(formatMoneyCents(freshOrder.totalCents, freshOrder.currency))}</b>`,
          `• Источник: <b>${escapeHtml(source)}</b>`,
          `• Проверенный ID операции: <code>${escapeHtml(verifiedPaymentId)}</code>`,
          '',
          '<b>Состав покупки:</b>',
          ...(freshOrder.items || []).map(
            (it) => `  - ${escapeHtml(it.beatTitle)} [${escapeHtml(it.licenseName)}]`
          ),
          '',
          'Проверьте фактическое поступление в ExchangerBotAli. После нажатия сервер автоматически выдаст файлы и PDF-лицензии.',
        ];

        let confirmKey = '';
        let backKey = '';
        await mutateStore((s) => {
          const ord = s.orders.find((o) => o.id === freshOrder.id) || freshOrder;
          confirmKey = registerTelegramAction(s, {
            ownerId: cfg.ownerId,
            chatId: cfg.ownerChatId,
            orderId: ord.id,
            orderVersion: ord.version,
            action: 'final_confirm_deliver',
            payload: {
              source,
              verifiedPaymentId,
              grossCents: ord.totalCents,
              currency: ord.currency,
            },
            ttlMs: 30 * 60 * 1000, // 30 minutes
          });
          backKey = registerTelegramAction(s, {
            ownerId: cfg.ownerId,
            chatId: cfg.ownerChatId,
            orderId: ord.id,
            orderVersion: ord.version,
            action: 'back_to_card',
            ttlMs: 30 * 60 * 1000,
          });
          return s;
        });

        const sentSummary = await callTelegramApi(cfg.botToken, 'sendMessage', {
          chat_id: cfg.ownerChatId,
          text: summaryLines.join('\n'),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: {
            inline_keyboard: [
              [{ text: '✅ Подтвердить и выдать', callback_data: confirmKey }],
              [{ text: '⬅️ Назад (без выдачи)', callback_data: backKey }],
            ],
          },
        });
        await markUpdateProcessed(updateId);
        return {
          ok: true,
          mode: 'prompt_confirm',
          confirmCallbackData: confirmKey,
          summaryMessageId: sentSummary?.message_id || null,
        };
      }
      await markUpdateProcessed(updateId);
    } catch {
      // Transient Telegram/API failure before completion: do NOT mark updateId processed so Telegram retries!
      return { ok: false, retryable: true, action: 'message_send_failed' };
    } finally {
      inFlightUpdateIds.delete(updateId);
    }
  }

  return { ok: true, ignored: true };
}
