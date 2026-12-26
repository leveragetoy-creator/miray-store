import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculateServerOrderPricing,
  createSignedOrderDownloadUrl,
  recordDailyMetric,
  resolveSiteUrl,
} from './commerce.js';
import { CURRENT_LICENSE_REVISION, generateLicensePdfBuffer } from './contracts.js';
import {
  formatExchangerCopyText,
  formatMoneyCents,
  resolveMethodForOrder,
  validatePaymentMethodUrl,
} from './exchange.js';
import { expectedFilesForLicenseKey } from './migrations/exchangePaymentsMigration.js';
import { clampText } from './security.js';
import { makeHistoryMail, makeOrderMail } from './mirayOrderMail.js';
import {
  fileKindLabelRu,
  inspectBeatCatalogReadiness,
  inspectBeatTierReadiness,
  inspectExclusiveKitReadiness,
  inspectFileVersion,
  inspectOrderItemsReadiness,
  inspectZipEntryNames,
  snapshotItemFileVersions,
} from './assetReadiness.js';
import {
  UPLOADS_DIR,
  mutateStore,
  readPrivateObject,
  readStore,
  sanitizePublicSettings,
  savePrivateObject,
} from './storage.js';

// Pluggable adapters (default to real prod implementations; overridable in automated tests)
let emailSenderAdapter = null;
let telegramNotifierAdapter = null;

export function setOrderEngineAdapters({ emailSender, telegramNotifier } = {}) {
  if (emailSender !== undefined) emailSenderAdapter = emailSender;
  if (telegramNotifier !== undefined) telegramNotifierAdapter = telegramNotifier;
}

export function hashGuestToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

export function generateGuestOrderToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function verifyOrderGuestAccess(order, rawToken) {
  if (!order || !rawToken) return false;
  if (!order.guestTokenHash) return false;
  if (order.guestTokenExpiresAt && Date.now() > new Date(order.guestTokenExpiresAt).getTime()) {
    return false;
  }
  const candidateHash = hashGuestToken(rawToken);
  const a = Buffer.from(candidateHash, 'utf8');
  const b = Buffer.from(String(order.guestTokenHash), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Normalizes payment source to a stable identifier namespace.
 * Card, Apple Pay, Link on a Stripe Payment Link all belong to 'stripe'.
 */
export function normalizePaymentSource(rawSource) {
  const s = String(rawSource || '').trim().toLowerCase();
  if (['stripe', 'card', 'apple_pay', 'applepay', 'google_pay', 'link', 'stripe_link'].includes(s)) {
    return 'stripe';
  }
  if (['paypal', 'pp', 'paypal_ncp', 'paypal_gs'].includes(s)) {
    return 'paypal';
  }
  return s.replace(/[^a-z0-9_-]/g, '') || 'unknown';
}

export function normalizePaymentId(rawId) {
  return String(rawId || '').trim().toUpperCase().replace(/\s+/g, '');
}

/**
 * Detects internal store order numbers (e.g. MR-1045, MR1045) mistakenly entered into external payment ID fields.
 */
export function isInternalOrderCodeRef(rawId, orderCode = '') {
  const norm = normalizePaymentId(rawId);
  if (!norm) return false;
  if (/^MR-?\d+$/i.test(norm)) return true;
  const normCode = normalizePaymentId(orderCode);
  if (normCode && (norm === normCode || norm.endsWith(`:${normCode}`))) return true;
  return false;
}

/**
 * Identifies legacy orders marked paid with an internal store order code (e.g. paypal:MR-1045)
 * instead of an external payment ID or audited manual_exchange_payout decision.
 */
export function hasSuspiciousStoreCodeVerification(order) {
  if (!order || order.isTestOrder) return false;
  if (order.paymentState !== 'paid') return false;
  const ver = order.verification;
  if (!ver || ver.remediatedAt) return false;
  if (ver.verificationMode === 'manual_exchange_payout') return false;
  return isInternalOrderCodeRef(ver.verifiedPaymentId, order.orderCode);
}

/**
 * Computes a stable fingerprint of the buyer's current payment proof (time + receipts)
 * so any new/replaced receipt invalidates previously opened owner confirmation summaries.
 */
export function computeOrderReceiptVersion(order) {
  const sub = order?.payerSubmission || {};
  const receiptSig = (sub.receipts || [])
    .map((r) => `${r.id || ''}:${r.sha256 || r.key || ''}`)
    .join('|');
  const raw = `${sub.submittedAt || ''}|${sub.paidAt || ''}|${sub.payerName || ''}|${receiptSig}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

/**
 * Finds other active or recently paid orders with identical amount/method (within 2h)
 * to warn the owner against accidentally crediting one transfer to two orders.
 */
export function findAmbiguousOrdersForPayout(order, store) {
  if (!order) return [];
  const nowMs = Date.now();
  const windowMs = 2 * 3600 * 1000;
  const results = [];
  for (const other of store.orders || []) {
    if (!other || other.id === order.id || other.isTestOrder) continue;
    if (other.totalCents !== order.totalCents || other.currency !== order.currency) continue;
    if (other.paymentMethod !== order.paymentMethod) continue;
    const isActiveReview = ['under_review', 'on_hold', 'needs_info'].includes(other.paymentState);
    const paidAtMs = other.paidAt ? new Date(other.paidAt).getTime() : 0;
    const isRecentPaid = other.paymentState === 'paid' && paidAtMs > 0 && nowMs - paidAtMs <= windowMs;
    if (isActiveReview || isRecentPaid) {
      results.push({
        orderId: other.id,
        orderCode: other.orderCode,
        paymentState: other.paymentState,
        artistName: other.artistName,
        paidAt: other.payerSubmission?.paidAt || other.paidAt || other.createdAt,
      });
    }
  }
  return results;
}

function appendOrderHistory(order, { actor, channel, event, fromState, toState, note = '' }) {
  if (!Array.isArray(order.history)) order.history = [];
  order.history.push({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    actor: String(actor || 'system'),
    channel: String(channel || 'system'),
    event: String(event),
    fromState: fromState || null,
    toState: toState || null,
    note: clampText(note, 500),
  });
}

/**
 * Releases expired 'active' Exclusive reserves. Never auto-releases 'under_review' reserves!
 */
export function cleanupExpiredExclusiveReserves(store, nowMs = Date.now()) {
  if (!Array.isArray(store.exclusiveReserves)) return false;
  let changed = false;
  for (const res of store.exclusiveReserves) {
    if (res.status === 'active' && res.expiresAt) {
      const exp = new Date(res.expiresAt).getTime();
      if (Number.isFinite(exp) && nowMs > exp) {
        res.status = 'released';
        res.releaseReason = 'expired';
        res.updatedAt = new Date(nowMs).toISOString();
        changed = true;
      }
    }
  }
  return changed;
}

export function getActiveExclusiveReserve(store, beatId, nowMs = Date.now()) {
  cleanupExpiredExclusiveReserves(store, nowMs);
  return (store.exclusiveReserves || []).find(
    (r) => r.beatId === beatId && (r.status === 'active' || r.status === 'under_review')
  );
}

// Asset readiness helpers are unified in server/assetReadiness.js and re-exported here for callers.
export {
  inspectBeatCatalogReadiness,
  inspectBeatTierReadiness,
  inspectExclusiveKitReadiness,
  inspectFileVersion,
  inspectOrderItemsReadiness,
  inspectZipEntryNames,
  snapshotItemFileVersions,
};

export function buildOrderPublicUrl(siteUrl, orderCode, rawGuestToken) {
  const base = String(siteUrl || '').replace(/\/+$/, '');
  const q = rawGuestToken ? `?access=${encodeURIComponent(rawGuestToken)}` : '';
  return `${base}/order/${encodeURIComponent(orderCode)}${q}`;
}

/**
 * Creates a new exchange-based order (guest or logged-in) with:
 * - Server-authoritative cent pricing + immutable snapshots
 * - Double-click idempotency
 * - Exclusive temporary reservation
 * - Readable order code (MR-1042) & random hashed guest access token
 * - Order-link email to buyer & Telegram alert to owner if link requested
 */
export async function createExchangeOrder({
  authedUser = null,
  artistName,
  email,
  socialHandle = '',
  contactChannel = 'email',
  notes = '',
  items = [],
  packs = [],
  promoCode = '',
  paymentMethod = 'stripe',
  locale = 'ru',
  type = 'order',
  idempotencyKey = '',
  siteUrl = '',
  requireCompleteAssets = false,
  validateExclusiveKit = false,
}) {
  const storeSnap = readStore();
  const cleanIdem = clampText(idempotencyKey, 80);

  // Idempotency replay: return already created order (without issuing a brand-new duplicate!)
  if (cleanIdem) {
    const existing = (storeSnap.orders || []).find(
      (o) => o.idempotencyKey && o.idempotencyKey === cleanIdem
    );
    if (existing) {
      return {
        ok: true,
        deduplicated: true,
        order: existing,
        guestAccessToken: null, // raw token is not stored in plaintext; buyer already received it
      };
    }
  }

  const finalArtistName = clampText(artistName || authedUser?.artistName, 80);
  const finalEmail = clampText(email || authedUser?.email, 160).toLowerCase();
  const finalSocial = clampText(socialHandle || authedUser?.socialHandle, 80);

  if (!finalArtistName) {
    return { ok: false, status: 400, error: 'Укажите имя артиста / лицензиата.' };
  }
  if (!finalEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(finalEmail)) {
    return { ok: false, status: 400, error: 'Укажите корректный email для доставки файлов и лицензии.' };
  }

  const methodId = String(paymentMethod || '').toLowerCase();
  if (!['stripe', 'paypal', 'manual_request'].includes(methodId)) {
    return { ok: false, status: 400, error: 'Выберите доступный способ оплаты (Карта через Stripe, PayPal или запрос ссылки).' };
  }

  const exSettings = storeSnap.exchangeSettings;
  const isManualRequest = methodId === 'manual_request';
  const methodCfg = isManualRequest ? null : exSettings?.methods?.[methodId];
  if (isManualRequest) {
    if (exSettings?.allowManualLinkRequest === false) {
      return {
        ok: false,
        status: 400,
        error: 'Онлайн-оплата и запрос ссылок сейчас отключены. Свяжитесь с поддержкой магазина.',
      };
    }
  } else if (!methodCfg || !methodCfg.enabled) {
    return { ok: false, status: 400, error: 'Выбранный способ оплаты сейчас не настроен или отключён.' };
  }

  // Server-authoritative pricing & license validation
  let normalizedItems = [];
  let subtotalCents = 0;
  let discountCents = 0;
  let totalCents = 0;
  let appliedPromoCode = '';
  let appliedDealLabel = '';
  const currency = exSettings.currency || 'USD';

  if (type === 'exclusive_offer') {
    if (!Array.isArray(items) || items.length !== 1) {
      return { ok: false, status: 400, error: 'Укажите бит для покупки Exclusive.' };
    }
    const reqItem = items[0];
    const beat = storeSnap.beats.find((b) => b.id === String(reqItem.beatId || ''));
    if (!beat) return { ok: false, status: 404, error: 'Бит не найден.' };
    if (beat.status === 'sold') {
      return { ok: false, status: 409, error: 'Эксклюзивные права на этот бит уже проданы.' };
    }
    const lic = storeSnap.licenses.find((l) => l.key === 'exclusive');
    if (!lic) return { ok: false, status: 400, error: 'Шаблон лицензии Exclusive не настроен.' };

    const offerCents = Math.round(Math.max(50, Math.min(100_000, Number(reqItem.price) || 0)) * 100);
    if (offerCents <= 0) {
      return { ok: false, status: 400, error: 'Укажите корректную сумму Exclusive.' };
    }
    const snap = snapshotItemFileVersions(beat, 'exclusive');
    const kit = await inspectExclusiveKitReadiness(beat, { fresh: true });
    if (!kit.ready) {
      return {
        ok: false,
        status: kit.temporaryError ? 503 : 409,
        code: kit.temporaryError ? 'ASSETS_TEMPORARILY_UNAVAILABLE' : 'EXCLUSIVE_KIT_INCOMPLETE',
        missingFiles: kit.missingFiles,
        unavailableItems: [
          {
            beatId: beat.id,
            beatTitle: beat.title,
            licenseKey: 'exclusive',
            licenseName: lic.name,
            missingFiles: kit.missingFiles,
            temporaryError: Boolean(kit.temporaryError),
            issues: kit.issues || [],
          },
        ],
        ownerWarning: kit.ownerWarning,
        error: `Эксклюзивная продажа "${beat.title}" заблокирована до загрузки полного комплекта из договора (не хватает: ${kit.missingFiles.join(', ')}). Лизинг MP3/WAV/Stems остаётся доступным.`,
      };
    }

    normalizedItems = [
      {
        lineId: 'line-1',
        beatId: beat.id,
        beatTitle: beat.title,
        licenseKey: 'exclusive',
        licenseName: lic.name,
        price: offerCents / 100,
        priceCents: offerCents,
        isFreeBogo: false,
        licenseRevision: CURRENT_LICENSE_REVISION,
        expectedFiles: snap.expectedFiles,
        deliveryPlan: {
          autoFiles: [...snap.expectedFiles],
          manualFiles: [],
          fulfillmentMode: 'auto',
        },
        manualFulfillment: {
          required: false,
          status: 'not_required',
          formats: {},
        },
        fileVersions: snap.fileVersions,
        missingAtCheckout: snap.missingFiles,
        termsSnapshot: {
          name: lic.name,
          format: lic.format,
          streamsCap: lic.streamsCap,
          distributionCap: lic.distributionCap,
          musicVideos: lic.musicVideos,
          radioRights: lic.radioRights,
          features: [...(lic.features || [])],
        },
      },
    ];
    subtotalCents = offerCents;
    totalCents = offerCents;
  } else {
    const pricing = calculateServerOrderPricing(storeSnap, items, promoCode, {
      buyerEmail: finalEmail,
      rawPacks: packs,
    });
    if (!pricing.ok) {
      return { ok: false, status: 400, error: pricing.error };
    }
    subtotalCents = Math.round(pricing.subtotal * 100);
    discountCents = Math.round(pricing.discount * 100);
    totalCents = Math.round(pricing.total * 100);
    appliedPromoCode = pricing.appliedPromoCode || '';
    appliedDealLabel = pricing.appliedDealLabel || '';

    normalizedItems = [];
    for (let i = 0; i < pricing.items.length; i++) {
      const pi = pricing.items[i];
      const beat = storeSnap.beats.find((b) => b.id === pi.beatId);
      const lic = storeSnap.licenses.find((l) => l.key === pi.licenseKey);
      if (!beat || !lic) {
        return { ok: false, status: 400, error: `Бит или лицензия для "${pi.beatTitle}" недоступны.` };
      }
      const snap = snapshotItemFileVersions(beat, pi.licenseKey);
      normalizedItems.push({
        ...pi,
        lineId: `line-${i + 1}`,
        priceCents: Math.round(Number(pi.price || 0) * 100),
        licenseRevision: CURRENT_LICENSE_REVISION,
        expectedFiles: snap.expectedFiles,
        deliveryPlan: {
          autoFiles: [...snap.expectedFiles],
          manualFiles: [],
          fulfillmentMode: 'auto',
        },
        manualFulfillment: {
          required: false,
          status: 'not_required',
          formats: {},
        },
        fileVersions: snap.fileVersions,
        missingAtCheckout: snap.missingFiles,
        termsSnapshot: {
          name: lic.name,
          format: lic.format,
          streamsCap: lic.streamsCap,
          distributionCap: lic.distributionCap,
          musicVideos: lic.musicVideos,
          radioRights: lic.radioRights,
          features: [...(lic.features || [])],
        },
      });
    }

    // ALWAYS verify complete deliverable readiness for ALL items on the server
    // regardless of client requireCompleteAssets flag (prevents selling incomplete kits!)
    const readiness = await inspectOrderItemsReadiness(normalizedItems, storeSnap, { fresh: true });
    if (!readiness.ok) {
      const allMissing = readiness.unavailableItems.flatMap((u) =>
        u.missingFiles.map((f) => `${u.beatTitle}:${f}`)
      );
      return {
        ok: false,
        status: readiness.hasTemporaryError ? 503 : 409,
        code: readiness.hasTemporaryError ? 'ASSETS_TEMPORARILY_UNAVAILABLE' : 'ASSETS_INCOMPLETE',
        unavailableItems: readiness.unavailableItems,
        missingFiles: allMissing,
        error: locale === 'en' ? readiness.summaryEn : readiness.summaryRu,
      };
    }

    // Snapshot immutable per-item deliveryPlan (autoFiles vs manualFiles) & manualFulfillment state!
    for (let i = 0; i < normalizedItems.length; i++) {
      const check = readiness.perItem?.[i]?.check;
      const autoFiles = Array.isArray(check?.autoFiles)
        ? [...check.autoFiles]
        : [...normalizedItems[i].expectedFiles];
      const manualFiles = Array.isArray(check?.manualFiles) ? [...check.manualFiles] : [];
      const formats = {};
      for (const fmt of manualFiles) {
        formats[fmt] = {
          required: true,
          status: 'pending',
          sentAt: null,
          sentBy: null,
          channel: null,
        };
      }
      normalizedItems[i].deliveryPlan = {
        autoFiles,
        manualFiles,
        fulfillmentMode: manualFiles.length > 0 ? 'manual_extra' : 'auto',
      };
      normalizedItems[i].manualFulfillment = {
        required: manualFiles.length > 0,
        status: manualFiles.length > 0 ? 'pending' : 'not_required',
        formats,
      };
    }
  }

  // Resolve payment method link mode (direct manual, direct fixed match, or request individual link)
  const resolvedLink = isManualRequest
    ? {
        available: true,
        mode: 'request_link',
        requiresCustomLink: true,
        url: '',
        reason: 'Запрос индивидуальной платёжной ссылки у владельца.',
      }
    : resolveMethodForOrder(methodCfg, totalCents, currency);
  if (!resolvedLink.available) {
    return { ok: false, status: 400, error: resolvedLink.reason || 'Способ оплаты недоступен.' };
  }

  if (resolvedLink.requiresCustomLink && exSettings.allowManualLinkRequest === false) {
    return { ok: false, status: 409, error: 'Для этой суммы или валюты выберите другой способ оплаты.' };
  }

  const rawGuestToken = generateGuestOrderToken();
  const guestTokenHash = hashGuestToken(rawGuestToken);
  const guestTokenExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  let createdOrder = null;
  let replay = null;
  let methodChanged = false;
  let reserveConflictError = null;
  let promoConflictError = null;

  await mutateStore((store) => {
    cleanupExpiredExclusiveReserves(store);

    // Check once more inside the store's serialised write, before any reservation.
    replay = cleanIdem && store.orders.find(o => o.idempotencyKey === cleanIdem);
    if (replay) return store;
    const liveSettings = store.exchangeSettings;
    const liveMethod = liveSettings?.methods?.[methodId];
    methodChanged = (liveSettings?.currency || 'USD') !== currency ||
      (resolvedLink.requiresCustomLink && liveSettings?.allowManualLinkRequest === false) ||
      (!isManualRequest && (!liveMethod?.enabled ||
        liveMethod.urlVersion !== methodCfg.urlVersion ||
        liveMethod.url !== methodCfg.url ||
        liveMethod.amountMode !== methodCfg.amountMode ||
        liveMethod.fixedAmountCents !== methodCfg.fixedAmountCents ||
        liveMethod.currency !== methodCfg.currency));
    if (methodChanged) return store;

    // Atomic promo code / personal discount limit check inside mutex
    if (appliedPromoCode) {
      const p = (store.promoCodes || []).find(
        (x) => String(x.code || '').toUpperCase() === appliedPromoCode
      );
      const pd = !p
        ? (store.personalDiscounts || []).find(
            (x) =>
              String(x.code || '').toUpperCase() === appliedPromoCode &&
              String(x.targetEmail || '').toLowerCase() === finalEmail
          )
        : null;
      const targetCode = p || pd;
      if (!targetCode || !targetCode.active || targetCode.revokedAt) {
        promoConflictError = 'Промокод больше не активен.';
        return store;
      }
      if (targetCode.maxUses && (Number(targetCode.usedCount) || 0) >= Number(targetCode.maxUses)) {
        promoConflictError = 'Лимит использований промокода исчерпан.';
        return store;
      }
    }

    // Atomic Exclusive availability & reservation check
    const exclusiveBeatIds = [];
    for (const item of normalizedItems) {
      const beat = store.beats.find((b) => b.id === item.beatId);
      if (!beat || beat.status === 'sold') {
        reserveConflictError = `Бит "${item.beatTitle}" уже продан на эксклюзивной основе.`;
        return store;
      }
      const existingReserve = getActiveExclusiveReserve(store, item.beatId);
      if (existingReserve) {
        if (item.licenseKey === 'exclusive') {
          reserveConflictError = `Бит "${item.beatTitle}" сейчас в резерве под оформление Exclusive. Попробуйте позже.`;
          return store;
        }
        // Regular lease while another buyer has Exclusive under active checkout/review:
        // Block if Exclusive is already under_review to avoid post-sale rights dispute
        if (existingReserve.status === 'under_review') {
          reserveConflictError = `По биту "${item.beatTitle}" сейчас проверяется оплата Exclusive — оформление временно приостановлено.`;
          return store;
        }
      }
      if (item.licenseKey === 'exclusive') {
        exclusiveBeatIds.push(item.beatId);
      }
    }

    const nextSeq = (Number(store.orderSequence) || 1041) + 1;
    store.orderSequence = nextSeq;
    const orderCode = `MR-${nextSeq}`;
    const orderId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    const paymentState = resolvedLink.requiresCustomLink ? 'awaiting_link' : 'awaiting_payment';

    const order = {
      id: orderId,
      orderCode,
      version: 1,
      userId: authedUser?.id || undefined,
      isGuest: !authedUser,
      idempotencyKey: cleanIdem || undefined,
      type: type === 'exclusive_offer' ? 'exclusive_offer' : 'order',
      locale: locale === 'en' ? 'en' : 'ru',
      artistName: finalArtistName,
      email: finalEmail,
      socialHandle: finalSocial,
      contactChannel: clampText(contactChannel, 32) || 'email',
      notes: clampText(notes, 1000),
      items: normalizedItems,
      currency,
      subtotal: subtotalCents / 100,
      discount: discountCents / 100,
      total: totalCents / 100,
      subtotalCents,
      discountCents,
      totalCents,
      promoCode: appliedPromoCode || undefined,
      dealLabel: appliedDealLabel || undefined,
      status: 'pending',
      paymentState,
      deliveryState: 'not_started',
      manualFulfillmentState: normalizedItems.some((it) => it.manualFulfillment?.required)
        ? 'pending'
        : 'not_required',
      paymentMethod: methodId,
      paymentLinkSnapshot: {
        method: methodId,
        url: resolvedLink.url || '',
        version: Number(methodCfg?.urlVersion) || 0,
        amountMode: methodCfg?.amountMode || 'unknown',
        fixedAmountCents: methodCfg?.amountMode === 'fixed' ? methodCfg.fixedAmountCents : null,
        currency,
        recipientName: methodCfg?.recipientName || '',
        paypalEmail: methodId === 'paypal' ? methodCfg?.paypalEmail || '' : '',
        requireReceipt: methodCfg ? methodCfg.requireReceipt !== false : true,
        instructions: methodCfg?.instructions || '',
        instructionsRu: methodCfg?.instructionsRu || '',
        customLink: isManualRequest,
        revoked: false,
        assignedAt: resolvedLink.url ? nowIso : null,
      },
      guestTokenHash,
      guestTokenExpiresAt,
      history: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    appendOrderHistory(order, {
      actor: authedUser?.id || 'guest',
      channel: 'web_checkout',
      event: 'order_created',
      fromState: null,
      toState: paymentState,
      note: resolvedLink.requiresCustomLink
        ? `Запрошена индивидуальная ссылка (${methodId})`
        : `Ожидает оплаты через ${methodId} (v${methodCfg?.urlVersion || 1})`,
    });

    // Reserve Exclusive beats atomically
    const reserveMins = Number(store.exchangeSettings?.exclusiveReserveMinutes) || 30;
    const reserveExpIso = new Date(Date.now() + reserveMins * 60_000).toISOString();
    for (const beatId of exclusiveBeatIds) {
      store.exclusiveReserves.push({
        id: crypto.randomUUID(),
        beatId,
        orderId,
        orderCode,
        holderEmail: finalEmail,
        version: 1,
        status: 'active',
        expiresAt: reserveExpIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    // Reserve promo / personal discount usage atomically
    if (appliedPromoCode) {
      const p = (store.promoCodes || []).find(
        (x) => String(x.code || '').toUpperCase() === appliedPromoCode
      );
      if (p) {
        p.usedCount = (Number(p.usedCount) || 0) + 1;
      } else {
        const pd = (store.personalDiscounts || []).find(
          (x) =>
            String(x.code || '').toUpperCase() === appliedPromoCode &&
            String(x.targetEmail || '').toLowerCase() === finalEmail
        );
        if (pd) {
          pd.usedCount = (Number(pd.usedCount) || 0) + 1;
          if (!Array.isArray(pd.usages)) pd.usages = [];
          pd.usages.push({ orderId, orderCode, discountCents, usedAt: nowIso });
        }
      }
    }

    store.orders.unshift(order);
    recordDailyMetric(store, { newOrder: true });
    createdOrder = order;
    return store;
  });

  if (replay) return { ok: true, deduplicated: true, order: replay, guestAccessToken: null };
  if (methodChanged) {
    return { ok: false, status: 409, error: 'Способы оплаты изменились. Обновите корзину и выберите способ ещё раз.' };
  }
  if (promoConflictError) {
    return { ok: false, status: 409, error: promoConflictError };
  }
  if (reserveConflictError) {
    return { ok: false, status: 409, error: reserveConflictError };
  }

  const resolvedOrigin = resolveSiteUrl(siteUrl);
  const orderLink = buildOrderPublicUrl(resolvedOrigin, createdOrder.orderCode, rawGuestToken);

  // Send order link email so guest can always return on mobile/desktop
  if (emailSenderAdapter) {
    const storeNow = readStore();
    emailSenderAdapter(storeNow, {
      to: createdOrder.email,
      recipientName: createdOrder.artistName,
      ...makeOrderMail(createdOrder, 'order_created', { orderUrl: orderLink }),
      kind: 'order_created',
      orderId: createdOrder.id,
    }).catch(() => {
      console.warn('[MIRAY ORDER EMAIL] order_created failed', createdOrder.orderCode);
    });
  }

  // Notify owner in Telegram when customer requests an individual payment link
  // OR creates an instant-payment order (so owner knows a client is paying right now)
  if (telegramNotifierAdapter) {
    if (createdOrder.paymentState === 'awaiting_link') {
      telegramNotifierAdapter('link_requested', createdOrder).catch((err) => {
        console.warn('[MIRAY TG] Link-request notification queued/failed:', err?.message || err);
      });
    } else if (createdOrder.paymentState === 'awaiting_payment') {
      telegramNotifierAdapter('order_created', createdOrder).catch((err) => {
        console.warn('[MIRAY TG] Order-created notification queued/failed:', err?.message || err);
      });
    }
  }

  return {
    ok: true,
    deduplicated: false,
    order: createdOrder,
    guestAccessToken: rawGuestToken,
    orderUrl: orderLink,
  };
}

/**
 * Buyer submits payment confirmation ("Я оплатил") with optional/required receipt image.
 * NEVER marks order as paid — ONLY moves to 'under_review'!
 */
export async function submitBuyerPaymentProof({
  orderId,
  payerEmail = '',
  paidAt = '',
  timezone = '',
  claimedTxId = '',
  payerName = '',
  comment = '',
  sanitizedReceipts = [], // [{ buffer, mime, ext, width, height, size, sha256 }]
}) {
  const storeSnap = readStore();
  const existing = storeSnap.orders.find((o) => o.id === orderId);
  if (!existing) {
    return { ok: false, status: 404, error: 'Заказ не найден.' };
  }
  if (!['awaiting_payment', 'needs_info'].includes(existing.paymentState)) {
    return {
      ok: false,
      status: 409,
      error: `Нельзя отправить подтверждение в статусе "${existing.paymentState}".`,
    };
  }

  const requireReceipt = existing.paymentLinkSnapshot?.requireReceipt !== false;
  const existingReceipts = existing.payerSubmission?.receipts || [];
  if (requireReceipt && sanitizedReceipts.length === 0 && existingReceipts.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'Загрузите скриншот или чек об оплате (PNG, JPEG или WebP).',
    };
  }
  if (existingReceipts.length + sanitizedReceipts.length > 3) {
    return { ok: false, status: 400, error: 'Максимум 3 изображения чека на один заказ.' };
  }

  const retentionDays = Number(storeSnap.exchangeSettings?.receiptRetentionDays) || 90;
  const expiresAtIso = new Date(Date.now() + retentionDays * 24 * 60 * 60 * 1000).toISOString();

  // Detect duplicate receipt hashes across OTHER orders (warning flag for owner, NOT auto-reject/confirm)
  const otherHashes = new Set();
  for (const o of storeSnap.orders || []) {
    if (o.id === orderId) continue;
    for (const r of o.payerSubmission?.receipts || []) {
      if (r.sha256) otherHashes.add(r.sha256);
    }
  }

  const savedReceipts = [];
  for (const r of sanitizedReceipts) {
    const receiptId = crypto.randomUUID();
    const relKey = `receipts/${receiptId}${r.ext}`;
    await savePrivateObject(relKey, r.buffer, r.mime);
    savedReceipts.push({
      id: receiptId,
      key: relKey,
      mime: r.mime,
      width: r.width,
      height: r.height,
      size: r.size,
      sha256: r.sha256,
      duplicateWarning: otherHashes.has(r.sha256),
      uploadedAt: new Date().toISOString(),
      expiresAt: expiresAtIso,
    });
  }

  let updatedOrder = null;
  let stateErr = null;
  await mutateStore((store) => {
    const order = store.orders.find((o) => o.id === orderId);
    if (!order || !['awaiting_payment', 'needs_info'].includes(order.paymentState)) {
      stateErr = 'Статус заказа уже изменился.';
      return store;
    }
    const prevState = order.paymentState;
    const nowIso = new Date().toISOString();

    // Note: payerEmail does NOT overwrite order.email (delivery address remains immutable!)
    order.payerSubmission = {
      payerEmail: clampText(payerEmail, 160).toLowerCase() || order.payerSubmission?.payerEmail || '',
      paidAt: clampText(paidAt, 64) || order.payerSubmission?.paidAt || '',
      timezone: clampText(timezone, 64) || order.payerSubmission?.timezone || '',
      claimedTxId: clampText(claimedTxId, 120) || order.payerSubmission?.claimedTxId || '',
      payerName: clampText(payerName, 100) || order.payerSubmission?.payerName || '',
      comment: clampText(comment, 500) || order.payerSubmission?.comment || '',
      receipts: [...(order.payerSubmission?.receipts || []), ...savedReceipts],
      submittedAt: nowIso,
    };

    order.paymentState = 'under_review';
    order.version = (Number(order.version) || 1) + 1;
    order.updatedAt = nowIso;

    // Keep timely Exclusive reserve alive in 'under_review' until owner decides
    for (const res of store.exclusiveReserves || []) {
      if (res.orderId === order.id && res.status === 'active') {
        const exp = new Date(res.expiresAt).getTime();
        if (Date.now() <= exp) {
          res.status = 'under_review';
          res.updatedAt = nowIso;
        }
      }
    }

    appendOrderHistory(order, {
      actor: order.userId || 'guest',
      channel: 'web_order_page',
      event: 'payment_proof_submitted',
      fromState: prevState,
      toState: 'under_review',
      note: savedReceipts.some((r) => r.duplicateWarning)
        ? 'Отправлен чек на проверку (внимание: обнаружен дубль изображения с другим заказом)'
        : 'Покупатель отправил подтверждение оплаты на проверку владельцу',
    });

    updatedOrder = order;
    return store;
  });

  if (stateErr) return { ok: false, status: 409, error: stateErr };

  // Notify owner via personal MIRAY Telegram bot
  if (telegramNotifierAdapter && updatedOrder) {
    telegramNotifierAdapter('proof_submitted', updatedOrder).catch((err) => {
      console.warn('[MIRAY TG] Proof notification queued/failed:', err?.message || err);
    });
  }

  return { ok: true, order: updatedOrder };
}

/**
 * Owner assigns an individual payment link (or replaces a revoked link) for an unpaid order.
 */
export async function assignOrderPaymentLink({
  orderId,
  methodId,
  rawUrl,
  recipientName = '',
  paypalEmail = '',
  amountMode,
  expectedVersion = null,
  actor = 'owner',
  channel = 'owner_admin',
  siteUrl = '',
}) {
  const storeSnap = readStore();
  const targetSnap = storeSnap.orders.find((o) => o.id === orderId);
  if (!targetSnap) return { ok: false, status: 404, error: 'Заказ не найден.' };

  let effectiveMethod = methodId;
  if (!effectiveMethod || effectiveMethod === 'manual_request') {
    const rawLower = String(rawUrl || '').trim().toLowerCase();
    if (rawLower.includes('paypal.com')) {
      effectiveMethod = 'paypal';
    } else if (rawLower.includes('buy.stripe.com')) {
      effectiveMethod = 'stripe';
    } else if (['stripe', 'paypal'].includes(String(targetSnap.paymentMethod || '').toLowerCase())) {
      effectiveMethod = String(targetSnap.paymentMethod).toLowerCase();
    } else {
      effectiveMethod = 'stripe';
    }
  }
  if (!['manual', 'fixed'].includes(amountMode)) {
    return { ok: false, status: 400, error: 'Укажите способ ввода суммы.' };
  }
  let duplicateLink = false;
  const check = validatePaymentMethodUrl(effectiveMethod, rawUrl);
  if (!check.ok) return { ok: false, status: 400, error: check.error };

  // Re-verify deliverable readiness BEFORE issuing a payment link for an unpaid order!
  const linkReadiness = await inspectOrderItemsReadiness(targetSnap.items || [], storeSnap, { fresh: true });
  if (!linkReadiness.ok) {
    return {
      ok: false,
      status: linkReadiness.hasTemporaryError ? 503 : 409,
      code: linkReadiness.hasTemporaryError ? 'ASSETS_TEMPORARILY_UNAVAILABLE' : 'ASSETS_INCOMPLETE',
      unavailableItems: linkReadiness.unavailableItems,
      error: linkReadiness.summaryRu,
    };
  }

  let updatedOrder = null;
  let errMsg = null;

  await mutateStore((store) => {
    const order = store.orders.find((o) => o.id === orderId);
    if (!order) {
      errMsg = 'Заказ не найден.';
      return store;
    }
    if (expectedVersion != null && Number(expectedVersion) !== Number(order.version)) {
      errMsg = 'Данные заказа изменились. Откройте свежую карточку.';
      return store;
    }
    if (!['awaiting_link', 'awaiting_payment'].includes(order.paymentState)) {
      errMsg = 'Ссылку можно назначить только до отправки платежа на проверку.';
      return store;
    }
    const configured = store.exchangeSettings?.methods?.[effectiveMethod];
    const knownLink = configured?.url === check.normalizedUrl ? configured : null;
    const sameLink = order.paymentLinkSnapshot?.url === check.normalizedUrl ? order.paymentLinkSnapshot : null;
    const recipient = clampText(recipientName, 120) || knownLink?.recipientName || sameLink?.recipientName || '';
    const recipientEmail = effectiveMethod === 'paypal'
      ? clampText(paypalEmail, 160) || knownLink?.paypalEmail || sameLink?.paypalEmail || ''
      : '';
    if (order.paymentState === 'awaiting_payment' && !order.paymentLinkSnapshot?.revoked &&
        order.paymentLinkSnapshot?.url === check.normalizedUrl &&
        order.paymentLinkSnapshot?.amountMode === amountMode &&
        order.paymentLinkSnapshot?.recipientName === recipient &&
        order.paymentLinkSnapshot?.paypalEmail === recipientEmail) {
      updatedOrder = order;
      duplicateLink = true;
      return store;
    }
    const prevState = order.paymentState;
    const nowIso = new Date().toISOString();
    const prevVer = Number(order.paymentLinkSnapshot?.version) || 0;

    order.paymentMethod = effectiveMethod;
    order.paymentLinkSnapshot = {
      ...(order.paymentLinkSnapshot || {}),
      method: effectiveMethod,
      url: check.normalizedUrl,
      version: prevVer + 1,
      amountMode,
      fixedAmountCents: amountMode === 'fixed' ? order.totalCents : null,
      currency: order.currency,
      recipientName: recipient,
      paypalEmail: recipientEmail,
      instructions: knownLink?.instructions || '',
      instructionsRu: knownLink?.instructionsRu || '',
      customLink: true,
      revoked: false,
      assignedAt: nowIso,
    };
    if (order.paymentState === 'awaiting_link') {
      order.paymentState = 'awaiting_payment';
    }
    order.version = (Number(order.version) || 1) + 1;
    order.updatedAt = nowIso;

    appendOrderHistory(order, {
      actor,
      channel,
      event: 'payment_link_assigned',
      fromState: prevState,
      toState: order.paymentState,
      note: `Назначена ссылка ${check.host} (v${order.paymentLinkSnapshot.version})`,
    });
    updatedOrder = order;
    return store;
  });

  if (errMsg) return { ok: false, status: 409, error: errMsg };

  if (duplicateLink) return { ok: true, order: updatedOrder, deduplicated: true };

  // Notify buyer by email that link is ready/updated
  if (emailSenderAdapter && updatedOrder) {
    const storeNow = readStore();
    const resolvedOrigin = resolveSiteUrl(siteUrl);
    emailSenderAdapter(storeNow, {
      to: updatedOrder.email,
      recipientName: updatedOrder.artistName,
      ...makeOrderMail(updatedOrder, 'link_assigned', { historyUrl: resolvedOrigin + '/my-orders' }),
      kind: 'link_assigned',
      orderId: updatedOrder.id,
    }).catch(() => console.warn('[MIRAY ORDER EMAIL] link_assigned failed', updatedOrder.orderCode));
  }

  return { ok: true, order: updatedOrder };
}

/**
 * Revokes payment link on unpaid orders (or a specific order) without touching paid history.
 */
export async function revokePaymentLink({
  orderId = null,
  methodId = null,
  reason = '',
  actor = 'owner',
  channel = 'owner_admin',
}) {
  let affected = 0;
  await mutateStore((store) => {
    const nowIso = new Date().toISOString();
    for (const order of store.orders || []) {
      if (orderId && order.id !== orderId) continue;
      if (methodId && order.paymentMethod !== methodId) continue;
      if (['paid', 'cancelled', 'rejected'].includes(order.paymentState)) continue;
      if (!order.paymentLinkSnapshot?.url || order.paymentLinkSnapshot.revoked) continue;

      const prevState = order.paymentState;
      order.paymentLinkSnapshot.revoked = true;
      order.paymentLinkSnapshot.revokedAt = nowIso;
      order.paymentLinkSnapshot.revokedReason = clampText(reason, 200);
      if (order.paymentState === 'awaiting_payment') {
        order.paymentState = 'awaiting_link';
      }
      order.version = (Number(order.version) || 1) + 1;
      order.updatedAt = nowIso;
      appendOrderHistory(order, {
        actor,
        channel,
        event: 'payment_link_revoked',
        fromState: prevState,
        toState: order.paymentState,
        note: reason || 'Прежняя ссылка отозвана владельцем',
      });
      affected++;
    }
    return store;
  });
  return { ok: true, affected };
}

/**
 * Owner state transitions: hold, resume_from_hold, request_info, reject, cancel.
 */
export async function transitionOrderByOwner({
  orderId,
  action, // 'hold' | 'resume' | 'request_info' | 'reject' | 'cancel' | 'release_reserve'
  expectedVersion = null,
  reason = '',
  actor = 'owner',
  channel = 'owner_admin',
}) {
  let updatedOrder = null;
  let errorResult = null;

  await mutateStore((store) => {
    const order = store.orders.find((o) => o.id === orderId);
    if (!order) {
      errorResult = { status: 404, error: 'Заказ не найден.' };
      return store;
    }
    if (expectedVersion !== null && expectedVersion !== undefined && Number(order.version) !== Number(expectedVersion)) {
      errorResult = {
        status: 409,
        code: 'VERSION_MISMATCH',
        error: 'Заказ уже был обновлён. Посмотрите актуальную сводку перед действием.',
        order,
      };
      return store;
    }

    const nowIso = new Date().toISOString();
    const prevState = order.paymentState;

    if (action === 'release_reserve') {
      let released = 0;
      for (const r of store.exclusiveReserves || []) {
        if (r.orderId === order.id && (r.status === 'active' || r.status === 'under_review')) {
          r.status = 'released';
          r.releaseReason = reason || 'owner_manual_release';
          r.updatedAt = nowIso;
          released++;
        }
      }
      order.version = (Number(order.version) || 1) + 1;
      order.updatedAt = nowIso;
      appendOrderHistory(order, {
        actor,
        channel,
        event: 'exclusive_reserve_released',
        fromState: prevState,
        toState: prevState,
        note: `Снято резервов: ${released}. ${reason}`.trim(),
      });
      updatedOrder = order;
      return store;
    }

    if (action === 'hold') {
      if (order.paymentState !== 'under_review') {
        errorResult = { status: 409, error: 'Поставить на холд можно только заказ в статусе «На проверке».' };
        return store;
      }
      order.paymentState = 'on_hold';
      order.holdReason = clampText(reason, 300) || 'Ожидает уточнения в обменнике';
    } else if (action === 'resume') {
      if (order.paymentState !== 'on_hold') {
        errorResult = { status: 409, error: 'Возобновить проверку можно только из статуса «Холд».' };
        return store;
      }
      order.paymentState = 'under_review';
      order.holdReason = '';
    } else if (action === 'request_info') {
      if (!['under_review', 'on_hold'].includes(order.paymentState)) {
        errorResult = { status: 409, error: 'Запросить уточнение можно только для заказа на проверке или на холде.' };
        return store;
      }
      order.paymentState = 'needs_info';
      order.infoRequestMessage =
        clampText(reason, 500) || 'Пожалуйста, уточните данные перевода или загрузите более чёткий чек.';
    } else if (action === 'reject') {
      if (['paid', 'cancelled'].includes(order.paymentState)) {
        errorResult = { status: 409, error: 'Нельзя отклонить уже оплаченный или отменённый заказ.' };
        return store;
      }
      order.paymentState = 'rejected';
      order.status = 'failed';
      order.rejectReason = clampText(reason, 400) || 'Оплата не подтверждена.';
      // Release ONLY this order's own reserves & promo usage
      for (const r of store.exclusiveReserves || []) {
        if (r.orderId === order.id && (r.status === 'active' || r.status === 'under_review')) {
          r.status = 'released';
          r.releaseReason = 'order_rejected';
          r.updatedAt = nowIso;
        }
      }
      if (order.promoCode) {
        const p = (store.promoCodes || []).find(
          (x) => String(x.code || '').toUpperCase() === String(order.promoCode).toUpperCase()
        );
        if (p && Number(p.usedCount) > 0) p.usedCount = Number(p.usedCount) - 1;
        const pd = (store.personalDiscounts || []).find(
          (x) => String(x.code || '').toUpperCase() === String(order.promoCode).toUpperCase()
        );
        if (pd && Number(pd.usedCount) > 0) {
          pd.usedCount = Number(pd.usedCount) - 1;
          pd.usages = (pd.usages || []).filter((u) => u.orderId !== order.id);
        }
      }
    } else if (action === 'cancel') {
      if (!['awaiting_link', 'awaiting_payment', 'needs_info'].includes(order.paymentState)) {
        errorResult = {
          status: 409,
          error: 'Отменить можно только неоплаченный заказ до подтверждения.',
        };
        return store;
      }
      order.paymentState = 'cancelled';
      order.status = 'cancelled';
      for (const r of store.exclusiveReserves || []) {
        if (r.orderId === order.id && r.status === 'active') {
          r.status = 'released';
          r.releaseReason = 'order_cancelled';
          r.updatedAt = nowIso;
        }
      }
      if (order.promoCode) {
        const p = (store.promoCodes || []).find(
          (x) => String(x.code || '').toUpperCase() === String(order.promoCode).toUpperCase()
        );
        if (p && Number(p.usedCount) > 0) p.usedCount = Number(p.usedCount) - 1;
        const pd = (store.personalDiscounts || []).find(
          (x) => String(x.code || '').toUpperCase() === String(order.promoCode).toUpperCase()
        );
        if (pd && Number(pd.usedCount) > 0) {
          pd.usedCount = Number(pd.usedCount) - 1;
          pd.usages = (pd.usages || []).filter((u) => u.orderId !== order.id);
        }
      }
    } else {
      errorResult = { status: 400, error: `Неизвестное действие: ${action}` };
      return store;
    }

    order.version = (Number(order.version) || 1) + 1;
    order.updatedAt = nowIso;
    appendOrderHistory(order, {
      actor,
      channel,
      event: `owner_${action}`,
      fromState: prevState,
      toState: order.paymentState,
      note: reason || '',
    });
    updatedOrder = order;
    return store;
  });

  if (errorResult) return { ok: false, ...errorResult };

  // Notify buyer on request_info or reject
  if (emailSenderAdapter && updatedOrder && (action === 'request_info' || action === 'reject')) {
    const storeNow = readStore();
    emailSenderAdapter(storeNow, {
      to: updatedOrder.email,
      recipientName: updatedOrder.artistName,
      ...makeOrderMail(updatedOrder, action, { historyUrl: resolveSiteUrl('') + '/my-orders' }),
      kind: `order_${action}`,
      orderId: updatedOrder.id,
    }).catch(() => {});
  }

  return { ok: true, order: updatedOrder };
}

/**
 * SINGLE ATOMIC SERVER OPERATION FOR OWNER PAYMENT CONFIRMATION
 * Used by BOTH Telegram Bot (channel='owner_telegram') AND Admin Panel (channel='owner_admin').
 *
 * Guarantees:
 * - Only verified owner can call it (auth checked at route/bot boundary)
 * - Optimistic version check prevents stale buttons/forms from confirming changed orders
 * - Exact gross amount & currency verification (mismatches open conflict without delivery)
 * - Strict DB uniqueness of (source, verifiedPaymentId) — same payment can NEVER confirm two orders
 * - Re-checks Exclusive availability under mutex — late payment conflict stops delivery & preserves prior rights
 * - Atomically records sale, verifiedPayment, Exclusive lock, and EXACTLY ONE durable deliveryJob
 */
export async function confirmOrderPaymentByOwner({
  orderId,
  expectedVersion = null,
  expectedReceiptVersion = null,
  channel = 'owner_admin', // 'owner_admin' | 'owner_telegram'
  actorId = 'owner',
  source = '',
  verificationMode = '', // 'manual_exchange_payout' | 'external_payment_id'
  ownerConfirmedPayout = false,
  verifiedPaymentId = '',
  grossCents = null,
  currency = null,
  ownerNotes = '',
  corrections = null, // { payerEmail?, paidAt?, payerName? }
  autoRunDelivery = true,
  confirmWithoutDelivery = false,
  allowDuplicateReceiptOverride = false,
  siteUrl = '',
  validateExclusiveKit = false,
}) {
  if (!['owner_admin', 'owner_telegram'].includes(channel)) {
    return { ok: false, status: 403, error: 'Недопустимый канал подтверждения.' };
  }

  const preSnap = readStore();
  const preOrder = (preSnap.orders || []).find((o) => o.id === orderId);
  const normSource = normalizePaymentSource(source || preOrder?.paymentMethod || '');
  const resolvedMode =
    verificationMode === 'manual_exchange_payout'
      ? 'manual_exchange_payout'
      : 'external_payment_id';
  const normPaymentId = resolvedMode === 'manual_exchange_payout' ? '' : normalizePaymentId(verifiedPaymentId);

  if (!normSource || normSource === 'unknown') {
    return { ok: false, status: 400, error: 'Укажите проверенный источник оплаты (stripe или paypal).' };
  }

  if (resolvedMode === 'manual_exchange_payout') {
    if (ownerConfirmedPayout !== true) {
      return {
        ok: false,
        status: 400,
        code: 'OWNER_PAYOUT_CONFIRMATION_REQUIRED',
        error: 'Требуется явное подтверждение владельца о получении выплаты именно по этому чеку.',
      };
    }
  } else {
    if (!normPaymentId || normPaymentId.length < 3) {
      return {
        ok: false,
        status: 400,
        error: 'Укажите проверенный ID транзакции или уникальный номер индивидуальной операции обменника.',
      };
    }
    if (isInternalOrderCodeRef(normPaymentId, preOrder?.orderCode || '')) {
      return {
        ok: false,
        status: 400,
        code: 'INTERNAL_ORDER_CODE_NOT_ALLOWED',
        error: 'Внутренний номер заказа MIRAY нельзя указывать вместо внешнего ID платежа. Если внешнего ID нет — используйте ручную сверку после выплаты («Выплату получил»).',
      };
    }
  }

  // Optional strict Exclusive kit readiness gate (verifies MP3/WAV/Stems + Original MIDI before confirming)
  if (
    preOrder &&
    preOrder.paymentState !== 'paid' &&
    !confirmWithoutDelivery &&
    (validateExclusiveKit || preOrder.requireExclusiveMidiCheck)
  ) {
    for (const item of preOrder.items || []) {
      if (item.licenseKey === 'exclusive') {
        const beat = (preSnap.beats || []).find((b) => b.id === item.beatId);
        const kit = await inspectExclusiveKitReadiness(beat, { fresh: true });
        if (!kit.ready) {
          return {
            ok: false,
            status: 409,
            code: 'EXCLUSIVE_KIT_INCOMPLETE',
            missingFiles: kit.missingFiles,
            ownerWarning: kit.ownerWarning,
            error: `Нельзя подтвердить Exclusive по "${item.beatTitle}": не хватает файлов из договора (${kit.missingFiles.join(', ')}).`,
          };
        }
      }
    }
  }

  let result = null;
  let deliveryJobId = null;

  await mutateStore((store) => {
    cleanupExpiredExclusiveReserves(store);

    const order = store.orders.find((o) => o.id === orderId);
    if (!order) {
      result = { ok: false, status: 404, error: 'Заказ не найден.' };
      return store;
    }

    const currentReceiptVersion = computeOrderReceiptVersion(order);

    // Idempotent replay for the exact same confirmed payment / manual payout decision
    if (order.paymentState === 'paid') {
      const sameExternal =
        resolvedMode === 'external_payment_id' &&
        order.verification &&
        order.verification.verificationMode !== 'manual_exchange_payout' &&
        normalizePaymentSource(order.verification.source) === normSource &&
        normalizePaymentId(order.verification.verifiedPaymentId) === normPaymentId;
      const sameManual =
        resolvedMode === 'manual_exchange_payout' &&
        order.verification &&
        order.verification.verificationMode === 'manual_exchange_payout' &&
        order.verification.receiptVersion === currentReceiptVersion;

      if (sameExternal || sameManual) {
        const existingJob = (store.deliveryJobs || []).find((j) => j.orderId === order.id);
        result = {
          ok: true,
          deduplicated: true,
          order,
          deliveryJob: existingJob || null,
        };
        return store;
      }
      result = {
        ok: false,
        status: 409,
        code: 'ALREADY_PAID',
        error: `Заказ ${order.orderCode} уже подтверждён (${order.verification?.verifiedPaymentId || order.verification?.decisionId || 'n/a'}).`,
        order,
      };
      return store;
    }

    if (
      expectedVersion !== null &&
      expectedVersion !== undefined &&
      Number(order.version) !== Number(expectedVersion)
    ) {
      result = {
        ok: false,
        status: 409,
        code: 'VERSION_MISMATCH',
        error: 'Данные заказа изменились после открытия сводки. Проверьте свежие данные и повторите.',
        order,
      };
      return store;
    }

    if (
      expectedReceiptVersion !== null &&
      expectedReceiptVersion !== undefined &&
      String(expectedReceiptVersion) !== String(currentReceiptVersion)
    ) {
      result = {
        ok: false,
        status: 409,
        code: 'RECEIPT_CHANGED',
        error: 'Чек или данные перевода изменились после открытия сводки. Проверьте свежий чек и подтвердите заново.',
        order,
      };
      return store;
    }

    // In manual_exchange_payout mode, block suspicious duplicate receipt hashes unless owner explicitly resolved conflict
    if (resolvedMode === 'manual_exchange_payout' && !allowDuplicateReceiptOverride) {
      const hasDupReceipt = (order.payerSubmission?.receipts || []).some((r) => r.duplicateWarning);
      if (hasDupReceipt) {
        result = {
          ok: false,
          status: 409,
          code: 'DUPLICATE_RECEIPT_CONFLICT',
          error: 'Обнаружен повторный чек, уже встречавшийся в другом заказе. Уточните у обменника, к какому платежу относится выплата — один перевод нельзя засчитать дважды.',
          order,
        };
        return store;
      }
    }

    if (resolvedMode === 'external_payment_id') {
      // Reject batch payout reference used instead of individual payment ID
      const matchesPayoutBatch = (store.payoutBatches || []).some(
        (b) => normalizePaymentId(b.payoutRef) === normPaymentId
      );
      if (matchesPayoutBatch) {
        result = {
          ok: false,
          status: 409,
          code: 'PAYOUT_REF_NOT_ALLOWED',
          error: 'Номер общего вывода средств не подходит для подтверждения отдельного заказа — нужен ID индивидуального платежа.',
        };
        return store;
      }

      // Strict uniqueness check on (source, verifiedPaymentId)
      const duplicatePayment = (store.verifiedPayments || []).find(
        (p) =>
          normalizePaymentSource(p.source) === normSource &&
          normalizePaymentId(p.paymentId) === normPaymentId &&
          p.orderId !== order.id
      );
      if (duplicatePayment) {
        result = {
          ok: false,
          status: 409,
          code: 'DUPLICATE_PAYMENT_ID',
          error: `Платёж ${normSource}:${normPaymentId} уже зачтён за заказом ${duplicatePayment.orderCode || duplicatePayment.orderId}. Один платёж нельзя зачесть дважды.`,
        };
        return store;
      }
    }

    const effectiveGrossCents =
      grossCents !== null && grossCents !== undefined && Number.isFinite(Number(grossCents))
        ? Math.round(Number(grossCents))
        : order.totalCents;
    const effectiveCurrency = String(currency || order.currency || 'USD').toUpperCase();
    const nowIso = new Date().toISOString();

    // Handle incompatible order state (e.g., late payment for cancelled/rejected order)
    if (['cancelled', 'rejected'].includes(order.paymentState)) {
      const prevState = order.paymentState;
      order.paymentState = 'conflict';
      order.conflictDetails = {
        type: 'late_payment_for_closed_order',
        source: normSource,
        verifiedPaymentId: normPaymentId,
        grossCents: effectiveGrossCents,
        currency: effectiveCurrency,
        recordedAt: nowIso,
        note: ownerNotes || 'Поступил платёж по ранее отменённому/отклонённому заказу. Выдача остановлена.',
      };
      order.version = (Number(order.version) || 1) + 1;
      order.updatedAt = nowIso;
      appendOrderHistory(order, {
        actor: actorId,
        channel,
        event: 'payment_conflict_recorded',
        fromState: prevState,
        toState: 'conflict',
        note: order.conflictDetails.note,
      });
      result = {
        ok: false,
        status: 409,
        code: 'ORDER_CLOSED_CONFLICT',
        error: 'Заказ был отменён или отклонён. Сведения о поступлении сохранены для разбора, выдача НЕ запущена.',
        order,
      };
      return store;
    }

    if (order.paymentState === 'on_hold') {
      result = {
        ok: false,
        status: 409,
        code: 'ORDER_ON_HOLD',
        error: 'Заказ находится на холде. Сначала возобновите проверку.',
        order,
      };
      return store;
    }

    if (!['under_review', 'awaiting_payment', 'needs_info'].includes(order.paymentState)) {
      result = {
        ok: false,
        status: 409,
        code: 'INVALID_STATE',
        error: `Нельзя подтвердить оплату в статусе "${order.paymentState}".`,
        order,
      };
      return store;
    }

    // Check exact gross amount & currency match
    if (effectiveGrossCents !== order.totalCents || effectiveCurrency !== order.currency) {
      const prevState = order.paymentState;
      order.paymentState = 'conflict';
      order.conflictDetails = {
        type: 'amount_or_currency_mismatch',
        source: normSource,
        verifiedPaymentId: normPaymentId,
        expectedCents: order.totalCents,
        expectedCurrency: order.currency,
        receivedCents: effectiveGrossCents,
        receivedCurrency: effectiveCurrency,
        recordedAt: nowIso,
        note: `Расхождение суммы/валюты: ожидалось ${formatMoneyCents(order.totalCents, order.currency)}, фактически ${formatMoneyCents(effectiveGrossCents, effectiveCurrency)}.`,
      };
      order.version = (Number(order.version) || 1) + 1;
      order.updatedAt = nowIso;
      appendOrderHistory(order, {
        actor: actorId,
        channel,
        event: 'payment_amount_mismatch',
        fromState: prevState,
        toState: 'conflict',
        note: order.conflictDetails.note,
      });
      result = {
        ok: false,
        status: 409,
        code: 'AMOUNT_MISMATCH',
        error: `${order.conflictDetails.note} Заказ переведён в разбор без выдачи.`,
        order,
      };
      return store;
    }

    // Re-check Exclusive rights under mutex
    for (const item of order.items || []) {
      const beat = store.beats.find((b) => b.id === item.beatId);
      if (!beat || beat.status === 'sold') {
        const prevState = order.paymentState;
        order.paymentState = 'conflict';
        order.conflictDetails = {
          type: 'exclusive_already_sold',
          beatId: item.beatId,
          beatTitle: item.beatTitle,
          source: normSource,
          verifiedPaymentId: normPaymentId,
          grossCents: effectiveGrossCents,
          currency: effectiveCurrency,
          recordedAt: nowIso,
          note: `Конфликт прав: бит "${item.beatTitle}" уже продан на Exclusive другому покупателю. Автовыдача остановлена.`,
        };
        order.version = (Number(order.version) || 1) + 1;
        order.updatedAt = nowIso;
        appendOrderHistory(order, {
          actor: actorId,
          channel,
          event: 'exclusive_rights_conflict',
          fromState: prevState,
          toState: 'conflict',
          note: order.conflictDetails.note,
        });
        result = {
          ok: false,
          status: 409,
          code: 'EXCLUSIVE_CONFLICT',
          error: order.conflictDetails.note,
          order,
        };
        return store;
      }

      if (item.licenseKey === 'exclusive') {
        // Also ensure no OTHER order holds an active/under_review Exclusive reserve for this beat
        const foreignReserve = (store.exclusiveReserves || []).find(
          (r) =>
            r.beatId === item.beatId &&
            r.orderId !== order.id &&
            (r.status === 'active' || r.status === 'under_review' || r.status === 'converted')
        );
        if (foreignReserve) {
          const prevState = order.paymentState;
          order.paymentState = 'conflict';
          order.conflictDetails = {
            type: 'exclusive_foreign_reserve',
            beatId: item.beatId,
            beatTitle: item.beatTitle,
            source: normSource,
            verifiedPaymentId: normPaymentId,
            grossCents: effectiveGrossCents,
            currency: effectiveCurrency,
            recordedAt: nowIso,
            note: `Конфликт резерва Exclusive по биту "${item.beatTitle}" (удержан заказом ${foreignReserve.orderCode || foreignReserve.orderId}).`,
          };
          order.version = (Number(order.version) || 1) + 1;
          order.updatedAt = nowIso;
          appendOrderHistory(order, {
            actor: actorId,
            channel,
            event: 'exclusive_reserve_conflict',
            fromState: prevState,
            toState: 'conflict',
            note: order.conflictDetails.note,
          });
          result = {
            ok: false,
            status: 409,
            code: 'EXCLUSIVE_RESERVE_CONFLICT',
            error: order.conflictDetails.note,
            order,
          };
          return store;
        }
      }
    }

    // Apply owner corrections to buyer metadata with audit log (delivery email order.email is NEVER overwritten silently)
    const correctedFields = {};
    if (corrections && typeof corrections === 'object') {
      if (!order.payerSubmission) order.payerSubmission = { receipts: [] };
      for (const k of ['payerEmail', 'paidAt', 'timezone', 'payerName', 'claimedTxId']) {
        if (corrections[k] !== undefined && String(corrections[k]).trim() !== '') {
          correctedFields[k] = {
            from: order.payerSubmission[k] || '',
            to: clampText(corrections[k], 160),
          };
          order.payerSubmission[k] = clampText(corrections[k], 160);
        }
      }
    }

    // COMMIT ATOMICALLY:
    const decisionId = crypto.randomUUID();
    // 1. Register unique verified payment ONLY when a real external payment ID is supplied
    if (resolvedMode === 'external_payment_id' && normPaymentId) {
      store.verifiedPayments.push({
        id: decisionId,
        source: normSource,
        paymentId: normPaymentId,
        orderId: order.id,
        orderCode: order.orderCode,
        grossCents: effectiveGrossCents,
        currency: effectiveCurrency,
        confirmedAt: nowIso,
        confirmedBy: String(actorId),
        channel,
        note: clampText(ownerNotes, 400),
      });
    }

    // 2. Mark order paid
    const prevState = order.paymentState;
    order.paymentState = 'paid';
    order.status = 'paid';
    order.waitingPayout = false;
    order.paidAt = nowIso;
    order.deliveryState = confirmWithoutDelivery ? 'failed' : 'preparing';
    order.version = (Number(order.version) || 1) + 1;
    order.updatedAt = nowIso;
    order.verification = {
      decisionId,
      verificationMode: resolvedMode,
      confirmedBy: String(actorId),
      channel,
      source: normSource,
      verifiedPaymentId: resolvedMode === 'manual_exchange_payout' ? null : normPaymentId,
      receiptVersion: currentReceiptVersion,
      ownerConfirmedPayout: resolvedMode === 'manual_exchange_payout' ? true : Boolean(ownerConfirmedPayout),
      providerVerified: false,
      grossCents: effectiveGrossCents,
      currency: effectiveCurrency,
      netPayoutCents: null,
      netPayoutCurrency: null,
      confirmedAt: nowIso,
      ownerNotes: clampText(ownerNotes, 400),
      correctedFields: Object.keys(correctedFields).length > 0 ? correctedFields : undefined,
    };

    // 3. Retire Exclusive beats permanently (prior non-exclusive buyers keep their access!)
    for (const item of order.items || []) {
      if (item.licenseKey === 'exclusive') {
        const beat = store.beats.find((b) => b.id === item.beatId);
        if (beat) {
          beat.status = 'sold';
          beat.exclusiveSoldAt = nowIso;
          beat.exclusiveOrderId = order.id;
        }
        let convertedOwn = false;
        for (const r of store.exclusiveReserves || []) {
          if (r.beatId === item.beatId && r.orderId === order.id) {
            r.status = 'converted';
            r.updatedAt = nowIso;
            convertedOwn = true;
          } else if (r.beatId === item.beatId && (r.status === 'active' || r.status === 'under_review')) {
            r.status = 'released';
            r.releaseReason = 'sold_to_other_order';
            r.updatedAt = nowIso;
          }
        }
        if (!convertedOwn) {
          store.exclusiveReserves.push({
            id: crypto.randomUUID(),
            beatId: item.beatId,
            orderId: order.id,
            orderCode: order.orderCode,
            holderEmail: order.email,
            version: 1,
            status: 'converted',
            expiresAt: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
      }
    }

    // 4. Create EXACTLY ONE durable delivery job in the same transaction
    let job = (store.deliveryJobs || []).find((j) => j.orderId === order.id);
    if (!job) {
      job = {
        id: crypto.randomUUID(),
        orderId: order.id,
        orderCode: order.orderCode,
        status: 'queued',
        lockOwner: null,
        lockExpiresAt: null,
        attempts: 0,
        maxAttempts: 5,
        items: (order.items || []).map((it) => ({
          lineId: it.lineId,
          beatId: it.beatId,
          beatTitle: it.beatTitle,
          licenseKey: it.licenseKey,
          expectedFiles: it.expectedFiles || expectedFilesForLicenseKey(it.licenseKey),
          readyFiles: [],
          missingFiles: [],
          pdfArtifactKey: null,
          pdfReady: false,
          pdfCount: 0,
          error: null,
        })),
        emailStatus: 'pending', // 'pending' | 'sent' | 'uncertain' | 'failed'
        emailProviderId: null,
        emailAttempts: 0,
        emailResends: [],
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        completedAt: null,
      };
      store.deliveryJobs.push(job);
    }
    deliveryJobId = job.id;

    // 5. Record revenue metric & history
    recordDailyMetric(store, { orderRevenue: effectiveGrossCents / 100 });
    const verSummary =
      resolvedMode === 'manual_exchange_payout'
        ? `manual_exchange_payout (decision:${decisionId.slice(0, 8)}, владелец подтвердил выплату обменника)`
        : `${normSource}:${normPaymentId}`;
    appendOrderHistory(order, {
      actor: actorId,
      channel,
      event: 'payment_confirmed_by_owner',
      fromState: prevState,
      toState: 'paid',
      note: `Подтверждено ${formatMoneyCents(effectiveGrossCents, effectiveCurrency)} (${verSummary})${confirmWithoutDelivery ? ' [без автовыдачи — неполный комплект]' : ''}`,
    });

    result = {
      ok: true,
      deduplicated: false,
      order,
      deliveryJob: job,
    };
    return store;
  });

  if (!result || !result.ok) {
    return result || { ok: false, status: 500, error: 'Не удалось подтвердить заказ.' };
  }

  // Trigger durable delivery worker AFTER atomic DB commit (when confirmWithoutDelivery=true, still runs file check to record missing files & keep downloads locked without sending email)
  if ((autoRunDelivery || confirmWithoutDelivery) && deliveryJobId && !result.deduplicated) {
    const deliveryRes = await processDeliveryJob(deliveryJobId, {
      siteUrl,
      skipEmailIfReady: confirmWithoutDelivery,
    });
    const freshStore = readStore();
    const freshOrder = freshStore.orders.find((o) => o.id === orderId) || result.order;
    const freshJob = freshStore.deliveryJobs.find((j) => j.id === deliveryJobId) || result.deliveryJob;
    if (
      telegramNotifierAdapter &&
      freshOrder &&
      (freshOrder.manualFulfillmentState === 'pending' || freshOrder.manualFulfillmentState === 'partial')
    ) {
      await telegramNotifierAdapter('manual_files_required', freshOrder, { siteUrl }).catch(() => {});
    }
    return {
      ...result,
      order: freshOrder,
      deliveryJob: freshJob,
      deliveryResult: deliveryRes,
    };
  }

  if (
    telegramNotifierAdapter &&
    !result.deduplicated &&
    result.order &&
    (result.order.manualFulfillmentState === 'pending' || result.order.manualFulfillmentState === 'partial')
  ) {
    await telegramNotifierAdapter('manual_files_required', result.order, { siteUrl }).catch(() => {});
  }

  return result;
}

export function recomputeOrderManualFulfillmentState(order) {
  if (!order || !Array.isArray(order.items)) return 'not_required';
  let totalReq = 0;
  let totalSent = 0;
  for (const item of order.items) {
    const mf = item.manualFulfillment;
    if (!mf || !mf.required || !mf.formats) continue;
    const fmtKeys = Object.keys(mf.formats).filter((k) => mf.formats[k]?.required !== false);
    if (fmtKeys.length === 0) {
      mf.status = 'not_required';
      continue;
    }
    let itemSent = 0;
    for (const k of fmtKeys) {
      totalReq += 1;
      if (mf.formats[k]?.status === 'sent') {
        itemSent += 1;
        totalSent += 1;
      }
    }
    mf.status = itemSent === 0 ? 'pending' : itemSent === fmtKeys.length ? 'sent' : 'partial';
  }
  if (totalReq === 0) return 'not_required';
  if (totalSent === 0) return 'pending';
  if (totalSent >= totalReq) return 'sent';
  return 'partial';
}

export function listOrdersPendingManualFulfillment(store) {
  return (store?.orders || [])
    .filter(
      (o) =>
        o &&
        !o.isTestOrder &&
        o.paymentState === 'paid' &&
        (o.manualFulfillmentState === 'pending' || o.manualFulfillmentState === 'partial')
    )
    .sort((a, b) => new Date(a.paidAt || a.createdAt).getTime() - new Date(b.paidAt || b.createdAt).getTime());
}

/**
 * Records that the producer manually sent WAV and/or Stems ZIP to the buyer.
 * ONLY records the fulfillment fact — never sends files, never re-confirms payment, never re-runs auto delivery!
 */
export async function markOrderManualFulfillmentSent({
  orderId,
  expectedVersion = null,
  target = 'all', // 'all' | 'item' | 'format'
  lineId = null,
  format = null,
  actor = 'owner',
  channel = 'owner_telegram',
  note = '',
}) {
  let updatedOrder = null;
  let errRes = null;
  let deduplicated = false;
  let changedLabels = [];

  await mutateStore((store) => {
    const order = store.orders.find((o) => o.id === orderId);
    if (!order) {
      errRes = { status: 404, error: 'Заказ не найден.' };
      return store;
    }
    if (expectedVersion !== null && expectedVersion !== undefined && Number(order.version) !== Number(expectedVersion)) {
      errRes = { status: 409, code: 'VERSION_MISMATCH', error: 'Заказ уже изменился — обновите карточку.', order };
      return store;
    }
    if (order.paymentState !== 'paid' || order.isTestOrder) {
      errRes = { status: 409, error: 'Отметить отправку файлов можно только по оплаченному заказу.', order };
      return store;
    }
    if (!order.manualFulfillmentState || order.manualFulfillmentState === 'not_required') {
      errRes = { status: 409, error: 'Для этого заказа ручная отправка файлов не требуется.', order };
      return store;
    }

    const nowIso = new Date().toISOString();
    const cleanActor = clampText(actor, 64) || 'owner';
    const cleanChannel = clampText(channel, 32) || 'owner_telegram';
    const cleanNote = clampText(note, 240);
    const prevManualState = order.manualFulfillmentState;

    for (const item of order.items || []) {
      const mf = item.manualFulfillment;
      if (!mf || !mf.required || !mf.formats) continue;
      if ((target === 'item' || target === 'format') && lineId && item.lineId !== lineId) continue;

      for (const fmt of Object.keys(mf.formats)) {
        if (target === 'format' && format && fmt !== format) continue;
        const slot = mf.formats[fmt];
        if (!slot || slot.required === false || slot.status === 'sent') continue;
        slot.status = 'sent';
        slot.sentAt = nowIso;
        slot.sentBy = cleanActor;
        slot.channel = cleanChannel;
        if (cleanNote) slot.note = cleanNote;
        changedLabels.push(`${item.beatTitle} (${fmt === 'wav' ? 'WAV' : fmt === 'stems' ? 'ZIP' : fmt.toUpperCase()})`);
      }
    }

    if (changedLabels.length === 0) {
      deduplicated = true;
      updatedOrder = JSON.parse(JSON.stringify(order));
      return store;
    }

    const nextManualState = recomputeOrderManualFulfillmentState(order);
    order.manualFulfillmentState = nextManualState;
    order.version = (Number(order.version) || 1) + 1;
    order.updatedAt = nowIso;

    // Only mark the whole order 'delivered' when BOTH auto delivery AND manual fulfillment are done!
    const job = (store.deliveryJobs || []).find((j) => j.orderId === order.id);
    const autoDone = Boolean(
      job?.status === 'delivered' ||
        job?.status === 'ready' ||
        order.deliveryState === 'ready' ||
        order.deliveryState === 'delivered'
    );
    if (nextManualState === 'sent' && autoDone) {
      order.deliveryState = 'delivered';
      order.status = 'delivered';
      order.deliveredAt = order.deliveredAt || nowIso;
    }

    appendOrderHistory(order, {
      actor: cleanActor,
      channel: cleanChannel,
      event: 'manual_files_marked_sent',
      fromState: prevManualState,
      toState: nextManualState,
      note: `Отмечена ручная отправка: ${changedLabels.join(', ')}${cleanNote ? ` · ${cleanNote}` : ''}`,
    });

    updatedOrder = JSON.parse(JSON.stringify(order));
    return store;
  });

  if (errRes) return { ok: false, ...errRes };
  return { ok: true, deduplicated, changedLabels, order: updatedOrder };
}

/**
 * Optional owner status flag ("Жду выплату"): keeps order in under_review with files locked.
 */
export async function markOrderWaitingPayout({
  orderId,
  expectedVersion = null,
  actor = 'owner',
  channel = 'owner_telegram',
}) {
  let updatedOrder = null;
  let errRes = null;

  await mutateStore((store) => {
    const order = store.orders.find((o) => o.id === orderId);
    if (!order) {
      errRes = { status: 404, error: 'Заказ не найден.' };
      return store;
    }
    if (expectedVersion !== null && expectedVersion !== undefined && Number(order.version) !== Number(expectedVersion)) {
      errRes = { status: 409, code: 'VERSION_MISMATCH', error: 'Заказ уже изменился.', order };
      return store;
    }
    if (order.paymentState !== 'under_review') {
      errRes = { status: 409, error: 'Отметить «Жду выплату» можно только для заказа на проверке.', order };
      return store;
    }
    const nowIso = new Date().toISOString();
    order.waitingPayout = true;
    order.waitingPayoutAt = nowIso;
    order.updatedAt = nowIso;
    appendOrderHistory(order, {
      actor,
      channel,
      event: 'owner_waiting_payout',
      fromState: 'under_review',
      toState: 'under_review',
      note: 'Владелец передал чек в обменник и ожидает выплату (файлы остаются закрытыми)',
    });
    updatedOrder = order;
    return store;
  });

  if (errRes) return { ok: false, ...errRes };
  return { ok: true, order: updatedOrder };
}

/**
 * Optional financial accounting ("Указать выплату"): records net payout received after exchanger deductions
 * separately from order gross amount (never overwrites totalCents or treats net < gross as underpayment).
 */
export async function recordOrderNetPayout({
  orderId,
  netPayoutCents,
  netPayoutCurrency = 'USD',
  note = '',
  actor = 'owner',
  channel = 'owner_admin',
}) {
  const cleanNet = Math.round(Number(netPayoutCents));
  if (!Number.isInteger(cleanNet) || cleanNet <= 0) {
    return { ok: false, status: 400, error: 'Укажите фактически полученную сумму выплаты больше 0.' };
  }
  const cleanCur = String(netPayoutCurrency || 'USD').trim().toUpperCase().slice(0, 6) || 'USD';

  let updatedOrder = null;
  let errRes = null;

  await mutateStore((store) => {
    const order = store.orders.find((o) => o.id === orderId);
    if (!order) {
      errRes = { status: 404, error: 'Заказ не найден.' };
      return store;
    }
    if (order.paymentState !== 'paid' || order.isTestOrder) {
      errRes = { status: 409, error: 'Указать фактическую выплату можно только для подтверждённого боевого заказа.' };
      return store;
    }
    const nowIso = new Date().toISOString();
    if (!order.verification) {
      order.verification = { grossCents: order.totalCents, currency: order.currency || 'USD' };
    }
    order.verification.netPayoutCents = cleanNet;
    order.verification.netPayoutCurrency = cleanCur;
    order.verification.netPayoutRecordedAt = nowIso;
    order.verification.netPayoutNote = clampText(note, 300);
    order.updatedAt = nowIso;

    appendOrderHistory(order, {
      actor,
      channel,
      event: 'owner_recorded_net_payout',
      fromState: 'paid',
      toState: 'paid',
      note: `Записана фактическая выплата: ${formatMoneyCents(cleanNet, cleanCur)} (сумма заказа до комиссии: ${formatMoneyCents(order.verification.grossCents || order.totalCents, order.currency)}). ${clampText(note, 160)}`.trim(),
    });
    updatedOrder = order;
    return store;
  });

  if (errRes) return { ok: false, ...errRes };
  return { ok: true, order: updatedOrder };
}

/**
 * Explicit owner remediation for legacy paid orders that recorded an internal store code (e.g. paypal:MR-1045)
 * instead of a real external ID or manual_exchange_payout decision.
 * NEVER creates a second sale or duplicate revenue metric!
 */
export async function remediateLegacyOrderVerification({
  orderId,
  mode, // 'fix_manual_payout' | 'fix_external_id' | 'mark_test_no_payout'
  verifiedPaymentId = '',
  source = '',
  ownerNotes = '',
  actor = 'owner_admin',
  channel = 'owner_admin',
}) {
  if (!['fix_manual_payout', 'fix_external_id', 'mark_test_no_payout'].includes(mode)) {
    return { ok: false, status: 400, error: 'Недопустимый режим исправления сверки.' };
  }

  let updatedOrder = null;
  let errRes = null;

  await mutateStore((store) => {
    const order = store.orders.find((o) => o.id === orderId);
    if (!order) {
      errRes = { status: 404, error: 'Заказ не найден.' };
      return store;
    }
    const nowIso = new Date().toISOString();
    const prevVer = order.verification ? JSON.parse(JSON.stringify(order.verification)) : null;

    if (mode === 'mark_test_no_payout') {
      const prevState = order.paymentState;
      order.isTestOrder = true;
      order.paymentState = 'cancelled';
      order.status = 'cancelled';
      order.deliveryState = 'not_started';
      order.testMarkedAt = nowIso;
      order.testMarkedBy = String(actor);
      order.testNote = clampText(ownerNotes, 300) || 'Тестовый заказ без реального поступления (исключён из выручки, без выдачи)';
      order.version = (Number(order.version) || 1) + 1;
      order.updatedAt = nowIso;

      // Remove synthetic/test record from verifiedPayments
      store.verifiedPayments = (store.verifiedPayments || []).filter((p) => p.orderId !== order.id);

      // Pause/cancel any unfinished delivery job so it can never fire
      const job = (store.deliveryJobs || []).find((j) => j.orderId === order.id);
      if (job && job.status !== 'delivered') {
        job.status = 'cancelled';
        job.lastError = 'Тестовая запись без выплаты — выдача отменена';
        job.updatedAt = nowIso;
      }

      appendOrderHistory(order, {
        actor,
        channel,
        event: 'order_marked_test_no_payout',
        fromState: prevState,
        toState: 'cancelled',
        note: order.testNote,
      });
      updatedOrder = order;
      return store;
    }

    if (order.paymentState !== 'paid') {
      errRes = { status: 409, error: 'Исправление сверки применимо только к заказу в статусе «Оплачен».' };
      return store;
    }

    const normSource = normalizePaymentSource(source || order.verification?.source || order.paymentMethod || 'paypal');

    if (mode === 'fix_external_id') {
      const normId = normalizePaymentId(verifiedPaymentId);
      if (!normId || normId.length < 3 || isInternalOrderCodeRef(normId, order.orderCode)) {
        errRes = {
          status: 400,
          code: 'INTERNAL_ORDER_CODE_NOT_ALLOWED',
          error: 'Укажите реальный внешний ID операции (внутренний номер заказа MIRAY недопустим).',
        };
        return store;
      }
      const dup = (store.verifiedPayments || []).find(
        (p) => normalizePaymentSource(p.source) === normSource && normalizePaymentId(p.paymentId) === normId && p.orderId !== order.id
      );
      if (dup) {
        errRes = { status: 409, code: 'DUPLICATE_PAYMENT_ID', error: `Внешний ID ${normSource}:${normId} уже привязан к заказу ${dup.orderCode}.` };
        return store;
      }
      store.verifiedPayments = (store.verifiedPayments || []).filter((p) => p.orderId !== order.id);
      store.verifiedPayments.push({
        id: crypto.randomUUID(),
        source: normSource,
        paymentId: normId,
        orderId: order.id,
        orderCode: order.orderCode,
        grossCents: order.verification?.grossCents || order.totalCents,
        currency: order.verification?.currency || order.currency || 'USD',
        confirmedAt: order.verification?.confirmedAt || nowIso,
        confirmedBy: String(actor),
        channel,
        note: clampText(ownerNotes, 300) || 'Исправлена сверка владельцем',
      });
      order.verification = {
        ...(order.verification || {}),
        decisionId: order.verification?.decisionId || crypto.randomUUID(),
        verificationMode: 'external_payment_id',
        source: normSource,
        verifiedPaymentId: normId,
        remediatedAt: nowIso,
        remediatedBy: String(actor),
        previousVerification: prevVer,
        ownerNotes: clampText(ownerNotes, 400) || order.verification?.ownerNotes || '',
      };
    } else {
      // fix_manual_payout: remove fake MR-xxxx entry from verifiedPayments and record audited manual_exchange_payout
      store.verifiedPayments = (store.verifiedPayments || []).filter((p) => p.orderId !== order.id);
      order.verification = {
        ...(order.verification || {}),
        decisionId: order.verification?.decisionId || crypto.randomUUID(),
        verificationMode: 'manual_exchange_payout',
        source: normSource,
        verifiedPaymentId: null,
        ownerConfirmedPayout: true,
        providerVerified: false,
        receiptVersion: computeOrderReceiptVersion(order),
        remediatedAt: nowIso,
        remediatedBy: String(actor),
        previousVerification: prevVer,
        ownerNotes: clampText(ownerNotes, 400) || 'Сверка исправлена владельцем: подтверждена реальная выплата обменника',
      };
    }

    order.version = (Number(order.version) || 1) + 1;
    order.updatedAt = nowIso;
    appendOrderHistory(order, {
      actor,
      channel,
      event: 'verification_remediated',
      fromState: 'paid',
      toState: 'paid',
      note: `Исправлена сверка (${mode}): было ${prevVer?.verifiedPaymentId || '—'}, стало ${order.verification.verifiedPaymentId || 'manual_exchange_payout'}. Новая продажа не создавалась.`,
    });
    updatedOrder = order;
    return store;
  });

  if (errRes) return { ok: false, ...errRes };
  return { ok: true, order: updatedOrder };
}

// ==================== DURABLE DIGITAL DELIVERY WORKER ====================

const JOB_LOCK_MS = 60_000;

/**
 * Processes a durable delivery job idempotently and safely across crashes/restarts.
 * - Verifies exact purchased files from immutable order snapshot (or owner-attached master on retry)
 * - Generates & persists EXACTLY ONE personal PDF per item (reusing existing artifact on retry)
 * - Marks files READY independently of email delivery
 * - Sends ONE delivery email to original order.email
 */
export async function processDeliveryJob(jobId, { siteUrl = '', workerId = null, stopAfterPdf = false, skipEmailIfReady = false } = {}) {
  const myWorker = workerId || `worker-${crypto.randomBytes(4).toString('hex')}`;
  let acquiredJob = null;
  let orderSnap = null;
  let storeSnap = null;
  let blockedReason = null;

  // Step 1: Acquire durable lease lock
  await mutateStore((store) => {
    const job = (store.deliveryJobs || []).find((j) => j.id === jobId);
    if (!job) return store;
    const order = store.orders.find((o) => o.id === job.orderId);
    if (!order || order.paymentState !== 'paid' || order.isTestOrder) return store;

    // Pause new delivery retries on legacy orders verified with an internal MIRAY order code (e.g. paypal:MR-1045)
    if (hasSuspiciousStoreCodeVerification(order) && job.status !== 'delivered') {
      blockedReason = {
        ok: false,
        blocked: true,
        status: 409,
        code: 'VERIFICATION_REMEDIATION_REQUIRED',
        error: `Выдача по ${order.orderCode} приостановлена: в сверке указан внутренний номер заказа (${order.verification?.verifiedPaymentId}) вместо подтверждения выплаты. Выполните «Исправить сверку» или отметьте заказ как тестовый.`,
      };
      return store;
    }

    const now = Date.now();
    const lockExp = job.lockExpiresAt ? new Date(job.lockExpiresAt).getTime() : 0;
    if (job.lockOwner && job.lockOwner !== myWorker && lockExp > now) {
      return store; // another active worker owns lock
    }
    if (job.status === 'delivered' && job.emailStatus === 'sent') {
      acquiredJob = { ...job, alreadyComplete: true };
      orderSnap = order;
      return store;
    }

    job.lockOwner = myWorker;
    job.lockExpiresAt = new Date(now + JOB_LOCK_MS).toISOString();
    job.status = 'running';
    job.attempts = (Number(job.attempts) || 0) + 1;
    job.updatedAt = new Date(now).toISOString();
    acquiredJob = JSON.parse(JSON.stringify(job));
    orderSnap = JSON.parse(JSON.stringify(order));
    storeSnap = store;
    return store;
  });

  if (blockedReason) {
    return blockedReason;
  }
  if (!acquiredJob) {
    return { ok: false, skipped: true, reason: 'Job not found, locked, or order not paid.' };
  }
  if (acquiredJob.alreadyComplete) {
    return { ok: true, alreadyComplete: true, job: acquiredJob };
  }

  const publicSettings = sanitizePublicSettings(storeSnap.settings);
  const resolvedOrigin = resolveSiteUrl(siteUrl);
  const itemOutcomes = [];
  let allFilesReady = true;
  let allPdfsReady = true;
  const missingSummary = [];

  // Step 2: Verify exact files & generate/reuse personal PDF per line
  for (let idx = 0; idx < orderSnap.items.length; idx++) {
    const orderItem = orderSnap.items[idx];
    const jobItem =
      acquiredJob.items.find((ji) => ji.lineId === orderItem.lineId) || acquiredJob.items[idx];
    const beat = storeSnap.beats.find((b) => b.id === orderItem.beatId);
    const expectedFiles =
      Array.isArray(orderItem.deliveryPlan?.autoFiles) && orderItem.deliveryPlan.autoFiles.length > 0
        ? orderItem.deliveryPlan.autoFiles
        : orderItem.expectedFiles || expectedFilesForLicenseKey(orderItem.licenseKey);

    // Resolve files from immutable snapshot first; if missing at checkout and owner subsequently uploaded master, allow completing missing slot
    const snapshotVersions = orderItem.fileVersions || {};
    const currentSnap = beat ? snapshotItemFileVersions(beat, orderItem.licenseKey).fileVersions : {};
    const resolvedVersions = {};
    const readyFiles = [];
    const missingFiles = [];

    for (const fileKind of expectedFiles) {
      const candidate = snapshotVersions[fileKind]?.ref ? snapshotVersions[fileKind] : currentSnap[fileKind];
      const fileCheck = candidate
        ? await inspectFileVersion(candidate, { beatId: orderItem.beatId, fresh: true })
        : { ok: false, status: 'missing_link', reason: 'Файл не привязан' };
      if (fileCheck.ok) {
        resolvedVersions[fileKind] = candidate;
        readyFiles.push(fileKind);
      } else {
        missingFiles.push(fileKind);
      }
    }

    if (missingFiles.length > 0) {
      allFilesReady = false;
      missingSummary.push(`${orderItem.beatTitle} (${orderItem.licenseName}): нет ${missingFiles.map(fileKindLabelRu).join(', ')}`);
    }

    // Reuse already-persisted PDF artifact if present (idempotent across retries & crashes!)
    let pdfArtifactKey = jobItem?.pdfArtifactKey || `pdfs/${orderSnap.id}_${orderItem.lineId}.pdf`;
    let pdfReady = false;
    let pdfCount = Number(jobItem?.pdfCount) || 0;
    let pdfError = null;

    const existingPdf = await readPrivateObject(pdfArtifactKey);
    if (existingPdf && existingPdf.length > 100) {
      pdfReady = true;
      if (pdfCount < 1) pdfCount = 1;
    } else if (missingFiles.length === 0) {
      try {
        const licenseForPdf = orderItem.termsSnapshot
          ? {
              key: orderItem.licenseKey,
              ...orderItem.termsSnapshot,
              price: orderItem.price,
            }
          : storeSnap.licenses.find((l) => l.key === orderItem.licenseKey) || storeSnap.licenses[0];

        const beatForPdf = beat || {
          title: orderItem.beatTitle,
          bpm: 140,
          musicalKey: 'N/A',
          genre: 'Instrumental',
        };
        const pdfBuf = await generateLicensePdfBuffer({
          settings: publicSettings,
          license: licenseForPdf,
          beat: beatForPdf,
          order: orderSnap,
          priceOverride: orderItem.price,
          licenseRevision: orderItem.licenseRevision || 'v1',
          deliveryPlan: orderItem.deliveryPlan || null,
          isSample: false,
        });
        await savePrivateObject(pdfArtifactKey, pdfBuf, 'application/pdf');
        pdfReady = true;
        pdfCount = 1;
      } catch (err) {
        pdfReady = false;
        allPdfsReady = false;
        pdfError = err instanceof Error ? err.message : 'PDF generation error';
      }
    } else {
      allPdfsReady = false;
    }

    itemOutcomes.push({
      lineId: orderItem.lineId,
      beatId: orderItem.beatId,
      beatTitle: orderItem.beatTitle,
      licenseKey: orderItem.licenseKey,
      expectedFiles,
      readyFiles,
      missingFiles,
      resolvedVersions,
      pdfArtifactKey: pdfReady ? pdfArtifactKey : null,
      pdfReady,
      pdfCount,
      error: pdfError || (missingFiles.length > 0 ? `Missing files: ${missingFiles.join(', ')}` : null),
    });
  }

  const packageReady = allFilesReady && allPdfsReady && itemOutcomes.every((x) => x.pdfReady && x.missingFiles.length === 0);

  // Persist file/PDF progress BEFORE email (so crash/restart after PDF never generates a second license!)
  let persistedJob = null;
  await mutateStore((store) => {
    const job = (store.deliveryJobs || []).find((j) => j.id === jobId);
    const order = store.orders.find((o) => o.id === orderSnap.id);
    if (!job || !order) return store;
    // Fencing check: stale worker cannot overwrite newer lock owner
    if (job.lockOwner && job.lockOwner !== myWorker) return store;

    const nowIso = new Date().toISOString();
    job.items = itemOutcomes.map(({ resolvedVersions: _omit, ...clean }) => clean);
    // Persist resolved missing versions back into order item snapshot ONLY for slots that were missing
    for (let i = 0; i < order.items.length; i++) {
      const outcome = itemOutcomes[i];
      if (!order.items[i].fileVersions) order.items[i].fileVersions = {};
      for (const [k, v] of Object.entries(outcome.resolvedVersions || {})) {
        if (!order.items[i].fileVersions[k]?.ref) {
          order.items[i].fileVersions[k] = v;
        }
      }
      if (outcome.pdfArtifactKey) {
        order.items[i].pdfArtifactKey = outcome.pdfArtifactKey;
      }
    }

    if (!packageReady) {
      job.status = 'failed';
      job.lastError =
        missingSummary.length > 0
          ? `Отсутствуют файлы для выдачи: ${missingSummary.join('; ')}`
          : itemOutcomes.find((x) => x.error)?.error || 'Ошибка подготовки комплекта';
      job.lockOwner = null;
      job.lockExpiresAt = null;
      job.updatedAt = nowIso;
      order.deliveryState = 'failed';
      order.updatedAt = nowIso;
      appendOrderHistory(order, {
        actor: 'delivery_worker',
        channel: 'system',
        event: 'delivery_materials_missing',
        fromState: order.deliveryState,
        toState: 'failed',
        note: job.lastError,
      });
    } else {
      const manualPending =
        order.manualFulfillmentState === 'pending' || order.manualFulfillmentState === 'partial';
      job.status = job.emailStatus === 'sent' ? 'delivered' : 'ready';
      job.lastError = null;
      job.updatedAt = nowIso;
      order.deliveryState = !manualPending && job.emailStatus === 'sent' ? 'delivered' : 'ready';
      order.status = !manualPending && job.emailStatus === 'sent' ? 'delivered' : 'paid';
      order.filesReadyAt = order.filesReadyAt || nowIso;
      order.updatedAt = nowIso;
      if (stopAfterPdf) {
        // Release lock to simulate crash right after PDF persistence
        job.lockOwner = null;
        job.lockExpiresAt = null;
      }
    }
    persistedJob = JSON.parse(JSON.stringify(job));
    return store;
  });

  if (!packageReady) {
    if (telegramNotifierAdapter) {
      const freshOrder = readStore().orders.find((o) => o.id === orderSnap.id);
      telegramNotifierAdapter('delivery_failed', freshOrder, {
        error: persistedJob?.lastError || 'Missing files',
      }).catch(() => {});
    }
    return {
      ok: false,
      packageReady: false,
      emailSent: false,
      error: persistedJob?.lastError || 'Delivery preparation failed',
      job: persistedJob,
    };
  }

  // Test hook or confirmWithoutDelivery: stop after persisting PDFs without sending email
  if (stopAfterPdf || skipEmailIfReady) {
    return {
      ok: true,
      stoppedAfterPdf: Boolean(stopAfterPdf),
      packageReady: true,
      emailSent: false,
      job: persistedJob,
    };
  }

  // Step 3: Send ONE delivery email to original order.email if not already sent or uncertain
  if (persistedJob.emailStatus === 'sent') {
    await mutateStore((store) => {
      const job = store.deliveryJobs.find((j) => j.id === jobId);
      if (job && job.lockOwner === myWorker) {
        job.lockOwner = null;
        job.lockExpiresAt = null;
      }
      return store;
    });
    return { ok: true, packageReady: true, emailSent: true, job: persistedJob };
  }

  // If previous email attempt returned an uncertain response (e.g. network drop after accept),
  // do NOT cause an automatic retry avalanche — require explicit owner resend or status check!
  if (persistedJob.emailStatus === 'uncertain') {
    await mutateStore((store) => {
      const job = store.deliveryJobs.find((j) => j.id === jobId);
      if (job && job.lockOwner === myWorker) {
        job.lockOwner = null;
        job.lockExpiresAt = null;
      }
      return store;
    });
    return {
      ok: true,
      packageReady: true,
      emailSent: false,
      emailUncertain: true,
      job: persistedJob,
    };
  }

  const sendResult = await dispatchDeliveryEmail(orderSnap.id, {
    siteUrl: resolvedOrigin,
    idempotencyKey: `delivery-${orderSnap.id}`,
    isResend: false,
    workerId: myWorker,
  });

  // Update owner card in Telegram with final status
  if (telegramNotifierAdapter) {
    const freshOrder = readStore().orders.find((o) => o.id === orderSnap.id);
    telegramNotifierAdapter('delivery_updated', freshOrder, {
      packageReady: true,
      emailSent: sendResult.emailSent,
      emailStatus: sendResult.emailStatus,
      error: sendResult.error || '',
    }).catch(() => {});
  }

  return {
    ok: true,
    packageReady: true,
    emailSent: sendResult.emailSent,
    emailStatus: sendResult.emailStatus,
    error: sendResult.error || null,
    job: sendResult.job,
  };
}

/**
 * Sends delivery email (initial or owner-initiated audited resend) for an already-ready package.
 * Never creates a new sale, license, or PDF!
 */
export async function dispatchDeliveryEmail(
  orderId,
  { siteUrl = '', idempotencyKey = '', isResend = false, actor = 'delivery_worker', workerId = null } = {}
) {
  const store = readStore();
  const order = store.orders.find((o) => o.id === orderId);
  const job = (store.deliveryJobs || []).find((j) => j.orderId === orderId);
  if (!order || order.paymentState !== 'paid' || !job) {
    return { ok: false, emailSent: false, emailStatus: 'failed', error: 'Заказ не оплачен или комплект не готов.' };
  }
  if (!['ready', 'delivered', 'running'].includes(job.status)) {
    return { ok: false, emailSent: false, emailStatus: 'failed', error: 'Комплект файлов ещё не готов.' };
  }

  const resolvedOrigin = resolveSiteUrl(siteUrl);
  const en = order.locale === 'en';
  // Build fresh short-lived signed download URLs (48h) — never raw private storage paths!
  const downloads = [];

  for (let idx = 0; idx < order.items.length; idx++) {
    const item = order.items[idx];
    const links = [];
    const downloadableFiles =
      Array.isArray(item.deliveryPlan?.autoFiles) && item.deliveryPlan.autoFiles.length > 0
        ? item.deliveryPlan.autoFiles
        : item.expectedFiles || ['mp3'];
    for (const fileKind of downloadableFiles) {
      const signedPath = createSignedOrderDownloadUrl({
        orderId: order.id,
        itemIndex: idx,
        fileType: fileKind,
        secret: store.authSecret,
        ttlMs: 48 * 3600 * 1000,
      });
      const absUrl = `${resolvedOrigin}${signedPath}`;
      const label =
        fileKind === 'mp3'
          ? en ? 'Download MP3' : 'Скачать MP3'
          : fileKind === 'wav'
          ? en ? 'Download WAV' : 'Скачать WAV'
          : fileKind === 'midi'
          ? en ? 'Download Original MIDI' : 'Скачать Original MIDI'
          : en ? 'Download Stems (ZIP)' : 'Скачать дорожки (ZIP)';
      links.push({ label, url: absUrl, role: 'primary', fileType: fileKind });
    }
    const pdfSignedPath = createSignedOrderDownloadUrl({
      orderId: order.id,
      itemIndex: idx,
      fileType: 'pdf',
      secret: store.authSecret,
      ttlMs: 48 * 3600 * 1000,
    });
    links.push({
      label: en ? 'Download PDF License' : 'Скачать PDF-лицензию',
      url: resolvedOrigin + pdfSignedPath,
      role: 'secondary',
      fileType: 'pdf',
    });
    downloads.push({ title: item.beatTitle, detail: item.licenseName, links });
  }

  const { subject, html, text } = makeOrderMail(order, 'delivery', {
    downloads, historyUrl: resolvedOrigin + '/my-orders',
  });

  let emailStatus = 'failed';
  let emailSent = false;
  let providerId = null;
  let sendError = '';

  if (!emailSenderAdapter) {
    sendError = 'Почтовый адаптер не подключён.';
  } else {
    try {
      const res = await emailSenderAdapter(store, {
        to: order.email, // ALWAYS original delivery email, never payerEmail!
        recipientName: order.artistName,
        subject,
        text,
        html,
        idempotencyKey: idempotencyKey || (isResend ? `resend-${order.id}-${Date.now()}` : `delivery-${order.id}`),
        kind: isResend ? 'delivery_resend' : 'delivery',
        orderId: order.id,
      });
      if (res?.uncertain) {
        emailStatus = 'uncertain';
        sendError = res.error || 'Неопределённый ответ почтового провайдера — проверьте отправку вручную.';
      } else if (res?.deliveryMode === 'email' || res?.accepted) {
        emailStatus = 'sent';
        emailSent = true;
        providerId = res.messageId || null;
      } else {
        emailStatus = 'failed';
        sendError = 'Почта не настроена (local_preview) — файлы доступны на защищённой странице заказа.';
      }
    } catch (err) {
      if (err?.code === 'EMAIL_UNCERTAIN') {
        emailStatus = 'uncertain';
      } else {
        emailStatus = 'failed';
      }
      sendError = err instanceof Error ? err.message : 'Ошибка отправки письма';
    }
  }

  let updatedJob = null;
  await mutateStore((s) => {
    const j = (s.deliveryJobs || []).find((x) => x.orderId === orderId);
    const o = s.orders.find((x) => x.id === orderId);
    if (!j || !o) return s;
    if (workerId && j.lockOwner && j.lockOwner !== workerId) return s;

    const nowIso = new Date().toISOString();
    j.emailAttempts = (Number(j.emailAttempts) || 0) + 1;
    j.emailStatus = emailStatus;
    if (providerId) j.emailProviderId = providerId;
    if (isResend) {
      if (!Array.isArray(j.emailResends)) j.emailResends = [];
      j.emailResends.push({ at: nowIso, actor, status: emailStatus, error: sendError || null });
    }
    if (emailSent) {
      const manualPending =
        o.manualFulfillmentState === 'pending' || o.manualFulfillmentState === 'partial';
      j.status = 'delivered';
      j.lastError = null;
      j.completedAt = j.completedAt || nowIso;
      o.deliveryState = manualPending ? 'ready' : 'delivered';
      o.status = manualPending ? 'paid' : 'delivered';
      if (!manualPending) {
        o.deliveredAt = o.deliveredAt || nowIso;
      }
    } else {
      j.status = 'ready'; // files remain READY & downloadable!
      j.lastError = sendError || null;
      o.deliveryState = 'ready';
    }
    j.lockOwner = null;
    j.lockExpiresAt = null;
    j.updatedAt = nowIso;
    o.updatedAt = nowIso;

    appendOrderHistory(o, {
      actor,
      channel: isResend ? 'owner_resend' : 'delivery_worker',
      event: isResend ? 'delivery_email_resent' : emailSent ? 'delivery_email_sent' : 'delivery_email_failed',
      fromState: o.deliveryState,
      toState: o.deliveryState,
      note: emailSent ? `Письмо принято к отправке на ${o.email}` : sendError,
    });
    updatedJob = JSON.parse(JSON.stringify(j));
    return s;
  });

  return {
    ok: emailSent,
    emailSent,
    emailStatus,
    error: sendError,
    job: updatedJob,
  };
}

/**
 * Resumes incomplete delivery jobs on server startup (crash recovery).
 */
export async function resumePendingDeliveryJobs({ siteUrl = '' } = {}) {
  const store = readStore();
  const pending = (store.deliveryJobs || []).filter(
    (j) =>
      (j.status === 'queued' ||
        j.status === 'running' ||
        (j.status === 'ready' && (j.emailStatus === 'pending' || j.emailStatus === 'failed'))) &&
      (Number(j.attempts) || 0) < (Number(j.maxAttempts) || 5)
  );
  const results = [];
  for (const job of pending) {
    const res = await processDeliveryJob(job.id, { siteUrl });
    results.push({ jobId: job.id, orderId: job.orderId, ...res });
  }
  return results;
}

/**
 * Restores guest access by regenerating a fresh guest token and emailing ONLY the order's original email.
 * Caller MUST return an identical generic response whether the email matches any order or not!
 */
export async function requestGuestOrderAccessRecovery({ email, orderCode = '', siteUrl = '', locale }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { sentCount: 0 };
  }

  const matched = [];
  const rawTokens = new Map();

  await mutateStore((store) => {
    const cleanCode = String(orderCode || '').trim().toUpperCase();
    for (const order of store.orders || []) {
      if (String(order.email || '').toLowerCase() !== cleanEmail) continue;
      if (cleanCode && String(order.orderCode || '').toUpperCase() !== cleanCode) continue;
      const freshToken = generateGuestOrderToken();
      order.guestTokenHash = hashGuestToken(freshToken);
      order.guestTokenExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      order.updatedAt = new Date().toISOString();
      rawTokens.set(order.id, freshToken);
      matched.push(order);
    }
    return store;
  });

  if (matched.length === 0 || !emailSenderAdapter) {
    return { sentCount: 0 };
  }

  const storeNow = readStore();
  const resolvedOrigin = resolveSiteUrl(siteUrl);
  const links = matched.slice(0, 10).map(o => ({
    url: buildOrderPublicUrl(resolvedOrigin, o.orderCode, rawTokens.get(o.id)),
    label: o.orderCode + ' · ' + formatMoneyCents(o.totalCents, o.currency),
  }));
  await emailSenderAdapter(storeNow, {
    to: cleanEmail,
    recipientName: matched[0].artistName,
    ...makeHistoryMail({ locale: locale || matched[0].locale, links }),
    kind: 'access_recovery',
    orderId: matched[0].id,
  }).catch(() => {});

  return { sentCount: matched.length };
}

/**
 * Builds a sanitized view of an order for the protected buyer status page.
 * NEVER exposes private storage keys, other orders, or raw master URLs!
 */
export function serializeOrderForBuyer(order, store, { prePaymentReadiness = null } = {}) {
  const job = (store.deliveryJobs || []).find((j) => j.orderId === order.id);
  const isPaid = order.paymentState === 'paid' || order.status === 'paid' || order.status === 'delivered';
  const isReady = Boolean(
    isPaid &&
      (order.deliveryState === 'ready' ||
        order.deliveryState === 'delivered' ||
        (job && (job.status === 'ready' || job.status === 'delivered')))
  );

  const items = (order.items || []).map((item, idx) => {
    const downloads = {};
    const autoFiles =
      Array.isArray(item.deliveryPlan?.autoFiles) && item.deliveryPlan.autoFiles.length > 0
        ? item.deliveryPlan.autoFiles
        : item.expectedFiles || expectedFilesForLicenseKey(item.licenseKey);
    if (isReady) {
      for (const fileKind of autoFiles) {
        downloads[fileKind] = createSignedOrderDownloadUrl({
          orderId: order.id,
          itemIndex: idx,
          fileType: fileKind,
          secret: store.authSecret,
          ttlMs: 60 * 60 * 1000, // 1 hour short-lived download URL
        });
      }
      downloads.pdf = createSignedOrderDownloadUrl({
        orderId: order.id,
        itemIndex: idx,
        fileType: 'pdf',
        secret: store.authSecret,
        ttlMs: 60 * 60 * 1000,
      });
    }
    return {
      lineId: item.lineId,
      beatId: item.beatId,
      beatTitle: item.beatTitle,
      licenseKey: item.licenseKey,
      licenseName: item.licenseName,
      price: item.price,
      priceCents: item.priceCents,
      isFreeBogo: Boolean(item.isFreeBogo),
      expectedFiles: item.expectedFiles || expectedFilesForLicenseKey(item.licenseKey),
      deliveryPlan: item.deliveryPlan || {
        autoFiles,
        manualFiles: [],
        fulfillmentMode: 'auto',
      },
      manualFulfillment: item.manualFulfillment || {
        required: false,
        status: 'not_required',
        formats: {},
      },
      downloads: isReady ? downloads : null,
    };
  });

  const reserve = (store.exclusiveReserves || []).find(
    (r) => r.orderId === order.id && (r.status === 'active' || r.status === 'under_review')
  );

  const linkSnap = order.paymentLinkSnapshot || null;
  const paymentLinkBlocked = Boolean(!isPaid && prePaymentReadiness && !prePaymentReadiness.ok);
  const canOpenPayment = Boolean(
    !paymentLinkBlocked &&
      order.paymentState === 'awaiting_payment' &&
      linkSnap?.url &&
      !linkSnap?.revoked
  );
  const canSubmitReceipt = Boolean(
    !isPaid &&
      (order.paymentState === 'awaiting_payment' || order.paymentState === 'needs_info')
  );

  return {
    id: order.id,
    orderCode: order.orderCode,
    version: order.version,
    type: order.type,
    artistName: order.artistName,
    email: order.email,
    currency: order.currency || 'USD',
    subtotal: order.subtotal,
    discount: order.discount,
    total: order.total,
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents,
    totalCents: order.totalCents,
    promoCode: order.promoCode || null,
    dealLabel: order.dealLabel || null,
    paymentMethod: order.paymentMethod,
    paymentState: order.paymentState,
    deliveryState: order.deliveryState,
    manualFulfillmentState: order.manualFulfillmentState || 'not_required',
    waitingPayout: Boolean(order.waitingPayout),
    deliveryNeedsAttention: Boolean(
      isPaid && !isReady && (order.deliveryState === 'failed' || job?.status === 'failed')
    ),
    paymentLinkBlocked,
    canSubmitReceipt,
    paymentLinkAvailabilityError: paymentLinkBlocked
      ? {
          temporaryError: Boolean(prePaymentReadiness.hasTemporaryError),
          summaryRu: prePaymentReadiness.summaryRu,
          summaryEn: prePaymentReadiness.summaryEn,
          unavailableItems: (prePaymentReadiness.unavailableItems || []).map((u) => ({
            beatId: u.beatId,
            beatTitle: u.beatTitle,
            licenseKey: u.licenseKey,
            licenseName: u.licenseName,
            missingFiles: u.missingFiles || [],
            temporaryError: Boolean(u.temporaryError),
          })),
        }
      : null,
    paymentLink: linkSnap
      ? {
          method: linkSnap.method,
          url: canOpenPayment ? linkSnap.url : '',
          version: linkSnap.version,
          amountMode: linkSnap.amountMode,
          recipientName: linkSnap.recipientName || '',
          paypalEmail: linkSnap.paypalEmail || '',
          requireReceipt: linkSnap.requireReceipt !== false,
          instructions: linkSnap.instructions || '',
          instructionsRu: linkSnap.instructionsRu || '',
          revoked: Boolean(linkSnap.revoked),
        }
      : null,
    payerSubmission: order.payerSubmission
      ? {
          payerEmail: order.payerSubmission.payerEmail || '',
          paidAt: order.payerSubmission.paidAt || '',
          timezone: order.payerSubmission.timezone || '',
          claimedTxId: order.payerSubmission.claimedTxId || '',
          payerName: order.payerSubmission.payerName || '',
          comment: order.payerSubmission.comment || '',
          receiptsCount: (order.payerSubmission.receipts || []).length,
          submittedAt: order.payerSubmission.submittedAt || null,
        }
      : null,
    infoRequestMessage: order.infoRequestMessage || null,
    rejectReason: order.rejectReason || null,
    exclusiveReserve: reserve
      ? { status: reserve.status, expiresAt: reserve.expiresAt }
      : null,
    supportContact:
      store.exchangeSettings?.supportContact ||
      store.settings?.telegramHandle ||
      store.settings?.contactEmail ||
      '',
    items,
    filesReady: isReady,
    emailStatus: job?.emailStatus || null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    paidAt: order.paidAt || null,
    deliveredAt: order.deliveredAt || null,
  };
}

export { formatExchangerCopyText };
