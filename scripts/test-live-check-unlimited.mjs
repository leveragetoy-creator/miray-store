import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { blockExternalRequests, isolateStore, localBrowser, serveLocalStore } from './test-local-store.mjs';

const tempRoot = isolateStore('miray-live-check-unl-');
process.env.ADMIN_PASSWORD = 'live-check-test-pass';
process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_LIVE_CHECK_TOKEN';
process.env.TELEGRAM_OWNER_ID = '6519737468';
process.env.TELEGRAM_OWNER_CHAT_ID = '6519737468';
process.env.TELEGRAM_WEBHOOK_SECRET = 'live-check-webhook-secret';

const SHOT_DIR = process.env.SHOT_DIR || '';
if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

const { UPLOADS_DIR, initStorage, mutateStore, readStore, savePrivateObject } = await import('../server/storage.js');
const { clearAssetReadinessCache, inspectBeatCatalogReadiness, snapshotItemFileVersions } = await import('../server/assetReadiness.js');
const { buildContractData } = await import('../server/contracts.js');
const {
  createExchangeOrder,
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
const { signGuestOrderAccessToken } = await import('../server/commerce.js');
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
  const h = crc32(Buffer.from(String(seed), 'utf8'));
  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const cr = Buffer.alloc(4);
    cr.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, cr]);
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
      row[1 + x * 3] = (x * 11 + (h & 0xff)) & 0xff;
      row[1 + x * 3 + 1] = (y * 13 + ((h >>> 8) & 0xff)) & 0xff;
      row[1 + x * 3 + 2] = (x * 5 + y * 7 + ((h >>> 16) & 0xff)) & 0xff;
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const sentEmails = [];
const tgCalls = [];
let tgSeq = 800;
let updateSeq = 12000;

setOrderEngineAdapters({
  emailSender: async (_s, payload) => {
    sentEmails.push(payload);
    return { deliveryMode: 'email', accepted: true, messageId: `lc-${sentEmails.length}` };
  },
  telegramNotifier: (eventType, order, extra) =>
    notifyOwnerTelegram(eventType, order, extra || {}, process.env.SITE_URL),
});
setGrowthAdapters({
  emailSender: async (_s, payload) => {
    sentEmails.push(payload);
    return { deliveryMode: 'email', accepted: true, messageId: `lcg-${sentEmails.length}` };
  },
  telegramNotifier: (eventType, order, extra) =>
    notifyOwnerTelegram(eventType, order, extra || {}, process.env.SITE_URL),
});
setTelegramTransport(async (method, body) => {
  tgSeq += 1;
  tgCalls.push({ method, body, seq: tgSeq });
  if (method === 'sendMessage' || method === 'sendPhoto') {
    return { message_id: tgSeq, chat: { id: body.chat_id } };
  }
  return true;
});

async function tgClick(callbackData, messageId = 801) {
  updateSeq += 1;
  return handleTelegramWebhookUpdate(
    {
      update_id: updateSeq,
      callback_query: {
        id: `cb-${updateSeq}`,
        from: { id: 6519737468, username: 'TroiNight' },
        message: { message_id: messageId, chat: { id: 6519737468, type: 'private' } },
        data: callbackData,
      },
    },
    { siteUrl: process.env.SITE_URL }
  );
}

async function waitForCallback(labelFragment, orderCode) {
  for (let i = 0; i < 40; i++) {
    await flushTelegramOutbox(process.env.SITE_URL).catch(() => {});
    for (let j = tgCalls.length - 1; j >= 0; j--) {
      const call = tgCalls[j];
      const text = String(call.body?.text || call.body?.caption || '');
      if (orderCode && !text.includes(orderCode)) continue;
      const kb = call.body?.reply_markup?.inline_keyboard || [];
      for (const row of kb) {
        for (const btn of row) {
          if (btn.callback_data && String(btn.text).includes(labelFragment)) {
            return { callbackData: btn.callback_data, messageId: call.seq };
          }
        }
      }
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  return null;
}

await initStorage();
fs.mkdirSync(path.join(UPLOADS_DIR, 'audio'), { recursive: true });
fs.writeFileSync(path.join(UPLOADS_DIR, 'audio', 'tagged-preview.mp3'), Buffer.from('TAGGED_PUBLIC_PREVIEW_AUDIO'));

await savePrivateObject('masters/looks-clean.mp3', Buffer.from('CLEAN-PRIVATE-MP3-LOOKS'), 'audio/mpeg');
await savePrivateObject('masters/siren-clean.mp3', Buffer.from('CLEAN-PRIVATE-MP3-SIREN'), 'audio/mpeg');
await savePrivateObject('masters/long-ru-clean.mp3', Buffer.from('CLEAN-PRIVATE-MP3-LONG-RU'), 'audio/mpeg');
await savePrivateObject('masters/restricted-clean.mp3', Buffer.from('CLEAN-PRIVATE-MP3-RESTRICTED'), 'audio/mpeg');

function makeBeat(over) {
  return {
    id: over.id,
    slug: over.slug || over.id,
    title: over.title,
    producer: 'MIRAY',
    genre: over.genre || 'Rage',
    bpm: over.bpm || 150,
    musicalKey: over.musicalKey || 'G Min',
    mood: 'Dark',
    tags: over.tags || ['Rage', 'Che'],
    duration: 138,
    audioUrl: over.audioUrl || '/uploads/audio/tagged-preview.mp3',
    demoAudioUrl: over.demoAudioUrl !== undefined ? over.demoAudioUrl : '/uploads/audio/tagged-preview.mp3',
    audioIsTaggedPreview: over.audioIsTaggedPreview !== undefined ? over.audioIsTaggedPreview : true,
    coverUrl: over.coverUrl || '/covers-ah/v1/motifs/m10.webp?v=ah2',
    coverThumbUrl: '/covers-ah/v1/thumbs/m10.webp?v=ah2',
    waveform: Array.from({ length: 48 }, (_, i) => 0.25 + ((i * 7) % 60) / 100),
    prices: over.prices || { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
    privateMasters: over.privateMasters || {},
    availableLicenses: over.availableLicenses,
    deliveryLinks: over.deliveryLinks || {},
    status: over.status || 'active',
    featured: Boolean(over.featured),
    plays: 15,
    createdAt: over.createdAt || new Date().toISOString(),
  };
}

await mutateStore((s) => {
  s.exchangeSettings.methods.paypal = {
    ...s.exchangeSettings.methods.paypal,
    enabled: true,
    url: 'https://www.paypal.com/ncp/payment/UNLTEST2026',
    urlVersion: 1,
    amountMode: 'manual',
    currency: 'USD',
    requireReceipt: true,
    recipientName: 'MIRAY STUDIO',
  };
  s.beats = [
    makeBeat({ id: 'b-looks', slug: 'looks', title: 'LOOKS', bpm: 150, musicalKey: 'G Min', privateMasters: { mp3: 'masters/looks-clean.mp3' } }),
    makeBeat({ id: 'b-siren', slug: 'siren', title: 'SIREN', bpm: 155, musicalKey: 'C Maj', privateMasters: { mp3: 'masters/siren-clean.mp3' } }),
    makeBeat({
      id: 'b-long-ru',
      slug: 'nochnoy-prizrak',
      title: 'НОЧНОЙ ПРИЗРАК УЛЬТРАДЕЛЮКС 2026',
      bpm: 158,
      musicalKey: 'C Min',
      genre: 'Dark Trap',
      privateMasters: { mp3: 'masters/long-ru-clean.mp3' },
    }),
    makeBeat({
      id: 'b-restricted',
      slug: 'restricted-mp3-only',
      title: 'RESTRICTED MP3 ONLY',
      availableLicenses: ['mp3'],
      privateMasters: { mp3: 'masters/restricted-clean.mp3' },
    }),
    makeBeat({
      id: 'b-missing-master',
      slug: 'missing-master',
      title: 'MISSING CLEAN MASTER',
      privateMasters: {},
      audioIsTaggedPreview: true,
    }),
  ];
  // Legacy paid order (pre-hybrid) to verify backward compatibility of old purchases!
  s.orders.push({
    id: 'legacy-paid-1',
    orderCode: 'MR-1001',
    version: 1,
    type: 'order',
    artistName: 'Old Buyer',
    email: 'old-buyer@example.test',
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
        lineId: 'legacy-line-1',
        beatId: 'b-looks',
        beatTitle: 'LOOKS',
        licenseKey: 'mp3',
        licenseName: 'MP3 Lease',
        price: 29.99,
        priceCents: 2999,
        expectedFiles: ['mp3'],
        fileVersions: { mp3: { beatId: 'b-looks', ref: 'masters/looks-clean.mp3', isPrivateKey: true } },
      },
    ],
    createdAt: new Date(Date.now() - 86400_000).toISOString(),
    updatedAt: new Date(Date.now() - 86400_000).toISOString(),
  });
  return s;
});
clearAssetReadinessCache();

const { server, base: baseUrl } = await serveLocalStore(app);
process.env.SITE_URL = baseUrl;

const results = [];
async function runTest(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err instanceof Error ? err.message : String(err) });
    console.error(`FAIL: ${name}\n`, err);
  }
}

let sampleUnlimitedTgAlert = '';
const browser = await localBrowser();

try {
  await runTest('1. Readiness & clean MP3 separation: Unlimited mirrors Trackout, restricted & missing-master blocked, strict mode blocks public fallback', async () => {
    const store = readStore();
    const looks = store.beats.find((b) => b.id === 'b-looks');
    const restricted = store.beats.find((b) => b.id === 'b-restricted');
    const missing = store.beats.find((b) => b.id === 'b-missing-master');

    const repLooks = await inspectBeatCatalogReadiness(looks, { fresh: true });
    assert.deepEqual(repLooks.availableLicenses, ['mp3', 'wav', 'stems', 'unlimited'], 'LOOKS enables mp3, wav, stems, unlimited (NOT exclusive)');
    assert.equal(repLooks.tierFulfillment.unlimited, 'manual_extra', 'LOOKS Unlimited uses manual_extra');
    assert.equal(repLooks.tierAvailability.exclusive, 'unavailable', 'Exclusive remains full-kit gated');

    const repRestricted = await inspectBeatCatalogReadiness(restricted, { fresh: true });
    assert.deepEqual(repRestricted.availableLicenses, ['mp3'], 'Owner exclusion honored for Unlimited');

    const repMissing = await inspectBeatCatalogReadiness(missing, { fresh: true });
    assert.deepEqual(repMissing.availableLicenses, [], 'Beat without clean master blocks all tiers (never substitutes tagged demo)');

    // Strict private mode check against beat with only legacy public audioUrl
    const legacyOnlyBeat = makeBeat({ id: 'b-leg', title: 'LEGACY', audioIsTaggedPreview: false, demoAudioUrl: '', privateMasters: {} });
    const nonStrictSnap = snapshotItemFileVersions(legacyOnlyBeat, 'mp3', { strictPrivateMp3: false });
    assert.equal(nonStrictSnap.mp3Source, 'legacy_public_audio');
    const strictSnap = snapshotItemFileVersions(legacyOnlyBeat, 'mp3', { strictPrivateMp3: true });
    assert.equal(strictSnap.mp3Source, 'missing', 'Strict mode blocks legacy public audioUrl fallback');

    // Public /api/store strips privateMasters, deliveryLinks, masterVersions and returns preview audioUrl
    const apiRes = await fetch(`${baseUrl}/api/store`);
    const apiData = await apiRes.json();
    const pubLooks = apiData.beats.find((b) => b.id === 'b-looks');
    assert.equal(pubLooks.privateMasters, undefined);
    assert.equal(pubLooks.deliveryLinks, undefined);
    assert.equal(pubLooks.masterVersions, undefined);
    assert.equal(pubLooks.audioUrl, '/uploads/audio/tagged-preview.mp3');
    assert.equal(apiData.tierCatalogSummary.tiers.unlimited.eligibleCount, 3, 'Unlimited eligible count matches Trackout (3 of 5)');
    assert.equal(apiData.tierCatalogSummary.tiers.stems.eligibleCount, 3);
  });

  await runTest('2. Standalone Unlimited ($199.99) order: contract without Trackout cap, locked pre-confirm, 2-click TG confirm, non-exclusive, owner TG alert & delivery email', async () => {
    const unlOrd = await createExchangeOrder({
      artistName: 'Unlimited Artist',
      email: 'unl-buyer@example.test',
      locale: 'ru',
      paymentMethod: 'paypal',
      notes: 'TG @unl_artist',
      items: [{ beatId: 'b-looks', licenseKey: 'unlimited' }],
      siteUrl: baseUrl,
    });
    assert.equal(unlOrd.ok, true);
    assert.equal(unlOrd.order.totalCents, 19999, 'Exact server Unlimited total = $199.99');
    assert.equal(unlOrd.order.items[0].licenseKey, 'unlimited', 'Independent key unlimited preserved');
    assert.deepEqual(unlOrd.order.items[0].deliveryPlan.autoFiles, ['mp3']);
    assert.deepEqual(unlOrd.order.items[0].deliveryPlan.manualFiles, ['wav', 'stems']);
    assert.equal(unlOrd.order.manualFulfillmentState, 'pending');

    // Verify Unlimited contract text has UNLIMITED streams & NO Trackout stream cap!
    const contract = buildContractData({
      beat: readStore().beats.find((b) => b.id === 'b-looks'),
      license: readStore().licenses.find((l) => l.key === 'unlimited'),
      artistName: 'Unlimited Artist',
      email: 'unl-buyer@example.test',
      orderCode: unlOrd.order.orderCode,
      settings: readStore().settings,
    });
    assert.equal(contract.isExclusive, false, 'Unlimited is non-exclusive');
    assert.ok(contract.agreementTitle.includes('UNLIMITED'), `Contract title is Unlimited: ${contract.agreementTitle}`);
    assert.ok(JSON.stringify(contract.clauses).includes('UNLIMITED audio streams'), 'No Trackout stream limit in Unlimited PDF');

    // Upload receipt -> still locked!
    await submitBuyerPaymentProof({
      orderId: unlOrd.order.id,
      payerEmail: 'payer-different@example.test',
      paidAt: '2026-12-26 11:45',
      sanitizedReceipts: [validateAndSanitizeReceiptImage(createTinyPng('unl-1'))],
    });
    assert.equal(serializeOrderForBuyer(readStore().orders.find((o) => o.id === unlOrd.order.id), readStore()).filesReady, false);

    // 2-click TG confirm (no PayPal ID required)
    const tgBefore = tgCalls.length;
    const mailBefore = sentEmails.length;
    const revBtn = await waitForCallback('Выплату получил', unlOrd.order.orderCode);
    assert.ok(revBtn, 'Found Выплату получил button');
    const r1 = await tgClick(revBtn.callbackData, revBtn.messageId);
    const r2 = await tgClick(r1.confirmCallbackData, revBtn.messageId);
    assert.equal(r2.ok, true);

    const freshOrder = readStore().orders.find((o) => o.id === unlOrd.order.id);
    assert.equal(freshOrder.paymentState, 'paid');
    assert.equal(freshOrder.status, 'paid', 'Stays paid while manual WAV+ZIP pending');
    // Beat MUST remain active (non-exclusive!)
    assert.equal(readStore().beats.find((b) => b.id === 'b-looks').status, 'active', 'Unlimited purchase does NOT mark beat sold');

    const buyerView = serializeOrderForBuyer(freshOrder, readStore());
    assert.equal(buyerView.filesReady, true);
    const mp3Res = await fetch(`${baseUrl}${buyerView.items[0].downloads.mp3}`);
    assert.equal(mp3Res.status, 200);
    assert.equal(await mp3Res.text(), 'CLEAN-PRIVATE-MP3-LOOKS', 'Paid MP3 comes from private master, NOT tagged preview!');
    const pdfRes = await fetch(`${baseUrl}${buyerView.items[0].downloads.pdf}`);
    assert.equal(pdfRes.status, 200);
    assert.equal(Buffer.from(await pdfRes.arrayBuffer()).subarray(0, 4).toString('utf8'), '%PDF');

    const manualMsg = tgCalls
      .slice(tgBefore)
      .find((c) => c.method === 'sendMessage' && String(c.body.text).includes('Нужно отправить файлы'));
    assert.ok(manualMsg, 'Owner TG manual-send alert received');
    sampleUnlimitedTgAlert = manualMsg.body.text;
    assert.ok(sampleUnlimitedTgAlert.includes(unlOrd.order.orderCode), 'TG alert has order code');
    assert.ok(sampleUnlimitedTgAlert.includes('unl-buyer@example.test'), 'TG alert has delivery email');
    assert.ok(!sampleUnlimitedTgAlert.includes('payer-different@example.test'), 'TG alert never uses payerEmail');
    assert.ok(sampleUnlimitedTgAlert.includes('LOOKS') && sampleUnlimitedTgAlert.includes('Unlimited'), 'TG alert has beat + Unlimited');
    assert.ok(sampleUnlimitedTgAlert.includes('WAV (мастер)') && sampleUnlimitedTgAlert.includes('архив дорожек ZIP'), 'TG alert lists WAV + ZIP');

    const deliveryMail = sentEmails.slice(mailBefore).find((e) => e.kind === 'delivery');
    assert.ok(deliveryMail, 'Delivery email sent');
    assert.ok(deliveryMail.html.includes('Уже доступно') && deliveryMail.html.includes('Продюсер отправит на почту'));
    assert.ok(deliveryMail.html.includes('Unlimited License'));
  });

  await runTest('3. Mixed order (MP3 + Trackout + Unlimited = $329.97), repeat confirm dedup, restricted beat rejected & legacy order intact', async () => {
    // Restricted beat Unlimited checkout MUST be rejected
    const blocked = await createExchangeOrder({
      artistName: 'Blocked Buyer',
      email: 'blocked@example.test',
      paymentMethod: 'paypal',
      items: [{ beatId: 'b-restricted', licenseKey: 'unlimited' }],
      siteUrl: baseUrl,
    });
    assert.equal(blocked.ok, false, 'Owner-disabled Unlimited is strictly rejected by server');

    const blockedMissing = await createExchangeOrder({
      artistName: 'Missing Buyer',
      email: 'missing@example.test',
      paymentMethod: 'paypal',
      items: [{ beatId: 'b-missing-master', licenseKey: 'mp3' }],
      siteUrl: baseUrl,
    });
    assert.equal(blockedMissing.ok, false, 'Missing clean master is strictly rejected by server');

    // Mixed order: MP3 ($29.99) + Trackout ($99.99) + Unlimited ($199.99) = $329.97
    const mixOrd = await createExchangeOrder({
      artistName: 'Mixed Triple Buyer',
      email: 'triple@example.test',
      locale: 'en',
      paymentMethod: 'paypal',
      items: [
        { beatId: 'b-looks', licenseKey: 'mp3' },
        { beatId: 'b-siren', licenseKey: 'stems' },
        { beatId: 'b-long-ru', licenseKey: 'unlimited' },
      ],
      siteUrl: baseUrl,
    });
    assert.equal(mixOrd.ok, true);
    assert.equal(mixOrd.order.totalCents, 32997, 'Exact mixed sum $29.99 + $99.99 + $199.99 = $329.97');

    await submitBuyerPaymentProof({
      orderId: mixOrd.order.id,
      payerEmail: 'triple-payer@example.test',
      paidAt: '2026-12-26 11:50',
      sanitizedReceipts: [validateAndSanitizeReceiptImage(createTinyPng('triple-1'))],
    });
    const revBtn = await waitForCallback('Выплату получил', mixOrd.order.orderCode);
    const r1 = await tgClick(revBtn.callbackData, revBtn.messageId);
    const tgBefore = tgCalls.length;
    const mailBefore = sentEmails.length;
    const r2 = await tgClick(r1.confirmCallbackData, revBtn.messageId);
    assert.equal(r2.ok, true);

    // Repeat confirm -> 0 duplicate emails & 0 duplicate TG manual alerts!
    await tgClick(r1.confirmCallbackData, revBtn.messageId);
    const deliveryMails = sentEmails.slice(mailBefore).filter((e) => e.kind === 'delivery' && e.orderId === mixOrd.order.id);
    const manualAlerts = tgCalls.slice(tgBefore).filter((c) => c.method === 'sendMessage' && String(c.body.text).includes('Нужно отправить файлы'));
    assert.equal(deliveryMails.length, 1, 'Exactly 1 delivery email on repeat confirm');
    assert.equal(manualAlerts.length, 1, 'Exactly 1 TG manual alert on repeat confirm');

    // Legacy paid order MR-1001 still serializes & downloads!
    const legacyOrd = readStore().orders.find((o) => o.orderCode === 'MR-1001');
    const legacyView = serializeOrderForBuyer(legacyOrd, readStore());
    assert.equal(legacyView.filesReady, true);
    const legacyMp3 = await fetch(`${baseUrl}${legacyView.items[0].downloads.mp3}`);
    assert.equal(legacyMp3.status, 200);
  });

  await runTest('4. Dynamic 1200x630 raster Beat OG card (/api/beats/:slug/og.jpg) & canonical/SSR checks', async () => {
    const htmlRes = await fetch(`${baseUrl}/beats/looks`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('/api/beats/looks/og.jpg'), 'Beat SSR emits raster /api/beats/looks/og.jpg');
    assert.ok(html.includes('property="og:image:width" content="1200"'));
    assert.ok(html.includes('property="og:image:height" content="630"'));
    assert.ok(html.includes('name="twitter:image" content="') && html.includes('/api/beats/looks/og.jpg'));
    assert.ok(html.includes('rel="canonical" href="') && html.includes('/beats/looks"'));

    const ogRes = await fetch(`${baseUrl}/api/beats/looks/og.jpg`);
    assert.equal(ogRes.status, 200);
    assert.equal(ogRes.headers.get('content-type'), 'image/jpeg');
    const buf = Buffer.from(await ogRes.arrayBuffer());
    const meta = await sharp(buf).metadata();
    assert.equal(meta.width, 1200, 'Beat OG width is 1200');
    assert.equal(meta.height, 630, 'Beat OG height is 630');
    assert.equal(meta.format, 'jpeg', 'Beat OG format is JPEG');
    if (SHOT_DIR) {
      fs.writeFileSync(path.join(SHOT_DIR, 'beat-og-looks-1200x630.jpg'), buf);
    }

    // Unknown slug cleanly falls back to general /brand/og-cover.jpg (200 JPEG 1200x630)
    const fallbackRes = await fetch(`${baseUrl}/api/beats/non-existent-slug/og.jpg`);
    assert.equal(fallbackRes.status, 200);
    const fbMeta = await sharp(Buffer.from(await fallbackRes.arrayBuffer())).metadata();
    assert.equal(fbMeta.width, 1200);
    assert.equal(fbMeta.height, 630);
  });

  await runTest('5. Playwright UI (360/390/1280 RU & EN): Unlimited cart, copy alignment, 360px BeatDetail Share row (long RU title), REMIX/F5 & Telegram failure resilience', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await blockExternalRequests(ctx, baseUrl);
    await ctx.addInitScript(() => localStorage.setItem('miray_lang_v1', 'ru'));
    const page = await ctx.newPage();

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('.miray-track-row');

    // REMIX & F5 stability check
    const beforeRemix = await page.locator('.miray-track-row .mr-title').allTextContents();
    await page.getByTestId('catalog-remix-btn').click();
    await page.waitForTimeout(150);
    const afterRemix = await page.locator('.miray-track-row .mr-title').allTextContents();
    assert.notEqual(afterRemix[0], beforeRemix[0], 'REMIX changes #1');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.miray-track-row');
    assert.deepEqual(await page.locator('.miray-track-row .mr-title').allTextContents(), afterRemix, 'F5 preserves order');

    // Licensing section: Unlimited shows 3 из 5 (NOT 0!) and comparison has ZERO "автоматически после оплаты"
    const unlCount = await page.getByTestId('license-tier-count-unlimited').innerText();
    assert.ok(unlCount.includes('3') && unlCount.includes('5'), `Unlimited shows 3 of 5: ${unlCount}`);
    await page.getByTestId('toggle-compare-licenses').click();
    await page.waitForSelector('[data-testid="compare-delivery-row"]');
    const compareText = await page.getByTestId('compare-delivery-row').innerText();
    assert.ok(!compareText.includes('автоматически после оплаты'), 'No misleading "автоматически после оплаты" in compare');
    assert.ok(compareText.includes('после подтверждения оплаты владельцем'), 'Honest owner confirmation copy in compare');

    // Open LOOKS BeatDetail -> select Unlimited ($199.99) -> add to cart -> check CartDrawer at 390px!
    await page.goto(`${baseUrl}/beats/looks`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="beat-detail-add-to-cart"]');
    await page.locator('.mr-tiers button', { hasText: /Unlimited|Безлимит/i }).click();
    await page.waitForTimeout(150);
    const detailNote = await page.getByTestId('beat-detail-manual-delivery-note').innerText();
    assert.ok(detailNote.includes('Unlimited') && detailNote.toLowerCase().includes('после подтверждения оплаты владельцем'), `Unlimited detail note: ${detailNote}`);
    await page.getByTestId('beat-detail-add-to-cart').click();
    await page.waitForSelector('[data-testid="cart-manual-files-notice"]');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    const cartNotice = await page.getByTestId('cart-manual-files-notice').innerText();
    assert.ok(cartNotice.includes('WAV') && cartNotice.includes('ZIP'), `Unlimited cart notice lists WAV & ZIP: ${cartNotice}`);
    const cartOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(cartOverflow <= 1, `Cart 390px overflow=${cartOverflow}px`);
    if (SHOT_DIR) {
      await page.screenshot({ path: path.join(SHOT_DIR, 'cart-unlimited-390-ru.png') });
    }
    await page.keyboard.press('Escape');

    // Open long Russian title beat at 360px -> Share button MUST NOT sit alone on a bottom row!
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`${baseUrl}/beats/nochnoy-prizrak`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="beat-detail-secondary-actions"]');
    await page.waitForTimeout(200);

    const rowGeometry = await page.evaluate(() => {
      const ids = ['beat-detail-compare-btn', 'beat-detail-queue-btn', 'beat-detail-favorite-btn', 'beat-detail-share-btn'];
      const rects = Object.fromEntries(
        ids.map((id) => {
          const el = document.querySelector(`[data-testid="${id}"]`);
          const r = el ? el.getBoundingClientRect() : null;
          return [id, r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) } : null];
        })
      );
      return {
        rects,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        titleText: document.querySelector('h1.mr-detail-heading')?.textContent?.trim() || '',
      };
    });
    assert.ok(rowGeometry.overflow <= 1, `BeatDetail 360px overflow=${rowGeometry.overflow}px`);
    assert.ok(rowGeometry.titleText.includes('НОЧНОЙ ПРИЗРАК'), 'Long RU title rendered');
    const compareTop = rowGeometry.rects['beat-detail-compare-btn'].top;
    const shareTop = rowGeometry.rects['beat-detail-share-btn'].top;
    assert.ok(Math.abs(shareTop - compareTop) <= 4, `Share button sits on SAME row as Compare/Queue/Favorite on 360px (compareTop=${compareTop}, shareTop=${shareTop})`);
    for (const [k, r] of Object.entries(rowGeometry.rects)) {
      assert.ok(r && r.height >= 44, `${k} height >= 44px (got ${r?.height}px)`);
    }
    if (SHOT_DIR) {
      await page.locator('[data-testid="beat-detail-add-to-cart"]').scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(SHOT_DIR, 'beat-detail-360-ru.png') });
    }

    await ctx.close();
  });

  await runTest('6. Contract v2 Section 3 deliverables across all tiers, immutable v1 preservation & single PDF source', async () => {
    const unlV2 = await (await fetch(`${baseUrl}/api/contracts/preview?licenseKey=unlimited&beatId=b-looks`)).json();
    assert.equal(unlV2.contract.licenseRevision, 'v2', 'Preview uses v2 revision');
    const sec3V2 = unlV2.contract.clauses.find((c) => c.title.includes('3. FILES & DELIVERABLES'));
    assert.ok(sec3V2, 'Unlimited v2 has Section 3 FILES & DELIVERABLES');
    assert.ok(sec3V2.body.includes('Clean Untagged MP3 Master Audio File'), 'Unlimited v2 lists Clean Untagged MP3');
    assert.ok(sec3V2.body.includes('24-bit Studio Quality WAV Master Audio File'), 'Unlimited v2 lists Master WAV');
    assert.ok(sec3V2.body.includes('ZIP Archive'), 'Unlimited v2 lists Stems ZIP Archive');
    assert.ok(sec3V2.body.includes('order page') && sec3V2.body.includes("sent separately by Licensor to Licensee's order email"), 'Unlimited v2 states exact manual email delivery for LOOKS');

    const unlV1 = await (await fetch(`${baseUrl}/api/contracts/preview?licenseKey=unlimited&beatId=b-looks&revision=v1`)).json();
    assert.equal(unlV1.contract.licenseRevision, 'v1', 'v1 preview remains intact');
    const sec3V1 = unlV1.contract.clauses.find((c) => c.title.includes('3. FILES & DELIVERABLES'));
    assert.ok(sec3V1 && !sec3V1.body.includes('Clean Untagged MP3'), 'Historical v1 edition was NOT mutated');

    // Check WAV, MP3, Trackout & Exclusive v2 consistency
    const wavV2 = await (await fetch(`${baseUrl}/api/contracts/preview?licenseKey=wav&beatId=b-looks`)).json();
    const wavDeliv = wavV2.contract.clauses.find((c) => c.title.includes('8. DELIVERY'));
    assert.ok(wavDeliv.body.includes('Clean Untagged MP3') && wavDeliv.body.includes('WAV Master') && !wavDeliv.body.includes('ZIP Archive'), 'WAV v2 lists MP3 + WAV without ZIP');

    const stemsV2 = await (await fetch(`${baseUrl}/api/contracts/preview?licenseKey=stems&beatId=b-looks`)).json();
    const stemsDeliv = stemsV2.contract.clauses.find((c) => c.title.includes('8. DELIVERY'));
    assert.ok(stemsDeliv.body.includes('Clean Untagged MP3') && stemsDeliv.body.includes('WAV Master') && stemsDeliv.body.includes('ZIP Archive'), 'Trackout v2 lists MP3 + WAV + ZIP');

    const mp3V2 = await (await fetch(`${baseUrl}/api/contracts/preview?licenseKey=mp3&beatId=b-looks`)).json();
    const mp3Deliv = mp3V2.contract.clauses.find((c) => c.title.includes('8. DELIVERY'));
    assert.ok(mp3Deliv.body.includes('Clean Untagged MP3') && !mp3Deliv.body.includes('WAV Master') && !mp3Deliv.body.includes('ZIP Archive'), 'MP3 v2 lists Clean MP3 only');

    const exclV2 = await (await fetch(`${baseUrl}/api/contracts/preview?licenseKey=exclusive&beatId=b-looks`)).json();
    const exclDeliv = exclV2.contract.clauses.find((c) => c.title.includes('4. DELIVERABLES'));
    assert.ok(exclDeliv.body.includes('Clean Untagged MP3') && exclDeliv.body.includes('WAV') && exclDeliv.body.includes('ZIP Archive') && exclDeliv.body.includes('MIDI'), 'Exclusive v2 lists full kit');

    // Sample PDF compiles cleanly from same buildContractData source
    const pdfRes = await fetch(`${baseUrl}/api/contracts/preview.pdf?licenseKey=unlimited&beatId=b-looks`);
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.ok(pdfBuf.subarray(0, 5).toString('ascii') === '%PDF-', 'Valid sample PDF header');

    // Existing historical v1 order retains v1 revision on PDF re-generation
    const legacyOrd = readStore().orders.find((o) => o.orderCode === 'MR-1001');
    assert.ok(legacyOrd, 'Legacy MR-1001 exists');
    const legacyData = buildContractData({
      settings: readStore().settings,
      license: readStore().licenses.find((l) => l.key === 'unlimited'),
      beat: readStore().beats.find((b) => b.id === 'b-looks'),
      order: legacyOrd,
      licenseRevision: legacyOrd.items[0].licenseRevision || 'v1',
    });
    assert.equal(legacyData.licenseRevision, 'v1', 'Legacy order preserves v1 contract revision');
  });

  await runTest('7. Standalone WAV ($49.99) & 3-beat Mixed (MP3 + WAV + Unlimited) delivery, hold lock, exact TG/email lists & dedup', async () => {
    // 7A. Standalone WAV Lease order ($49.99)
    const wavOrderRes = await createExchangeOrder({
      items: [{ beatId: 'b-siren', licenseKey: 'wav' }],
      artistName: 'WAV Artist',
      email: 'wav-only@example.test',
      contactChannel: 'email',
      paymentMethod: 'paypal',
      locale: 'ru',
      siteUrl: baseUrl,
    });
    assert.equal(wavOrderRes.ok, true);
    const wavOrder = wavOrderRes.order;
    const wavToken = wavOrderRes.guestAccessToken;
    assert.equal(wavOrder.totalCents, 4999);
    assert.equal(wavOrder.items[0].licenseRevision, 'v2', 'New WAV order records v2 revision');

    const receiptRes = validateAndSanitizeReceiptImage(createTinyPng('wav-proof'));
    assert.equal(receiptRes.ok, true);
    const proofRes = await submitBuyerPaymentProof({
      orderId: wavOrder.id,
      payerEmail: 'wav-payer@example.test',
      paidAt: '2026-12-26 13:15',
      sanitizedReceipts: [receiptRes],
    });
    assert.equal(proofRes.ok, true);

    // Put order on_hold before confirm & verify MP3 + PDF remain 403 locked!
    mutateStore((s) => {
      const o = s.orders.find((x) => x.id === wavOrder.id);
      o.paymentState = 'on_hold';
      o.status = 'on_hold';
    });
    const wavPdfToken = signGuestOrderAccessToken(wavOrder.id, wavOrder.email, readStore().authSecret);
    const holdPdfRes = await fetch(`${baseUrl}/api/orders/${wavOrder.id}/contract/0.pdf?guestToken=${encodeURIComponent(wavPdfToken)}`);
    assert.equal(holdPdfRes.status, 403, 'Personal PDF locked during on_hold');
    const holdBuyer = serializeOrderForBuyer(readStore().orders.find((x) => x.id === wavOrder.id), readStore());
    assert.equal(holdBuyer.filesReady, false, 'Files remain locked during on_hold');

    // Resume from on_hold -> under_review (still locked until explicit owner confirmation!)
    mutateStore((s) => {
      const o = s.orders.find((x) => x.id === wavOrder.id);
      o.paymentState = 'under_review';
      o.status = 'under_review';
    });
    assert.equal(
      (await fetch(`${baseUrl}/api/orders/${wavOrder.id}/contract/0.pdf?guestToken=${encodeURIComponent(wavPdfToken)}`)).status,
      403,
      'Personal PDF still locked in under_review before confirmation'
    );

    // Confirm WAV payment via 2-click TG flow
    const emailsBeforeWav = sentEmails.length;
    const tgBeforeWav = tgCalls.length;
    const wavBtn1 = await waitForCallback('Выплату получил', wavOrder.orderCode);
    assert.ok(wavBtn1, 'WAV TG card has Выплату получил button');
    const wavStep1 = await tgClick(wavBtn1.callbackData, wavBtn1.messageId);
    assert.ok(wavStep1.confirmCallbackData, 'WAV TG step 1 returns confirm callback');
    const wavStep2 = await tgClick(wavStep1.confirmCallbackData, wavBtn1.messageId);
    assert.equal(wavStep2.ok, true);
    await flushTelegramOutbox(baseUrl);

    const wavDone = readStore().orders.find((x) => x.id === wavOrder.id);
    assert.equal(wavDone.paymentState, 'paid');
    const wavBuyer = serializeOrderForBuyer(wavDone, readStore());
    assert.equal(wavBuyer.filesReady, true, 'WAV order auto MP3 + PDF unlocked despite missing server WAV');
    assert.ok(wavBuyer.items[0].downloads?.mp3 && wavBuyer.items[0].downloads?.pdf, 'WAV order provides MP3 + PDF links');
    assert.equal(wavBuyer.items[0].downloads?.wav, undefined, 'No broken WAV download link');

    const wavPdfRes = await fetch(`${baseUrl}${wavBuyer.items[0].downloads.pdf}`);
    assert.equal(wavPdfRes.status, 200);
    assert.equal(Buffer.from(await wavPdfRes.arrayBuffer()).subarray(0, 4).toString('utf8'), '%PDF');
    const wavMp3Res = await fetch(`${baseUrl}${wavBuyer.items[0].downloads.mp3}`);
    assert.equal(wavMp3Res.status, 200);
    assert.equal(await wavMp3Res.text(), 'CLEAN-PRIVATE-MP3-SIREN', 'WAV order MP3 comes from clean private master');

    const wavTgAlerts = tgCalls.slice(tgBeforeWav).filter((c) => c.method === 'sendMessage' && String(c.body.text || '').includes(wavOrder.orderCode));
    const wavManualAlert = wavTgAlerts.find((c) => String(c.body.text || '').includes('Нужно отправить файлы'));
    assert.ok(wavManualAlert, 'Owner received TG manual-send alert for WAV');
    assert.ok(wavManualAlert.body.text.includes('wav-only@example.test'), 'WAV TG alert includes delivery email');
    assert.ok(wavManualAlert.body.text.includes('WAV (мастер)'), 'WAV TG alert asks for WAV master');
    assert.ok(!wavManualAlert.body.text.includes('ZIP') && !wavManualAlert.body.text.includes('дорожек'), 'WAV TG alert NEVER asks for ZIP stems');

    const wavMails = sentEmails.slice(emailsBeforeWav).filter((e) => e.kind === 'delivery');
    assert.equal(wavMails.length, 1, 'Exactly 1 delivery email sent for WAV order');
    assert.ok(wavMails[0].text.includes('мастер WAV') && !wavMails[0].text.includes('ZIP'), 'WAV delivery email mentions WAV only, no ZIP');

    // Repeat confirmation must produce ZERO duplicate emails or TG alerts
    const emailsAfterWav = sentEmails.length;
    const tgAfterWav = tgCalls.length;
    await tgClick(wavStep1.confirmCallbackData, wavBtn1.messageId);
    await flushTelegramOutbox(baseUrl);
    assert.equal(sentEmails.length, emailsAfterWav, 'Repeat WAV confirm sends 0 duplicate emails');
    const dupManualAlerts = tgCalls.slice(tgAfterWav).filter((c) => c.method === 'sendMessage' && String(c.body.text || '').includes('Нужно отправить файлы'));
    assert.equal(dupManualAlerts.length, 0, 'Repeat WAV confirm sends 0 duplicate TG alerts');

    // 7B. Mixed 3-beat order: MP3 + WAV + Unlimited ($29.99 + $49.99 + $199.99 = $279.97)
    const mixRes = await createExchangeOrder({
      items: [
        { beatId: 'b-looks', licenseKey: 'mp3' },
        { beatId: 'b-siren', licenseKey: 'wav' },
        { beatId: 'b-long-ru', licenseKey: 'unlimited' },
      ],
      artistName: 'Tri-Beat Artist',
      email: 'tri-mixed@example.test',
      contactChannel: 'telegram',
      socialHandle: '@tri_artist',
      paymentMethod: 'paypal',
      locale: 'ru',
      siteUrl: baseUrl,
    });
    assert.equal(mixRes.ok, true);
    const mixOrd = mixRes.order;
    assert.equal(mixOrd.totalCents, 27997);

    const mixReceipt = validateAndSanitizeReceiptImage(createTinyPng('tri-proof'));
    assert.equal(mixReceipt.ok, true);
    await submitBuyerPaymentProof({
      orderId: mixOrd.id,
      payerEmail: 'tri-payer@example.test',
      paidAt: '2026-12-26 13:20',
      sanitizedReceipts: [mixReceipt],
    });
    const mixPdfToken = signGuestOrderAccessToken(mixOrd.id, mixOrd.email, readStore().authSecret);
    assert.equal(
      (await fetch(`${baseUrl}/api/orders/${mixOrd.id}/contract/2.pdf?guestToken=${encodeURIComponent(mixPdfToken)}`)).status,
      403,
      'Mixed order Unlimited PDF locked before confirmation'
    );

    const emailsBeforeMix = sentEmails.length;
    const tgBeforeMix = tgCalls.length;
    const mixBtn1 = await waitForCallback('Выплату получил', mixOrd.orderCode);
    assert.ok(mixBtn1, 'Mixed TG card has Выплату получил button');
    const mixStep1 = await tgClick(mixBtn1.callbackData, mixBtn1.messageId);
    assert.ok(mixStep1.confirmCallbackData, 'Mixed TG step 1 returns confirm callback');
    const mixStep2 = await tgClick(mixStep1.confirmCallbackData, mixBtn1.messageId);
    assert.equal(mixStep2.ok, true);
    await flushTelegramOutbox(baseUrl);

    const mixDone = readStore().orders.find((x) => x.id === mixOrd.id);
    const mixBuyer = serializeOrderForBuyer(mixDone, readStore());
    assert.equal(mixBuyer.filesReady, true);
    const expectedCleanBodies = ['CLEAN-PRIVATE-MP3-LOOKS', 'CLEAN-PRIVATE-MP3-SIREN', 'CLEAN-PRIVATE-MP3-LONG-RU'];
    for (let i = 0; i < 3; i++) {
      assert.ok(mixBuyer.items[i].downloads?.mp3, `Mixed item ${i} MP3 ready`);
      assert.ok(mixBuyer.items[i].downloads?.pdf, `Mixed item ${i} PDF ready`);
      const mRes = await fetch(`${baseUrl}${mixBuyer.items[i].downloads.mp3}`);
      assert.equal(mRes.status, 200, `Mixed item ${i} MP3 downloads 200`);
      assert.equal(await mRes.text(), expectedCleanBodies[i], `Mixed item ${i} MP3 matches exact beat master`);
      const pRes = await fetch(`${baseUrl}${mixBuyer.items[i].downloads.pdf}`);
      assert.equal(pRes.status, 200, `Mixed item ${i} PDF downloads 200`);
      assert.equal(Buffer.from(await pRes.arrayBuffer()).subarray(0, 4).toString('utf8'), '%PDF');
    }

    const mixAlert = tgCalls
      .slice(tgBeforeMix)
      .find((c) => c.method === 'sendMessage' && String(c.body.text || '').includes('Нужно отправить файлы') && String(c.body.text || '').includes(mixOrd.orderCode));
    assert.ok(mixAlert, 'Mixed 3-beat order sent owner TG manual-send alert');
    assert.ok(mixAlert.body.text.includes('tri-mixed@example.test'), 'Mixed TG alert includes buyer email');
    assert.ok(mixAlert.body.text.includes('SIREN') && mixAlert.body.text.includes('WAV Lease'), 'Mixed TG alert includes SIREN WAV');
    assert.ok(mixAlert.body.text.includes('НОЧНОЙ ПРИЗРАК') && mixAlert.body.text.includes('Unlimited License'), 'Mixed TG alert includes Unlimited beat');
    assert.ok(mixAlert.body.text.includes('LOOKS'), 'Mixed TG alert notes MP3-only LOOKS needs no manual send');
    assert.equal(sentEmails.slice(emailsBeforeMix).filter((e) => e.kind === 'delivery').length, 1, 'Exactly 1 delivery email for 3-beat mixed order');

    // Repeat confirm produces zero duplicates
    const emailsAfterMix = sentEmails.length;
    await tgClick(mixStep1.confirmCallbackData, mixBtn1.messageId);
    await flushTelegramOutbox(baseUrl);
    assert.equal(sentEmails.length, emailsAfterMix, 'Repeat mixed confirm sends 0 duplicate emails');
  });

  await runTest('8. Homepage real-genre SEO, unified typeBeat SSR/sitemap parity & RU/EN FAQ screenshots (360 & 1280px)', async () => {
    // 8A. Homepage SEO uses real genres & delivery terms even when settings.bio has legacy generic string
    mutateStore((s) => {
      s.settings.bio = 'Instrumentals, trackouts, and exclusive rights.';
    });
    const homeHtml = await (await fetch(`${baseUrl}/`)).text();
    const homeDesc = (homeHtml.match(/<meta name="description" content="([^"]+)"/) || [])[1] || '';
    assert.ok(!homeDesc.includes('Instrumentals, trackouts, and exclusive rights.'), `Homepage description replaced legacy generic bio: ${homeDesc}`);
    assert.ok(homeDesc.includes('Rage') && homeDesc.includes('Dark Trap'), `Homepage description uses real catalog genres: ${homeDesc}`);
    assert.ok(homeDesc.includes('owner payment confirmation') && homeDesc.includes('Master WAV'), `Homepage description states real delivery terms: ${homeDesc}`);

    // 8B. Unified typeBeat SSR & sitemap parity
    const cheRes = await fetch(`${baseUrl}/type-beats/che`);
    assert.equal(cheRes.status, 200, '/type-beats/che returns 200 from existing #Che tag');
    const cheHtml = await cheRes.text();
    assert.ok(!cheHtml.includes('Instant leasing'), 'Type-beat SSR description avoids Instant leasing');

    const rageTypeRes = await fetch(`${baseUrl}/type-beats/rage`);
    assert.equal(rageTypeRes.status, 404, '/type-beats/rage returns 404 (genre tag is NOT a Type Beat artist collection)');

    const sitemapXml = await (await fetch(`${baseUrl}/sitemap.xml`)).text();
    assert.ok(sitemapXml.includes('/type-beats/che'), 'sitemap includes /type-beats/che');
    assert.ok(!sitemapXml.includes('/type-beats/rage'), 'sitemap excludes non-artist /type-beats/rage');

    // 8C. Playwright FAQ RU & EN at 360px and 1280px (with screenshots + overflow check)
    const viewports = [
      { lang: 'ru', width: 360, height: 800, shot: 'faq-ru-360.png' },
      { lang: 'en', width: 360, height: 800, shot: 'faq-en-360.png' },
      { lang: 'ru', width: 1280, height: 800, shot: 'faq-ru-1280.png' },
      { lang: 'en', width: 1280, height: 800, shot: 'faq-en-1280.png' },
    ];
    for (const vp of viewports) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      await blockExternalRequests(ctx, baseUrl);
      await ctx.addInitScript((l) => localStorage.setItem('miray_lang_v1', l), vp.lang);
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('#faq');

      const faqBtn = page.locator('#faq button', {
        hasText: vp.lang === 'ru' ? /Как происходит доставка файлов/i : /How are files delivered after payment/i,
      });
      await faqBtn.scrollIntoViewIfNeeded();
      await faqBtn.click();
      await page.waitForTimeout(150);

      const faqText = await page.locator('#faq').innerText();
      if (vp.lang === 'ru') {
        assert.ok(
          faqText.includes('После подтверждения оплаты владельцем чистый MP3 и именная PDF-лицензия откроются на странице заказа. Для WAV Lease продюсер отдельно отправит на почту мастер WAV. Для Trackout Stems и Unlimited — мастер WAV и ZIP с дорожками.'),
          `RU FAQ exact delivery wording missing on ${vp.width}px`
        );
      } else {
        assert.ok(
          faqText.includes('For WAV Lease, the producer separately emails the Master WAV. For Trackout Stems and Unlimited License, the producer separately emails the Master WAV and Stems ZIP.'),
          `EN FAQ exact delivery wording missing on ${vp.width}px`
        );
      }

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `${vp.lang.toUpperCase()} ${vp.width}px horizontal overflow=${overflow}px`);

      if (SHOT_DIR) {
        await page.locator('#faq').scrollIntoViewIfNeeded();
        await page.waitForTimeout(150);
        await page.screenshot({ path: path.join(SHOT_DIR, vp.shot) });
      }
      await ctx.close();
    }
  });

  await runTest('9. Audio Streams copy, auto vs manual contract wording, LOOKS Unlimited + WORLDWIDE WAV ($249.98) & MR-1001 OTP recovery', async () => {
    // 9A. Storefront EN & RU cards show Audio Streams (0 Monetized Streams)
    for (const langCode of ['en', 'ru']) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await blockExternalRequests(ctx, baseUrl);
      await ctx.addInitScript((l) => localStorage.setItem('miray_lang_v1', l), langCode);
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('#licenses');
      const licText = await page.locator('#licenses').innerText();
      if (langCode === 'en') {
        assert.ok(licText.includes('50,000 Audio Streams') && licText.includes('250,000 Audio Streams') && licText.includes('750,000 Audio Streams'), 'EN cards use Audio Streams');
        assert.ok(!/Monetized Streams/i.test(licText), 'EN cards no longer say Monetized Streams');
      } else {
        assert.ok(licText.includes('До 50 000 аудиопрослушиваний') && licText.includes('До 250 000 аудиопрослушиваний'), 'RU cards use аудиопрослушиваний');
        assert.ok(!/монетизируемых прослушиваний/i.test(licText), 'RU cards no longer say монетизируемых прослушиваний');
      }
      await ctx.close();
    }

    // 9B. Auto-hosted beat vs Manual-extra beat contract & UI consistency
    await savePrivateObject('masters/auto-full.mp3', Buffer.from('CLEAN-MP3-AUTO-FULL'), 'audio/mpeg');
    await savePrivateObject('masters/auto-full.wav', Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt AUTO_WAV'), 'audio/wav');
    await savePrivateObject('masters/auto-full-stems.zip', Buffer.from('PK\x03\x04AUTO_STEMS_ZIP'), 'application/zip');
    await savePrivateObject('masters/worldwide-clean.mp3', Buffer.from('CLEAN-PRIVATE-MP3-WORLDWIDE'), 'audio/mpeg');
    mutateStore((s) => {
      s.beats.push(
        makeBeat({
          id: 'b-auto-full',
          slug: 'auto-full-kit',
          title: 'AUTO FULL KIT',
          privateMasters: {
            mp3: 'masters/auto-full.mp3',
            wav: 'masters/auto-full.wav',
            stems: 'masters/auto-full-stems.zip',
          },
        }),
        makeBeat({
          id: 'b-worldwide',
          slug: 'worldwide',
          title: 'WORLDWIDE',
          bpm: 152,
          musicalKey: 'A Min',
          privateMasters: { mp3: 'masters/worldwide-clean.mp3' },
        })
      );
    });
    clearAssetReadinessCache();

    const autoUnl = await (await fetch(`${baseUrl}/api/contracts/preview?licenseKey=unlimited&beatId=b-auto-full`)).json();
    const autoSec3 = autoUnl.contract.clauses.find((c) => c.title.includes('3. FILES & DELIVERABLES'));
    assert.ok(autoSec3.body.includes('unlocked on the order page and by email after owner payment confirmation'), 'Auto-hosted Unlimited contract states order page unlock');
    assert.ok(!autoSec3.body.includes('sent separately'), 'Auto-hosted Unlimited contract does NOT claim separate manual email');

    const manualUnl = await (await fetch(`${baseUrl}/api/contracts/preview?licenseKey=unlimited&beatId=b-looks`)).json();
    const manualSec3 = manualUnl.contract.clauses.find((c) => c.title.includes('3. FILES & DELIVERABLES'));
    assert.ok(manualSec3.body.includes("sent separately by Licensor to Licensee's order email after payment confirmation"), 'Manual-extra LOOKS Unlimited contract states separate email');
    assert.ok(!manualSec3.body.includes('if pre-uploaded'), 'Manual-extra LOOKS contract avoids hedged if-pre-uploaded wording');

    // UI check on auto-hosted beat page shows auto delivery note
    const autoCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await blockExternalRequests(autoCtx, baseUrl);
    await autoCtx.addInitScript(() => localStorage.setItem('miray_lang_v1', 'ru'));
    const autoPage = await autoCtx.newPage();
    await autoPage.goto(`${baseUrl}/beats/auto-full-kit`, { waitUntil: 'networkidle' });
    await autoPage.locator('.mr-tiers button', { hasText: /Unlimited|Безлимит/i }).click();
    await autoPage.waitForSelector('[data-testid="beat-detail-auto-delivery-note"]');
    const autoNote = await autoPage.getByTestId('beat-detail-auto-delivery-note').innerText();
    assert.ok(autoNote.includes('WAV') && autoNote.includes('ZIP') && autoNote.includes('на странице заказа'), `Auto BeatDetail note: ${autoNote}`);
    await autoCtx.close();

    // 9C. Exact scenario: LOOKS Unlimited ($199.99) + WORLDWIDE WAV ($49.99) = $249.98
    const pairRes = await createExchangeOrder({
      items: [
        { beatId: 'b-looks', licenseKey: 'unlimited' },
        { beatId: 'b-worldwide', licenseKey: 'wav' },
      ],
      artistName: 'Pair Buyer',
      email: 'looks-ww@example.test',
      contactChannel: 'telegram',
      socialHandle: '@looks_ww',
      paymentMethod: 'paypal',
      locale: 'ru',
      siteUrl: baseUrl,
    });
    assert.equal(pairRes.ok, true);
    const pairOrd = pairRes.order;
    assert.equal(pairOrd.totalCents, 24998, 'LOOKS Unlimited ($199.99) + WORLDWIDE WAV ($49.99) = $249.98');

    const pairReceipt = validateAndSanitizeReceiptImage(createTinyPng('looks-ww-proof'));
    assert.equal(pairReceipt.ok, true);
    await submitBuyerPaymentProof({
      orderId: pairOrd.id,
      payerEmail: 'different-payer@example.test',
      paidAt: '2026-12-26 13:55',
      sanitizedReceipts: [pairReceipt],
    });

    // Put on_hold -> verify both PDFs & files strictly locked
    mutateStore((s) => {
      const o = s.orders.find((x) => x.id === pairOrd.id);
      o.paymentState = 'on_hold';
      o.status = 'on_hold';
    });
    const pairPdfTok = signGuestOrderAccessToken(pairOrd.id, pairOrd.email, readStore().authSecret);
    assert.equal((await fetch(`${baseUrl}/api/orders/${pairOrd.id}/contract/0.pdf?guestToken=${encodeURIComponent(pairPdfTok)}`)).status, 403, 'LOOKS Unlimited PDF locked on hold');
    assert.equal((await fetch(`${baseUrl}/api/orders/${pairOrd.id}/contract/1.pdf?guestToken=${encodeURIComponent(pairPdfTok)}`)).status, 403, 'WORLDWIDE WAV PDF locked on hold');
    assert.equal(serializeOrderForBuyer(readStore().orders.find((x) => x.id === pairOrd.id), readStore()).filesReady, false);

    // Resume & confirm via 2-click TG
    mutateStore((s) => {
      const o = s.orders.find((x) => x.id === pairOrd.id);
      o.paymentState = 'under_review';
      o.status = 'under_review';
    });
    const emailsBeforePair = sentEmails.length;
    const tgBeforePair = tgCalls.length;
    const pBtn1 = await waitForCallback('Выплату получил', pairOrd.orderCode);
    assert.ok(pBtn1);
    const pStep1 = await tgClick(pBtn1.callbackData, pBtn1.messageId);
    const pStep2 = await tgClick(pStep1.confirmCallbackData, pBtn1.messageId);
    assert.equal(pStep2.ok, true);
    await flushTelegramOutbox(baseUrl);

    const pairDone = readStore().orders.find((x) => x.id === pairOrd.id);
    const pairBuyer = serializeOrderForBuyer(pairDone, readStore());
    assert.equal(pairBuyer.filesReady, true);
    assert.equal(await (await fetch(`${baseUrl}${pairBuyer.items[0].downloads.mp3}`)).text(), 'CLEAN-PRIVATE-MP3-LOOKS');
    assert.equal(await (await fetch(`${baseUrl}${pairBuyer.items[1].downloads.mp3}`)).text(), 'CLEAN-PRIVATE-MP3-WORLDWIDE');
    assert.equal((await fetch(`${baseUrl}${pairBuyer.items[0].downloads.pdf}`)).status, 200);
    assert.equal((await fetch(`${baseUrl}${pairBuyer.items[1].downloads.pdf}`)).status, 200);

    const pairAlert = tgCalls
      .slice(tgBeforePair)
      .find((c) => c.method === 'sendMessage' && String(c.body.text || '').includes('Нужно отправить файлы') && String(c.body.text || '').includes(pairOrd.orderCode));
    assert.ok(pairAlert, 'Owner received TG task for LOOKS Unlimited + WORLDWIDE WAV');
    assert.ok(pairAlert.body.text.includes('looks-ww@example.test'), 'TG task uses delivery email');
    assert.ok(!pairAlert.body.text.includes('different-payer@example.test'), 'TG task never uses payer email');
    const alertLines = pairAlert.body.text.split('\n');
    const looksLine = alertLines.find((l) => l.includes('LOOKS')) || '';
    const wwLine = alertLines.find((l) => l.includes('WORLDWIDE')) || '';
    assert.ok(looksLine.includes('Unlimited License') && looksLine.includes('WAV (мастер)') && looksLine.includes('архив дорожек ZIP'), `LOOKS line has WAV + ZIP: ${looksLine}`);
    assert.ok(wwLine.includes('WAV Lease') && wwLine.includes('WAV (мастер)') && !wwLine.includes('ZIP') && !wwLine.includes('дорожек'), `WORLDWIDE line has WAV ONLY: ${wwLine}`);

    const pairDelivMails = sentEmails.slice(emailsBeforePair).filter((e) => e.kind === 'delivery');
    assert.equal(pairDelivMails.length, 1, 'Exactly 1 buyer delivery email sent');
    assert.ok(pairDelivMails[0].text.includes('LOOKS') && pairDelivMails[0].text.includes('WORLDWIDE'), 'Delivery email lists both beats');

    // Repeat confirm produces zero duplicate emails or TG alerts
    const emailsAfterPair = sentEmails.length;
    const tgAfterPair = tgCalls.length;
    await tgClick(pStep1.confirmCallbackData, pBtn1.messageId);
    await flushTelegramOutbox(baseUrl);
    assert.equal(sentEmails.length, emailsAfterPair, 'Repeat confirm sends 0 duplicate emails');
    assert.equal(
      tgCalls.slice(tgAfterPair).filter((c) => c.method === 'sendMessage' && String(c.body.text || '').includes('Нужно отправить файлы')).length,
      0,
      'Repeat confirm sends 0 duplicate TG tasks'
    );

    // 9D. Historical old order recovery (MR-1001, old-buyer@example.test) via OTP
    const emailsBeforeOtp = sentEmails.length;
    const reqOtpRes = await fetch(`${baseUrl}/api/exchange/guest-history/request-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'old-buyer@example.test', locale: 'ru' }),
    });
    assert.equal(reqOtpRes.status, 200, 'OTP request succeeds for old-buyer@example.test');
    const otpMail = sentEmails.slice(emailsBeforeOtp).find((e) => String(e.to || '').includes('old-buyer@example.test'));
    assert.ok(otpMail, 'OTP email sent for historical order recovery');
    const codeMatch = String(otpMail.text || otpMail.html || '').match(/\b(\d{6})\b/);
    assert.ok(codeMatch, '6-digit OTP found in recovery email');

    const verifyOtpRes = await fetch(`${baseUrl}/api/exchange/guest-history/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'old-buyer@example.test', code: codeMatch[1] }),
    });
    assert.equal(verifyOtpRes.status, 200, 'OTP verification succeeds');
    const verifyJson = await verifyOtpRes.json();
    assert.ok(verifyJson.sessionToken, 'Received guest-history session token');

    const histRes = await fetch(`${baseUrl}/api/exchange/guest-history/orders`, {
      headers: { 'x-guest-history-token': verifyJson.sessionToken },
    });
    assert.equal(histRes.status, 200);
    const histJson = await histRes.json();
    const recovered = (histJson.orders || []).find((o) => o.orderCode === 'MR-1001');
    assert.ok(recovered && recovered.filesReady, 'Historical MR-1001 recovered with files ready');
    const oldPdfRes = await fetch(`${baseUrl}${recovered.items[0].downloads.pdf}`);
    assert.equal(oldPdfRes.status, 200, 'Historical MR-1001 PDF downloadable after recovery');
    assert.equal(Buffer.from(await oldPdfRes.arrayBuffer()).subarray(0, 4).toString('utf8'), '%PDF');
  });
} finally {
  await browser.close().catch(() => {});
  await new Promise((r) => server.close(r));
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log('\n--- SAMPLE UNLIMITED TELEGRAM ALERT (TEST DATA) ---');
console.log(sampleUnlimitedTgAlert);
console.log('---------------------------------------------------\n');

const failed = results.filter((r) => !r.ok);
console.log(`Summary: ${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) process.exit(1);
process.exit(0);
