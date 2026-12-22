import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculateServerOrderPricing,
  createSignedOrderDownloadUrl,
  recordDailyMetric,
  resolveSiteUrl,
} from './commerce.js';
import { generateLicensePdfBuffer } from './contracts.js';
import {
  formatExchangerCopyText,
  formatMoneyCents,
  resolveMethodForOrder,
  validatePaymentMethodUrl,
} from './exchange.js';
import { expectedFilesForLicenseKey } from './migrations/exchangePaymentsMigration.js';
import { clampText, escapeHtml } from './security.js';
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

/**
 * Pure-Node PKZIP Central Directory entry name reader (no external dependencies).
 * Safely inspects a ZIP buffer to verify whether MIDI files (.mid / .midi) are present.
 */
export function inspectZipEntryNames(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) return [];
  // Locate End of Central Directory record (signature 0x06054b50) near end of buffer
  const maxBack = Math.min(buffer.length, 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= buffer.length - maxBack; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return [];
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > buffer.length) return [];

  const names = [];
  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries && cursor + 46 <= buffer.length; idx++) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) break;
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    if (cursor + 46 + nameLen > buffer.length) break;
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    names.push(name);
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

function zipEntriesContainMidi(names) {
  return (names || []).some((entry) => {
    const clean = String(entry || '').trim();
    if (!clean || clean.endsWith('/') || clean.startsWith('__MACOSX/')) return false;
    return /\.midi?$/i.test(clean);
  });
}

async function readLocalOrPrivateFileBuffer(fileVer) {
  if (!fileVer || !fileVer.ref) return null;
  const ref = String(fileVer.ref);
  if (fileVer.isPrivateKey) {
    return readPrivateObject(ref);
  }
  if (ref.startsWith('/uploads/')) {
    const rel = ref.replace('/uploads/', '');
    const full = path.join(UPLOADS_DIR, rel);
    if (full.startsWith(UPLOADS_DIR) && fs.existsSync(full)) {
      return fs.readFileSync(full);
    }
  }
  return null;
}

/**
 * Resolves immutable private/clean deliverable file references for a beat + license tier.
 * Never returns a public tagged demoAudioUrl as a paid master!
 */
export function snapshotItemFileVersions(beat, licenseKey) {
  const baseExpected = expectedFilesForLicenseKey(licenseKey);
  const expectedFiles = [...baseExpected];
  const versions = {};
  if (!beat) return { expectedFiles, fileVersions: versions, missingFiles: expectedFiles };

  const dl = beat.deliveryLinks || {};
  const pm = beat.privateMasters || {};
  const assetVer = beat.assetVersion || 'v1';

  // Clean MP3: private master -> explicit deliveryLinks.mp3Url -> beat.audioUrl ONLY if not tagged demo
  const cleanMp3 =
    pm.mp3 ||
    dl.mp3Url ||
    (beat.audioUrl && beat.audioUrl !== beat.demoAudioUrl ? beat.audioUrl : '');
  const cleanWav = pm.wav || dl.wavUrl || '';
  const cleanStems = pm.stems || dl.stemsUrl || '';
  const cleanMidi = pm.midi || dl.midiUrl || '';

  if (expectedFiles.includes('mp3') && cleanMp3) {
    versions.mp3 = {
      ref: cleanMp3,
      version: `${beat.id}-mp3-${assetVer}`,
      isPrivateKey: Boolean(pm.mp3),
    };
  }
  if (expectedFiles.includes('wav') && cleanWav) {
    versions.wav = {
      ref: cleanWav,
      version: `${beat.id}-wav-${assetVer}`,
      isPrivateKey: Boolean(pm.wav),
    };
  }
  if (expectedFiles.includes('stems') && cleanStems) {
    versions.stems = {
      ref: cleanStems,
      version: `${beat.id}-stems-${assetVer}`,
      isPrivateKey: Boolean(pm.stems),
    };
  }
  if (licenseKey === 'exclusive' && cleanMidi) {
    if (!expectedFiles.includes('midi')) expectedFiles.push('midi');
    versions.midi = {
      ref: cleanMidi,
      version: `${beat.id}-midi-${assetVer}`,
      isPrivateKey: Boolean(pm.midi),
    };
  }

  const missingFiles = expectedFiles.filter((f) => !versions[f]?.ref);
  return { expectedFiles, fileVersions: versions, missingFiles };
}

/**
 * Inspects whether a beat satisfies ALL deliverables promised in the Exclusive Rights contract
 * (server/contracts.js Clause 4: 24-bit WAV, Trackout Stems, MP3, and Original MIDI Files).
 * MIDI is verified via either:
 *   1. Separate MIDI asset (privateMasters.midi or deliveryLinks.midiUrl)
 *   2. Real .mid/.midi entry inside the local/private Stems ZIP (PKZIP Central Directory check)
 *   3. Owner-verified stemsMetadata.hasMidi === true for external URLs
 */
export async function inspectExclusiveKitReadiness(beat) {
  if (!beat) {
    return {
      beatId: null,
      beatTitle: '',
      ready: false,
      hasMidi: false,
      midiSource: null,
      missingFiles: ['mp3', 'wav', 'stems', 'midi'],
      ownerWarning: 'Бит не найден.',
    };
  }

  const snap = snapshotItemFileVersions(beat, 'exclusive');
  const missingFiles = [];
  for (const kind of ['mp3', 'wav', 'stems']) {
    const ver = snap.fileVersions[kind];
    if (!ver || !(await verifyFileVersionExists(ver))) {
      missingFiles.push(kind);
    }
  }

  let hasMidi = false;
  let midiSource = null;

  // 1. Separate MIDI file
  if (snap.fileVersions.midi && (await verifyFileVersionExists(snap.fileVersions.midi))) {
    hasMidi = true;
    midiSource = 'separate';
  }

  // 2. Real .mid/.midi entry inside Stems ZIP
  if (!hasMidi && snap.fileVersions.stems) {
    const zipBuf = await readLocalOrPrivateFileBuffer(snap.fileVersions.stems);
    if (zipBuf) {
      const entries = inspectZipEntryNames(zipBuf);
      if (zipEntriesContainMidi(entries)) {
        hasMidi = true;
        midiSource = 'stems_zip';
      }
    }
  }

  // 3. Explicit owner-verified flag for external stems URLs
  if (!hasMidi && beat.stemsMetadata?.hasMidi === true && snap.fileVersions.stems) {
    hasMidi = true;
    midiSource = 'verified_metadata';
  }

  if (!hasMidi) {
    missingFiles.push('midi');
  }

  const ready = missingFiles.length === 0;
  const ownerWarning = ready
    ? null
    : `Эксклюзивный договор обещает Original MIDI Files + MP3/WAV/Stems, но у «${beat.title}» не хватает: ${missingFiles.join(', ')}. Загрузите отдельный MIDI-файл или добавьте .mid в архив Stems.`;

  return {
    beatId: beat.id,
    beatTitle: beat.title,
    ready,
    hasMidi,
    midiSource,
    missingFiles,
    ownerWarning,
  };
}

/**
 * Checks whether a local/private file ref actually exists on disk (if local/private).
 */
async function verifyFileVersionExists(fileVer) {
  if (!fileVer || !fileVer.ref) return false;
  const ref = String(fileVer.ref);
  if (fileVer.isPrivateKey) {
    const buf = await readPrivateObject(ref);
    return Boolean(buf && buf.length > 0);
  }
  if (ref.startsWith('/uploads/')) {
    const rel = ref.replace('/uploads/', '');
    const full = path.join(UPLOADS_DIR, rel);
    return full.startsWith(UPLOADS_DIR) && fs.existsSync(full);
  }
  if (/^https?:\/\//i.test(ref)) {
    return true;
  }
  return false;
}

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
    if (requireCompleteAssets || validateExclusiveKit) {
      const kit = await inspectExclusiveKitReadiness(beat);
      if (!kit.ready) {
        return {
          ok: false,
          status: 400,
          code: 'EXCLUSIVE_KIT_INCOMPLETE',
          missingFiles: kit.missingFiles,
          ownerWarning: kit.ownerWarning,
          error: `Эксклюзивная продажа "${beat.title}" заблокирована до загрузки полного комплекта из договора (не хватает: ${kit.missingFiles.join(', ')}). Лизинг MP3/WAV/Stems остаётся доступным.`,
        };
      }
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
        licenseRevision: 'v1',
        expectedFiles: snap.expectedFiles,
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
      if (requireCompleteAssets && snap.missingFiles.length > 0) {
        return {
          ok: false,
          status: 400,
          error: `Для "${beat.title}" (${lic.name}) не загружены обязательные файлы: ${snap.missingFiles.join(', ')}.`,
        };
      }
      normalizedItems.push({
        ...pi,
        lineId: `line-${i + 1}`,
        priceCents: Math.round(Number(pi.price || 0) * 100),
        licenseRevision: 'v1',
        expectedFiles: snap.expectedFiles,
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

  const rawGuestToken = generateGuestOrderToken();
  const guestTokenHash = hashGuestToken(rawGuestToken);
  const guestTokenExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  let createdOrder = null;
  let reserveConflictError = null;
  let promoConflictError = null;

  await mutateStore((store) => {
    cleanupExpiredExclusiveReserves(store);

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
    const subject = `MIRAY STORE — Заказ ${createdOrder.orderCode} (${formatMoneyCents(createdOrder.totalCents, createdOrder.currency)})`;
    const text = [
      `Привет, ${createdOrder.artistName}!`,
      '',
      `Ваш заказ ${createdOrder.orderCode} создан на сумму ${formatMoneyCents(createdOrder.totalCents, createdOrder.currency)}.`,
      `Откройте защищённую страницу заказа, чтобы перейти к оплате или отправить чек на проверку:`,
      orderLink,
      '',
      'Важно: оплата проверяется владельцем вручную. Файлы и PDF-лицензия открываются автоматически сразу после подтверждения поступления средств.',
    ].join('\n');
    const html = `
      <div style="background:#0A0A0B;color:#F4F4F5;padding:28px;font-family:Inter,system-ui,sans-serif;border-radius:14px;">
        <p style="font-size:11px;letter-spacing:2px;color:#B9FF38;text-transform:uppercase;margin:0 0 8px;">MIRAY STORE // ${escapeHtml(createdOrder.orderCode)}</p>
        <h2 style="margin:0 0 12px;color:#FFFFFF;">Ваш заказ создан</h2>
        <p style="margin:0 0 14px;font-size:14px;color:#D4D4D8;">Сумма к оплате: <strong>${escapeHtml(formatMoneyCents(createdOrder.totalCents, createdOrder.currency))}</strong></p>
        <p style="margin:0 0 18px;font-size:13px;color:#A1A1AA;">Сохраните эту защищённую ссылку — по ней вы сможете вернуться к оплате, загрузить чек и скачать файлы после проверки владельцем:</p>
        <a href="${escapeHtml(orderLink)}" style="display:inline-block;padding:12px 20px;background:#B9FF38;color:#09090B;border-radius:10px;text-decoration:none;font-weight:700;font-size:13px;">Открыть заказ ${escapeHtml(createdOrder.orderCode)}</a>
        <p style="margin:18px 0 0;font-size:12px;color:#71717A;">Проверка платежа выполняется вручную. Файлы и PDF-лицензия выдаются автоматически сразу после подтверждения получения денег.</p>
      </div>
    `;
    emailSenderAdapter(storeNow, {
      to: createdOrder.email,
      recipientName: createdOrder.artistName,
      subject,
      text,
      html,
      kind: 'order_created',
      orderId: createdOrder.id,
    }).catch((err) => {
      console.warn('[MIRAY ORDER EMAIL] Order-link email failed:', err?.message || err);
    });
  }

  // Notify owner in Telegram if customer requested an individual payment link
  if (createdOrder.paymentState === 'awaiting_link' && telegramNotifierAdapter) {
    telegramNotifierAdapter('link_requested', createdOrder).catch((err) => {
      console.warn('[MIRAY TG] Link-request notification queued/failed:', err?.message || err);
    });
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
      payerEmail: clampText(payerEmail, 160).toLowerCase() || order.payerSubmission?.payerEmail || order.email,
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
  amountMode = 'fixed',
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
  const check = validatePaymentMethodUrl(effectiveMethod, rawUrl);
  if (!check.ok) return { ok: false, status: 400, error: check.error };

  let updatedOrder = null;
  let errMsg = null;

  await mutateStore((store) => {
    const order = store.orders.find((o) => o.id === orderId);
    if (!order) {
      errMsg = 'Заказ не найден.';
      return store;
    }
    if (['paid', 'cancelled', 'rejected'].includes(order.paymentState)) {
      errMsg = 'Нельзя менять ссылку для уже оплаченного или закрытого заказа.';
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
      amountMode: ['manual', 'fixed'].includes(amountMode) ? amountMode : 'fixed',
      fixedAmountCents: amountMode === 'fixed' ? order.totalCents : null,
      currency: order.currency,
      recipientName:
        clampText(recipientName, 120) ||
        store.exchangeSettings?.methods?.[effectiveMethod]?.recipientName ||
        order.paymentLinkSnapshot?.recipientName ||
        '',
      paypalEmail:
        effectiveMethod === 'paypal'
          ? clampText(paypalEmail, 160) || store.exchangeSettings?.methods?.paypal?.paypalEmail || ''
          : '',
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

  // Notify buyer by email that link is ready/updated
  if (emailSenderAdapter && updatedOrder) {
    const storeNow = readStore();
    const resolvedOrigin = resolveSiteUrl(siteUrl);
    const subject = `MIRAY STORE — Ссылка на оплату для заказа ${updatedOrder.orderCode}`;
    const text = `Здравствуйте, ${updatedOrder.artistName}!\n\nДля вашего заказа ${updatedOrder.orderCode} (${formatMoneyCents(updatedOrder.totalCents, updatedOrder.currency)}) подготовлена актуальная ссылка на оплату.\nОткройте вашу защищённую страницу заказа из предыдущего письма (или запросите восстановление доступа по этому email на сайте ${resolvedOrigin}).`;
    emailSenderAdapter(storeNow, {
      to: updatedOrder.email,
      recipientName: updatedOrder.artistName,
      subject,
      text,
      html: `<p>Здравствуйте, ${escapeHtml(updatedOrder.artistName)}!</p><p>Для заказа <strong>${escapeHtml(updatedOrder.orderCode)}</strong> (${escapeHtml(formatMoneyCents(updatedOrder.totalCents, updatedOrder.currency))}) подготовлена актуальная ссылка на оплату. Вернитесь на вашу защищённую страницу заказа.</p>`,
      kind: 'link_assigned',
      orderId: updatedOrder.id,
    }).catch(() => {});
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
    const subject =
      action === 'request_info'
        ? `MIRAY STORE — Требуется уточнение по заказу ${updatedOrder.orderCode}`
        : `MIRAY STORE — Заказ ${updatedOrder.orderCode} отклонён`;
    const bodyText =
      action === 'request_info'
        ? `По заказу ${updatedOrder.orderCode} требуется уточнение: ${updatedOrder.infoRequestMessage}\n\nВернитесь на страницу вашего заказа, чтобы дополнить данные.`
        : `Заказ ${updatedOrder.orderCode} отклонён. Причина: ${updatedOrder.rejectReason}\n\nЕсли вы считаете, что произошла ошибка, свяжитесь с поддержкой.`;
    emailSenderAdapter(storeNow, {
      to: updatedOrder.email,
      recipientName: updatedOrder.artistName,
      subject,
      text: bodyText,
      html: `<p>${escapeHtml(bodyText).replace(/\n/g, '<br/>')}</p>`,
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
  channel = 'owner_admin', // 'owner_admin' | 'owner_telegram'
  actorId = 'owner',
  source = '',
  verifiedPaymentId = '',
  grossCents = null,
  currency = null,
  ownerNotes = '',
  corrections = null, // { payerEmail?, paidAt?, payerName? }
  autoRunDelivery = true,
  siteUrl = '',
  validateExclusiveKit = false,
}) {
  if (!['owner_admin', 'owner_telegram'].includes(channel)) {
    return { ok: false, status: 403, error: 'Недопустимый канал подтверждения.' };
  }

  const normSource = normalizePaymentSource(source);
  const normPaymentId = normalizePaymentId(verifiedPaymentId);
  if (!normSource || normSource === 'unknown') {
    return { ok: false, status: 400, error: 'Укажите проверенный источник оплаты (stripe или paypal).' };
  }
  if (!normPaymentId || normPaymentId.length < 3) {
    return {
      ok: false,
      status: 400,
      error: 'Укажите проверенный ID транзакции или уникальный номер индивидуальной операции обменника.',
    };
  }

  // Optional strict Exclusive kit readiness gate (verifies MP3/WAV/Stems + Original MIDI before confirming)
  const preSnap = readStore();
  const preOrder = (preSnap.orders || []).find((o) => o.id === orderId);
  if (
    preOrder &&
    preOrder.paymentState !== 'paid' &&
    (validateExclusiveKit || preOrder.requireExclusiveMidiCheck)
  ) {
    for (const item of preOrder.items || []) {
      if (item.licenseKey === 'exclusive') {
        const beat = (preSnap.beats || []).find((b) => b.id === item.beatId);
        const kit = await inspectExclusiveKitReadiness(beat);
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

    // Idempotent replay for the exact same confirmed payment
    if (order.paymentState === 'paid') {
      if (
        order.verification &&
        normalizePaymentSource(order.verification.source) === normSource &&
        normalizePaymentId(order.verification.verifiedPaymentId) === normPaymentId
      ) {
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
        error: `Заказ ${order.orderCode} уже подтверждён другим платежом (${order.verification?.verifiedPaymentId || 'n/a'}).`,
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
    // 1. Register unique verified payment
    store.verifiedPayments.push({
      id: crypto.randomUUID(),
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

    // 2. Mark order paid
    const prevState = order.paymentState;
    order.paymentState = 'paid';
    order.status = 'paid';
    order.paidAt = nowIso;
    order.deliveryState = 'preparing';
    order.version = (Number(order.version) || 1) + 1;
    order.updatedAt = nowIso;
    order.verification = {
      confirmedBy: String(actorId),
      channel,
      source: normSource,
      verifiedPaymentId: normPaymentId,
      grossCents: effectiveGrossCents,
      currency: effectiveCurrency,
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
    appendOrderHistory(order, {
      actor: actorId,
      channel,
      event: 'payment_confirmed_by_owner',
      fromState: prevState,
      toState: 'paid',
      note: `Подтверждено ${formatMoneyCents(effectiveGrossCents, effectiveCurrency)} (${normSource}:${normPaymentId})`,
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

  // Trigger durable delivery worker AFTER atomic DB commit
  if (autoRunDelivery && deliveryJobId && !result.deduplicated) {
    const deliveryRes = await processDeliveryJob(deliveryJobId, { siteUrl });
    const freshStore = readStore();
    const freshOrder = freshStore.orders.find((o) => o.id === orderId) || result.order;
    const freshJob = freshStore.deliveryJobs.find((j) => j.id === deliveryJobId) || result.deliveryJob;
    return {
      ...result,
      order: freshOrder,
      deliveryJob: freshJob,
      deliveryResult: deliveryRes,
    };
  }

  return result;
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
export async function processDeliveryJob(jobId, { siteUrl = '', workerId = null, stopAfterPdf = false } = {}) {
  const myWorker = workerId || `worker-${crypto.randomBytes(4).toString('hex')}`;
  let acquiredJob = null;
  let orderSnap = null;
  let storeSnap = null;

  // Step 1: Acquire durable lease lock
  await mutateStore((store) => {
    const job = (store.deliveryJobs || []).find((j) => j.id === jobId);
    if (!job) return store;
    const order = store.orders.find((o) => o.id === job.orderId);
    if (!order || order.paymentState !== 'paid') return store;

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
    const expectedFiles = orderItem.expectedFiles || expectedFilesForLicenseKey(orderItem.licenseKey);

    // Resolve files from immutable snapshot first; if missing at checkout and owner subsequently uploaded master, allow completing missing slot
    const snapshotVersions = orderItem.fileVersions || {};
    const currentSnap = beat ? snapshotItemFileVersions(beat, orderItem.licenseKey).fileVersions : {};
    const resolvedVersions = {};
    const readyFiles = [];
    const missingFiles = [];

    for (const fileKind of expectedFiles) {
      const candidate = snapshotVersions[fileKind]?.ref ? snapshotVersions[fileKind] : currentSnap[fileKind];
      if (candidate && (await verifyFileVersionExists(candidate))) {
        resolvedVersions[fileKind] = candidate;
        readyFiles.push(fileKind);
      } else {
        missingFiles.push(fileKind);
      }
    }

    if (missingFiles.length > 0) {
      allFilesReady = false;
      missingSummary.push(`${orderItem.beatTitle} (${orderItem.licenseName}): нет ${missingFiles.join(', ')}`);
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
      job.status = job.emailStatus === 'sent' ? 'delivered' : 'ready';
      job.lastError = null;
      job.updatedAt = nowIso;
      order.deliveryState = job.emailStatus === 'sent' ? 'delivered' : 'ready';
      order.status = job.emailStatus === 'sent' ? 'delivered' : 'paid';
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

  // Test hook: simulate process crash right after persisting PDFs and before sending email
  if (stopAfterPdf) {
    return {
      ok: true,
      stoppedAfterPdf: true,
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
  // Build fresh short-lived signed download URLs (48h) — never raw private storage paths!
  const itemHtmlBlocks = [];
  const itemTextBlocks = [];

  for (let idx = 0; idx < order.items.length; idx++) {
    const item = order.items[idx];
    const links = [];
    const textLinks = [];
    for (const fileKind of item.expectedFiles || ['mp3']) {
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
          ? 'Untagged MP3'
          : fileKind === 'wav'
          ? '24-Bit WAV'
          : fileKind === 'midi'
          ? 'Original MIDI'
          : 'Trackout Stems';
      links.push(
        `<a href="${escapeHtml(absUrl)}" style="display:inline-block;margin:4px 8px 4px 0;padding:8px 14px;background:#B9FF38;color:#09090B;text-decoration:none;border-radius:8px;font-weight:700;font-size:12px;">Скачать ${label}</a>`
      );
      textLinks.push(`${label}: ${absUrl}`);
    }
    const pdfSignedPath = createSignedOrderDownloadUrl({
      orderId: order.id,
      itemIndex: idx,
      fileType: 'pdf',
      secret: store.authSecret,
      ttlMs: 48 * 3600 * 1000,
    });
    const pdfAbsUrl = `${resolvedOrigin}${pdfSignedPath}`;
    links.push(
      `<a href="${escapeHtml(pdfAbsUrl)}" style="display:inline-block;margin:4px 8px 4px 0;padding:8px 14px;background:#FFFFFF;color:#09090B;text-decoration:none;border-radius:8px;font-weight:700;font-size:12px;">PDF-лицензия</a>`
    );
    textLinks.push(`License PDF: ${pdfAbsUrl}`);

    itemHtmlBlocks.push(`
      <div style="margin:12px 0;padding:16px;border:1px solid #27272A;border-radius:12px;background:#141417;">
        <div style="font-size:15px;font-weight:700;color:#FFFFFF;">${escapeHtml(item.beatTitle)}</div>
        <div style="font-size:12px;color:#A1A1AA;margin-top:4px;">${escapeHtml(item.licenseName)}</div>
        <div style="margin-top:10px;">${links.join('')}</div>
      </div>
    `);
    itemTextBlocks.push(`• ${item.beatTitle} [${item.licenseName}]\n  ${textLinks.join('\n  ')}`);
  }

  const subject = `MIRAY STORE — Ваши файлы и PDF-лицензия готовы (${order.orderCode})`;
  const text = [
    `Привет, ${order.artistName}!`,
    '',
    `Оплата заказа ${order.orderCode} подтверждена. Ваши файлы и персональная PDF-лицензия готовы:`,
    '',
    itemTextBlocks.join('\n\n'),
    '',
    `Ссылки действуют 48 часов. Вы всегда можете восстановить доступ на странице заказа на ${resolvedOrigin} по email ${order.email}.`,
  ].join('\n');

  const html = `
    <div style="background:#0A0A0B;color:#F4F4F5;padding:30px;font-family:Inter,system-ui,sans-serif;border-radius:16px;">
      <p style="font-size:11px;letter-spacing:2px;color:#B9FF38;text-transform:uppercase;margin:0 0 8px;">MIRAY STORE // ${escapeHtml(order.orderCode)}</p>
      <h2 style="margin:0 0 12px;font-size:22px;color:#FFFFFF;">Ваши файлы и PDF-лицензия готовы</h2>
      <p style="margin:0 0 16px;font-size:14px;color:#D4D4D8;">Привет, ${escapeHtml(order.artistName)}! Оплата подтверждена. Скачайте ваш комплект:</p>
      ${itemHtmlBlocks.join('')}
      <p style="margin:18px 0 0;font-size:12px;color:#A1A1AA;">Если срок ссылки истечёт, восстановите доступ на сайте <a href="${escapeHtml(resolvedOrigin)}" style="color:#B9FF38;">${escapeHtml(resolvedOrigin)}</a> по вашему email.</p>
    </div>
  `;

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
      j.status = 'delivered';
      j.lastError = null;
      j.completedAt = j.completedAt || nowIso;
      o.deliveryState = 'delivered';
      o.status = 'delivered';
      o.deliveredAt = o.deliveredAt || nowIso;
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
export async function requestGuestOrderAccessRecovery({ email, orderCode = '', siteUrl = '' }) {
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
  const linksHtml = matched
    .slice(0, 10)
    .map((o) => {
      const url = buildOrderPublicUrl(resolvedOrigin, o.orderCode, rawTokens.get(o.id));
      return `<li style="margin:8px 0;"><a href="${escapeHtml(url)}" style="color:#B9FF38;font-weight:700;">${escapeHtml(o.orderCode)}</a> — ${escapeHtml(formatMoneyCents(o.totalCents, o.currency))} (${escapeHtml(o.paymentState)})</li>`;
    })
    .join('');
  const linksText = matched
    .slice(0, 10)
    .map((o) => `• ${o.orderCode}: ${buildOrderPublicUrl(resolvedOrigin, o.orderCode, rawTokens.get(o.id))}`)
    .join('\n');

  await emailSenderAdapter(storeNow, {
    to: cleanEmail,
    recipientName: matched[0].artistName,
    subject: 'MIRAY STORE — Восстановление доступа к заказам',
    text: `Вот обновлённые защищённые ссылки на ваши заказы MIRAY STORE:\n\n${linksText}\n\nЕсли вы не запрашивали восстановление, просто проигнорируйте это письмо.`,
    html: `<div style="background:#0A0A0B;color:#F4F4F5;padding:24px;font-family:Inter,sans-serif;border-radius:12px;"><h3 style="color:#FFFFFF;margin-top:0;">Восстановление доступа к заказам</h3><ul style="padding-left:18px;">${linksHtml}</ul></div>`,
    kind: 'access_recovery',
    orderId: matched[0].id,
  }).catch(() => {});

  return { sentCount: matched.length };
}

/**
 * Builds a sanitized view of an order for the protected buyer status page.
 * NEVER exposes private storage keys, other orders, or raw master URLs!
 */
export function serializeOrderForBuyer(order, store) {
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
    if (isReady) {
      for (const fileKind of item.expectedFiles || ['mp3']) {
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
      downloads: isReady ? downloads : null,
    };
  });

  const reserve = (store.exclusiveReserves || []).find(
    (r) => r.orderId === order.id && (r.status === 'active' || r.status === 'under_review')
  );

  const linkSnap = order.paymentLinkSnapshot || null;
  const canOpenPayment = Boolean(
    order.paymentState === 'awaiting_payment' && linkSnap?.url && !linkSnap?.revoked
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
