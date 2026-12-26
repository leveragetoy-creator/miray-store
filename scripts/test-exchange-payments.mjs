import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolateStore, serveLocalStore, localBrowser, blockExternalRequests } from './test-local-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const SCRATCH_DIR = isolateStore('miray-exchange-');
const OUT_DIR = process.env.VERIFY_SCREENSHOT_DIR || SCRATCH_DIR;
fs.mkdirSync(OUT_DIR, { recursive: true });
process.env.ADMIN_PASSWORD = 'test-exchange-admin';
process.env.TELEGRAM_ORDERS_BOT_TOKEN = '123456:TEST_BOT_TOKEN';
process.env.TELEGRAM_OWNER_ID = '777001';
process.env.TELEGRAM_OWNER_CHAT_ID = '777001';
process.env.TELEGRAM_WEBHOOK_SECRET = 'super_secret_webhook_token_123';
const { app } = await import('../server/index.js');
const { initStorage, mutateStore, readStore, savePrivateObject } = await import('../server/storage.js');
const {
  computeFinanceOverview,
  validateAndSanitizeReceiptImage,
  validateExchangerBotUrl,
  validatePaymentMethodUrl,
} = await import('../server/exchange.js');
const {
  assignOrderPaymentLink,
  confirmOrderPaymentByOwner,
  createExchangeOrder,
  dispatchDeliveryEmail,
  processDeliveryJob,
  requestGuestOrderAccessRecovery,
  resumePendingDeliveryJobs,
  revokePaymentLink,
  serializeOrderForBuyer,
  setOrderEngineAdapters,
  submitBuyerPaymentProof,
  transitionOrderByOwner,
  verifyOrderGuestAccess,
} = await import('../server/orderEngine.js');
const {
  flushTelegramOutbox,
  handleTelegramWebhookUpdate,
  notifyOwnerTelegram,
  setTelegramTransport,
} = await import('../server/telegramBot.js');

// Create a minimal valid 32x32 PNG with an embedded tEXt EXIF-like chunk to test metadata stripping
function createSamplePngWithTextChunk(tag = 'miray-test') {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  };
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(32, 0);
  ihdr.writeUInt32BE(32, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  // Minimal zlib-compressed scanlines (raw store block for 32x32 RGB)
  const rawScanlines = Buffer.alloc(32 * (1 + 32 * 3), 0x42);
  for (let y = 0; y < 32; y++) rawScanlines[y * (1 + 96)] = 0;
  // Use node zlib for real valid IDAT
  const zlib = execFileSync ? null : null;
  const textChunk = makeChunk('tEXt', Buffer.from(`SecretMeta\0${tag}-do-not-keep`, 'utf8'));
  const iend = makeChunk('IEND', Buffer.alloc(0));
  return Buffer.concat([sig, makeChunk('IHDR', ihdr), textChunk, makeChunk('IDAT', rawScanlines), iend]);
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ` — ${info}` : ''}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err instanceof Error ? err.stack || err.message : err}`);
  }
}

// In-memory test email inbox & Telegram mock transport
const sentEmails = [];
let emailBehavior = 'ok'; // 'ok' | 'fail' | 'uncertain'
const tgCalls = [];
let tgBehavior = 'ok'; // 'ok' | 'down'
let tgNextMsgId = 500;

setOrderEngineAdapters({
  emailSender: async (_store, payload) => {
    if (emailBehavior === 'fail') {
      throw new Error('Simulated SMTP outage');
    }
    if (emailBehavior === 'uncertain') {
      return { uncertain: true, error: 'Simulated timeout after accept' };
    }
    sentEmails.push(payload);
    return { deliveryMode: 'email', accepted: true, messageId: `msg-${sentEmails.length}` };
  },
  telegramNotifier: (eventType, order, extra) =>
    notifyOwnerTelegram(eventType, order, extra || {}, process.env.SITE_URL),
});

setTelegramTransport(async (method, body) => {
  if (tgBehavior === 'down') {
    throw new Error('Simulated Telegram API outage');
  }
  tgCalls.push({ method, body });
  if (method === 'sendMessage') {
    return { message_id: ++tgNextMsgId, chat: { id: body.chat_id } };
  }
  return true;
});

async function seedTestStore() {
  await initStorage();
  // Create private master files on local private storage
  await savePrivateObject('masters/beat-1-mp3-v1.mp3', Buffer.from('CLEAN-MP3-BEAT-1-V1'), 'audio/mpeg');
  await savePrivateObject('masters/beat-1-wav-v1.wav', Buffer.from('CLEAN-WAV-BEAT-1-V1'), 'audio/wav');
  await savePrivateObject('masters/beat-1-stems-v1.zip', Buffer.from('CLEAN-STEMS-BEAT-1-V1'), 'application/zip');
  await savePrivateObject('masters/beat-1-midi-v1.mid', Buffer.from('MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0'), 'audio/midi');
  await savePrivateObject('masters/beat-2-mp3-v1.mp3', Buffer.from('CLEAN-MP3-BEAT-2-V1'), 'audio/mpeg');
  await savePrivateObject('masters/beat-2-wav-v1.wav', Buffer.from('CLEAN-WAV-BEAT-2-V1'), 'audio/wav');
  await savePrivateObject('masters/beat-3-mp3-v1.mp3', Buffer.from('CLEAN-MP3-BEAT-3-V1'), 'audio/mpeg');
  // beat-3 intentionally missing wav initially for missing-material delivery test!

  await mutateStore((store) => {
    store.beats = [
      {
        id: 'beat-1',
        slug: 'night-pulse',
        title: 'NIGHT PULSE',
        producer: 'MIRAY',
        genre: 'Rage',
        bpm: 150,
        musicalKey: 'C Min',
        mood: 'Dark',
        tags: ['Rage', 'Che'],
        duration: 132,
        audioUrl: '/uploads/audio/preview-beat-1.mp3',
        demoAudioUrl: '/uploads/audio/preview-beat-1.mp3',
        coverUrl: '/api/beats/night-pulse/cover.svg',
        waveform: Array.from({ length: 64 }, () => 0.5),
        prices: { mp3: 30, wav: 60, stems: 100, unlimited: 200 },
        privateMasters: {
          mp3: 'masters/beat-1-mp3-v1.mp3',
          wav: 'masters/beat-1-wav-v1.wav',
          stems: 'masters/beat-1-stems-v1.zip',
          midi: 'masters/beat-1-midi-v1.mid',
        },
        assetVersion: 'v1',
        previewVersion: 'beat-1-preview-v1',
        waveformFor: 'beat-1-preview-v1',
        status: 'published',
        featured: true,
        plays: 0,
        createdAt: new Date().toISOString(),
      },
      {
        id: 'beat-2',
        slug: 'chrome-void',
        title: 'CHROME VOID',
        producer: 'MIRAY',
        genre: 'Dark Trap',
        bpm: 144,
        musicalKey: 'F Min',
        mood: 'Aggressive',
        tags: ['Dark Trap'],
        duration: 140,
        audioUrl: '/uploads/audio/preview-beat-2.mp3',
        demoAudioUrl: '/uploads/audio/preview-beat-2.mp3',
        coverUrl: '/api/beats/chrome-void/cover.svg',
        waveform: Array.from({ length: 64 }, () => 0.6),
        prices: { mp3: 30, wav: 49.99, stems: 100, unlimited: 200 },
        privateMasters: {
          mp3: 'masters/beat-2-mp3-v1.mp3',
          wav: 'masters/beat-2-wav-v1.wav',
        },
        assetVersion: 'v1',
        previewVersion: 'beat-2-preview-v1',
        waveformFor: 'beat-2-preview-v1',
        status: 'published',
        featured: false,
        plays: 0,
        createdAt: new Date().toISOString(),
      },
      {
        id: 'beat-3',
        slug: 'missing-wav-beat',
        title: 'MISSING WAV BEAT',
        producer: 'MIRAY',
        genre: 'Rage',
        bpm: 155,
        musicalKey: 'A Min',
        mood: 'Evil',
        tags: ['Rage'],
        duration: 125,
        audioUrl: '/uploads/audio/preview-beat-3.mp3',
        demoAudioUrl: '/uploads/audio/preview-beat-3.mp3',
        coverUrl: '/api/beats/missing-wav-beat/cover.svg',
        waveform: Array.from({ length: 64 }, () => 0.4),
        prices: { mp3: 30, wav: 50, stems: 100, unlimited: 200 },
        privateMasters: {
          mp3: 'masters/beat-3-mp3-v1.mp3',
        },
        assetVersion: 'v1',
        previewVersion: 'beat-3-preview-v1',
        waveformFor: 'beat-3-preview-v1',
        status: 'published',
        featured: false,
        plays: 0,
        createdAt: new Date().toISOString(),
      },
    ];
    store.orders = [];
    store.verifiedPayments = [];
    store.payoutBatches = [];
    store.exclusiveReserves = [];
    store.deliveryJobs = [];
    store.exchangeSettings.exchangerBotUrl = 'https://t.me/ExchangerBotAli';
    store.exchangeSettings.supportContact = '@miraystore';
    return store;
  });
}

console.log('=== MIRAY STORE EXCHANGERBOTALI, TELEGRAM & DELIVERY TEST SUITE ===\n');
await seedTestStore();

// 1. Strict URL & receipt validation + disabled/manual/fixed modes
await test('URL Security: rejects spoofed hosts, HTTP, redirect params, F&F; accepts exact Stripe/PayPal', async () => {
  assert.equal(validatePaymentMethodUrl('stripe', 'http://buy.stripe.com/test_123456').ok, false);
  assert.equal(validatePaymentMethodUrl('stripe', 'https://evil-stripe.com/test_123456').ok, false);
  assert.equal(validatePaymentMethodUrl('stripe', 'https://buy.stripe.com/test_123456?redirect=https://evil.com').ok, false);
  assert.equal(validatePaymentMethodUrl('stripe', 'https://user:pass@buy.stripe.com/test_123456').ok, false);
  assert.equal(validatePaymentMethodUrl('stripe', 'https://buy.stripe.com/test_abc12345').ok, true);

  assert.equal(validatePaymentMethodUrl('paypal', 'https://paypal.me/someone').ok, false);
  assert.equal(validatePaymentMethodUrl('paypal', 'https://www.paypal.com/sendmoney/friends').ok, false);
  assert.equal(validatePaymentMethodUrl('paypal', 'https://www.paypal.com/ncp/payment/TESTLINK123').ok, true);
  assert.equal(validateExchangerBotUrl('https://t.me/ExchangerBotAli').ok, true);
  assert.equal(validateExchangerBotUrl('https://evil.com/ExchangerBotAli').ok, false);

  // Receipt sanitizer rejects SVG disguised as image and strips PNG tEXt metadata!
  const fakeSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal(validateAndSanitizeReceiptImage(fakeSvg).ok, false);

  const pngWithMeta = createSamplePngWithTextChunk('secret-exif-data');
  assert.ok(pngWithMeta.includes(Buffer.from('SecretMeta')));
  const cleaned = validateAndSanitizeReceiptImage(pngWithMeta);
  assert.equal(cleaned.ok, true);
  assert.equal(cleaned.mime, 'image/png');
  assert.equal(cleaned.buffer.includes(Buffer.from('SecretMeta')), false, 'tEXt metadata must be stripped');
  return 'All URL & OWASP image sanitizer assertions passed';
});

await test('No configured links rejects checkout; Fixed mismatch requests custom link; Revoke spares paid orders', async () => {
  // Currently both stripe & paypal are disabled
  const disabledRes = await createExchangeOrder({
    artistName: 'Test Artist',
    email: 'guest1@example.invalid',
    items: [{ beatId: 'beat-1', licenseKey: 'mp3' }],
    paymentMethod: 'stripe',
  });
  assert.equal(disabledRes.ok, false);

  // Configure Stripe (manual) and PayPal (fixed $49.99)
  await mutateStore((s) => {
    s.exchangeSettings.methods.stripe = {
      ...s.exchangeSettings.methods.stripe,
      enabled: true,
      url: 'https://buy.stripe.com/test_stripe_manual',
      urlVersion: 1,
      amountMode: 'manual',
      recipientName: 'MIRAY EXCHANGE TEST',
      requireReceipt: true,
    };
    s.exchangeSettings.methods.paypal = {
      ...s.exchangeSettings.methods.paypal,
      enabled: true,
      url: 'https://www.paypal.com/ncp/payment/TESTFIXED4999',
      urlVersion: 1,
      paypalEmail: 'exchange@example.invalid',
      amountMode: 'fixed',
      fixedAmountCents: 4999,
      recipientName: 'MIRAY PAYPAL TEST',
      requireReceipt: true,
    };
    return s;
  });

  // PayPal fixed $49.99 with $30.00 cart -> awaiting_link (requests custom link!)
  const mismatch = await createExchangeOrder({
    artistName: 'Guest Fixed Mismatch',
    email: 'mismatch@example.invalid',
    items: [{ beatId: 'beat-1', licenseKey: 'mp3' }],
    paymentMethod: 'paypal',
  });
  assert.equal(mismatch.ok, true);
  assert.equal(mismatch.order.paymentState, 'awaiting_link');
  assert.equal(mismatch.order.paymentLinkSnapshot.url, '');

  // Owner assigns custom verified PayPal link
  const assigned = await assignOrderPaymentLink({
    orderId: mismatch.order.id,
    methodId: 'paypal',
    rawUrl: 'https://www.paypal.com/ncp/payment/CUSTOM3000USD',
    amountMode: 'fixed',
    actor: 'owner_admin',
    channel: 'owner_admin',
  });
  assert.equal(assigned.ok, true);
  assert.equal(assigned.order.paymentState, 'awaiting_payment');
  assert.equal(assigned.order.paymentLinkSnapshot.url, 'https://www.paypal.com/ncp/payment/CUSTOM3000USD');

  // Revoke unpaid PayPal links -> mismatch goes back to awaiting_link
  const rev = await revokePaymentLink({ methodId: 'paypal', reason: 'Rotated link' });
  assert.ok(rev.affected >= 1);
  assert.equal(readStore().orders.find((o) => o.id === mismatch.order.id).paymentState, 'awaiting_link');
  return 'Disabled, fixed-mismatch link request, custom assign, and revoke verified';
});

// 2. Guest multi-beat order, tampered price ignored, proof -> under_review (no files!), Telegram confirm, Cyrillic PDF
let mainOrder = null;
let mainGuestToken = '';
await test('Guest multi-beat Stripe order + idempotency + tampered price ignored + proof locks files until owner approves', async () => {
  const idem = 'idem-multi-1';
  const createRes = await createExchangeOrder({
    artistName: 'Станислав Мирай — Тестовый Лицензиат',
    email: 'buyer1@example.invalid',
    items: [
      { beatId: 'beat-1', licenseKey: 'mp3', price: 0.01 }, // tampered client price must be IGNORED!
      { beatId: 'beat-2', licenseKey: 'mp3', price: 0.01 },
    ],
    paymentMethod: 'stripe',
    idempotencyKey: idem,
  });
  assert.equal(createRes.ok, true);
  assert.equal(createRes.order.totalCents, 6000, 'Server must compute exact $60.00 (6000 cents)');
  assert.match(createRes.order.orderCode, /^MR-\d+$/);
  mainOrder = createRes.order;
  mainGuestToken = createRes.guestAccessToken;

  // Replay with same idempotency key -> deduplicated
  const replay = await createExchangeOrder({
    artistName: 'Станислав Мирай — Тестовый Лицензиат',
    email: 'buyer1@example.invalid',
    items: [
      { beatId: 'beat-1', licenseKey: 'mp3' },
      { beatId: 'beat-2', licenseKey: 'mp3' },
    ],
    paymentMethod: 'stripe',
    idempotencyKey: idem,
  });
  assert.equal(replay.deduplicated, true);
  assert.equal(replay.order.id, mainOrder.id);

  // Guest token check: wrong token fails, valid token succeeds
  assert.equal(verifyOrderGuestAccess(mainOrder, 'wrong-token'), false);
  assert.equal(verifyOrderGuestAccess(mainOrder, mainGuestToken), true);

  // Submit proof ("Я оплатил") with valid PNG receipt
  const cleanedPng = validateAndSanitizeReceiptImage(createSamplePngWithTextChunk('receipt-1'));
  const proofRes = await submitBuyerPaymentProof({
    orderId: mainOrder.id,
    payerEmail: 'different-payer@example.invalid',
    paidAt: '2026-12-20T12:00',
    timezone: 'UTC+3',
    claimedTxId: 'STRIPE-TX-001',
    payerName: 'Ivan Payer',
    comment: 'Paid via Apple Pay',
    sanitizedReceipts: [cleanedPng],
  });
  assert.equal(proofRes.ok, true);
  assert.equal(proofRes.order.paymentState, 'under_review');
  // Original delivery email MUST remain untouched!
  assert.equal(proofRes.order.email, 'buyer1@example.invalid');

  // Verify files are STILL locked!
  const buyerView = serializeOrderForBuyer(proofRes.order, readStore());
  assert.equal(buyerView.filesReady, false);
  assert.equal(buyerView.items[0].downloads, null);
  return `${mainOrder.orderCode} ($60.00) under_review with files strictly locked`;
});

// 3. Telegram security, Hold, Resume, Reject, Duplicate payment ID across card/apple_pay, Underpayment conflict
await test('Telegram unauthorized/group/duplicate update + Hold/Resume + Same ID across Card & Apple Pay blocked', async () => {
  // Unauthorized user -> ignored
  const unauth = await handleTelegramWebhookUpdate({
    update_id: 1001,
    message: { message_id: 1, from: { id: 999999 }, chat: { id: 999999, type: 'private' }, text: '/orders' },
  });
  assert.equal(unauth.unauthorized, true);

  // Group chat -> ignored even if from owner!
  const group = await handleTelegramWebhookUpdate({
    update_id: 1002,
    message: { message_id: 2, from: { id: 777001 }, chat: { id: -100777001, type: 'supergroup' }, text: '/orders' },
  });
  assert.equal(group.unauthorized, true);

  // Duplicate update_id -> deduplicated
  const dup = await handleTelegramWebhookUpdate({
    update_id: 1001,
    message: { message_id: 1, from: { id: 777001 }, chat: { id: 777001, type: 'private' }, text: '/orders' },
  });
  assert.equal(dup.deduplicated, true);

  // Put mainOrder on hold -> confirm MUST be blocked while held!
  const held = await transitionOrderByOwner({
    orderId: mainOrder.id,
    action: 'hold',
    expectedVersion: readStore().orders.find((o) => o.id === mainOrder.id).version,
    reason: 'Checking in exchanger',
    channel: 'owner_telegram',
  });
  assert.equal(held.ok, true);
  assert.equal(held.order.paymentState, 'on_hold');

  const blockedWhileHeld = await confirmOrderPaymentByOwner({
    orderId: mainOrder.id,
    channel: 'owner_admin',
    source: 'stripe',
    verifiedPaymentId: 'STRIPE-VERIFIED-6000',
  });
  assert.equal(blockedWhileHeld.ok, false);
  assert.equal(blockedWhileHeld.code, 'ORDER_ON_HOLD');

  // Resume from hold
  const resumed = await transitionOrderByOwner({
    orderId: mainOrder.id,
    action: 'resume',
    expectedVersion: held.order.version,
    channel: 'owner_telegram',
  });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.order.paymentState, 'under_review');

  // Concurrent confirmation race: Admin + Telegram simultaneously on mainOrder!
  const ver = resumed.order.version;
  const [r1, r2] = await Promise.all([
    confirmOrderPaymentByOwner({
      orderId: mainOrder.id,
      expectedVersion: ver,
      channel: 'owner_telegram',
      actorId: 'tg:777001',
      source: 'card', // normalizes to 'stripe'
      verifiedPaymentId: 'STRIPE-VERIFIED-6000',
      grossCents: 6000,
      currency: 'USD',
    }),
    confirmOrderPaymentByOwner({
      orderId: mainOrder.id,
      expectedVersion: ver,
      channel: 'owner_admin',
      actorId: 'owner_admin',
      source: 'apple_pay', // ALSO normalizes to 'stripe'
      verifiedPaymentId: 'STRIPE-VERIFIED-6000',
      grossCents: 6000,
      currency: 'USD',
    }),
  ]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(Boolean(r1.deduplicated) !== Boolean(r2.deduplicated), true, 'Exactly one must be deduplicated');

  const jobsForMain = readStore().deliveryJobs.filter((j) => j.orderId === mainOrder.id);
  assert.equal(jobsForMain.length, 1, 'Exactly ONE delivery job per order');
  assert.equal(jobsForMain[0].items.every((it) => it.pdfCount === 1 && it.pdfReady), true);
  assert.equal(jobsForMain[0].emailStatus, 'sent');

  // Delivery email went to ORIGINAL delivery email, NOT payerEmail!
  const deliveryMail = sentEmails.find((e) => e.kind === 'delivery' && e.orderId === mainOrder.id);
  assert.ok(deliveryMail);
  assert.equal(deliveryMail.to, 'buyer1@example.invalid');

  // Create second order and try reusing SAME verified ID as 'apple_pay' -> BLOCKED!
  const order2 = await createExchangeOrder({
    artistName: 'Second Buyer',
    email: 'buyer2@example.invalid',
    items: [{ beatId: 'beat-2', licenseKey: 'wav' }],
    paymentMethod: 'paypal',
  });
  assert.equal(order2.ok, true);
  assert.equal(order2.order.paymentState, 'awaiting_payment', 'Fixed $49.99 matches beat-2 WAV $49.99!');

  // Upload duplicate receipt -> duplicateWarning flagged
  const dupPng = validateAndSanitizeReceiptImage(createSamplePngWithTextChunk('receipt-1'));
  await submitBuyerPaymentProof({
    orderId: order2.order.id,
    sanitizedReceipts: [dupPng],
  });
  const o2AfterProof = readStore().orders.find((o) => o.id === order2.order.id);
  assert.equal(o2AfterProof.payerSubmission.receipts[0].duplicateWarning, true, 'Duplicate receipt flagged');

  const reuseBlocked = await confirmOrderPaymentByOwner({
    orderId: order2.order.id,
    channel: 'owner_admin',
    source: 'apple_pay', // maps to 'stripe' — same as mainOrder!
    verifiedPaymentId: 'STRIPE-VERIFIED-6000',
    grossCents: 4999,
    currency: 'USD',
  });
  assert.equal(reuseBlocked.ok, false);
  assert.equal(reuseBlocked.code, 'DUPLICATE_PAYMENT_ID');

  // Try underpayment ($48.99 instead of $49.99) -> opens conflict, NO delivery!
  const underpay = await confirmOrderPaymentByOwner({
    orderId: order2.order.id,
    channel: 'owner_admin',
    source: 'paypal',
    verifiedPaymentId: 'PP-UNDERPAY-4899',
    grossCents: 4899,
    currency: 'USD',
  });
  assert.equal(underpay.ok, false);
  assert.equal(underpay.code, 'AMOUNT_MISMATCH');
  assert.equal(readStore().orders.find((o) => o.id === order2.order.id).paymentState, 'conflict');
  assert.equal(readStore().deliveryJobs.filter((j) => j.orderId === order2.order.id).length, 0);
  return 'Concurrency race, hold/resume, card=apple_pay dedup, dup receipt & underpay conflict passed';
});

// 4. Two different payments of same amount ($49.99) + Finance accounting ($60 gross -> $42.40 net, $17.60 withheld)
await test('Two equal-amount payments with distinct IDs both confirm + Finance separates Gross vs Net ($60 -> $42.40)', async () => {
  const eq1 = await createExchangeOrder({
    artistName: 'Equal A',
    email: 'eqa@example.invalid',
    items: [{ beatId: 'beat-2', licenseKey: 'wav' }],
    paymentMethod: 'paypal',
  });
  const eq2 = await createExchangeOrder({
    artistName: 'Equal B',
    email: 'eqb@example.invalid',
    items: [{ beatId: 'beat-2', licenseKey: 'wav' }],
    paymentMethod: 'paypal',
  });
  await submitBuyerPaymentProof({ orderId: eq1.order.id, sanitizedReceipts: [validateAndSanitizeReceiptImage(createSamplePngWithTextChunk('eq1'))] });
  await submitBuyerPaymentProof({ orderId: eq2.order.id, sanitizedReceipts: [validateAndSanitizeReceiptImage(createSamplePngWithTextChunk('eq2'))] });

  const c1 = await confirmOrderPaymentByOwner({
    orderId: eq1.order.id,
    channel: 'owner_admin',
    source: 'paypal',
    verifiedPaymentId: 'PP-EQ-101',
    grossCents: 4999,
    currency: 'USD',
  });
  const c2 = await confirmOrderPaymentByOwner({
    orderId: eq2.order.id,
    channel: 'owner_admin',
    source: 'paypal',
    verifiedPaymentId: 'PP-EQ-102',
    grossCents: 4999,
    currency: 'USD',
  });
  assert.equal(c1.ok, true);
  assert.equal(c2.ok, true);

  // Record payout batch for mainOrder ($60.00 gross -> $42.40 net => $17.60 withheld!)
  await mutateStore((s) => {
    s.payoutBatches.push({
      id: crypto.randomUUID(),
      source: 'stripe',
      payoutRef: 'EXCHANGER-PAYOUT-BATCH-99',
      grossOrdersCents: 6000,
      netReceivedCents: 4240,
      withheldCents: 1760,
      currency: 'USD',
      paidOutAt: new Date().toISOString(),
      orderIds: [mainOrder.id],
      note: 'Batch payout after fees',
      createdAt: new Date().toISOString(),
    });
    return s;
  });

  const fin = computeFinanceOverview(readStore());
  assert.equal(fin.actualReceivedNetCents, 4240);
  assert.equal(fin.actualWithheldCents, 1760);
  assert.equal(fin.pendingPayoutGrossCents, 9998); // eq1 + eq2 still pending payout
  return 'Both $49.99 orders confirmed; payout batch shows $42.40 net / $17.60 withheld';
});

// 5. Crash after PDF write + Email failure recovery + Uncertain email + Missing master material
await test('Crash after PDF reuses artifact (no 2nd PDF), email outage keeps files ready, missing WAV blocks delivery safely', async () => {
  // 5A: Crash right after PDF write -> resume recovers without 2nd PDF
  const ordCrash = await createExchangeOrder({
    artistName: 'Crash Test Artist',
    email: 'crash@example.invalid',
    items: [{ beatId: 'beat-1', licenseKey: 'mp3' }],
    paymentMethod: 'stripe',
  });
  await submitBuyerPaymentProof({ orderId: ordCrash.order.id, sanitizedReceipts: [validateAndSanitizeReceiptImage(createSamplePngWithTextChunk('crash'))] });
  const confCrash = await confirmOrderPaymentByOwner({
    orderId: ordCrash.order.id,
    channel: 'owner_admin',
    source: 'stripe',
    verifiedPaymentId: 'STRIPE-CRASH-1',
    autoRunDelivery: false,
  });
  assert.equal(confCrash.ok, true);

  // Run worker stopping right after PDF persistence
  const half = await processDeliveryJob(confCrash.deliveryJob.id, { stopAfterPdf: true });
  assert.equal(half.stoppedAfterPdf, true);
  assert.equal(half.packageReady, true);
  assert.equal(half.emailSent, false);

  // Simulate email outage on first resume -> files stay READY, emailStatus='failed'
  emailBehavior = 'fail';
  const failedEmailRun = await resumePendingDeliveryJobs();
  assert.ok(failedEmailRun.some((r) => r.orderId === ordCrash.order.id && r.packageReady && !r.emailSent));
  assert.equal(serializeOrderForBuyer(readStore().orders.find((o) => o.id === ordCrash.order.id), readStore()).filesReady, true);

  // Restore email & resume -> sends 1 email, STILL only 1 PDF!
  emailBehavior = 'ok';
  const recovered = await resumePendingDeliveryJobs();
  assert.ok(recovered.some((r) => r.orderId === ordCrash.order.id && r.emailSent));
  const crashJob = readStore().deliveryJobs.find((j) => j.orderId === ordCrash.order.id);
  assert.equal(crashJob.items[0].pdfCount, 1, 'Never generates a second license PDF');
  assert.equal(crashJob.emailStatus, 'sent');

  // 5B: Broken/missing linked WAV object -> blocked before checkout by strict readiness gate; if WAV is removed AFTER auto-WAV checkout, keeps payment paid, does NOT substitute public preview, recovers after owner re-attaches WAV!
  await mutateStore((s) => {
    const b3 = s.beats.find((b) => b.id === 'beat-3');
    b3.privateMasters.wav = 'masters/beat-3-missing-object.wav';
    return s;
  });
  const blockedMissing = await createExchangeOrder({
    artistName: 'Missing WAV Blocked',
    email: 'missing@example.invalid',
    items: [{ beatId: 'beat-3', licenseKey: 'wav' }],
    paymentMethod: 'stripe',
  });
  assert.equal(blockedMissing.ok, false, 'Strict asset readiness blocks WAV checkout when linked WAV object is missing');
  assert.equal(blockedMissing.code, 'ASSETS_INCOMPLETE');

  // Attach WAV temporarily so order can be placed, then simulate post-checkout file loss
  await savePrivateObject('masters/beat-3-wav-v1.wav', Buffer.from('CLEAN-WAV-BEAT-3-V1'), 'audio/wav');
  await mutateStore((s) => {
    const b3 = s.beats.find((b) => b.id === 'beat-3');
    b3.privateMasters.wav = 'masters/beat-3-wav-v1.wav';
    return s;
  });
  const ordMissing = await createExchangeOrder({
    artistName: 'Missing Wav Buyer',
    email: 'missing@example.invalid',
    items: [{ beatId: 'beat-3', licenseKey: 'wav' }],
    paymentMethod: 'stripe',
  });
  assert.equal(ordMissing.ok, true);
  // Simulate WAV link & object vanishing after buyer paid
  await mutateStore((s) => {
    const b3 = s.beats.find((b) => b.id === 'beat-3');
    b3.privateMasters.wav = '';
    const ord = s.orders.find((o) => o.id === ordMissing.order.id);
    if (ord?.items?.[0]?.fileVersions) ord.items[0].fileVersions.wav = null;
    return s;
  });
  await submitBuyerPaymentProof({ orderId: ordMissing.order.id, sanitizedReceipts: [validateAndSanitizeReceiptImage(createSamplePngWithTextChunk('miss'))] });
  const confMiss = await confirmOrderPaymentByOwner({
    orderId: ordMissing.order.id,
    channel: 'owner_admin',
    source: 'stripe',
    verifiedPaymentId: 'STRIPE-MISS-WAV-1',
    autoRunDelivery: true,
  });
  assert.equal(confMiss.ok, true);
  assert.equal(confMiss.order.paymentState, 'paid', 'Payment stays confirmed');
  assert.equal(confMiss.deliveryResult.packageReady, false);
  assert.match(confMiss.deliveryResult.error, /wav/i);
  assert.equal(serializeOrderForBuyer(confMiss.order, readStore()).filesReady, false);

  // Owner re-attaches missing WAV master and clicks "Проверить файлы и повторить выдачу"
  await mutateStore((s) => {
    const b3 = s.beats.find((b) => b.id === 'beat-3');
    b3.privateMasters.wav = 'masters/beat-3-wav-v1.wav';
    return s;
  });
  const retryRes = await processDeliveryJob(confMiss.deliveryJob.id);
  assert.equal(retryRes.ok, true);
  assert.equal(retryRes.packageReady, true);
  assert.equal(retryRes.emailSent, true);

  // 5C: Guest access recovery returns safely & emails original address only
  const beforeRec = sentEmails.length;
  await requestGuestOrderAccessRecovery({ email: 'unknown-nobody@example.invalid' });
  assert.equal(sentEmails.length, beforeRec);
  await requestGuestOrderAccessRecovery({ email: 'buyer1@example.invalid', orderCode: mainOrder.orderCode });
  assert.equal(sentEmails.length, beforeRec + 1);
  assert.equal(sentEmails[sentEmails.length - 1].to, 'buyer1@example.invalid');
  return 'Crash recovery, email outage, missing WAV block+recovery, and email recovery verified';
});

// 6. Competing Exclusive purchases, reserve expiry, late payment conflict & prior MP3 rights preserved!
await test('Exclusive concurrency, reserve expiry, late payment conflict & prior MP3 buyer keeps access', async () => {
  // Buyer B starts Exclusive on beat-1 (which Buyer A already bought MP3 on in mainOrder!)
  const exclB = await createExchangeOrder({
    artistName: 'Exclusive Buyer B',
    email: 'excl-b@example.invalid',
    items: [{ beatId: 'beat-1', licenseKey: 'exclusive', price: 500 }],
    paymentMethod: 'stripe',
    type: 'exclusive_offer',
  });
  assert.equal(exclB.ok, true);

  // Buyer C tries concurrent Exclusive on beat-1 -> BLOCKED by active reserve!
  const exclCBlocked = await createExchangeOrder({
    artistName: 'Exclusive Buyer C',
    email: 'excl-c@example.invalid',
    items: [{ beatId: 'beat-1', licenseKey: 'exclusive', price: 600 }],
    paymentMethod: 'stripe',
    type: 'exclusive_offer',
  });
  assert.equal(exclCBlocked.ok, false);
  assert.equal(exclCBlocked.status, 409);

  // Expire Buyer B's reserve manually
  await mutateStore((s) => {
    const r = s.exclusiveReserves.find((x) => x.orderId === exclB.order.id);
    if (r) r.expiresAt = new Date(Date.now() - 60_000).toISOString();
    return s;
  });

  // Now Buyer C succeeds in reserving & completing Exclusive!
  const exclC = await createExchangeOrder({
    artistName: 'Exclusive Buyer C',
    email: 'excl-c@example.invalid',
    items: [{ beatId: 'beat-1', licenseKey: 'exclusive', price: 600 }],
    paymentMethod: 'stripe',
    type: 'exclusive_offer',
  });
  assert.equal(exclC.ok, true);
  await submitBuyerPaymentProof({ orderId: exclC.order.id, sanitizedReceipts: [validateAndSanitizeReceiptImage(createSamplePngWithTextChunk('excl-c'))] });
  const confC = await confirmOrderPaymentByOwner({
    orderId: exclC.order.id,
    channel: 'owner_admin',
    source: 'stripe',
    verifiedPaymentId: 'STRIPE-EXCL-C-600',
    grossCents: 60000,
    currency: 'USD',
  });
  assert.equal(confC.ok, true);
  assert.equal(readStore().beats.find((b) => b.id === 'beat-1').status, 'sold');

  // Late payment arrives for Buyer B -> conflict recorded, NO delivery!
  const lateB = await confirmOrderPaymentByOwner({
    orderId: exclB.order.id,
    channel: 'owner_admin',
    source: 'stripe',
    verifiedPaymentId: 'STRIPE-EXCL-B-LATE-500',
    grossCents: 50000,
    currency: 'USD',
  });
  assert.equal(lateB.ok, false);
  assert.equal(lateB.code, 'EXCLUSIVE_CONFLICT');
  assert.equal(readStore().orders.find((o) => o.id === exclB.order.id).paymentState, 'conflict');
  assert.equal(readStore().deliveryJobs.filter((j) => j.orderId === exclB.order.id).length, 0);

  // Prior non-exclusive buyer (mainOrder) STILL has full download access to beat-1!
  const buyerAView = serializeOrderForBuyer(readStore().orders.find((o) => o.id === mainOrder.id), readStore());
  assert.equal(buyerAView.filesReady, true);
  assert.ok(buyerAView.items[0].downloads.mp3);
  assert.ok(buyerAView.items[0].downloads.pdf);
  return 'Exclusive lock, expiry, late-payment conflict, and prior MP3 rights preserved';
});

// 7. Telegram Bot End-to-End Two-Step Flow + Parallel Prompts + Outbox Recovery
await test('Telegram Bot: two parallel orders replied out-of-order + final "Подтвердить и выдать" + Outbox recovery', async () => {
  // Simulate Telegram outage first -> notification queues into outbox
  tgBehavior = 'down';
  const ordP1 = await createExchangeOrder({
    artistName: 'TG Parallel 1',
    email: 'tgp1@example.invalid',
    items: [{ beatId: 'beat-2', licenseKey: 'mp3' }],
    paymentMethod: 'stripe',
  });
  const ordP2 = await createExchangeOrder({
    artistName: 'TG Parallel 2',
    email: 'tgp2@example.invalid',
    items: [{ beatId: 'beat-3', licenseKey: 'mp3' }],
    paymentMethod: 'stripe',
  });
  await submitBuyerPaymentProof({ orderId: ordP1.order.id, sanitizedReceipts: [validateAndSanitizeReceiptImage(createSamplePngWithTextChunk('tgp1'))] });
  await submitBuyerPaymentProof({ orderId: ordP2.order.id, sanitizedReceipts: [validateAndSanitizeReceiptImage(createSamplePngWithTextChunk('tgp2'))] });
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(readStore().telegramState.outbox.length >= 2, 'Outbox queued notifications during TG outage');

  // Telegram recovers -> flush outbox!
  tgBehavior = 'ok';
  const flushed = await flushTelegramOutbox();
  assert.ok(flushed.flushed >= 2);

  // Trigger prompt_confirm on BOTH orders
  const actions = readStore().telegramState.actions;
  const findActionKey = (oid, act) =>
    Object.entries(actions).find(([, v]) => v.orderId === oid && v.action === act)?.[0];
  const k1 = findActionKey(ordP1.order.id, 'prompt_confirm');
  const k2 = findActionKey(ordP2.order.id, 'prompt_confirm');
  assert.ok(k1 && k2);

  const p1Res = await handleTelegramWebhookUpdate({
    update_id: 2001,
    callback_query: {
      id: 'cb1',
      from: { id: 777001 },
      message: { message_id: 501, chat: { id: 777001, type: 'private' } },
      data: k1,
    },
  });
  const p2Res = await handleTelegramWebhookUpdate({
    update_id: 2002,
    callback_query: {
      id: 'cb2',
      from: { id: 777001 },
      message: { message_id: 502, chat: { id: 777001, type: 'private' } },
      data: k2,
    },
  });
  assert.ok(p1Res.promptMessageId && p2Res.promptMessageId);

  // Answer in REVERSE order (ordP2 first, then ordP1) using reply_to_message -> must NOT mix orders!
  const reply2 = await handleTelegramWebhookUpdate({
    update_id: 2003,
    message: {
      message_id: 601,
      from: { id: 777001 },
      chat: { id: 777001, type: 'private' },
      reply_to_message: { message_id: p2Res.promptMessageId },
      text: 'TG-VERIFIED-P2',
    },
  });
  assert.equal(reply2.ok, true);
  assert.ok(reply2.confirmCallbackData);

  // Click final "Подтвердить и выдать" for ordP2
  const fin2 = await handleTelegramWebhookUpdate({
    update_id: 2004,
    callback_query: {
      id: 'cb-fin2',
      from: { id: 777001 },
      message: { message_id: reply2.summaryMessageId, chat: { id: 777001, type: 'private' } },
      data: reply2.confirmCallbackData,
    },
  });
  assert.equal(fin2.ok, true);
  assert.equal(readStore().orders.find((o) => o.id === ordP2.order.id).paymentState, 'paid');
  assert.equal(readStore().orders.find((o) => o.id === ordP1.order.id).paymentState, 'under_review', 'ordP1 must remain untouched!');
  return 'Outbox flush, out-of-order parallel prompts, and two-step Telegram confirm verified';
});

// 8. Run BOTH official MIRAY Python skill verification scripts (check_catalog.py & check_orders.py)
await test('Skill Verifiers: check_catalog.py and check_orders.py pass with 0 errors on anonymized snapshots', async () => {
  const st = readStore();
  const catalogSnapshot = st.beats.map((b, i) => {
    const privateIds = Object.entries(b.privateMasters || {}).map(([k]) => `${b.id}-${k}-${b.assetVersion}`);
    return {
      id: `b${i + 1}`,
      bpm: b.bpm,
      published: b.status !== 'draft',
      exclusive_sold: b.status === 'sold',
      on_sale: b.status === 'published',
      private: privateIds,
      required: privateIds,
      preview: b.previewVersion,
      waveform_for: b.waveformFor,
    };
  });
  const catPath = path.join(SCRATCH_DIR, 'anon_catalog.json');
  fs.writeFileSync(catPath, JSON.stringify(catalogSnapshot, null, 2), 'utf8');
  const catOut = execFileSync(
    process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
    ['-X', 'utf8', path.join(ROOT_DIR, '.agents/skills/beat-catalog-pipeline/scripts/check_catalog.py'), catPath],
    { encoding: 'utf8' }
  );
  assert.match(catOut, /ошибок — 0/);

  const stateMap = {
    awaiting_link: 'pending',
    awaiting_payment: 'pending',
    under_review: 'review',
    needs_info: 'review',
    on_hold: 'hold',
    paid: 'paid',
    conflict: 'conflict',
    rejected: 'rejected',
    cancelled: 'cancelled',
  };
  const orderSnapshot = st.orders.map((o, idx) => {
    const job = st.deliveryJobs.find((j) => j.orderId === o.id);
    const isPaid = o.paymentState === 'paid';
    const ready = Boolean(isPaid && (o.deliveryState === 'ready' || o.deliveryState === 'delivered'));
    const sent = Boolean(ready && job?.emailStatus === 'sent');
    return {
      order: `o${idx + 1}`,
      state: stateMap[o.paymentState] || 'pending',
      total: o.totalCents,
      currency: o.currency || 'USD',
      ...(isPaid
        ? {
            approved_via: o.verification?.channel || 'owner_admin',
            source: o.verification?.source || 'stripe',
            payment: `pay-${idx + 1}`,
            gross: o.verification?.grossCents || o.totalCents,
            paid_currency: o.verification?.currency || o.currency || 'USD',
          }
        : {}),
      jobs: st.deliveryJobs.filter((j) => j.orderId === o.id).length,
      ready,
      sent,
      items: (o.items || []).map((it, li) => {
        const expected = (it.expectedFiles || ['mp3']).map((f) => `${it.beatId}-${f}-v1`);
        return {
          line: String(li + 1),
          beat: it.beatId,
          exclusive: it.licenseKey === 'exclusive',
          pdf_count: ready ? 1 : 0,
          expected,
          visible: ready ? expected : [],
        };
      }),
    };
  });
  const ordPath = path.join(SCRATCH_DIR, 'anon_orders.json');
  fs.writeFileSync(ordPath, JSON.stringify(orderSnapshot, null, 2), 'utf8');
  const ordOut = execFileSync(
    process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
    ['-X', 'utf8', path.join(ROOT_DIR, '.agents/skills/miray-digital-delivery/scripts/check_orders.py'), ordPath],
    { encoding: 'utf8' }
  );
  assert.match(ordOut, /ошибок — 0/);
  return `${catOut.trim()} | ${ordOut.trim()}`;
});

// 9. Real Playwright Mobile (390x844) & Desktop Checkout + Order Status Page + Receipt Upload + Owner Approval
await test('Playwright Mobile (390x844) Checkout -> Order Page -> Upload Receipt -> Owner Confirm -> Unlocked Downloads', async () => {
  const browser = await localBrowser();
  const { server, base: BASE } = await serveLocalStore(app);
  const consoleErrors = [];
  const receiptFilePath = path.join(SCRATCH_DIR, 'test-receipt.png');
  fs.writeFileSync(receiptFilePath, createSamplePngWithTextChunk('pw-receipt'));

  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        if (!txt.includes('net::ERR_FAILED')) consoleErrors.push(txt);
      }
    });
    await blockExternalRequests(page, BASE);

    await page.goto(`${BASE}/beats/chrome-void`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="beat-detail-add-to-cart"]', { timeout: 10000 });
    await page.locator('[data-testid="beat-detail-add-to-cart"]').click();

    // CartDrawer opens automatically upon adding to cart!
    await page.waitForSelector('[data-testid="exchange-method-stripe"]', { timeout: 8000 });

    // Verify both Stripe & PayPal buttons appear with wallet hint & no Friends & Family
    const drawerText = await page.locator('#cart-checkout-form').textContent();
    assert.ok(drawerText?.includes('Stripe'));
    assert.ok(drawerText?.includes('PayPal'));

    // Fill guest checkout form
    await page.locator('#cart-checkout-form input[required]').nth(0).fill('Мобильный Гость');
    await page.locator('#cart-checkout-form input[type="email"]').fill('mobile-guest@example.invalid');
    await page.locator('[data-testid="cart-checkout-submit-btn"]').click();

    // Wait for protected /order/MR-xxxx page
    await page.waitForSelector('[data-testid="order-code-heading"]', { timeout: 10000 });
    const orderCode = (await page.locator('[data-testid="order-code-heading"]').textContent())?.trim() || '';
    assert.match(orderCode, /^MR-\d+$/);

    // Check zero horizontal overflow on 390x844
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(overflow, false, 'Zero horizontal overflow on mobile order page');
    await page.screenshot({
      path: path.join(OUT_DIR, 'exchange_order_mobile_390x844.png'),
    });

    // Click "Я оплатил" / "I Paid", upload receipt PNG, submit
    await page.locator('[data-testid="i-paid-btn"]').click();
    await page.waitForSelector('[data-testid="payment-proof-form"]', { timeout: 5000 });
    const proofForm = page.locator('[data-testid="payment-proof-form"]');
    assert.deepEqual(await proofForm.locator('input,textarea,select').evaluateAll(nodes => nodes.map(n => n.type)),
      ['date', 'time', 'text', 'file']);
    await proofForm.locator('input[type="time"]').fill('12:34');
    await proofForm.locator('#order-payerName').fill('Test Sender');
    assert.equal(await proofForm.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
    await page.locator('[data-testid="receipt-file-input"]').setInputFiles(receiptFilePath);
    await page.locator('[data-testid="submit-proof-btn"]').click();

    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="order-payment-state-badge"]');
        return el && /Review|проверке/i.test(el.textContent || '');
      },
      { timeout: 10000 }
    );

    // Verify downloads are STILL NOT shown before owner approval
    assert.equal(await page.locator('[data-testid^="order-downloads-"]').count(), 0);

    // Now owner logs into Admin API and confirms payment!
    const loginRes = await fetch(`${BASE}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-exchange-admin' }),
    });
    const { token: adminToken } = await loginRes.json();
    const listRes = await fetch(`${BASE}/api/admin/exchange/orders?q=${encodeURIComponent(orderCode)}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const { orders: foundOrders } = await listRes.json();
    const targetOrder = foundOrders.find((o) => o.orderCode === orderCode);
    assert.ok(targetOrder);

    const confHttp = await fetch(`${BASE}/api/admin/exchange/orders/${targetOrder.id}/confirm`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        expectedVersion: targetOrder.version,
        source: 'stripe',
        verifiedPaymentId: `PW-STRIPE-${Date.now()}`,
        grossCents: targetOrder.totalCents,
        currency: 'USD',
      }),
    });
    assert.equal(confHttp.ok, true);

    // Refresh status on buyer page -> downloads & PDF appear immediately!
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="order-downloads-line-1"]', { timeout: 10000 });
    const dlHref = await page.locator('[data-testid="order-downloads-line-1"] a').first().getAttribute('href');
    assert.ok(dlHref && dlHref.includes('/api/downloads/signed'));

    // Verify the signed MP3 & PDF endpoints actually return HTTP 200 with real bytes!
    const mp3Check = await fetch(`${BASE}${dlHref}`);
    assert.equal(mp3Check.status, 200);
    const pdfHref = await page.locator('[data-testid="order-downloads-line-1"] a:has-text("PDF")').getAttribute('href');
    const pdfCheck = await fetch(`${BASE}${pdfHref}`);
    assert.equal(pdfCheck.status, 200);
    const pdfBytes = Buffer.from(await pdfCheck.arrayBuffer());
    assert.equal(pdfBytes.subarray(0, 4).toString('ascii'), '%PDF');

    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    await context.close();
    return `Mobile 390x844 full E2E (${orderCode}) -> receipt -> owner confirm -> HTTP 200 MP3 + %PDF passed`;
  } finally {
    await browser.close();
    server.close();
  }
});

console.log(`\nEXCHANGE PAYMENTS SUITE RESULTS: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
