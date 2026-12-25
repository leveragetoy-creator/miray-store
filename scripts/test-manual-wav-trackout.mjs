import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { blockExternalRequests, isolateStore, localBrowser, serveLocalStore } from './test-local-store.mjs';

const tempRoot = isolateStore('miray-manual-wav-');
process.env.ADMIN_PASSWORD = 'manual-wav-test-pass';
process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_MANUAL_WAV_TOKEN';
process.env.TELEGRAM_OWNER_ID = '6519737468';
process.env.TELEGRAM_OWNER_CHAT_ID = '6519737468';
process.env.TELEGRAM_WEBHOOK_SECRET = 'manual-wav-webhook-secret';
process.env.ALLOWED_DELIVERY_HOSTS = 'cdn.trusted-test.example';

const SHOT_DIR = process.env.SHOT_DIR || '';
if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

const {
  UPLOADS_DIR,
  initStorage,
  mutateStore,
  readStore,
  savePrivateObject,
} = await import('../server/storage.js');
const {
  clearAssetReadinessCache,
  inspectBeatCatalogReadiness,
} = await import('../server/assetReadiness.js');
const {
  createExchangeOrder,
  listOrdersPendingManualFulfillment,
  markOrderManualFulfillmentSent,
  resumePendingDeliveryJobs,
  serializeOrderForBuyer,
  setOrderEngineAdapters,
  submitBuyerPaymentProof,
} = await import('../server/orderEngine.js');
const { setGrowthAdapters } = await import('../server/growthEngine.js');
const {
  flushTelegramOutbox,
  handleTelegramWebhookUpdate,
  notifyOwnerTelegram,
  setTelegramTransport,
} = await import('../server/telegramBot.js');
const { validateAndSanitizeReceiptImage } = await import('../server/exchange.js');
const { app } = await import('../server/index.js');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createTinyPng(seed = '1') {
  const seedBuf = Buffer.from(String(seed), 'utf8');
  const seedHash = crc32(seedBuf);
  const seedA = seedHash & 0xff;
  const seedB = (seedHash >>> 8) & 0xff;
  const seedC = (seedHash >>> 16) & 0xff;
  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, c]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(16, 0);
  ihdr.writeUInt32BE(16, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows = [];
  for (let y = 0; y < 16; y++) {
    const row = Buffer.alloc(1 + 16 * 3);
    for (let x = 0; x < 16; x++) {
      row[1 + x * 3] = (x * 13 + seedA) & 0xff;
      row[1 + x * 3 + 1] = (y * 9 + seedB) & 0xff;
      row[1 + x * 3 + 2] = (x * 5 + y * 7 + seedC) & 0xff;
    }
    rows.push(row);
  }
  const idat = zlib.deflateSync(Buffer.concat(rows));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const sentEmails = [];
const tgCalls = [];
let tgSeq = 200;
let updateSeq = 4000;
let tgBehavior = 'ok';
let emailBehavior = 'ok';

setOrderEngineAdapters({
  emailSender: async (_s, payload) => {
    if (emailBehavior === 'fail') throw new Error('Simulated SMTP outage');
    sentEmails.push(payload);
    return { deliveryMode: 'email', accepted: true, messageId: `mw-${sentEmails.length}` };
  },
  telegramNotifier: (eventType, order, extra) =>
    notifyOwnerTelegram(eventType, order, extra || {}, process.env.SITE_URL),
});
setGrowthAdapters({
  emailSender: async (_s, payload) => {
    sentEmails.push(payload);
    return { deliveryMode: 'email', accepted: true, messageId: `mwg-${sentEmails.length}` };
  },
  telegramNotifier: (eventType, order, extra) =>
    notifyOwnerTelegram(eventType, order, extra || {}, process.env.SITE_URL),
});
setTelegramTransport(async (method, body) => {
  if (tgBehavior === 'fail' && method === 'sendMessage') {
    throw new Error('Simulated Telegram API outage');
  }
  tgCalls.push({ method, body });
  if (method === 'sendMessage' || method === 'sendPhoto') {
    return { message_id: ++tgSeq, chat: { id: body.chat_id } };
  }
  return true;
});

await initStorage();
fs.mkdirSync(path.join(UPLOADS_DIR, 'audio'), { recursive: true });
fs.writeFileSync(path.join(UPLOADS_DIR, 'audio', 'preview.mp3'), Buffer.from('ID3TAGGED_PREVIEW'));

await savePrivateObject('masters/xort.mp3', Buffer.from('CLEAN-MP3-XORT'), 'audio/mpeg');
await savePrivateObject('masters/xg.mp3', Buffer.from('CLEAN-MP3-XG'), 'audio/mpeg');
await savePrivateObject('masters/vet.mp3', Buffer.from('CLEAN-MP3-VET'), 'audio/mpeg');

function makeBeat(overrides) {
  return {
    id: overrides.id,
    slug: overrides.slug || overrides.id,
    title: overrides.title,
    producer: 'MIRAY',
    genre: overrides.genre || 'Rage',
    bpm: overrides.bpm || 152,
    musicalKey: overrides.musicalKey || 'F Min',
    mood: overrides.mood || 'Dark',
    tags: overrides.tags || ['Rage'],
    duration: 125,
    audioUrl: '/uploads/audio/preview.mp3',
    demoAudioUrl: '/uploads/audio/preview.mp3',
    audioIsTaggedPreview: true,
    coverUrl: '/covers-ah/v1/flagship-xort.webp?v=ah2',
    coverThumbUrl: '/covers-ah/v1/thumbs/flagship-xort.webp?v=ah2',
    waveform: Array.from({ length: 48 }, (_, i) => 0.25 + ((i * 5) % 8) * 0.08),
    prices: overrides.prices || { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
    privateMasters: overrides.privateMasters || {},
    availableLicenses: overrides.availableLicenses,
    deliveryLinks: overrides.deliveryLinks || {},
    status: overrides.status || 'active',
    featured: Boolean(overrides.featured),
    plays: 12,
    createdAt: overrides.createdAt || new Date().toISOString(),
  };
}

const { server, base: baseUrl } = await serveLocalStore(app);
process.env.SITE_URL = baseUrl;

const adminLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
});
const { token: adminToken } = await adminLoginRes.json();
const adminHeaders = { Authorization: `Bearer ${adminToken}` };

const tgClick = (callbackData, messageId = 701) =>
  handleTelegramWebhookUpdate(
    {
      update_id: ++updateSeq,
      callback_query: {
        id: `cb-${updateSeq}`,
        from: { id: 6519737468 },
        message: { message_id: messageId, chat: { id: 6519737468, type: 'private' } },
        data: callbackData,
      },
    },
    { siteUrl: baseUrl }
  );

const tgCmd = (text) =>
  handleTelegramWebhookUpdate(
    {
      update_id: ++updateSeq,
      message: {
        message_id: ++tgSeq,
        from: { id: 6519737468 },
        chat: { id: 6519737468, type: 'private' },
        text,
      },
    },
    { siteUrl: baseUrl }
  );

async function waitForCallback(substr, orderCode = '', timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (let i = tgCalls.length - 1; i >= 0; i--) {
      const c = tgCalls[i];
      if (c.method !== 'sendMessage' && c.method !== 'editMessageText') continue;
      if (orderCode && !String(c.body?.text || '').includes(orderCode)) continue;
      const rows = c.body?.reply_markup?.inline_keyboard || [];
      for (const row of rows) {
        for (const btn of row) {
          if (btn.text && btn.text.includes(substr) && btn.callback_data) {
            return { callbackData: btn.callback_data, messageId: c.body.message_id || tgSeq };
          }
        }
      }
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  return null;
}

let passed = 0;
let failed = 0;
async function runTest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${name}:`, err);
  }
}

console.log(`\n=== MIRAY HYBRID MANUAL WAV/TRACKOUT & LICENSES RECHECK SUITE (${baseUrl}) ===\n`);

try {
  // Seed base catalog + historical pre-hybrid order
  await mutateStore((s) => {
    const now = Date.now();
    s.exchangeSettings.methods.paypal = {
      ...s.exchangeSettings.methods.paypal,
      enabled: true,
      url: 'https://www.paypal.com/ncp/payment/TESTHYBRIDPAYPAL',
      urlVersion: 1,
      amountMode: 'manual',
      currency: 'USD',
      requireReceipt: true,
      recipientName: 'MIRAY DEMO',
    };
    s.exchangeSettings.offerEnabledLicenses = ['exclusive'];
    s.beats = [
      makeBeat({ id: 'b-xort', slug: 'xort', title: 'XORT', bpm: 152, musicalKey: 'F Min', createdAt: new Date(now - 1000).toISOString(), privateMasters: { mp3: 'masters/xort.mp3' } }),
      makeBeat({ id: 'b-xg', slug: 'xg', title: 'XG', bpm: 150, musicalKey: 'A Min', createdAt: new Date(now - 2000).toISOString(), privateMasters: { mp3: 'masters/xg.mp3' } }),
      makeBeat({ id: 'b-vet', slug: 'vet', title: 'VET', bpm: 155, musicalKey: 'C Min', createdAt: new Date(now - 3000).toISOString(), privateMasters: { mp3: 'masters/vet.mp3' } }),
    ];
    // Historical order without deliveryPlan / manualFulfillment (must NEVER be mutated!)
    s.orders.push({
      id: 'hist-ord-1',
      orderCode: 'MR-1045',
      version: 1,
      type: 'order',
      artistName: 'Legacy Buyer',
      email: 'legacy@example.test',
      currency: 'USD',
      subtotal: 29.99,
      discount: 0,
      total: 29.99,
      subtotalCents: 2999,
      discountCents: 0,
      totalCents: 2999,
      status: 'delivered',
      paymentState: 'paid',
      deliveryState: 'delivered',
      paymentMethod: 'paypal',
      items: [
        {
          lineId: 'hist-line-1',
          beatId: 'b-xort',
          beatTitle: 'XORT',
          licenseKey: 'mp3',
          licenseName: 'MP3 Lease',
          price: 29.99,
          priceCents: 2999,
          expectedFiles: ['mp3'],
        },
      ],
      createdAt: new Date(now - 86400000).toISOString(),
      updatedAt: new Date(now - 86400000).toISOString(),
    });
    return s;
  });

  // 1. Readiness rules: MP3-only opens MP3/WAV/Trackout, NOT Unlimited/Exclusive; manual disable & preview-only & broken WAV respected
  await runTest('1. Hybrid readiness matrix: MP3/WAV/Trackout enabled, Unlimited/Exclusive blocked, manual disable & preview-only honored', async () => {
    const cleanMp3Beat = makeBeat({ id: 'r1', title: 'R1', privateMasters: { mp3: 'masters/xort.mp3' } });
    const disabledWavBeat = makeBeat({
      id: 'r2',
      title: 'R2',
      privateMasters: { mp3: 'masters/xort.mp3' },
      availableLicenses: ['mp3', 'stems'],
    });
    const previewOnlyBeat = makeBeat({ id: 'r3', title: 'R3', privateMasters: {} });
    const brokenWavBeat = makeBeat({
      id: 'r4',
      title: 'R4',
      privateMasters: { mp3: 'masters/xort.mp3', wav: 'masters/nonexistent.wav' },
    });

    const rep1 = await inspectBeatCatalogReadiness(cleanMp3Beat, { fresh: true });
    assert.deepEqual(rep1.availableLicenses, ['mp3', 'wav', 'stems']);
    assert.equal(rep1.tierFulfillment.mp3, 'auto');
    assert.equal(rep1.tierFulfillment.wav, 'manual_extra');
    assert.equal(rep1.tierFulfillment.stems, 'manual_extra');
    assert.equal(rep1.tierAvailability.unlimited, 'unavailable');
    assert.equal(rep1.tierAvailability.exclusive, 'unavailable');

    const rep2 = await inspectBeatCatalogReadiness(disabledWavBeat, { fresh: true });
    assert.deepEqual(rep2.availableLicenses, ['mp3', 'stems'], 'Manually disabled WAV stays disabled');

    const rep3 = await inspectBeatCatalogReadiness(previewOnlyBeat, { fresh: true });
    assert.deepEqual(rep3.availableLicenses, [], 'Tagged preview NEVER enables MP3, WAV, or Trackout');

    const rep4 = await inspectBeatCatalogReadiness(brokenWavBeat, { fresh: true });
    assert.equal(rep4.tierAvailability.wav, 'unavailable', 'Broken linked WAV (missing_object) stays blocked');
    assert.deepEqual(rep4.availableLicenses, ['mp3'], 'Broken linked WAV blocks WAV & Trackout while MP3 remains ready');
  });

  // 2. Pure MP3 order -> NO manual task, NO manual Telegram alert, status delivered
  await runTest('2. Pure MP3 order: 2-click Telegram confirm unlocks MP3+PDF, creates ZERO manual tasks/alerts', async () => {
    const ord = await createExchangeOrder({
      artistName: 'Pure MP3 Artist',
      email: 'mp3only@example.test',
      paymentMethod: 'paypal',
      items: [{ beatId: 'b-xort', licenseKey: 'mp3' }],
      siteUrl: baseUrl,
    });
    assert.equal(ord.ok, true);
    assert.equal(ord.order.manualFulfillmentState, 'not_required');

    await submitBuyerPaymentProof({
      orderId: ord.order.id,
      payerEmail: 'payer-mp3@example.test',
      paidAt: '2026-12-25 18:00',
      sanitizedReceipts: [validateAndSanitizeReceiptImage(createTinyPng('mp3-1'))],
    });
    assert.equal(serializeOrderForBuyer(readStore().orders.find((o) => o.id === ord.order.id), readStore()).filesReady, false);

    const revBtn = await waitForCallback('Выплату получил', ord.order.orderCode);
    assert.ok(revBtn, 'Found Выплату получил button');
    const r1 = await tgClick(revBtn.callbackData, revBtn.messageId);
    assert.equal(r1.ok, true);
    const tgCountBefore = tgCalls.length;
    const r2 = await tgClick(r1.confirmCallbackData, revBtn.messageId);
    assert.equal(r2.ok, true);

    const paidOrd = readStore().orders.find((o) => o.id === ord.order.id);
    assert.equal(paidOrd.status, 'delivered');
    assert.equal(paidOrd.manualFulfillmentState, 'not_required');
    assert.equal(paidOrd.telegramManualMessageId, undefined, 'No manual Telegram message sent for pure MP3');
    const manualAlerts = tgCalls.slice(tgCountBefore).filter((c) => c.method === 'sendMessage' && String(c.body.text).includes('Нужно отправить файлы'));
    assert.equal(manualAlerts.length, 0, 'Zero manual-send Telegram alerts for pure MP3 order');
  });

  // 3. WAV order with different payerEmail vs delivery email + Trackout order
  let sampleTelegramAlertHtml = '';
  await runTest('3. WAV order (payerEmail != deliveryEmail) & Trackout order: exact formats, delivery email only, no empty WAV/ZIP links', async () => {
    const wavOrd = await createExchangeOrder({
      artistName: 'WAV Artist',
      email: 'delivery-wav@example.test',
      paymentMethod: 'paypal',
      notes: 'TG @wav_artist',
      items: [{ beatId: 'b-xg', licenseKey: 'wav' }],
      siteUrl: baseUrl,
    });
    assert.equal(wavOrd.ok, true);
    assert.equal(wavOrd.order.manualFulfillmentState, 'pending');

    await submitBuyerPaymentProof({
      orderId: wavOrd.order.id,
      payerEmail: 'different-paypal-payer@example.test',
      paidAt: '2026-12-25 18:05',
      sanitizedReceipts: [validateAndSanitizeReceiptImage(createTinyPng('wav-1'))],
    });
    // Still locked before owner approval!
    const preView = serializeOrderForBuyer(readStore().orders.find((o) => o.id === wavOrd.order.id), readStore());
    assert.equal(preView.filesReady, false);
    assert.equal(preView.items[0].downloads, null);

    const revBtn = await waitForCallback('Выплату получил', wavOrd.order.orderCode);
    assert.ok(revBtn, 'Found WAV Выплату получил button');
    const r1 = await tgClick(revBtn.callbackData, revBtn.messageId);
    const tgBeforeConfirm = tgCalls.length;
    const r2 = await tgClick(r1.confirmCallbackData, revBtn.messageId);
    assert.equal(r2.ok, true);

    const freshWav = readStore().orders.find((o) => o.id === wavOrd.order.id);
    assert.equal(freshWav.paymentState, 'paid');
    assert.equal(freshWav.status, 'paid', 'Order stays paid (NOT delivered) while manual WAV is pending');
    assert.equal(freshWav.manualFulfillmentState, 'pending');

    const buyerView = serializeOrderForBuyer(freshWav, readStore());
    assert.equal(buyerView.filesReady, true, 'MP3 + PDF unlocked immediately');
    assert.ok(buyerView.items[0].downloads.mp3, 'MP3 download link ready');
    assert.ok(buyerView.items[0].downloads.pdf, 'PDF download link ready');
    assert.equal(buyerView.items[0].downloads.wav, undefined, 'NO empty/broken WAV link rendered');

    // Download MP3 + PDF to verify real bytes and license name
    const mp3Res = await fetch(`${baseUrl}${buyerView.items[0].downloads.mp3}`);
    assert.equal(mp3Res.status, 200);
    assert.equal(await mp3Res.text(), 'CLEAN-MP3-XG');
    const pdfRes = await fetch(`${baseUrl}${buyerView.items[0].downloads.pdf}`);
    assert.equal(pdfRes.status, 200);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 4).toString('utf8'), '%PDF');

    // Verify dedicated Telegram manual-send alert!
    const manualMsg = tgCalls.slice(tgBeforeConfirm).find(
      (c) => c.method === 'sendMessage' && String(c.body.text).includes('Нужно отправить файлы')
    );
    assert.ok(manualMsg, 'Dedicated manual-send Telegram notification sent');
    assert.ok(manualMsg.body.text.includes('delivery-wav@example.test'), 'Contains delivery email');
    assert.ok(!manualMsg.body.text.includes('different-paypal-payer@example.test'), 'NEVER uses payerEmail as delivery email');
    assert.ok(manualMsg.body.text.includes('XG'), 'Contains real beat title');
    assert.ok(manualMsg.body.text.includes('WAV (мастер)'), 'Requests ONLY WAV');
    assert.ok(!manualMsg.body.text.includes('архив дорожек ZIP'), 'WAV order does NOT ask for ZIP stems');
    const flatButtons = (manualMsg.body.reply_markup?.inline_keyboard || []).flat();
    assert.ok(flatButtons.some((b) => b.copy_text?.text === 'delivery-wav@example.test'), 'Has copy_text button for delivery email');
    const openBtn = flatButtons.find((b) => b.url);
    assert.ok(openBtn && openBtn.url.includes('/admin?tab=orders') && !openBtn.url.includes('access='), 'Admin URL has NO guest token');
  });

  // 4. Mixed cart: XORT MP3 ($29.99) + XG WAV ($49.99) + VET Trackout ($99.99) = $179.97 + partial & final marking
  let mixedOrderCode = '';
  let mixedAccessToken = '';
  await runTest('4. Mixed cart (XORT MP3 + XG WAV + VET Trackout = $179.97): 1 TG alert, partial mark -> paid, final mark -> delivered', async () => {
    const mix = await createExchangeOrder({
      artistName: 'Mixed Buyer',
      email: 'mixed-buyer@example.test',
      paymentMethod: 'paypal',
      notes: 'IG @mixed_buyer',
      items: [
        { beatId: 'b-xort', licenseKey: 'mp3' },
        { beatId: 'b-xg', licenseKey: 'wav' },
        { beatId: 'b-vet', licenseKey: 'stems' },
      ],
      siteUrl: baseUrl,
    });
    assert.equal(mix.ok, true);
    assert.equal(mix.order.totalCents, 17997, 'Exact server sum $29.99 + $49.99 + $99.99 = $179.97');
    mixedOrderCode = mix.order.orderCode;
    mixedAccessToken = mix.guestAccessToken;

    await submitBuyerPaymentProof({
      orderId: mix.order.id,
      payerEmail: 'mixed-paypal-payer@example.test',
      paidAt: '2026-12-25 18:10',
      sanitizedReceipts: [validateAndSanitizeReceiptImage(createTinyPng('mix-1'))],
    });
    const revBtn = await waitForCallback('Выплату получил', mix.order.orderCode);
    assert.ok(revBtn, 'Found mixed Выплату получил button');
    const r1 = await tgClick(revBtn.callbackData, revBtn.messageId);
    const tgBefore = tgCalls.length;
    const r2 = await tgClick(r1.confirmCallbackData, revBtn.messageId);
    assert.equal(r2.ok, true);

    const mixAfter = readStore().orders.find((o) => o.id === mix.order.id);
    const mixView = serializeOrderForBuyer(mixAfter, readStore());
    assert.equal(mixView.filesReady, true);
    assert.equal(mixView.items.length, 3);
    for (const it of mixView.items) {
      assert.ok(it.downloads.mp3, `${it.beatTitle} MP3 unlocked`);
      assert.ok(it.downloads.pdf, `${it.beatTitle} PDF unlocked`);
      assert.equal(it.downloads.wav, undefined, `${it.beatTitle} no empty WAV download`);
      assert.equal(it.downloads.stems, undefined, `${it.beatTitle} no empty stems download`);
    }

    const alerts = tgCalls.slice(tgBefore).filter(
      (c) => c.method === 'sendMessage' && String(c.body.text).includes('Нужно отправить файлы')
    );
    assert.equal(alerts.length, 1, 'EXACTLY ONE owner manual-send notification for mixed order');
    sampleTelegramAlertHtml = alerts[0].body.text;
    assert.ok(sampleTelegramAlertHtml.includes('mixed-buyer@example.test'));
    assert.ok(sampleTelegramAlertHtml.includes('XG') && sampleTelegramAlertHtml.includes('VET'));
    assert.ok(sampleTelegramAlertHtml.includes('XORT') && sampleTelegramAlertHtml.includes('вручную отправлять ничего не нужно'));

    // Click "Отметить отправку" -> verify disclaimer + per-format buttons!
    const markBtn = await waitForCallback('Отметить отправку', mix.order.orderCode);
    assert.ok(markBtn, 'Found Отметить отправку button');
    const revManual = await tgClick(markBtn.callbackData, mixAfter.telegramManualMessageId);
    assert.equal(revManual.ok, true);
    assert.equal(revManual.formatButtons.length, 3, '3 individual format buttons: XG WAV, VET WAV, VET ZIP');
    const reviewEdit = tgCalls[tgCalls.length - 1];
    assert.ok(reviewEdit.body.text.includes('Эта кнопка только записывает факт отправки'), 'Disclaimer visible before marking');

    // Partial mark: ONLY XG WAV -> order stays paid & manualFulfillmentState === 'partial'
    const xgBtn = revManual.formatButtons.find((b) => b.text.includes('XG'));
    assert.ok(xgBtn);
    const partRes = await tgClick(xgBtn.callback_data, mixAfter.telegramManualMessageId);
    assert.equal(partRes.ok, true);
    assert.equal(partRes.manualFulfillmentState, 'partial');
    const ordPartial = readStore().orders.find((o) => o.id === mix.order.id);
    assert.equal(ordPartial.status, 'paid', 'Partial manual mark keeps order.status === paid');

    // Stale button click with old version -> safely returns stale without error
    const staleClick = await tgClick(revManual.confirmAllCallbackData, mixAfter.telegramManualMessageId);
    assert.equal(staleClick.stale, true, 'Old version button cleanly reports stale & refreshes');

    // Re-open review & mark remaining (VET WAV + ZIP) as sent -> order becomes delivered!
    const markBtn2 = await waitForCallback('Отметить отправку', mix.order.orderCode);
    assert.ok(markBtn2, 'Found refreshed Отметить отправку button');
    const revManual2 = await tgClick(markBtn2.callbackData, ordPartial.telegramManualMessageId);
    assert.equal(revManual2.formatButtons.length, 2, 'Only 2 remaining formats left (VET WAV, VET ZIP)');
    const finalRes = await tgClick(revManual2.confirmAllCallbackData, ordPartial.telegramManualMessageId);
    assert.equal(finalRes.ok, true);
    assert.equal(finalRes.manualFulfillmentState, 'sent');

    const ordDone = readStore().orders.find((o) => o.id === mix.order.id);
    assert.equal(ordDone.status, 'delivered', 'Order transitions to delivered ONLY when both auto & manual complete');

    // Double-mark via direct engine call -> idempotent deduplicated
    const dupMark = await markOrderManualFulfillmentSent({
      orderId: ordDone.id,
      target: 'all',
      actor: 'tg:6519737468',
    });
    assert.equal(dupMark.ok, true);
    assert.equal(dupMark.deduplicated, true, 'Double-mark is idempotent');
  });

  // 5. Outages, Outbox Dedup, /pending_files Restart Durability & Historical Order Untouched
  await runTest('5. TG outage + outbox dedup, email outage, /pending_files queue & historical MR-1045 untouched', async () => {
    const trackoutOrd = await createExchangeOrder({
      artistName: 'Outage Test Artist',
      email: 'outage-buyer@example.test',
      paymentMethod: 'paypal',
      items: [{ beatId: 'b-vet', licenseKey: 'stems' }],
      siteUrl: baseUrl,
    });
    assert.equal(trackoutOrd.ok, true);
    await submitBuyerPaymentProof({
      orderId: trackoutOrd.order.id,
      paidAt: '2026-12-25 18:15',
      sanitizedReceipts: [validateAndSanitizeReceiptImage(createTinyPng('out-1'))],
    });

    const revBtn = await waitForCallback('Выплату получил', trackoutOrd.order.orderCode);
    assert.ok(revBtn, 'Found outage Выплату получил button');
    const r1 = await tgClick(revBtn.callbackData, revBtn.messageId);

    // Simulate BOTH Telegram sendMessage outage AND email outage during confirmation!
    tgBehavior = 'fail';
    emailBehavior = 'fail';
    const r2 = await tgClick(r1.confirmCallbackData, revBtn.messageId);
    assert.equal(r2.ok, true);
    tgBehavior = 'ok';

    const afterOutage = readStore().orders.find((o) => o.id === trackoutOrd.order.id);
    assert.equal(afterOutage.paymentState, 'paid', 'Payment saved despite TG + email outage');
    assert.equal(afterOutage.manualFulfillmentState, 'pending', 'Manual task preserved despite outage');
    assert.equal(serializeOrderForBuyer(afterOutage, readStore()).filesReady, true, 'MP3 + PDF ready despite email outage');
    assert.ok(
      (readStore().telegramState?.outbox || []).some((x) => x.eventType === 'manual_files_required' && x.orderId === afterOutage.id),
      'Manual-send alert queued in durable outbox'
    );

    // Flush outbox -> delivers ONCE; second call deduplicates!
    const tgBeforeFlush = tgCalls.length;
    const flushed = await flushTelegramOutbox();
    assert.ok(flushed.flushed >= 1);
    const flushedAlerts = tgCalls.slice(tgBeforeFlush).filter(
      (c) => c.method === 'sendMessage' && String(c.body.text).includes(afterOutage.orderCode) && String(c.body.text).includes('Нужно отправить файлы')
    );
    assert.equal(flushedAlerts.length, 1, 'Outbox sends manual alert once');
    const secondTry = await notifyOwnerTelegram('manual_files_required', readStore().orders.find((o) => o.id === afterOutage.id), {}, baseUrl);
    assert.equal(secondTry.deduplicated, true, 'Duplicate notifyOwnerTelegram deduplicated');

    // Recover email -> sends 1 email, keeps manual task intact
    emailBehavior = 'ok';
    const resumed = await resumePendingDeliveryJobs();
    assert.ok(resumed.some((r) => r.orderId === afterOutage.id && r.emailSent));
    const latestEmail = sentEmails[sentEmails.length - 1];
    assert.ok(latestEmail.text.includes('outage-buyer@example.test') || latestEmail.to === 'outage-buyer@example.test');
    assert.ok(latestEmail.text.includes('WAV') && latestEmail.text.includes('отдельно') || latestEmail.text.includes('separately'), 'Delivery email clearly mentions separate manual WAV/ZIP');

    // Durable pending queue in Telegram (/pending_files) & Admin API
    const pendingList = listOrdersPendingManualFulfillment(readStore());
    assert.ok(pendingList.some((o) => o.id === afterOutage.id), 'Pending list includes outage Trackout order');
    const cmdRes = await tgCmd('/pending_files');
    assert.equal(cmdRes.ok, true);
    assert.ok(cmdRes.count >= 2, 'Pending files command lists remaining unsent orders');

    const adminPendingRes = await fetch(`${baseUrl}/api/admin/exchange/orders?state=pending_manual`, { headers: adminHeaders });
    const adminPendingJson = await adminPendingRes.json();
    assert.equal(adminPendingRes.status, 200);
    assert.ok(adminPendingJson.pendingManualCount >= 2);
    assert.ok(adminPendingJson.orders.some((o) => o.id === afterOutage.id));

    // Historical order MR-1045 untouched!
    const hist = readStore().orders.find((o) => o.id === 'hist-ord-1');
    assert.equal(hist.status, 'delivered');
    assert.equal(hist.deliveryPlan, undefined, 'Historical order NOT mutated');
    const histView = serializeOrderForBuyer(hist, readStore());
    assert.equal(histView.filesReady, true);
    assert.ok(histView.items[0].downloads.mp3);
  });

  // 6. Playwright UI Acceptance (RU & EN across 1280px, 390px, 360px): Licenses Recheck + Manual Delivery + Admin Queue
  await runTest('6. Playwright UI (RU & EN @ 1280/390/360px): Compare row, single-status cards, Show available, Exclusive By request, Cart/OrderStatus/Admin', async () => {
    clearAssetReadinessCache();
    const browser = await localBrowser();
    try {
      for (const lang of ['ru', 'en']) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
        const page = await ctx.newPage();
        await blockExternalRequests(page, baseUrl);
        await page.addInitScript((l) => localStorage.setItem('miray_lang_v1', l), lang);
        await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });

        // 6A. No duplicate "Пока недоступно" / "Currently unavailable" on Unlimited card!
        await page.locator('#licenses').scrollIntoViewIfNeeded();
        const unlCardText = await page.locator('[data-license-card="unlimited"]').innerText();
        const unavailToken = lang === 'ru' ? 'Пока недоступно' : 'Currently unavailable';
        const unavailMatches = unlCardText.match(new RegExp(unavailToken, 'gi')) || [];
        assert.equal(unavailMatches.length, 1, `${lang} Unlimited card shows "${unavailToken}" EXACTLY once (found ${unavailMatches.length})`);

        // 6B. Delivery note on WAV & Trackout, NONE on MP3
        assert.equal(await page.getByTestId('license-delivery-note-mp3').count(), 0, 'MP3 has NO manual-wait note');
        await page.getByTestId('license-delivery-note-wav').waitFor({ state: 'visible' });
        await page.getByTestId('license-delivery-note-stems').waitFor({ state: 'visible' });

        // 6C. Compare All Licenses table has "Доступно битов" / "Available beats" row matching cards
        await page.getByTestId('toggle-compare-licenses').click();
        await page.getByTestId('compare-availability-row').waitFor({ state: 'visible' });
        const cmpMp3 = await page.getByTestId('compare-tier-count-mp3').innerText();
        const cmpWav = await page.getByTestId('compare-tier-count-wav').innerText();
        const cmpUnl = await page.getByTestId('compare-tier-count-unlimited').innerText();
        assert.ok(cmpMp3.includes('3') && cmpWav.includes('3'), `${lang} Compare row shows 3 of 3 for MP3 & WAV`);
        assert.ok(cmpUnl.includes('0') && cmpUnl.includes('3'), `${lang} Compare row shows 0 of 3 for Unlimited`);

        // 6D. Show available licenses names available tiers, highlights them & NEVER mutates globalLicense/cart!
        const showAvailBtn = page.getByTestId('show-available-licenses-unlimited');
        const showAvailLabel = await showAvailBtn.innerText();
        assert.ok(showAvailLabel.includes('MP3') && showAvailLabel.includes('WAV'), `Button names available tiers: ${showAvailLabel}`);
        await showAvailBtn.click();
        await page.waitForTimeout(200);
        const mp3Highlighted = await page.locator('[data-license-card="mp3"]').getAttribute('data-available-highlight');
        assert.equal(mp3Highlighted, 'true', 'Available MP3 card gets visible highlight');
        assert.equal(await page.evaluate(() => localStorage.getItem('miray_global_license_v1')), null, 'Show available did NOT mutate globalLicense');

        // 6E. Exclusive banner shows "По запросу" / "By request" and opens modal with editable empty amount -> creates real OFF-... offer
        const exclBadge = await page.getByTestId('license-tier-count-exclusive').innerText();
        assert.ok(
          exclBadge.includes(lang === 'ru' ? 'По запросу' : 'By request'),
          `${lang} Exclusive banner shows By request: ${exclBadge}`
        );

        if (SHOT_DIR) {
          for (const vp of [
            { width: 1280, height: 860 },
            { width: 390, height: 844 },
            { width: 360, height: 740 },
          ]) {
            await page.setViewportSize(vp);
            await page.locator('#licenses').scrollIntoViewIfNeeded();
            await page.waitForTimeout(180);
            const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
            assert.equal(noOverflow, true, `${lang} ${vp.width}px Licensing zero horizontal overflow`);
            await page.screenshot({ path: path.join(SHOT_DIR, `licenses_${vp.width}_${lang}.png`) });
          }
          await page.setViewportSize({ width: 1280, height: 860 });
        }

        // Test Exclusive modal editable offer input & real offer submission in RU
        if (lang === 'ru') {
          await page.getByTestId('select-license-tier-exclusive').click();
          await page.getByTestId('modal-exclusive-status-badge').waitFor({ state: 'visible' });
          const offerInput = page.locator('#licensemodal-offerAmount');
          assert.equal(await offerInput.inputValue(), '', 'Exclusive offer amount is empty (not hardcoded 500)');
          await page.locator('#licensemodal-artistName').fill('Excl Tester');
          await page.locator('#licensemodal-email').fill('excl-tester@example.test');
          await offerInput.fill('750');
          await page.getByTestId('exclusive-offer-submit-btn').click();
          await page.getByTestId('exclusive-offer-confirmed').waitFor({ state: 'visible', timeout: 8000 });
          const confTxt = await page.getByTestId('exclusive-offer-confirmed').innerText();
          assert.ok(confTxt.includes('OF-') && confTxt.includes('$750'), `Exclusive offer confirmed with real code: ${confTxt}`);
          if (SHOT_DIR) {
            await page.locator('[role="dialog"]').screenshot({ path: path.join(SHOT_DIR, 'exclusive_modal_1280_ru.png') });
          }
          await page.keyboard.press('Escape');
          await page.waitForTimeout(150);

          // Test CartDrawer delivery notice with WAV beat + email
          await page.locator('.miray-track-row', { hasText: 'XG' }).locator('.mr-price').click();
          await page.locator('[data-license-choice="wav"] .license-pick').click();
          await page.getByTestId('modal-manual-delivery-note-wav').waitFor({ state: 'visible' });
          await page.getByTestId('license-add-to-cart-btn').click();
          await page.locator('#cartdrawer-email').fill('cart-wav-check@example.test');
          const manualCartNote = await page.getByTestId('cart-manual-files-notice').innerText();
          assert.ok(manualCartNote.includes('cart-wav-check@example.test'), `Cart shows exact delivery email: ${manualCartNote}`);
          if (SHOT_DIR) {
            await page.locator('[role="dialog"]').screenshot({ path: path.join(SHOT_DIR, 'cart_manual_wav_1280_ru.png') });
          }
          await page.keyboard.press('Escape');

          // Open completed mixed order page -> shows MP3+PDF downloads + "Продюсер отметил файлы как отправленные"
          await page.goto(`${baseUrl}/order/${mixedOrderCode}?access=${encodeURIComponent(mixedAccessToken)}`, {
            waitUntil: 'networkidle',
          });
          const ordPageText = await page.locator('.order-page').innerText();
          assert.ok(ordPageText.includes('Продюсер отметил файлы как отправленные'), 'Buyer sees honest producer-marked status');
          if (SHOT_DIR) {
            await page.screenshot({ path: path.join(SHOT_DIR, 'order_status_sent_1280_ru.png'), fullPage: true });
          }
        }
        await ctx.close();
      }

      // 6F. Exclusive disabled in offerEnabledLicenses -> UI disables & server rejects identically
      await mutateStore((s) => {
        s.exchangeSettings.offerEnabledLicenses = [];
        return s;
      });
      const srvReject = await fetch(`${baseUrl}/api/exchange/offers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          beatId: 'b-xort',
          licenseKey: 'exclusive',
          offeredPrice: 600,
          artistName: 'Blocked Excl',
          email: 'blocked-excl@example.test',
        }),
      });
      assert.ok([400, 403].includes(srvReject.status), `Server rejects Exclusive offer when disabled in offerEnabledLicenses (got ${srvReject.status})`);

      // 6G. Admin OrdersTab "Ждут отправки" filter & mark-sent UI
      const ctxAdm = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const pageAdm = await ctxAdm.newPage();
      await blockExternalRequests(pageAdm, baseUrl);
      await pageAdm.addInitScript((tok) => {
        localStorage.setItem('miray_lang_v1', 'ru');
        sessionStorage.setItem('miray_admin_token', tok);
      }, adminToken);
      await pageAdm.goto(`${baseUrl}/admin?tab=orders`, { waitUntil: 'networkidle' });
      const pendingBtn = pageAdm.getByTestId('admin-orders-filter-pending-manual');
      await pendingBtn.waitFor({ state: 'visible', timeout: 8000 });
      const pendingBtnText = await pendingBtn.innerText();
      assert.ok(pendingBtnText.includes('Ждут отправки') && !pendingBtnText.includes('(0)'), `Admin shows pending manual queue: ${pendingBtnText}`);
      await pendingBtn.click();
      await pageAdm.waitForTimeout(300);
      if (SHOT_DIR) {
        await pageAdm.screenshot({ path: path.join(SHOT_DIR, 'admin_pending_manual_1280_ru.png') });
      }
      await ctxAdm.close();

      // 6H. 0-available-licenses fallback ("Вернуться к каталогу" + "Связаться с поддержкой")
      await mutateStore((s) => {
        s.beats = [makeBeat({ id: 'b-prev-only', title: 'PREVIEW ONLY', privateMasters: {} })];
        return s;
      });
      clearAssetReadinessCache();
      const ctxZero = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const pageZero = await ctxZero.newPage();
      await blockExternalRequests(pageZero, baseUrl);
      await pageZero.addInitScript(() => localStorage.setItem('miray_lang_v1', 'ru'));
      await pageZero.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      const zeroBox = pageZero.getByTestId('no-available-licenses-mp3');
      await zeroBox.waitFor({ state: 'visible' });
      const zeroTxt = await zeroBox.innerText();
      assert.ok(zeroTxt.includes('Вернуться к каталогу') && zeroTxt.includes('Связаться с поддержкой'), `0-available fallback buttons: ${zeroTxt}`);
      await ctxZero.close();
    } finally {
      await browser.close();
    }
  });

  if (sampleTelegramAlertHtml) {
    console.log('\n--- SAMPLE TELEGRAM MANUAL-SEND NOTIFICATION ---\n' + sampleTelegramAlertHtml + '\n------------------------------------------------\n');
  }
} finally {
  clearAssetReadinessCache();
  await new Promise((r) => server.close(r));
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch {}
}

console.log(`\nMIRAY MANUAL WAV/TRACKOUT & LICENSES RECHECK RESULTS: ${passed} passed, ${failed} failed.\n`);
if (failed > 0) process.exit(1);
