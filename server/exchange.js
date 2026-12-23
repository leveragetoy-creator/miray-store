import crypto from 'node:crypto';
import { createDefaultExchangeSettings } from './migrations/exchangePaymentsMigration.js';

const PAYPAL_ALLOWED_HOSTS = new Set(['www.paypal.com', 'paypal.com']);
const STRIPE_ALLOWED_HOSTS = new Set(['buy.stripe.com']);
const TELEGRAM_ALLOWED_HOSTS = new Set(['t.me', 'telegram.me']);

/**
 * Strictly validates external payment URLs on the server.
 * Disallows credentials, non-HTTPS, custom ports, redirect parameters,
 * and untrusted hosts/paths.
 */
export function validatePaymentMethodUrl(methodId, rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Укажите HTTPS-ссылку на платёжную страницу.' };
  }
  if (trimmed.length > 512) {
    return { ok: false, error: 'Ссылка слишком длинная.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Некорректный формат URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Разрешены только защищённые HTTPS-ссылки.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URL не должен содержать логин или пароль.' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, error: 'Нестандартный порт запрещён.' };
  }
  if (parsed.hash) {
    return { ok: false, error: 'Удалите фрагмент (#...) из платёжной ссылки.' };
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.replace(/\/+$/, '');

  // Disallow redirect-injection query parameters
  for (const [k, v] of parsed.searchParams.entries()) {
    const lk = k.toLowerCase();
    if (
      /redirect|return|next|url|callback|success|cancel|amount|price|prefilled|email/i.test(lk) ||
      /^https?:/i.test(v)
    ) {
      return {
        ok: false,
        error: `Параметр "${k}" запрещён в платёжной ссылке. Вставьте чистую официальную ссылку обменника.`,
      };
    }
  }

  if (methodId === 'paypal') {
    if (!PAYPAL_ALLOWED_HOSTS.has(host)) {
      return {
        ok: false,
        error: 'Для PayPal разрешены только официальные домены www.paypal.com или paypal.com.',
      };
    }
    if (!/^\/ncp\/payment\/[A-Za-z0-9_-]{4,128}$/.test(pathname)) {
      return {
        ok: false,
        error:
          'Для PayPal разрешены только коммерческие ссылки оплаты вида https://www.paypal.com/ncp/payment/... (не Friends & Family и не произвольные пути).',
      };
    }
    return {
      ok: true,
      normalizedUrl: `https://${host}${pathname}`,
      host,
      pathname,
    };
  }

  if (methodId === 'stripe') {
    if (!STRIPE_ALLOWED_HOSTS.has(host)) {
      return {
        ok: false,
        error: 'Для Stripe разрешён только официальный домен buy.stripe.com.',
      };
    }
    if (!/^\/(?:test_)?[A-Za-z0-9_-]{6,128}$/.test(pathname)) {
      return {
        ok: false,
        error:
          'Для Stripe разрешены только официальные платёжные ссылки вида https://buy.stripe.com/...',
      };
    }
    return {
      ok: true,
      normalizedUrl: `https://${host}${pathname}`,
      host,
      pathname,
    };
  }

  return { ok: false, error: `Неизвестный метод оплаты: ${methodId}` };
}

export function validateExchangerBotUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: true, normalizedUrl: '', host: '' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Некорректная ссылка на бота обменника.' };
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return { ok: false, error: 'Ссылка на бота обменника должна быть чистым HTTPS URL.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!TELEGRAM_ALLOWED_HOSTS.has(host)) {
    return { ok: false, error: 'Ссылка на Telegram-бота обменника должна вести на https://t.me/...' };
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  if (!/^\/[A-Za-z0-9_]{3,64}$/.test(pathname)) {
    return { ok: false, error: 'Укажите корректный путь Telegram-бота вида https://t.me/ExchangerBotAli.' };
  }
  return { ok: true, normalizedUrl: `https://t.me${pathname}`, host: 't.me' };
}

/**
 * Resolves how a configured exchange payment method applies to a specific order total & currency.
 * Returns:
 * - mode: 'direct_manual' | 'direct_fixed' | 'request_link' | 'disabled'
 */
export function resolveMethodForOrder(methodConfig, totalCents, currency = 'USD') {
  if (!methodConfig || !methodConfig.enabled) {
    return { available: false, mode: 'disabled', reason: 'Method is disabled.' };
  }
  const urlCheck = validatePaymentMethodUrl(methodConfig.id, methodConfig.url);
  if (!urlCheck.ok) {
    return { available: false, mode: 'disabled', reason: urlCheck.error };
  }

  const methodCurrency = String(methodConfig.currency || 'USD').toUpperCase();
  const orderCurrency = String(currency || 'USD').toUpperCase();

  if (methodConfig.amountMode === 'manual') {
    if (methodCurrency !== orderCurrency) {
      return {
        available: true,
        mode: 'request_link',
        requiresCustomLink: true,
        url: '',
        reason: `Валюта метода (${methodCurrency}) отличается от валюты заказа (${orderCurrency}).`,
      };
    }
    return {
      available: true,
      mode: 'direct_manual',
      requiresCustomLink: false,
      url: urlCheck.normalizedUrl,
      host: urlCheck.host,
    };
  }

  if (methodConfig.amountMode === 'fixed') {
    const fixed = Number(methodConfig.fixedAmountCents);
    if (
      Number.isInteger(fixed) &&
      fixed > 0 &&
      fixed === Number(totalCents) &&
      methodCurrency === orderCurrency
    ) {
      return {
        available: true,
        mode: 'direct_fixed',
        requiresCustomLink: false,
        url: urlCheck.normalizedUrl,
        host: urlCheck.host,
      };
    }
    return {
      available: true,
      mode: 'request_link',
      requiresCustomLink: true,
      url: '',
      reason: 'Фиксированная ссылка рассчитана на другую сумму или валюту — требуется индивидуальная ссылка от владельца.',
    };
  }

  // amountMode === 'unknown' -> always request link from owner, never invent URL params
  return {
    available: true,
    mode: 'request_link',
    requiresCustomLink: true,
    url: '',
    reason: 'Режим суммы не подтверждён — владелец пришлёт индивидуальную ссылку.',
  };
}

export function sanitizePublicExchangeMethods(store) {
  const ex = store.exchangeSettings || createDefaultExchangeSettings();
  const list = [];

  for (const id of ['stripe', 'paypal']) {
    const m = ex.methods?.[id];
    if (!m || !m.enabled) continue;
    const urlCheck = validatePaymentMethodUrl(id, m.url);
    if (!urlCheck.ok) continue;

    list.push({
      id,
      label: id === 'stripe' ? 'Карта через Stripe' : 'PayPal',
      labelEn: id === 'stripe' ? 'Card via Stripe' : 'PayPal',
      walletHintRu:
        id === 'stripe'
          ? 'Доступные способы (карта, Apple Pay, Link) отображаются на платёжной странице Stripe.'
          : 'Коммерческая оплата покупки (Goods & Services). Не используйте Friends & Family.',
      walletHintEn:
        id === 'stripe'
          ? 'Available wallets (Card, Apple Pay, Link) appear on the Stripe checkout page.'
          : 'Commercial purchase payment (Goods & Services). Do not use Friends & Family.',
      amountMode: m.amountMode,
      fixedAmountCents: m.amountMode === 'fixed' ? m.fixedAmountCents : null,
      currency: m.currency || ex.currency || 'USD',
      recipientName: m.recipientName || '',
      paypalEmail: id === 'paypal' ? m.paypalEmail || '' : '',
      requireReceipt: m.requireReceipt !== false,
      instructions: m.instructions || '',
      instructionsRu: m.instructionsRu || '',
      host: urlCheck.host,
      urlVersion: Number(m.urlVersion) || 1,
    });
  }

  return {
    currency: ex.currency || 'USD',
    supportContact: ex.supportContact || store.settings?.telegramHandle || store.settings?.contactEmail || '',
    allowManualLinkRequest: ex.allowManualLinkRequest !== false,
    offerEnabledLicenses: Array.isArray(ex.offerEnabledLicenses)
      ? ex.offerEnabledLicenses
      : ['exclusive'],
    methods: list,
  };
}

export function evaluateExchangeReadiness(store, telegramConfig, emailConfigured, storageInfo) {
  const ex = store.exchangeSettings || createDefaultExchangeSettings();
  const checks = {
    telegramBotConfigured: Boolean(telegramConfig?.botToken),
    telegramOwnerConfigured: Boolean(telegramConfig?.ownerId && telegramConfig?.ownerChatId),
    telegramWebhookSecretSet: Boolean(telegramConfig?.webhookSecret),
    emailConfigured: Boolean(emailConfigured),
    privateStorageReady: Boolean(storageInfo?.privateStorageReady),
    exchangerBotUrlValid: !ex.exchangerBotUrl || validateExchangerBotUrl(ex.exchangerBotUrl).ok,
    methods: {},
  };

  for (const id of ['stripe', 'paypal']) {
    const m = ex.methods?.[id];
    const urlCheck = m?.url ? validatePaymentMethodUrl(id, m.url) : { ok: false, error: 'Ссылка не указана' };
    const warnings = [];
    if (!m?.recipientName) {
      warnings.push('Не указано имя получателя — покупатель не увидит подсказку, кого ожидать при оплате.');
    }
    if (m?.amountMode === 'fixed' && !(Number.isInteger(m?.fixedAmountCents) && m.fixedAmountCents > 0)) {
      warnings.push('Для режима фиксированной суммы нужно указать точную сумму.');
    }
    if (!checks.emailConfigured) {
      warnings.push('Почта не настроена — покупатель не получит письмо со ссылкой на заказ и файлами.');
    }
    if (!checks.telegramOwnerConfigured) {
      warnings.push('Личный Telegram-бот владельца не настроен — подтверждение доступно только через админку.');
    }

    checks.methods[id] = {
      id,
      enabled: Boolean(m?.enabled),
      urlValid: urlCheck.ok,
      host: urlCheck.ok ? urlCheck.host : '',
      urlError: urlCheck.ok ? '' : urlCheck.error,
      readyToEnable: Boolean(urlCheck.ok && (m?.amountMode !== 'fixed' || (Number.isInteger(m?.fixedAmountCents) && m.fixedAmountCents > 0))),
      warnings,
    };
  }

  return checks;
}

// ==================== OWASP SAFE RECEIPT IMAGE VALIDATION & METADATA STRIPPING ====================

const MAX_RECEIPT_BYTES = 8 * 1024 * 1024; // 8 MB
const MAX_IMAGE_DIM = 8000;
const MAX_IMAGE_PIXELS = 36_000_000; // 36 MP

function detectImageTypeAndDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    if (buf.length < 24 || buf.toString('ascii', 12, 16) !== 'IHDR') return null;
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return { mime: 'image/png', ext: '.png', width, height };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let offset = 2;
    while (offset + 4 < buf.length) {
      if (buf[offset] !== 0xff) return null;
      let marker = buf[offset + 1];
      while (marker === 0xff && offset + 2 < buf.length) {
        offset++;
        marker = buf[offset + 1];
      }
      // Standalone markers
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      if (offset + 4 > buf.length) break;
      const segLen = buf.readUInt16BE(offset + 2);
      if (segLen < 2 || offset + 2 + segLen > buf.length) break;

      // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 9 <= buf.length) {
        const height = buf.readUInt16BE(offset + 5);
        const width = buf.readUInt16BE(offset + 7);
        return { mime: 'image/jpeg', ext: '.jpg', width, height };
      }
      offset += 2 + segLen;
    }
    return null;
  }

  // WEBP: RIFF....WEBP
  if (
    buf.length >= 30 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ' && buf.length >= 30) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      return { mime: 'image/webp', ext: '.webp', width, height };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { mime: 'image/webp', ext: '.webp', width, height };
    }
    if (chunk === 'VP8X' && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { mime: 'image/webp', ext: '.webp', width, height };
    }
    return null;
  }

  return null;
}

/**
 * Strips EXIF, XMP, ICC, and text comment metadata from PNG and JPEG buffers
 * without requiring native image binaries.
 */
function stripImageMetadata(buf, mime) {
  if (mime === 'image/png') {
    const out = [buf.subarray(0, 8)];
    let offset = 8;
    const STRIP_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME', 'pHYs']);
    while (offset + 12 <= buf.length) {
      const len = buf.readUInt32BE(offset);
      const type = buf.toString('ascii', offset + 4, offset + 8);
      const end = offset + 12 + len;
      if (end > buf.length) return buf;
      if (!STRIP_CHUNKS.has(type)) {
        out.push(buf.subarray(offset, end));
      }
      offset = end;
      if (type === 'IEND') break;
    }
    return Buffer.concat(out);
  }

  if (mime === 'image/jpeg') {
    const out = [buf.subarray(0, 2)]; // SOI
    let offset = 2;
    while (offset + 2 <= buf.length) {
      if (buf[offset] !== 0xff) return buf;
      const marker = buf[offset + 1];
      if (marker === 0xda) {
        // Start of Scan -> keep rest of image data intact
        out.push(buf.subarray(offset));
        return Buffer.concat(out);
      }
      if (marker === 0xd9) {
        out.push(buf.subarray(offset, offset + 2));
        return Buffer.concat(out);
      }
      if (offset + 4 > buf.length) break;
      const segLen = buf.readUInt16BE(offset + 2);
      const end = offset + 2 + segLen;
      if (segLen < 2 || end > buf.length) return buf;

      // Drop APP1..APP15 (EXIF/XMP/IPTC/ICC) and COM (0xFE); keep APP0 (JFIF)
      const isStrippable = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
      if (!isStrippable) {
        out.push(buf.subarray(offset, end));
      }
      offset = end;
    }
    return Buffer.concat(out);
  }

  // WebP: strip EXIF and XMP chunks if extended VP8X
  if (mime === 'image/webp' && buf.toString('ascii', 12, 16) === 'VP8X') {
    const chunks = [];
    let offset = 12;
    let hasMeta = false;
    while (offset + 8 <= buf.length) {
      const fourcc = buf.toString('ascii', offset, offset + 4);
      const size = buf.readUInt32LE(offset + 4);
      const padded = size + (size % 2);
      const end = offset + 8 + padded;
      if (end > buf.length) return buf;
      if (fourcc === 'EXIF' || fourcc === 'XMP ') {
        hasMeta = true;
      } else {
        chunks.push(Buffer.from(buf.subarray(offset, end)));
      }
      offset = end;
    }
    if (!hasMeta) return buf;
    // Clear EXIF (bit 3) and XMP (bit 2) flags in VP8X header
    if (chunks[0] && chunks[0].toString('ascii', 0, 4) === 'VP8X') {
      chunks[0][8] = chunks[0][8] & ~0x0c;
    }
    const body = Buffer.concat(chunks);
    const riff = Buffer.alloc(12);
    riff.write('RIFF', 0, 'ascii');
    riff.writeUInt32LE(body.length + 4, 4);
    riff.write('WEBP', 8, 'ascii');
    return Buffer.concat([riff, body]);
  }

  return buf;
}

export function validateAndSanitizeReceiptImage(rawBuffer) {
  if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length === 0) {
    return { ok: false, error: 'Файл чека пустой.' };
  }
  if (rawBuffer.length > MAX_RECEIPT_BYTES) {
    return { ok: false, error: 'Размер изображения чека превышает лимит 8 МБ.' };
  }

  // Block SVG/HTML/script payloads even if renamed to .png/.jpg
  const headText = rawBuffer.subarray(0, 256).toString('utf8').toLowerCase();
  if (headText.includes('<svg') || headText.includes('<html') || headText.includes('<script')) {
    return { ok: false, error: 'Загрузите изображение PNG, JPEG или WebP (активное содержимое запрещено).' };
  }

  const info = detectImageTypeAndDimensions(rawBuffer);
  if (!info) {
    return {
      ok: false,
      error: 'Не удалось проверить изображение. Разрешены только корректные PNG, JPEG или WebP.',
    };
  }
  if (
    !Number.isFinite(info.width) ||
    !Number.isFinite(info.height) ||
    info.width < 16 ||
    info.height < 16 ||
    info.width > MAX_IMAGE_DIM ||
    info.height > MAX_IMAGE_DIM ||
    info.width * info.height > MAX_IMAGE_PIXELS
  ) {
    return {
      ok: false,
      error: 'Недопустимые размеры изображения чека (максимум 8000×8000 px).',
    };
  }

  const sanitized = stripImageMetadata(rawBuffer, info.mime);
  const sha256 = crypto.createHash('sha256').update(sanitized).digest('hex');

  return {
    ok: true,
    buffer: sanitized,
    mime: info.mime,
    ext: info.ext,
    width: info.width,
    height: info.height,
    size: sanitized.length,
    sha256,
  };
}

// ==================== EXCHANGER COPY TEXT & FINANCIAL ACCOUNTING ====================

export function formatMoneyCents(cents, currency = 'USD') {
  const amount = (Number(cents) || 0) / 100;
  const cur = String(currency || 'USD').toUpperCase();
  return `${amount.toFixed(2)} ${cur}`;
}

export function formatExchangerCopyText(order) {
  const sub = order.payerSubmission || {};
  const sourceLabel =
    order.paymentMethod === 'paypal'
      ? 'PayPal'
      : order.paymentMethod === 'stripe'
      ? 'Stripe'
      : String(order.paymentMethod || 'Manual');

  const lines = [
    `Сумма: ${formatMoneyCents(order.totalCents, order.currency)}`,
    `Тип: ${sourceLabel}`,
    `Дата и время: ${sub.paidAt ? `${sub.paidAt}${sub.timezone ? ` (${sub.timezone})` : ''}` : ''}`,
  ];
  if (sub.payerEmail) lines.push('Почта отправителя: ' + sub.payerEmail);
  if (sub.payerName) {
    lines.push(`Имя отправителя: ${sub.payerName}`);
  }
  const commentParts = [];
  if (sub.claimedTxId) commentParts.push(`ID: ${sub.claimedTxId}`);
  commentParts.push(`Заказ: ${order.orderCode}`);
  if (sub.comment) commentParts.push(sub.comment);
  lines.push(`Комментарий: ${commentParts.join(' | ')}`);
  return lines.join('\n');
}

export function estimateFeeForOrder(grossCents, methodConfig) {
  const fe = methodConfig?.feeEstimate;
  if (!fe) return { hasEstimate: false, estimatedFeeCents: null, estimatedNetCents: null, scope: 'per_payment', note: '' };
  const pct = fe.percent !== null && fe.percent !== undefined && fe.percent !== '' ? Number(fe.percent) : null;
  const fixed = fe.fixedCents !== null && fe.fixedCents !== undefined && fe.fixedCents !== '' ? Number(fe.fixedCents) : null;

  if (pct === null && fixed === null) {
    return { hasEstimate: false, estimatedFeeCents: null, estimatedNetCents: null, scope: fe.scope || 'per_payment', note: fe.note || '' };
  }

  let feeCents = 0;
  if (Number.isFinite(pct) && pct > 0) {
    feeCents += Math.round((grossCents * pct) / 100);
  }
  if (Number.isFinite(fixed) && fixed > 0 && fe.scope !== 'per_payout') {
    feeCents += Math.round(fixed);
  }
  feeCents = Math.min(grossCents, Math.max(0, feeCents));

  return {
    hasEstimate: true,
    isEstimate: true,
    estimatedFeeCents: feeCents,
    estimatedNetCents: Math.max(0, grossCents - feeCents),
    scope: fe.scope || 'per_payment',
    fixedPerPayoutCents: fe.scope === 'per_payout' && Number.isFinite(fixed) ? Math.round(fixed) : null,
    note: fe.note || '',
  };
}

export function computeFinanceOverview(store) {
  const ex = store.exchangeSettings || createDefaultExchangeSettings();
  const orders = Array.isArray(store.orders) ? store.orders : [];
  const batches = Array.isArray(store.payoutBatches) ? store.payoutBatches : [];

  let totalOrdersGrossCents = 0;
  let confirmedGrossCents = 0;
  let estimatedNetCents = 0;
  let hasAnyEstimate = false;
  let pendingPayoutGrossCents = 0;

  const paidOrdersById = new Map();
  for (const ord of orders) {
    if (ord.type === 'custom_beat' || ord.isTestOrder) continue;
    const gross = Number(ord.totalCents) || Math.round((Number(ord.total) || 0) * 100);
    if (ord.paymentState !== 'cancelled' && ord.paymentState !== 'rejected') {
      totalOrdersGrossCents += gross;
    }
    if (ord.paymentState === 'paid' || ord.status === 'paid' || ord.status === 'delivered') {
      const paidGross = Number(ord.verification?.grossCents) || gross;
      confirmedGrossCents += paidGross;
      paidOrdersById.set(ord.id, { ord, paidGross });

      const methodCfg = ex.methods?.[ord.verification?.source || ord.paymentMethod];
      const est = estimateFeeForOrder(paidGross, methodCfg);
      if (est.hasEstimate && est.estimatedNetCents !== null) {
        hasAnyEstimate = true;
        estimatedNetCents += est.estimatedNetCents;
      } else {
        estimatedNetCents += paidGross;
      }
    }
  }

  const paidOutOrderIds = new Set();
  let actualReceivedNetCents = 0;
  let actualWithheldCents = 0;
  let ordersWithRecordedPayoutCount = 0;
  let ordersWithUnknownPayoutCount = 0;

  for (const batch of batches) {
    const net = Number(batch.netReceivedCents) || 0;
    actualReceivedNetCents += net;
    let batchGross = 0;
    for (const oid of batch.orderIds || []) {
      paidOutOrderIds.add(oid);
      const entry = paidOrdersById.get(oid);
      if (entry) {
        batchGross += entry.paidGross;
        ordersWithRecordedPayoutCount++;
      }
    }
    if (batchGross > 0) {
      actualWithheldCents += Math.max(0, batchGross - net);
    } else if (Number.isFinite(Number(batch.withheldCents))) {
      actualWithheldCents += Math.max(0, Number(batch.withheldCents));
    }
  }

  for (const [oid, entry] of paidOrdersById.entries()) {
    if (paidOutOrderIds.has(oid)) continue;
    const directNet = entry.ord.verification?.netPayoutCents;
    if (Number.isInteger(directNet) && directNet > 0) {
      ordersWithRecordedPayoutCount++;
      actualReceivedNetCents += directNet;
      if (
        !entry.ord.verification?.netPayoutCurrency ||
        String(entry.ord.verification.netPayoutCurrency).toUpperCase() === String(entry.ord.currency || 'USD').toUpperCase()
      ) {
        actualWithheldCents += Math.max(0, entry.paidGross - directNet);
      }
    } else {
      ordersWithUnknownPayoutCount++;
      pendingPayoutGrossCents += entry.paidGross;
    }
  }

  return {
    currency: ex.currency || 'USD',
    totalOrdersGrossCents,
    confirmedGrossCents,
    estimatedNetCents: hasAnyEstimate ? estimatedNetCents : null,
    actualReceivedNetCents,
    actualWithheldCents,
    pendingPayoutGrossCents,
    ordersWithRecordedPayoutCount,
    ordersWithUnknownPayoutCount,
    payoutBatchesCount: batches.length,
    note: 'Сумма заказа до комиссии и фактическая выплата хранятся раздельно. Если выплата не введена вручную, она остаётся неизвестной и не вычисляется автоматически.',
  };
}
