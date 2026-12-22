import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXCHANGE_MIGRATION_VERSION = 1;

export function createDefaultExchangeMethod(id) {
  if (id === 'paypal') {
    return {
      id: 'paypal',
      enabled: false,
      label: 'PayPal',
      url: '',
      urlVersion: 0,
      paypalEmail: '',
      amountMode: 'unknown', // 'manual' | 'fixed' | 'unknown'
      fixedAmountCents: null,
      currency: 'USD',
      recipientName: '',
      requireReceipt: true,
      instructions:
        'Pay as Goods & Services (commercial purchase). Do not use Friends & Family. Return here and upload your receipt for verification.',
      instructionsRu:
        'Оплатите как коммерческую покупку (Goods & Services). Не используйте Friends & Family. Затем вернитесь на эту страницу и загрузите чек для проверки.',
      feeEstimate: {
        percent: null,
        fixedCents: null,
        scope: 'per_payment', // 'per_payment' | 'per_payout'
        effectiveFrom: null,
        note: '',
      },
      updatedAt: null,
    };
  }
  return {
    id: 'stripe',
    enabled: false,
    label: 'Карта через Stripe',
    url: '',
    urlVersion: 0,
    paypalEmail: '',
    amountMode: 'unknown', // 'manual' | 'fixed' | 'unknown'
    fixedAmountCents: null,
    currency: 'USD',
    recipientName: '',
    requireReceipt: true,
    instructions:
      'Enter the exact order amount on the Stripe checkout page (available wallets like Apple Pay or Link appear on the payment page). Return here after payment and upload your receipt.',
    instructionsRu:
      'Укажите точную сумму заказа на странице Stripe (доступные кошельки, включая Apple Pay и Link, отображаются на самой платёжной странице). После оплаты вернитесь сюда и загрузите чек.',
    feeEstimate: {
      percent: null,
      fixedCents: null,
      scope: 'per_payment',
      effectiveFrom: null,
      note: '',
    },
    updatedAt: null,
  };
}

export function createDefaultExchangeSettings() {
  return {
    currency: 'USD',
    exchangerBotUrl: '',
    supportContact: '',
    allowManualLinkRequest: true,
    exclusiveReserveMinutes: 30,
    receiptRetentionDays: 90,
    methods: {
      stripe: createDefaultExchangeMethod('stripe'),
      paypal: createDefaultExchangeMethod('paypal'),
    },
    auditLog: [],
  };
}

function toMinorCents(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

function deriveLegacyPaymentState(order) {
  if (order.paymentState) return order.paymentState;
  const st = String(order.status || 'new');
  if (st === 'paid' || st === 'delivered') return 'paid';
  if (st === 'cancelled') return 'cancelled';
  if (st === 'failed') return 'rejected';
  if (st === 'refunded') return 'cancelled';
  if (st === 'pending') return 'awaiting_payment';
  return 'awaiting_payment';
}

function deriveLegacyDeliveryState(order) {
  if (order.deliveryState) return order.deliveryState;
  const st = String(order.status || 'new');
  if (st === 'delivered') return 'delivered';
  if (st === 'paid') return 'ready';
  return 'not_started';
}

export function expectedFilesForLicenseKey(licenseKey) {
  const key = String(licenseKey || 'mp3').toLowerCase();
  if (key === 'mp3') return ['mp3'];
  if (key === 'wav') return ['mp3', 'wav'];
  if (key === 'stems' || key === 'unlimited' || key === 'exclusive') {
    return ['mp3', 'wav', 'stems'];
  }
  return ['mp3'];
}

/**
 * Idempotent, non-destructive migration for MIRAY ExchangerBotAli payments,
 * Telegram owner bot state, Exclusive reservations, verified payments registry,
 * payout accounting, and durable delivery jobs.
 *
 * Preserves ALL existing orders, paid statuses, and buyer access without
 * re-sending any emails or modifying legacy commercial terms.
 */
export function applyExchangePaymentsMigration(store) {
  if (!store || typeof store !== 'object') return store;

  const defEx = createDefaultExchangeSettings();
  const rawEx = store.exchangeSettings && typeof store.exchangeSettings === 'object'
    ? store.exchangeSettings
    : {};

  const mergeMethod = (id) => {
    const defM = defEx.methods[id];
    const srcM = rawEx.methods?.[id] && typeof rawEx.methods[id] === 'object' ? rawEx.methods[id] : {};
    return {
      ...defM,
      ...srcM,
      id,
      feeEstimate: {
        ...defM.feeEstimate,
        ...(srcM.feeEstimate && typeof srcM.feeEstimate === 'object' ? srcM.feeEstimate : {}),
      },
    };
  };

  store.exchangeSettings = {
    currency: String(rawEx.currency || 'USD').toUpperCase().slice(0, 3) || 'USD',
    exchangerBotUrl: String(rawEx.exchangerBotUrl || ''),
    supportContact: String(rawEx.supportContact || ''),
    allowManualLinkRequest: rawEx.allowManualLinkRequest !== false,
    exclusiveReserveMinutes: Math.max(
      5,
      Math.min(1440, Number(rawEx.exclusiveReserveMinutes) || 30)
    ),
    receiptRetentionDays: Math.max(
      7,
      Math.min(365, Number(rawEx.receiptRetentionDays) || 90)
    ),
    offerEnabledLicenses: Array.isArray(rawEx.offerEnabledLicenses)
      ? rawEx.offerEnabledLicenses
      : ['exclusive'],
    methods: {
      stripe: mergeMethod('stripe'),
      paypal: mergeMethod('paypal'),
    },
    auditLog: Array.isArray(rawEx.auditLog) ? rawEx.auditLog.slice(0, 300) : [],
  };

  // Normalize legacy "Instant Lease Contract PDF" copy in catalog tier definitions ONLY
  // (NEVER modifies existing order snapshots or already-issued licenses!)
  if (Array.isArray(store.licenses)) {
    const cleanEn =
      'Once we verify your payment, we’ll automatically email your files and personalized PDF license.';
    const cleanRu =
      'После проверки оплаты мы автоматически отправим файлы и именную PDF-лицензию на ваш email';
    store.licenses = store.licenses.map((lic) => {
      if (!lic || typeof lic !== 'object') return lic;
      const nextFeatures = Array.isArray(lic.features)
        ? lic.features.map((f) =>
            /instant\s+lease\s+contract\s+pdf|instant\s+pdf/i.test(String(f || '')) ? cleanEn : f
          )
        : lic.features;
      const nextFeaturesRu = Array.isArray(lic.featuresRu)
        ? lic.featuresRu.map((f) => {
            const str = String(f || '');
            if (/мгновенн\S*\s+договор|instant\s+lease\s+contract\s+pdf|instant\s+pdf/i.test(str)) {
              return cleanRu;
            }
            if (/неэксклюзивная\s+коммерческая\s+очистка\s+прав/i.test(str)) {
              return 'Неэксклюзивные коммерческие права';
            }
            return f;
          })
        : lic.featuresRu;
      return {
        ...lic,
        features: nextFeatures,
        featuresRu: nextFeaturesRu,
      };
    });
  }

  // Replace verbatim legacy default paymentInstructions that promised delivery "right after payment"
  if (
    store.settings &&
    typeof store.settings.paymentInstructions === 'string' &&
    /Files & signed PDF license are delivered right after payment\./i.test(
      store.settings.paymentInstructions
    )
  ) {
    store.settings.paymentInstructions =
      'The owner verifies every payment manually before delivery. Once confirmed, clean untagged files and your personalized PDF license are automatically emailed to you and unlocked on your order page.';
  }

  store.guestHistoryCodes = Array.isArray(store.guestHistoryCodes)
    ? store.guestHistoryCodes.slice(-500)
    : [];
  store.personalDiscounts = Array.isArray(store.personalDiscounts)
    ? store.personalDiscounts
    : [];
  store.priceOffers = Array.isArray(store.priceOffers) ? store.priceOffers : [];
  let maxOfferSeq = Number(store.offerSequence) || 1000;
  for (const ofr of store.priceOffers) {
    const om = /^OF-(\d+)$/i.exec(String(ofr?.offerCode || ''));
    if (om && Number(om[1]) > maxOfferSeq) maxOfferSeq = Number(om[1]);
  }
  store.offerSequence = maxOfferSeq;

  // Monotonic sequence for MR-1042 style readable order codes
  let maxSeq = Number(store.orderSequence) || 1041;
  for (const ord of store.orders || []) {
    const m = /^MR-(\d+)$/i.exec(String(ord?.orderCode || ''));
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  store.orderSequence = maxSeq;

  store.verifiedPayments = Array.isArray(store.verifiedPayments) ? store.verifiedPayments : [];
  store.payoutBatches = Array.isArray(store.payoutBatches) ? store.payoutBatches : [];
  store.exclusiveReserves = Array.isArray(store.exclusiveReserves) ? store.exclusiveReserves : [];
  store.deliveryJobs = Array.isArray(store.deliveryJobs) ? store.deliveryJobs : [];

  const rawTg = store.telegramState && typeof store.telegramState === 'object'
    ? store.telegramState
    : {};
  store.telegramState = {
    processedUpdateIds: Array.isArray(rawTg.processedUpdateIds)
      ? rawTg.processedUpdateIds.slice(-1000)
      : [],
    actions: rawTg.actions && typeof rawTg.actions === 'object' ? rawTg.actions : {},
    pendingPrompts:
      rawTg.pendingPrompts && typeof rawTg.pendingPrompts === 'object'
        ? rawTg.pendingPrompts
        : {},
    outbox: Array.isArray(rawTg.outbox) ? rawTg.outbox.slice(-200) : [],
  };

  // Backfill orders non-destructively (keep all legacy statuses & data intact)
  if (Array.isArray(store.orders)) {
    store.orders = store.orders.map((ord) => {
      if (!ord || typeof ord !== 'object') return ord;
      const subtotalCents =
        Number.isInteger(ord.subtotalCents) ? ord.subtotalCents : toMinorCents(ord.subtotal ?? ord.total);
      const discountCents =
        Number.isInteger(ord.discountCents) ? ord.discountCents : toMinorCents(ord.discount ?? 0);
      const totalCents =
        Number.isInteger(ord.totalCents) ? ord.totalCents : toMinorCents(ord.total ?? 0);

      const items = Array.isArray(ord.items)
        ? ord.items.map((it, idx) => ({
            ...it,
            lineId: it.lineId || `line-${idx + 1}`,
            priceCents: Number.isInteger(it.priceCents) ? it.priceCents : toMinorCents(it.price ?? 0),
            expectedFiles:
              Array.isArray(it.expectedFiles) && it.expectedFiles.length > 0
                ? it.expectedFiles
                : expectedFilesForLicenseKey(it.licenseKey),
            licenseRevision: it.licenseRevision || 'v1',
          }))
        : [];

      const paymentState = deriveLegacyPaymentState(ord);
      const deliveryState = deriveLegacyDeliveryState(ord);

      return {
        ...ord,
        version: Number.isInteger(ord.version) && ord.version >= 1 ? ord.version : 1,
        currency: String(ord.currency || 'USD').toUpperCase(),
        subtotalCents,
        discountCents,
        totalCents,
        items,
        paymentState,
        deliveryState,
        paymentMethod: ord.paymentMethod || ord.paymentProvider || 'manual',
        history: Array.isArray(ord.history) ? ord.history : [],
      };
    });
  }

  // Ensure every beat has stable private asset version metadata without touching public URLs
  if (Array.isArray(store.beats)) {
    store.beats = store.beats.map((b) => {
      if (!b || typeof b !== 'object') return b;
      const baseVer = b.assetVersion || 'v1';
      return {
        ...b,
        assetVersion: baseVer,
        previewVersion: b.previewVersion || `${b.id || 'beat'}-preview-${baseVer}`,
        waveformFor: b.waveformFor || b.previewVersion || `${b.id || 'beat'}-preview-${baseVer}`,
      };
    });
  }

  store.schemaVersion = Math.max(Number(store.schemaVersion) || 0, EXCHANGE_MIGRATION_VERSION);
  return store;
}

// Allow running directly as a CLI migration: `node server/migrations/exchangePaymentsMigration.js`
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const storageRoot = process.env.DATA_ROOT
    ? path.resolve(process.env.DATA_ROOT)
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dataDir = path.join(storageRoot, 'data');
  const storeFile = path.join(dataDir, 'store.json');

  for (const rel of [
    'data',
    'private',
    path.join('private', 'receipts'),
    path.join('private', 'pdfs'),
    path.join('private', 'masters'),
  ]) {
    const dir = path.join(storageRoot, rel);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }

  if (fs.existsSync(storeFile)) {
    const raw = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
    const backupFile = `${storeFile}.pre-exchange-${Date.now()}.bak`;
    fs.copyFileSync(storeFile, backupFile);
    const migrated = applyExchangePaymentsMigration(raw);
    const tmp = `${storeFile}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(migrated, null, 2), 'utf8');
    fs.renameSync(tmp, storeFile);
    console.log(
      `[MIRAY MIGRATION] Migrated ${storeFile} to schemaVersion=${migrated.schemaVersion} (orders: ${migrated.orders?.length || 0}, backup: ${path.basename(backupFile)}).`
    );
  } else {
    console.log(`[MIRAY MIGRATION] No store.json at ${storeFile} yet; private directories initialized.`);
  }
}
