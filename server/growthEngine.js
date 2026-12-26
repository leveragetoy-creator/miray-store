import crypto from 'node:crypto';
import { CURRENT_LICENSE_REVISION } from './contracts.js';
import { makeHistoryMail } from './mirayOrderMail.js';
import { resolveSiteUrl } from './commerce.js';
import { formatMoneyCents, resolveMethodForOrder } from './exchange.js';
import {
  cleanupExpiredExclusiveReserves,
  generateGuestOrderToken,
  getActiveExclusiveReserve,
  hashGuestToken,
  inspectOrderItemsReadiness,
  serializeOrderForBuyer,
  snapshotItemFileVersions,
} from './orderEngine.js';
import { clampText, escapeHtml } from './security.js';
import { mutateStore, readStore } from './storage.js';

let growthEmailAdapter = null;
let growthTelegramAdapter = null;

export function setGrowthAdapters({ emailSender, telegramNotifier } = {}) {
  if (emailSender !== undefined) growthEmailAdapter = emailSender;
  if (telegramNotifier !== undefined) growthTelegramAdapter = telegramNotifier;
}

// ==================== 1. GUEST ORDER HISTORY (ONE-TIME CODE + VERIFIED SESSION) ====================

export function signGuestHistorySessionToken(email, secret, ttlMs = 4 * 3600 * 1000) {
  const payload = Buffer.from(
    JSON.stringify({
      typ: 'guest_history',
      email: String(email || '').trim().toLowerCase(),
      exp: Date.now() + ttlMs,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyGuestHistorySessionToken(token, secret) {
  if (!token || !token.includes('.') || !secret) return null;
  const [payload, sig] = String(token).split('.');
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data?.typ !== 'guest_history' || !data?.email || Date.now() > Number(data?.exp || 0)) {
      return null;
    }
    return String(data.email).toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Sends a single-use 6-digit code ONLY to the original order delivery email (never payerEmail!).
 * Route MUST return identical generic message whether email exists or not!
 */
export async function requestGuestHistoryCode({ email, siteUrl = '', locale = 'ru' }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { sent: false };
  }

  const storeSnap = readStore();
  const hasOrders = (storeSnap.orders || []).some(
    (o) => String(o.email || '').toLowerCase() === cleanEmail
  );
  const hasDiscounts = (storeSnap.personalDiscounts || []).some(
    (d) => d.active && String(d.targetEmail || '').toLowerCase() === cleanEmail
  );
  if (!hasOrders && !hasDiscounts) {
    return { sent: false };
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = hashGuestToken(`${cleanEmail}:${code}`);
  const expiresAt = Date.now() + 10 * 60 * 1000; // 10 min

  await mutateStore((store) => {
    const now = Date.now();
    store.guestHistoryCodes = (store.guestHistoryCodes || [])
      .filter((c) => c.expiresAt > now && !c.used)
      .slice(-300);
    store.guestHistoryCodes.push({
      id: crypto.randomUUID(),
      email: cleanEmail,
      codeHash,
      expiresAt,
      used: false,
      createdAt: new Date(now).toISOString(),
    });
    return store;
  });

  if (growthEmailAdapter) {
    const origin = resolveSiteUrl(siteUrl);
    await growthEmailAdapter(readStore(), {
      to: cleanEmail,
      recipientName: cleanEmail,
      ...makeHistoryMail({ locale, code, historyUrl: origin + '/my-orders' }),
      kind: 'guest_history_code',
      devCode: code,
    }).catch(() => {});
  }

  return { sent: true, _testCode: process.env.NODE_ENV === 'test' ? code : undefined };
}

/**
 * Verifies one-time 6-digit code atomically (marks used=true so second use ALWAYS fails!).
 */
export async function verifyGuestHistoryCode({ email, code }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanCode = String(code || '').trim();
  if (!cleanEmail || !/^\d{6}$/.test(cleanCode)) {
    return { ok: false, error: 'Неверный или истёкший одноразовый код.' };
  }

  const candidateHash = hashGuestToken(`${cleanEmail}:${cleanCode}`);
  let matched = false;
  let sessionToken = null;

  await mutateStore((store) => {
    const now = Date.now();
    const rec = (store.guestHistoryCodes || []).find(
      (c) =>
        !c.used &&
        c.email === cleanEmail &&
        c.expiresAt > now &&
        c.codeHash === candidateHash
    );
    if (rec) {
      rec.used = true;
      rec.usedAt = new Date(now).toISOString();
      matched = true;
      sessionToken = signGuestHistorySessionToken(cleanEmail, store.authSecret);
    }
    return store;
  });

  if (!matched || !sessionToken) {
    return { ok: false, error: 'Неверный, истёкший или уже использованный код.' };
  }
  return { ok: true, email: cleanEmail, sessionToken };
}

/**
 * Lists strictly the verified email's own orders (never payerEmail, never internal notes/receipts/payouts).
 * Refreshes a per-order access token for reopening unpaid/active orders smoothly.
 */
export async function listVerifiedBuyerOrders(verifiedEmail) {
  const cleanEmail = String(verifiedEmail || '').trim().toLowerCase();
  if (!cleanEmail) return { orders: [], personalDiscounts: [] };

  const orderAccessTokens = new Map();
  await mutateStore((store) => {
    for (const o of store.orders || []) {
      if (String(o.email || '').toLowerCase() !== cleanEmail) continue;
      const fresh = generateGuestOrderToken();
      o.guestTokenHash = hashGuestToken(fresh);
      o.guestTokenExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      orderAccessTokens.set(o.id, fresh);
    }
    return store;
  });

  const store = readStore();
  const orders = (store.orders || [])
    .filter((o) => String(o.email || '').toLowerCase() === cleanEmail)
    .map((o) => ({
      ...serializeOrderForBuyer(o, store),
      accessToken: orderAccessTokens.get(o.id) || null,
    }));

  const now = Date.now();
  const personalDiscounts = (store.personalDiscounts || [])
    .filter(
      (d) =>
        d.active &&
        !d.revokedAt &&
        String(d.targetEmail || '').toLowerCase() === cleanEmail &&
        (!d.expiresAt || new Date(d.expiresAt).getTime() > now) &&
        (!d.maxUses || (Number(d.usedCount) || 0) < Number(d.maxUses))
    )
    .map((d) => ({
      id: d.id,
      code: d.code,
      discountType: d.discountType,
      value: d.value,
      currency: d.currency,
      expiresAt: d.expiresAt,
      allowedLicenses: d.allowedLicenses,
      remainingUses: d.maxUses ? Math.max(0, Number(d.maxUses) - (Number(d.usedCount) || 0)) : null,
    }));

  return { orders, personalDiscounts };
}

// ==================== 2. PERSONAL ARTIST DISCOUNTS ====================

export async function createPersonalDiscount({
  code,
  targetEmail,
  discountType = 'percent',
  value,
  currency = 'USD',
  maxUses = 1,
  expiresAt = null,
  allowedLicenses = ['mp3', 'wav', 'stems', 'unlimited'],
  allowedBeatIds = [],
  note = '',
}) {
  const cleanCode = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const cleanEmail = String(targetEmail || '').trim().toLowerCase();
  const numVal = Number(value);

  if (!cleanCode || cleanCode.length < 3) {
    return { ok: false, error: 'Код персональной скидки должен содержать минимум 3 символа.' };
  }
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: 'Укажите корректный email артиста для привязки скидки.' };
  }
  if (!Number.isFinite(numVal) || numVal <= 0) {
    return { ok: false, error: 'Размер скидки должен быть больше нуля.' };
  }
  if (discountType === 'percent' && numVal > 95) {
    return { ok: false, error: 'Процентная скидка не может превышать 95% (исключаем обход оплаты через 0 USD).' };
  }

  let created = null;
  let err = null;
  await mutateStore((store) => {
    if ((store.personalDiscounts || []).some((d) => d.code === cleanCode)) {
      err = `Код "${cleanCode}" уже существует.`;
      return store;
    }
    created = {
      id: crypto.randomUUID(),
      code: cleanCode,
      targetEmail: cleanEmail,
      discountType: discountType === 'fixed' ? 'fixed' : 'percent',
      value: discountType === 'fixed' ? Math.round(numVal * 100) / 100 : Math.round(numVal),
      currency: String(currency || 'USD').toUpperCase().slice(0, 3),
      maxUses: Math.max(1, Math.round(Number(maxUses) || 1)),
      usedCount: 0,
      expiresAt: expiresAt ? String(expiresAt) : null,
      allowedLicenses: Array.isArray(allowedLicenses) && allowedLicenses.length > 0 ? allowedLicenses : ['mp3', 'wav', 'stems', 'unlimited'],
      allowedBeatIds: Array.isArray(allowedBeatIds) ? allowedBeatIds.filter(Boolean) : [],
      note: clampText(note, 200),
      active: true,
      revokedAt: null,
      usages: [],
      createdAt: new Date().toISOString(),
    };
    store.personalDiscounts.unshift(created);
    return store;
  });

  if (err) return { ok: false, error: err };
  return { ok: true, discount: created };
}

export async function revokePersonalDiscount(id) {
  let updated = null;
  await mutateStore((store) => {
    const d = (store.personalDiscounts || []).find((x) => x.id === id);
    if (d) {
      d.active = false;
      d.revokedAt = new Date().toISOString();
      updated = d;
    }
    return store;
  });
  return updated ? { ok: true, discount: updated } : { ok: false, error: 'Скидка не найдена.' };
}

/**
 * Evaluates & atomically reserves a personal discount bound STRICTLY to verifiedEmail!
 * Never lets unverified users probe or apply another artist's personal discount.
 */
export async function reservePersonalDiscount({
  code,
  verifiedEmail,
  subtotalCents,
  currency = 'USD',
  items = [],
  orderId,
  orderCode,
}) {
  const cleanCode = String(code || '').trim().toUpperCase();
  const cleanEmail = String(verifiedEmail || '').trim().toLowerCase();
  if (!cleanCode) return { ok: false, status: 400, error: 'Укажите код скидки.' };
  if (!cleanEmail) {
    return {
      ok: false,
      status: 401,
      error: 'Для применения персональной скидки подтвердите владение email (через вход или одноразовый код в «Мои заказы»).',
    };
  }

  let res = null;
  await mutateStore((store) => {
    const d = (store.personalDiscounts || []).find((x) => x.code === cleanCode);
    if (!d || !d.active || d.revokedAt || d.targetEmail !== cleanEmail) {
      // Do NOT disclose whether code exists for another email!
      res = { ok: false, status: 400, error: 'Персональная скидка недействительна или недоступна для этого email.' };
      return store;
    }
    if (d.expiresAt && Date.now() > new Date(d.expiresAt).getTime()) {
      res = { ok: false, status: 400, error: 'Срок действия персональной скидки истёк.' };
      return store;
    }
    if (d.currency && String(d.currency).toUpperCase() !== String(currency).toUpperCase()) {
      res = { ok: false, status: 400, error: `Скидка действует только в валюте ${d.currency}.` };
      return store;
    }
    if ((Number(d.usedCount) || 0) >= (Number(d.maxUses) || 1)) {
      res = { ok: false, status: 409, code: 'DISCOUNT_EXHAUSTED', error: 'Лимит использований персональной скидки исчерпан.' };
      return store;
    }
    if (orderId && (d.usages || []).some((u) => u.orderId === orderId)) {
      res = { ok: false, status: 409, error: 'Скидка уже применена к этому заказу.' };
      return store;
    }

    // Scope check (allowed licenses & optional allowed beat IDs)
    const eligibleItems = items.filter((it) => {
      if (it.licenseKey === 'exclusive') return false;
      if (d.allowedLicenses?.length && !d.allowedLicenses.includes(it.licenseKey)) return false;
      if (d.allowedBeatIds?.length && !d.allowedBeatIds.includes(it.beatId)) return false;
      return true;
    });
    if (eligibleItems.length === 0) {
      res = { ok: false, status: 400, error: 'В корзине нет позиций, подходящих под условия персональной скидки.' };
      return store;
    }
    const eligibleCents = eligibleItems.reduce((s, it) => s + (Number(it.priceCents) || 0), 0);
    let discountCents =
      d.discountType === 'fixed'
        ? Math.round(Number(d.value) * 100)
        : Math.round((eligibleCents * Number(d.value)) / 100);

    // Prevent negative or zero-bypass totals (keep at least 100 cents = $1.00 so owner confirmation is never bypassed)
    const maxAllowedDiscount = Math.max(0, Math.min(eligibleCents, subtotalCents - 100));
    discountCents = Math.min(discountCents, maxAllowedDiscount);
    const finalTotalCents = Math.max(100, subtotalCents - discountCents);

    d.usedCount = (Number(d.usedCount) || 0) + 1;
    d.usages.push({
      orderId: orderId || null,
      orderCode: orderCode || null,
      discountCents,
      usedAt: new Date().toISOString(),
    });

    res = {
      ok: true,
      discountId: d.id,
      code: d.code,
      discountCents,
      finalTotalCents,
    };
    return store;
  });

  return res;
}

export async function releasePersonalDiscountUsage(code, orderId) {
  if (!code) return;
  await mutateStore((store) => {
    const d = (store.personalDiscounts || []).find((x) => x.code === String(code).toUpperCase());
    if (d && Number(d.usedCount) > 0) {
      d.usedCount = Number(d.usedCount) - 1;
      if (orderId) {
        d.usages = (d.usages || []).filter((u) => u.orderId !== orderId);
      }
    }
    return store;
  });
}

// ==================== 3. PRICE OFFERS («ПРЕДЛОЖИТЬ СВОЮ ЦЕНУ») ====================

export async function createPriceOffer({
  beatId,
  licenseKey = 'exclusive',
  offeredCents,
  currency = 'USD',
  artistName,
  email,
  contact = '',
  comment = '',
  idempotencyKey = '',
  siteUrl = '',
}) {
  const storeSnap = readStore();
  const cleanIdem = clampText(idempotencyKey, 80);
  if (cleanIdem) {
    const dup = (storeSnap.priceOffers || []).find((o) => o.idempotencyKey === cleanIdem);
    if (dup) return { ok: true, deduplicated: true, offer: dup, accessToken: null };
  }

  const beat = (storeSnap.beats || []).find((b) => b.id === String(beatId || ''));
  if (!beat || ['sold', 'draft', 'archived'].includes(beat.status)) {
    return { ok: false, status: 409, error: 'Бит недоступен или уже продан на Exclusive.' };
  }
  if (
    Array.isArray(beat.availableLicenses) &&
    beat.availableLicenses.length > 0 &&
    !beat.availableLicenses.includes(licenseKey)
  ) {
    return { ok: false, status: 400, error: `Тариф "${licenseKey}" отключён для этого бита.` };
  }

  const enabledLics = storeSnap.exchangeSettings?.offerEnabledLicenses || ['exclusive'];
  if (!enabledLics.includes(licenseKey)) {
    return { ok: false, status: 400, error: `Торг для лицензии "${licenseKey}" сейчас отключён владельцем.` };
  }

  const cleanArtist = clampText(artistName, 80);
  const cleanEmail = clampText(email, 160).toLowerCase();
  const cents = Math.round(Number(offeredCents));
  if (!cleanArtist) return { ok: false, status: 400, error: 'Укажите имя артиста.' };
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, status: 400, error: 'Укажите корректный email.' };
  }
  if (!Number.isInteger(cents) || cents < 500 || cents > 10_000_000) {
    return { ok: false, status: 400, error: 'Предлагаемая сумма должна быть не менее 5.00 USD.' };
  }

  const lic = (storeSnap.licenses || []).find((l) => l.key === licenseKey);
  const rawAccessToken = generateGuestOrderToken();
  const accessTokenHash = hashGuestToken(rawAccessToken);
  let created = null;

  await mutateStore((store) => {
    const nextSeq = (Number(store.offerSequence) || 1000) + 1;
    store.offerSequence = nextSeq;
    const nowIso = new Date().toISOString();
    created = {
      id: crypto.randomUUID(),
      offerCode: `OF-${nextSeq}`,
      idempotencyKey: cleanIdem || undefined,
      beatId: beat.id,
      beatTitle: beat.title,
      licenseKey,
      licenseName: lic?.name || licenseKey,
      offeredCents: cents,
      agreedCents: null,
      counterCents: null,
      currency: String(currency || 'USD').toUpperCase().slice(0, 3),
      artistName: cleanArtist,
      email: cleanEmail,
      contact: clampText(contact, 100),
      comment: clampText(comment, 500),
      status: 'pending', // 'pending' | 'accepted' | 'countered' | 'rejected' | 'expired' | 'ordered'
      expiresAt: null,
      ownerNote: '',
      orderId: null,
      orderCode: null,
      accessTokenHash,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.priceOffers.unshift(created);
    return store;
  });

  if (growthTelegramAdapter && created) {
    growthTelegramAdapter('price_offer_created', created, { siteUrl }).catch(() => {});
  }

  const origin = resolveSiteUrl(siteUrl);
  return {
    ok: true,
    deduplicated: false,
    offer: created,
    accessToken: rawAccessToken,
    offerUrl: `${origin}/offer/${created.offerCode}?access=${encodeURIComponent(rawAccessToken)}`,
  };
}

export async function respondToPriceOffer({
  offerId,
  decision, // 'accept' | 'reject' | 'counter'
  counterCents = null,
  expiresInHours = 48,
  ownerNote = '',
  siteUrl = '',
}) {
  if (!['accept', 'reject', 'counter'].includes(decision)) {
    return { ok: false, status: 400, error: 'Недопустимое решение по предложению.' };
  }

  let updated = null;
  let err = null;
  let freshBuyerToken = null;

  await mutateStore((store) => {
    const offer = (store.priceOffers || []).find((o) => o.id === offerId);
    if (!offer) {
      err = 'Предложение не найдено.';
      return store;
    }
    if (offer.status === 'ordered') {
      err = 'По этому предложению уже оформлен заказ.';
      return store;
    }
    const nowIso = new Date().toISOString();
    const expIso = new Date(Date.now() + Math.max(1, Math.min(336, Number(expiresInHours) || 48)) * 3600_000).toISOString();

    if (decision === 'accept') {
      offer.status = 'accepted';
      offer.agreedCents = offer.offeredCents;
      offer.expiresAt = expIso;
    } else if (decision === 'counter') {
      const cc = Math.round(Number(counterCents));
      if (!Number.isInteger(cc) || cc < 500) {
        err = 'Укажите корректную встречную сумму.';
        return store;
      }
      offer.status = 'countered';
      offer.counterCents = cc;
      offer.agreedCents = cc;
      offer.expiresAt = expIso;
    } else if (decision === 'reject') {
      offer.status = 'rejected';
      offer.agreedCents = null;
      offer.expiresAt = null;
    }

    offer.ownerNote = clampText(ownerNote, 400);
    offer.updatedAt = nowIso;
    freshBuyerToken = generateGuestOrderToken();
    offer.accessTokenHash = hashGuestToken(freshBuyerToken);
    updated = offer;
    return store;
  });

  if (err) return { ok: false, status: 400, error: err };

  if (growthEmailAdapter && updated) {
    const origin = resolveSiteUrl(siteUrl);
    const link = `${origin}/offer/${updated.offerCode}?access=${encodeURIComponent(freshBuyerToken)}`;
    const subject =
      decision === 'accept'
        ? `MIRAY STORE — Ваше предложение ${updated.offerCode} принято!`
        : decision === 'counter'
        ? `MIRAY STORE — Встречное предложение по ${updated.offerCode}`
        : `MIRAY STORE — Ответ по предложению ${updated.offerCode}`;
    const body =
      decision === 'reject'
        ? `Предложение ${updated.offerCode} по биту "${updated.beatTitle}" отклонено. ${updated.ownerNote || ''}`
        : `По предложению ${updated.offerCode} (${updated.beatTitle} — ${updated.licenseName}) согласована цена ${formatMoneyCents(updated.agreedCents, updated.currency)}.\nСсылка для перехода к оформлению и оплате (действует до ${updated.expiresAt}):\n${link}\n\nВажно: принятие цены не открывает файлы — выдача происходит после подтверждения оплаты владельцем.`;
    growthEmailAdapter(readStore(), {
      to: updated.email,
      recipientName: updated.artistName,
      subject,
      text: body,
      html: `<p>${escapeHtml(body).replace(/\n/g, '<br/>')}</p>`,
      kind: `offer_${decision}`,
      offerId: updated.id,
    }).catch(() => {});
  }

  return { ok: true, offer: updated, buyerAccessToken: freshBuyerToken };
}

export function verifyOfferAccess(offer, rawToken) {
  if (!offer || !rawToken || !offer.accessTokenHash) return false;
  const a = Buffer.from(hashGuestToken(rawToken), 'utf8');
  const b = Buffer.from(String(offer.accessTokenHash), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Buyer accepts owner-approved/countered price -> creates locked order at agreedCents.
 * Accepting price NEVER unlocks files! Payment still requires owner confirmation!
 */
export async function acceptPriceOfferToOrder({
  offerCode,
  accessToken,
  paymentMethod = 'stripe',
  siteUrl = '',
}) {
  const storeSnap = readStore();
  const offer = (storeSnap.priceOffers || []).find(
    (o) => String(o.offerCode || '').toUpperCase() === String(offerCode || '').toUpperCase()
  );
  if (!offer || !verifyOfferAccess(offer, accessToken)) {
    return { ok: false, status: 401, error: 'Недействительная ссылка предложения.' };
  }

  // Repeat click returns the exact same already-created order!
  if (offer.status === 'ordered' && offer.orderId) {
    const existing = storeSnap.orders.find((o) => o.id === offer.orderId);
    if (existing) {
      return {
        ok: true,
        deduplicated: true,
        order: existing,
        guestAccessToken: null,
      };
    }
  }

  if (!['accepted', 'countered'].includes(offer.status) || !offer.agreedCents) {
    return { ok: false, status: 409, error: `Предложение находится в статусе "${offer.status}" и не готово к оплате.` };
  }
  if (offer.expiresAt && Date.now() > new Date(offer.expiresAt).getTime()) {
    await mutateStore((s) => {
      const t = s.priceOffers.find((x) => x.id === offer.id);
      if (t && ['accepted', 'countered'].includes(t.status)) t.status = 'expired';
      return s;
    });
    return { ok: false, status: 410, error: 'Срок действия согласованного предложения истёк.' };
  }

  const methodCfg = storeSnap.exchangeSettings?.methods?.[paymentMethod];
  if (!methodCfg || !methodCfg.enabled) {
    return { ok: false, status: 400, error: 'Выбранный способ оплаты сейчас не настроен.' };
  }

  // Strictly verify master files readiness BEFORE creating an order or showing payment link from a price offer!
  const offerReadiness = await inspectOrderItemsReadiness(
    [{ beatId: offer.beatId, beatTitle: offer.beatTitle, licenseKey: offer.licenseKey, licenseName: offer.licenseName }],
    storeSnap,
    { fresh: true }
  );
  if (!offerReadiness.ok) {
    return {
      ok: false,
      status: offerReadiness.hasTemporaryError ? 503 : 409,
      code: offerReadiness.hasTemporaryError ? 'ASSETS_TEMPORARILY_UNAVAILABLE' : 'ASSETS_INCOMPLETE',
      unavailableItems: offerReadiness.unavailableItems,
      missingFiles: offerReadiness.unavailableItems[0]?.missingFiles || [],
      error: offerReadiness.summaryRu,
    };
  }

  const rawGuestToken = generateGuestOrderToken();
  const guestTokenHash = hashGuestToken(rawGuestToken);
  let createdOrder = null;
  let err = null;

  await mutateStore((store) => {
    cleanupExpiredExclusiveReserves(store);
    const liveOffer = store.priceOffers.find((x) => x.id === offer.id);
    if (!liveOffer || !['accepted', 'countered'].includes(liveOffer.status)) {
      err = 'Статус предложения уже изменился.';
      return store;
    }
    const beat = store.beats.find((b) => b.id === liveOffer.beatId);
    if (!beat || beat.status === 'sold') {
      err = 'Конфликт прав: бит уже продан на Exclusive.';
      return store;
    }
    if (liveOffer.licenseKey === 'exclusive') {
      const existingRes = getActiveExclusiveReserve(store, beat.id);
      if (existingRes) {
        err = 'Бит сейчас в резерве под другое оформление Exclusive.';
        return store;
      }
    }

    const lic = store.licenses.find((l) => l.key === liveOffer.licenseKey);
    const snap = snapshotItemFileVersions(beat, liveOffer.licenseKey);
    const resolvedLink = resolveMethodForOrder(methodCfg, liveOffer.agreedCents, liveOffer.currency);
    const paymentState = resolvedLink.requiresCustomLink ? 'awaiting_link' : 'awaiting_payment';
    const nextSeq = (Number(store.orderSequence) || 1041) + 1;
    store.orderSequence = nextSeq;
    const nowIso = new Date().toISOString();

    const order = {
      id: crypto.randomUUID(),
      orderCode: `MR-${nextSeq}`,
      version: 1,
      isGuest: true,
      type: liveOffer.licenseKey === 'exclusive' ? 'exclusive_offer' : 'order',
      sourceOfferId: liveOffer.id,
      sourceOfferCode: liveOffer.offerCode,
      artistName: liveOffer.artistName,
      email: liveOffer.email,
      socialHandle: liveOffer.contact || '',
      contactChannel: 'email',
      notes: `Согласованная цена по предложению ${liveOffer.offerCode}`,
      items: [
        {
          lineId: 'line-1',
          beatId: beat.id,
          beatTitle: beat.title,
          licenseKey: liveOffer.licenseKey,
          licenseName: lic?.name || liveOffer.licenseName,
          price: liveOffer.agreedCents / 100,
          priceCents: liveOffer.agreedCents,
          isFreeBogo: false,
          agreedOfferPrice: true,
          licenseRevision: CURRENT_LICENSE_REVISION,
          expectedFiles: snap.expectedFiles,
          fileVersions: snap.fileVersions,
          termsSnapshot: lic
            ? {
                name: lic.name,
                format: lic.format,
                streamsCap: lic.streamsCap,
                distributionCap: lic.distributionCap,
                musicVideos: lic.musicVideos,
                radioRights: lic.radioRights,
                features: [...(lic.features || [])],
              }
            : null,
        },
      ],
      currency: liveOffer.currency,
      subtotal: liveOffer.agreedCents / 100,
      discount: 0,
      total: liveOffer.agreedCents / 100,
      subtotalCents: liveOffer.agreedCents,
      discountCents: 0,
      totalCents: liveOffer.agreedCents,
      status: 'pending',
      paymentState,
      deliveryState: 'not_started',
      paymentMethod,
      paymentLinkSnapshot: {
        method: paymentMethod,
        url: resolvedLink.url || '',
        version: Number(methodCfg.urlVersion) || 1,
        amountMode: methodCfg.amountMode,
        fixedAmountCents: methodCfg.amountMode === 'fixed' ? methodCfg.fixedAmountCents : null,
        currency: liveOffer.currency,
        recipientName: methodCfg.recipientName || '',
        paypalEmail: paymentMethod === 'paypal' ? methodCfg.paypalEmail || '' : '',
        requireReceipt: methodCfg.requireReceipt !== false,
        instructions: methodCfg.instructions || '',
        instructionsRu: methodCfg.instructionsRu || '',
        customLink: false,
        revoked: false,
        assignedAt: resolvedLink.url ? nowIso : null,
      },
      guestTokenHash,
      guestTokenExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      history: [
        {
          id: crypto.randomUUID(),
          at: nowIso,
          actor: 'guest',
          channel: 'price_offer',
          event: 'order_created_from_offer',
          fromState: null,
          toState: paymentState,
          note: `Создан из согласованного предложения ${liveOffer.offerCode} (${formatMoneyCents(liveOffer.agreedCents, liveOffer.currency)})`,
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (liveOffer.licenseKey === 'exclusive') {
      const reserveMins = Number(store.exchangeSettings?.exclusiveReserveMinutes) || 30;
      store.exclusiveReserves.push({
        id: crypto.randomUUID(),
        beatId: beat.id,
        orderId: order.id,
        orderCode: order.orderCode,
        holderEmail: liveOffer.email,
        version: 1,
        status: 'active',
        expiresAt: new Date(Date.now() + reserveMins * 60_000).toISOString(),
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    store.orders.unshift(order);
    liveOffer.status = 'ordered';
    liveOffer.orderId = order.id;
    liveOffer.orderCode = order.orderCode;
    liveOffer.updatedAt = nowIso;
    createdOrder = order;
    return store;
  });

  if (err) return { ok: false, status: 409, error: err };
  const origin = resolveSiteUrl(siteUrl);
  return {
    ok: true,
    deduplicated: false,
    order: createdOrder,
    guestAccessToken: rawGuestToken,
    orderUrl: `${origin}/order/${createdOrder.orderCode}?access=${encodeURIComponent(rawGuestToken)}`,
  };
}

// ==================== 4. SERVER-VERIFIED FUNNEL & SALES ANALYTICS ====================

export function computeAdminFunnelAnalytics(store, { range = '30d', beatId = '', licenseKey = '' } = {}) {
  const now = Date.now();
  const cutoffMs =
    range === 'today'
      ? new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z').getTime()
      : range === '7d'
      ? now - 7 * 86400_000
      : range === '30d'
      ? now - 30 * 86400_000
      : range === '90d'
      ? now - 90 * 86400_000
      : 0;

  const beats = Array.isArray(store.beats) ? store.beats : [];
  const filteredBeats = beatId ? beats.filter((b) => b.id === beatId) : beats;
  const totalPlays = filteredBeats.reduce((s, b) => s + (Number(b.plays) || 0), 0);
  const totalCartAdds = filteredBeats.reduce((s, b) => s + (Number(b.cartAddsCount) || 0), 0);

  const rangedOrders = (store.orders || []).filter((o) => {
    if (o.type === 'custom_beat') return false;
    if (cutoffMs > 0 && new Date(o.createdAt).getTime() < cutoffMs) return false;
    if (beatId && !(o.items || []).some((it) => it.beatId === beatId)) return false;
    if (licenseKey && !(o.items || []).some((it) => it.licenseKey === licenseKey)) return false;
    return true;
  });

  const jobsByOrder = new Map((store.deliveryJobs || []).map((j) => [j.orderId, j]));

  let ordersCreated = 0;
  let proofsSubmitted = 0;
  let confirmedSales = 0; // unique confirmed orders (3-beat order = 1 sale)
  let licensesIssued = 0; // unique items in confirmed orders (3-beat order = 3 licenses)
  let readyPackages = 0;
  let deliveryJobsCount = 0;
  let deliveryEmailsSent = 0; // explicitly separated from sales!
  let confirmedRevenueCents = 0;

  const byMethod = {
    stripe: { orders: 0, confirmedSales: 0, revenueCents: 0 },
    paypal: { orders: 0, confirmedSales: 0, revenueCents: 0 },
    manual: { orders: 0, confirmedSales: 0, revenueCents: 0 },
  };

  for (const o of rangedOrders) {
    ordersCreated++;
    const mKey = o.paymentMethod === 'stripe' ? 'stripe' : o.paymentMethod === 'paypal' ? 'paypal' : 'manual';
    byMethod[mKey].orders++;

    if (o.payerSubmission?.submittedAt || ['under_review', 'on_hold', 'paid'].includes(o.paymentState)) {
      proofsSubmitted++;
    }

    const isPaid = o.paymentState === 'paid' || o.status === 'paid' || o.status === 'delivered';
    if (isPaid) {
      confirmedSales++;
      const matchingItems = (o.items || []).filter(
        (it) => (!beatId || it.beatId === beatId) && (!licenseKey || it.licenseKey === licenseKey)
      );
      licensesIssued += matchingItems.length;

      // When filtering by beat/license sum matching lines; otherwise authoritative order gross
      const rev =
        beatId || licenseKey
          ? matchingItems.reduce((s, it) => s + (Number(it.priceCents) || 0), 0)
          : Number(o.verification?.grossCents || o.totalCents) || 0;
      confirmedRevenueCents += rev;
      byMethod[mKey].confirmedSales++;
      byMethod[mKey].revenueCents += rev;

      const job = jobsByOrder.get(o.id);
      if (job) {
        deliveryJobsCount++;
        if (job.status === 'ready' || job.status === 'delivered') readyPackages++;
        if (job.emailStatus === 'sent') deliveryEmailsSent += 1 + (job.emailResends?.filter((r) => r.status === 'sent').length || 0);
      } else if (o.deliveryState === 'ready' || o.deliveryState === 'delivered') {
        readyPackages++;
      }
    }
  }

  const orderToPaidPct =
    ordersCreated > 0 ? Number(((confirmedSales / ordersCreated) * 100).toFixed(1)) : 0;
  const proofToPaidPct =
    proofsSubmitted > 0 ? Number(((confirmedSales / proofsSubmitted) * 100).toFixed(1)) : 0;

  return {
    range,
    filters: { beatId: beatId || null, licenseKey: licenseKey || null },
    playRule: 'Прослушивание засчитывается только после фактического старта аудио (playing), не более 1 раза за сессию трека с кулдауном 45 сек. Пауза, продолжение, перемотка и ошибка воспроизведения не создают новую сессию.',
    conversionFormula: 'Подтверждённые продажи ÷ Оформленные заказы за выбранный период',
    funnel: {
      plays: totalPlays,
      cartAdds: totalCartAdds,
      ordersCreated,
      proofsSubmitted,
      confirmedSales,
      licensesIssued,
      deliveryJobsCount,
      readyPackages,
      deliveryEmailsSent,
      confirmedRevenueCents,
      orderToPaidPct,
      proofToPaidPct,
    },
    byMethod,
  };
}
