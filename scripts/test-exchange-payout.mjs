/**
 * MIRAY STORE — ExchangerBotAli Manual Payout & Asset Readiness Acceptance Suite
 * Isolated temp DATA_ROOT, DISABLE_SUPABASE=1, mocked PayPal/Telegram/Email.
 * Zero production mutations, zero live network calls.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { blockExternalRequests } from './test-local-store.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miray-payout-accept-'));
process.env.DATA_ROOT = tmpDir;
process.env.DISABLE_SUPABASE = '1';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.SUPABASE_SECRET_KEY = '';
process.env.MIRAY_SKIP_AUTOLISTEN = '1';
process.env.NODE_ENV = 'test';
process.env.ADMIN_PASSWORD = 'payout-accept-admin-pw';
process.env.ORDER_TOKEN_SECRET = 'payout_accept_secret_999';
process.env.TELEGRAM_ORDERS_BOT_TOKEN = '99999999:TEST_PAYOUT_BOT_TOKEN';
process.env.TELEGRAM_OWNER_ID = '6519737468';
process.env.TELEGRAM_OWNER_CHAT_ID = '6519737468';
process.env.TELEGRAM_WEBHOOK_SECRET = 'payout-webhook-secret-xyz';
process.env.ALLOWED_EXTERNAL_ASSET_HOSTS = 'cdn.trusted-test.example';

function findBrowser() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

const {
  initStorage,
  mutateStore,
  readStore,
  savePrivateObject,
  deletePrivateObject,
  setPrivateStorageInspector,
} = await import('../server/storage.js');
const { setExternalUrlChecker, inspectBeatCatalogReadiness } = await import('../server/assetReadiness.js');
const { computeFinanceOverview, validateAndSanitizeReceiptImage } = await import('../server/exchange.js');
const {
  assignOrderPaymentLink,
  computeOrderReceiptVersion,
  confirmOrderPaymentByOwner,
  createExchangeOrder,
  hasSuspiciousStoreCodeVerification,
  processDeliveryJob,
  recordOrderNetPayout,
  remediateLegacyOrderVerification,
  serializeOrderForBuyer,
  setOrderEngineAdapters,
  submitBuyerPaymentProof,
} = await import('../server/orderEngine.js');
const {
  handleTelegramWebhookUpdate,
  notifyOwnerTelegram,
  setTelegramTransport,
} = await import('../server/telegramBot.js');
const { app } = await import('../server/index.js');

const inbox = [];
const tgCalls = [];
let updateSeq = 80000;

setTelegramTransport(async (method, body) => {
  tgCalls.push({ method, body });
  return { message_id: 700 + tgCalls.length };
});

setOrderEngineAdapters({
  emailSender: async (_store, msg) => {
    inbox.push(msg);
    return { deliveryMode: 'email', accepted: true, messageId: 'payout-mail-' + inbox.length };
  },
  telegramNotifier: async (eventType, order, extra = {}) =>
    notifyOwnerTelegram(eventType, order, extra, process.env.SITE_URL),
});

await initStorage();

const pngA = validateAndSanitizeReceiptImage(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAGUlEQVR4nO3BMQEAAADCoPVP7WENoAAAAG4MIAABt9NlCQAAAABJRU5ErkJggg==',
    'base64'
  )
);
const pngB = validateAndSanitizeReceiptImage(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFElEQVR4nGP8z8BAEmIY1TCqYQQAAAwAA/0gH9MAAAAASUVORK5CYII=',
    'base64'
  )
);
const pngC = validateAndSanitizeReceiptImage(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAIAAADGpLSZAAAAFklEQVR4nGP8z8BAEmIY1TCq4VQIAAD//wMABQABgQAAAABJRU5ErkJggg==',
    'base64'
  )
);
assert.equal(pngA.ok, true);
assert.equal(pngB.ok, true);
assert.equal(pngC.ok, true);

// Seed master files for XORT (MP3 only), XG (MP3 only -> missing WAV), VET (MP3 only -> missing WAV + Stems), READY60 (full MP3/WAV/Stems)
await savePrivateObject('masters/xort.mp3', Buffer.from('XORT_CLEAN_MP3'), 'audio/mpeg');
await savePrivateObject('masters/xg.mp3', Buffer.from('XG_CLEAN_MP3'), 'audio/mpeg');
await savePrivateObject('masters/vet.mp3', Buffer.from('VET_CLEAN_MP3'), 'audio/mpeg');
await savePrivateObject('masters/ready60.mp3', Buffer.from('READY60_MP3'), 'audio/mpeg');
await savePrivateObject('masters/ready60.wav', Buffer.from('READY60_WAV'), 'audio/wav');
await savePrivateObject('masters/ready60.zip', Buffer.from('PK\x03\x04READY60_STEMS_ZIP'), 'application/zip');

const testPaypalUrl = 'https://www.paypal.com/ncp/payment/TESTPAYOUTACCEPT';
const testStripeUrl = 'https://buy.stripe.com/test_payout_accept_001';

await mutateStore((store) => {
  const nowIso = new Date().toISOString();
  store.beats = [
    {
      id: 'beat-xort',
      slug: 'xort',
      title: 'XORT',
      producer: 'MIRAY',
      genre: 'Rage',
      bpm: 152,
      musicalKey: 'F Min',
      mood: 'Dark',
      duration: 120,
      audioUrl: '/uploads/xort-preview.mp3',
      coverUrl: '/covers-ah/v1/flagship-xort.webp?v=ah2',
      coverThumbUrl: '/covers-ah/v1/thumbs/flagship-xort.webp?v=ah2',
      tags: ['Rage'],
      featured: true,
      status: 'active',
      plays: 10,
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
      privateMasters: { mp3: 'masters/xort.mp3' },
      waveform: Array.from({ length: 48 }, () => 0.5),
      createdAt: nowIso,
    },
    {
      id: 'beat-xg',
      slug: 'xg',
      title: 'XG',
      producer: 'MIRAY',
      genre: 'Rage',
      bpm: 150,
      musicalKey: 'A Min',
      mood: 'Dark',
      duration: 120,
      audioUrl: '/uploads/xg-preview.mp3',
      coverUrl: '/covers-ah/v1/flagship-xg.webp?v=ah2',
      coverThumbUrl: '/covers-ah/v1/thumbs/flagship-xg.webp?v=ah2',
      tags: ['Rage'],
      featured: false,
      status: 'active',
      plays: 10,
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
      privateMasters: { mp3: 'masters/xg.mp3' },
      waveform: Array.from({ length: 48 }, () => 0.5),
      createdAt: nowIso,
    },
    {
      id: 'beat-vet',
      slug: 'vet',
      title: 'VET',
      producer: 'MIRAY',
      genre: 'Rage',
      bpm: 155,
      musicalKey: 'C Min',
      mood: 'Dark',
      duration: 120,
      audioUrl: '/uploads/vet-preview.mp3',
      coverUrl: '/covers-ah/v1/motifs/m01.webp?v=ah2',
      coverThumbUrl: '/covers-ah/v1/thumbs/m01.webp?v=ah2',
      tags: ['Rage'],
      featured: false,
      status: 'active',
      plays: 10,
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
      privateMasters: { mp3: 'masters/vet.mp3' },
      waveform: Array.from({ length: 48 }, () => 0.5),
      createdAt: nowIso,
    },
    {
      id: 'beat-ready60',
      slug: 'ready-60',
      title: 'READY 60',
      producer: 'MIRAY',
      genre: 'Rage',
      bpm: 148,
      musicalKey: 'D Min',
      mood: 'Dark',
      duration: 120,
      audioUrl: '/uploads/ready60-preview.mp3',
      coverUrl: '/covers-ah/v1/motifs/m02.webp?v=ah2',
      coverThumbUrl: '/covers-ah/v1/thumbs/m02.webp?v=ah2',
      tags: ['Rage'],
      featured: false,
      status: 'active',
      plays: 10,
      prices: { mp3: 60.0, wav: 60.0, stems: 99.99, unlimited: 199.99 },
      privateMasters: {
        mp3: 'masters/ready60.mp3',
        wav: 'masters/ready60.wav',
        stems: 'masters/ready60.zip',
      },
      waveform: Array.from({ length: 48 }, () => 0.5),
      createdAt: nowIso,
    },
  ];
  store.exchangeSettings.allowManualLinkRequest = true;
  Object.assign(store.exchangeSettings.methods.paypal, {
    enabled: true,
    url: testPaypalUrl,
    urlVersion: 1,
    currency: 'USD',
    amountMode: 'manual',
    fixedAmountCents: null,
    recipientName: 'Test Merchant',
    paypalEmail: 'demo-merchant@example.test',
    requireReceipt: true,
  });
  Object.assign(store.exchangeSettings.methods.stripe, {
    enabled: true,
    url: testStripeUrl,
    urlVersion: 1,
    currency: 'USD',
    amountMode: 'manual',
    fixedAmountCents: null,
    recipientName: 'Test Merchant',
    requireReceipt: true,
  });
  return store;
});

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;
process.env.SITE_URL = baseUrl;
process.env.APP_BASE_URL = baseUrl;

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

try {
  console.log('\n=== MIRAY STORE — ExchangerBotAli Manual Payout & Asset Readiness Acceptance ===\n');

  // 1. XORT MP3 ready, XG broken missing_object WAV, VET broken missing_object Unlimited (WAV + Stems) -> returns ALL 3 missing files even when requireCompleteAssets is false or omitted!
  {
    await mutateStore((s) => {
      s.beats.find((x) => x.id === 'beat-xg').privateMasters.wav = 'masters/xg-missing-object.wav';
      const vet = s.beats.find((x) => x.id === 'beat-vet');
      vet.privateMasters.wav = 'masters/vet-missing-object.wav';
      vet.privateMasters.stems = 'masters/vet-missing-object.zip';
      return s;
    });
    const ordersBefore = readStore().orders.length;
    const emailsBefore = inbox.length;
    const tgBefore = tgCalls.length;
    for (const extra of [{}, { requireCompleteAssets: false }]) {
      const res = await createExchangeOrder({
        artistName: 'Test Buyer',
        email: 'buyer1@example.test',
        paymentMethod: 'paypal',
        locale: 'ru',
        siteUrl: baseUrl,
        items: [
          { beatId: 'beat-xort', licenseKey: 'mp3' },
          { beatId: 'beat-xg', licenseKey: 'wav' },
          { beatId: 'beat-vet', licenseKey: 'unlimited' },
        ],
        ...extra,
      });
      assert.equal(res.ok, false, 'Incomplete kit MUST be rejected even with requireCompleteAssets=false/omitted');
      assert.equal(res.status, 409);
      assert.equal(res.code, 'ASSETS_INCOMPLETE');
      assert.equal(res.unavailableItems.length, 2, 'Both XG and VET reported in one response');
      assert.deepEqual(res.missingFiles.sort(), ['VET:stems', 'VET:wav', 'XG:wav'].sort(), 'All 3 missing files listed');
    }
    await mutateStore((s) => {
      delete s.beats.find((x) => x.id === 'beat-xg').privateMasters.wav;
      const vet = s.beats.find((x) => x.id === 'beat-vet');
      delete vet.privateMasters.wav;
      delete vet.privateMasters.stems;
      return s;
    });
    assert.equal(readStore().orders.length, ordersBefore, 'Zero orders created');
    assert.equal(inbox.length, emailsBefore, 'Zero emails sent');
    assert.equal(tgCalls.length, tgBefore, 'Zero Telegram notifications sent');
    console.log('  [PASS] 1. Incomplete kits (XORT MP3 ok, XG broken WAV & VET Unlimited missing) blocked with all 3 missing files');
  }

  // 2. Unsupported external URL, unreachable supported external URL, storage access error (503) & RU/EN errors
  {
    // Arbitrary external host -> unsupported_external (NEVER blindly ready!)
    await mutateStore((s) => {
      const b = s.beats.find((x) => x.id === 'beat-xg');
      b.deliveryLinks = { wavUrl: 'https://evil-arbitrary.example/xg.wav' };
      return s;
    });
    const arb = await inspectBeatCatalogReadiness(readStore().beats.find((x) => x.id === 'beat-xg'), { fresh: true });
    assert.equal(arb.files.wav.ok, false);
    assert.equal(arb.files.wav.status, 'unsupported_external');

    // Supported external host returning 404 -> missing_object
    setExternalUrlChecker(async () => ({ ok: false, status: 'missing_object', reason: 'HTTP 404' }));
    await mutateStore((s) => {
      s.beats.find((x) => x.id === 'beat-xg').deliveryLinks = { wavUrl: 'https://cdn.trusted-test.example/xg.wav' };
      return s;
    });
    const ext404 = await inspectBeatCatalogReadiness(readStore().beats.find((x) => x.id === 'beat-xg'), { fresh: true });
    assert.equal(ext404.files.wav.ok, false);
    assert.equal(ext404.files.wav.status, 'missing_object');

    // Storage access error -> 503 ASSETS_TEMPORARILY_UNAVAILABLE in both RU and EN!
    setPrivateStorageInspector(async () => ({ ok: false, status: 'access_error', error: 'Simulated storage outage' }));
    const errRu = await createExchangeOrder({
      artistName: 'TempErr RU',
      email: 'err-ru@example.test',
      paymentMethod: 'paypal',
      locale: 'ru',
      siteUrl: baseUrl,
      items: [{ beatId: 'beat-xort', licenseKey: 'mp3' }],
    });
    const errEn = await createExchangeOrder({
      artistName: 'TempErr EN',
      email: 'err-en@example.test',
      paymentMethod: 'paypal',
      locale: 'en',
      siteUrl: baseUrl,
      items: [{ beatId: 'beat-xort', licenseKey: 'mp3' }],
    });
    assert.equal(errRu.status, 503);
    assert.equal(errRu.code, 'ASSETS_TEMPORARILY_UNAVAILABLE');
    assert.match(errRu.error, /хранилищ/i);
    assert.equal(errEn.status, 503);
    assert.match(errEn.error, /storage/i);

    setPrivateStorageInspector(null);
    setExternalUrlChecker(null);
    await mutateStore((s) => {
      s.beats.find((x) => x.id === 'beat-xg').deliveryLinks = {};
      return s;
    });
    console.log('  [PASS] 2. Arbitrary external URL rejected, 404 external detected, storage outage returns 503 RU/EN');
  }

  // 3. $60 USD order -> $42.40 USD net payout: 2 clicks in Telegram with ZERO ID/sum typing!
  let order60Id = '';
  {
    const created = await createExchangeOrder({
      artistName: 'Sixty Artist',
      email: 'sixty@example.test',
      paymentMethod: 'paypal',
      locale: 'ru',
      siteUrl: baseUrl,
      items: [{ beatId: 'beat-ready60', licenseKey: 'wav' }], // $60.00 USD
    });
    assert.equal(created.ok, true);
    assert.equal(created.order.totalCents, 6000);
    order60Id = created.order.id;

    // Submit 4-field proof -> under_review, files LOCKED
    const proofRes = await submitBuyerPaymentProof({
      orderId: order60Id,
      paidAt: '2026-12-23T18:10',
      timezone: 'Europe/Samara (UTC+4)',
      payerName: 'Ivan S.',
      sanitizedReceipts: [pngA],
    });
    assert.equal(proofRes.ok, true);
    assert.equal(proofRes.order.paymentState, 'under_review');
    assert.equal(serializeOrderForBuyer(proofRes.order, readStore()).filesReady, false);
    await new Promise((r) => setTimeout(r, 40));

    // Optional "Жду выплату" keeps under_review and files locked
    const waitKey = Object.entries(readStore().telegramState.actions).find(
      ([, v]) => v.orderId === order60Id && v.action === 'mark_waiting_payout'
    )?.[0];
    assert.ok(waitKey, 'Telegram card has optional "Жду выплату" button');
    await tgClick(waitKey);
    const afterWait = readStore().orders.find((o) => o.id === order60Id);
    assert.equal(afterWait.paymentState, 'under_review');
    assert.equal(afterWait.waitingPayout, true);
    assert.equal(serializeOrderForBuyer(afterWait, readStore()).filesReady, false, 'Waiting payout keeps files locked');

    // Click #1: "Выплату получил" -> NO text input! Still locked!
    const payoutBtnKey = Object.entries(readStore().telegramState.actions).find(
      ([, v]) => v.orderId === order60Id && v.action === 'payout_received_review' && Number(v.orderVersion) === Number(afterWait.version)
    )?.[0];
    assert.ok(payoutBtnKey, 'Telegram card has "Выплату получил" button');
    const step1 = await tgClick(payoutBtnKey);
    assert.equal(step1.ok, true);
    assert.equal(step1.incompleteAssets, false);
    assert.equal(readStore().orders.find((o) => o.id === order60Id).paymentState, 'under_review', 'Still locked before 2nd click');

    // Verify summary text matches exact copy (60,00 USD до комиссии)
    const summaryCall = [...tgCalls].reverse().find((c) => c.method === 'editMessageText' || c.method === 'sendMessage');
    assert.match(String(summaryCall.body.text), /60,00 USD/);
    assert.match(String(summaryCall.body.text), /получил выплату именно по этому чеку/);

    // Click #2: "Подтвердить и выдать" -> confirms with manual_exchange_payout, null netPayout, 1 delivery job, 1 email!
    const emailsBefore = inbox.filter((m) => m.orderId === order60Id && m.kind === 'delivery').length;
    const step2 = await tgClick(step1.confirmCallbackData);
    assert.equal(step2.ok, true);
    const paid60 = readStore().orders.find((o) => o.id === order60Id);
    assert.equal(paid60.paymentState, 'paid');
    assert.equal(paid60.verification.verificationMode, 'manual_exchange_payout');
    assert.equal(paid60.verification.verifiedPaymentId, null, 'Never generates fake PayPal ID');
    assert.equal(paid60.verification.ownerConfirmedPayout, true);
    assert.equal(paid60.verification.providerVerified, false);
    assert.equal(paid60.verification.grossCents, 6000);
    assert.equal(paid60.verification.netPayoutCents, null, 'Without "Указать выплату", net payout remains unknown (null)');
    assert.equal(serializeOrderForBuyer(paid60, readStore()).filesReady, true, 'Files unlocked right after 2nd click');
    assert.equal(inbox.filter((m) => m.orderId === order60Id && m.kind === 'delivery').length, emailsBefore + 1);

    // Double-click / replay on stale button -> does NOT duplicate sale or email
    const replayStep2 = await tgClick(step1.confirmCallbackData);
    assert.equal(replayStep2.stale, true);
    assert.equal(inbox.filter((m) => m.orderId === order60Id && m.kind === 'delivery').length, emailsBefore + 1);

    // Optional "Указать выплату": 42.40 USD -> gross ($60.00) and net ($42.40) stored separately!
    const recRes = await recordOrderNetPayout({
      orderId: order60Id,
      netPayoutCents: 4240,
      netPayoutCurrency: 'USD',
      note: 'Выплата ExchangerBotAli после комиссии',
      actor: 'tg:6519737468',
      channel: 'owner_telegram',
    });
    assert.equal(recRes.ok, true);
    const fin = computeFinanceOverview(readStore());
    assert.equal(fin.confirmedGrossCents, 6000);
    assert.equal(fin.actualReceivedNetCents, 4240);
    assert.equal(fin.actualWithheldCents, 1760);
    console.log('  [PASS] 3. $60 USD -> 2-click Telegram payout confirm (no ID/sum), null net before optional $42.40 record');
  }

  // 4. Safety guards: internal MR code rejected, external ID preserved, doubt -> hold, underpay -> conflict,
  //    duplicate receipt blocked, receipt change invalidates summary, same-price 2nd buyer allowed, parallel confirm safe!
  {
    // Create order A & B with same price ($29.99)
    const ordA = await createExchangeOrder({
      artistName: 'Same Price A',
      email: 'same-a@example.test',
      paymentMethod: 'paypal',
      siteUrl: baseUrl,
      items: [{ beatId: 'beat-xort', licenseKey: 'mp3' }],
    });
    const ordB = await createExchangeOrder({
      artistName: 'Same Price B',
      email: 'same-b@example.test',
      paymentMethod: 'paypal',
      siteUrl: baseUrl,
      items: [{ beatId: 'beat-xort', licenseKey: 'mp3' }],
    });
    assert.equal(ordA.ok, true);
    assert.equal(ordB.ok, true);

    // Submit proof on ordA with pngB
    await submitBuyerPaymentProof({
      orderId: ordA.order.id,
      paidAt: '2026-12-23T18:20',
      timezone: 'UTC+4',
      sanitizedReceipts: [pngB],
    });
    // Reject internal store order code in external_payment_id mode!
    const mrReject = await confirmOrderPaymentByOwner({
      orderId: ordA.order.id,
      channel: 'owner_admin',
      actorId: 'admin',
      source: 'paypal',
      verificationMode: 'external_payment_id',
      verifiedPaymentId: ordA.order.orderCode,
      grossCents: 2999,
      currency: 'USD',
    });
    assert.equal(mrReject.ok, false);
    assert.equal(mrReject.code, 'INTERNAL_ORDER_CODE_NOT_ALLOWED');

    // Submit DUPLICATE receipt pngB on ordB -> manual_exchange_payout MUST block!
    await submitBuyerPaymentProof({
      orderId: ordB.order.id,
      paidAt: '2026-12-23T18:21',
      timezone: 'UTC+4',
      sanitizedReceipts: [pngB],
    });
    const dupBlocked = await confirmOrderPaymentByOwner({
      orderId: ordB.order.id,
      channel: 'owner_telegram',
      actorId: 'tg:6519737468',
      source: 'paypal',
      verificationMode: 'manual_exchange_payout',
      ownerConfirmedPayout: true,
      grossCents: 2999,
      currency: 'USD',
    });
    assert.equal(dupBlocked.ok, false);
    assert.equal(dupBlocked.code, 'DUPLICATE_RECEIPT_CONFLICT');

    // "Есть сомнения" on ordB moves to on_hold without releasing files
    const curB = readStore().orders.find((o) => o.id === ordB.order.id);
    const stepB1 = await tgClick(
      Object.entries(readStore().telegramState.actions).find(
        ([, v]) => v.orderId === ordB.order.id && v.action === 'payout_received_review' && Number(v.orderVersion) === Number(curB.version)
      )[0]
    );
    assert.equal(stepB1.hasDupReceipt, true, 'Duplicate receipt flagged on Telegram summary');
    const doubtKey = Object.entries(readStore().telegramState.actions).find(
      ([, v]) => v.orderId === ordB.order.id && v.action === 'hold_doubt'
    )?.[0];
    await tgClick(doubtKey);
    assert.equal(readStore().orders.find((o) => o.id === ordB.order.id).paymentState, 'on_hold');

    // Receipt change after opening summary invalidates expectedReceiptVersion!
    const snapA = readStore().orders.find((o) => o.id === ordA.order.id);
    const oldReceiptVer = computeOrderReceiptVersion(snapA);
    const changedRes = await confirmOrderPaymentByOwner({
      orderId: ordA.order.id,
      expectedVersion: snapA.version,
      expectedReceiptVersion: oldReceiptVer + 'stale',
      channel: 'owner_telegram',
      actorId: 'tg:6519737468',
      source: 'paypal',
      verificationMode: 'manual_exchange_payout',
      ownerConfirmedPayout: true,
      grossCents: 2999,
      currency: 'USD',
    });
    assert.equal(changedRes.ok, false);
    assert.equal(changedRes.code, 'RECEIPT_CHANGED');

    // Underpay gross amount ($20 vs $29.99) -> conflict, NO delivery!
    const ordUnder = await createExchangeOrder({
      artistName: 'Underpay Buyer',
      email: 'under@example.test',
      paymentMethod: 'paypal',
      siteUrl: baseUrl,
      items: [{ beatId: 'beat-xort', licenseKey: 'mp3' }],
    });
    const underRes = await confirmOrderPaymentByOwner({
      orderId: ordUnder.order.id,
      channel: 'owner_admin',
      actorId: 'admin',
      source: 'paypal',
      verificationMode: 'manual_exchange_payout',
      ownerConfirmedPayout: true,
      grossCents: 2000,
      currency: 'USD',
    });
    assert.equal(underRes.ok, false);
    assert.equal(underRes.code, 'AMOUNT_MISMATCH');
    assert.equal(readStore().orders.find((o) => o.id === ordUnder.order.id).paymentState, 'conflict');

    // Parallel confirmation (Telegram + Admin) on ordA -> exactly 1 sale, 1 delivery job, 1 email!
    const [p1, p2] = await Promise.all([
      confirmOrderPaymentByOwner({
        orderId: ordA.order.id,
        expectedVersion: snapA.version,
        expectedReceiptVersion: oldReceiptVer,
        channel: 'owner_telegram',
        actorId: 'tg:6519737468',
        source: 'paypal',
        verificationMode: 'manual_exchange_payout',
        ownerConfirmedPayout: true,
        grossCents: 2999,
        currency: 'USD',
        siteUrl: baseUrl,
      }),
      confirmOrderPaymentByOwner({
        orderId: ordA.order.id,
        expectedVersion: snapA.version,
        expectedReceiptVersion: oldReceiptVer,
        channel: 'owner_admin',
        actorId: 'admin',
        source: 'paypal',
        verificationMode: 'manual_exchange_payout',
        ownerConfirmedPayout: true,
        grossCents: 2999,
        currency: 'USD',
        siteUrl: baseUrl,
      }),
    ]);
    assert.equal([p1, p2].filter((r) => r.ok && !r.deduplicated).length, 1);
    assert.equal(readStore().deliveryJobs.filter((j) => j.orderId === ordA.order.id).length, 1);
    assert.equal(inbox.filter((m) => m.orderId === ordA.order.id && m.kind === 'delivery').length, 1);

    // Real external IDs & uniqueness still work!
    const ordExt1 = await createExchangeOrder({
      artistName: 'Ext 1',
      email: 'ext1@example.test',
      paymentMethod: 'stripe',
      siteUrl: baseUrl,
      items: [{ beatId: 'beat-xort', licenseKey: 'mp3' }],
    });
    const ordExt2 = await createExchangeOrder({
      artistName: 'Ext 2',
      email: 'ext2@example.test',
      paymentMethod: 'stripe',
      siteUrl: baseUrl,
      items: [{ beatId: 'beat-xort', licenseKey: 'mp3' }],
    });
    const extOk = await confirmOrderPaymentByOwner({
      orderId: ordExt1.order.id,
      channel: 'owner_admin',
      actorId: 'admin',
      source: 'stripe',
      verificationMode: 'external_payment_id',
      verifiedPaymentId: 'PI_REAL_98765',
      grossCents: 2999,
      currency: 'USD',
      siteUrl: baseUrl,
    });
    assert.equal(extOk.ok, true);
    const extDup = await confirmOrderPaymentByOwner({
      orderId: ordExt2.order.id,
      channel: 'owner_admin',
      actorId: 'admin',
      source: 'stripe',
      verificationMode: 'external_payment_id',
      verifiedPaymentId: 'PI_REAL_98765',
      grossCents: 2999,
      currency: 'USD',
      siteUrl: baseUrl,
    });
    assert.equal(extDup.ok, false);
    assert.equal(extDup.code, 'DUPLICATE_PAYMENT_ID');

    console.log('  [PASS] 4. MR-code rejected, dup receipt blocked, doubt->hold, receipt change 409, underpay conflict, parallel confirm & external IDs verified');
  }

  // 5. Legacy paid order fixture with paypal:MR-1045 (WITHOUT weakening checkout!) -> retry paused -> remediation without 2nd sale + separate test-record mark!
  {
    const legacyId = crypto.randomUUID();
    const legacyJobId = crypto.randomUUID();
    const testLegacyId = crypto.randomUUID();
    await mutateStore((s) => {
      const nowIso = new Date().toISOString();
      s.orders.push({
        id: legacyId,
        orderCode: 'MR-1045',
        version: 4,
        type: 'order',
        artistName: 'Legacy Fixture',
        email: 'legacy1045@example.test',
        locale: 'ru',
        currency: 'USD',
        subtotal: 29.99,
        discount: 0,
        total: 29.99,
        subtotalCents: 2999,
        discountCents: 0,
        totalCents: 2999,
        status: 'paid',
        paymentState: 'paid',
        deliveryState: 'failed',
        paymentMethod: 'paypal',
        items: [
          {
            lineId: 'line-1',
            beatId: 'beat-xort',
            beatTitle: 'XORT',
            licenseKey: 'mp3',
            licenseName: 'MP3 Lease',
            price: 29.99,
            priceCents: 2999,
            expectedFiles: ['mp3'],
            fileVersions: { mp3: { beatId: 'beat-xort', ref: 'masters/xort.mp3', isPrivateKey: true } },
          },
        ],
        verification: {
          confirmedBy: 'tg:6519737468',
          channel: 'owner_telegram',
          source: 'paypal',
          verifiedPaymentId: 'MR-1045',
          grossCents: 2999,
          currency: 'USD',
          confirmedAt: nowIso,
        },
        history: [],
        createdAt: nowIso,
        updatedAt: nowIso,
        paidAt: nowIso,
      });
      s.deliveryJobs.push({
        id: legacyJobId,
        orderId: legacyId,
        orderCode: 'MR-1045',
        status: 'failed',
        attempts: 1,
        maxAttempts: 5,
        items: [{ lineId: 'line-1', beatId: 'beat-xort', beatTitle: 'XORT', licenseKey: 'mp3', expectedFiles: ['mp3'], readyFiles: [], missingFiles: [] }],
        emailStatus: 'pending',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      s.orders.push({
        id: testLegacyId,
        orderCode: 'MR-1046',
        version: 4,
        type: 'order',
        artistName: 'Test No Payout',
        email: 'testnopay@example.test',
        locale: 'ru',
        currency: 'USD',
        subtotal: 49.99,
        discount: 0,
        total: 49.99,
        subtotalCents: 4999,
        discountCents: 0,
        totalCents: 4999,
        status: 'paid',
        paymentState: 'paid',
        deliveryState: 'failed',
        paymentMethod: 'paypal',
        items: [{ lineId: 'line-1', beatId: 'beat-xort', beatTitle: 'XORT', licenseKey: 'mp3', licenseName: 'MP3 Lease', price: 49.99, priceCents: 4999, expectedFiles: ['mp3'] }],
        verification: { source: 'paypal', verifiedPaymentId: 'MR-1046', grossCents: 4999, currency: 'USD', confirmedAt: nowIso },
        history: [],
        createdAt: nowIso,
        updatedAt: nowIso,
        paidAt: nowIso,
      });
      return s;
    });

    assert.equal(hasSuspiciousStoreCodeVerification(readStore().orders.find((o) => o.id === legacyId)), true);
    const blockedRetry = await processDeliveryJob(legacyJobId, { siteUrl: baseUrl });
    assert.equal(blockedRetry.ok, false);
    assert.equal(blockedRetry.blocked, true);
    assert.equal(blockedRetry.code, 'VERIFICATION_REMEDIATION_REQUIRED');

    const grossBeforeRem = computeFinanceOverview(readStore()).confirmedGrossCents;
    const remFix = await remediateLegacyOrderVerification({
      orderId: legacyId,
      mode: 'fix_manual_payout',
      ownerNotes: 'Владелец сверил выплату по MR-1045',
      actor: 'owner_admin',
    });
    assert.equal(remFix.ok, true);
    assert.equal(computeFinanceOverview(readStore()).confirmedGrossCents, grossBeforeRem, 'Remediation does NOT create 2nd sale');
    const unblockedRetry = await processDeliveryJob(legacyJobId, { siteUrl: baseUrl });
    assert.equal(unblockedRetry.ok, true);
    assert.equal(unblockedRetry.packageReady, true);

    // Mark MR-1046 as test without payout -> excluded from revenue & blocked from delivery!
    const remTest = await remediateLegacyOrderVerification({
      orderId: testLegacyId,
      mode: 'mark_test_no_payout',
      ownerNotes: 'Тестовый заказ без реального перевода',
      actor: 'owner_admin',
    });
    assert.equal(remTest.ok, true);
    const finAfterTest = computeFinanceOverview(readStore());
    assert.equal(finAfterTest.confirmedGrossCents, grossBeforeRem - 4999, 'Test order excluded from confirmed revenue');
    console.log('  [PASS] 5. Legacy paypal:MR-1045 retry paused -> remediated with 0 duplicate sales; test-no-payout excluded from revenue');
  }

  // 6. Simulated 27997-cent ($279.97) order missing 3 files -> confirmWithoutDelivery -> add 2 WAVs (still needs VET ZIP) -> add VET ZIP -> 1 package, 3 PDFs, 1 email, idempotent retry!
  let order279Id = '';
  let order279Url = '';
  {
    // Temporarily upload files ONLY to create the test order via real strict checkout, then delete the 3 files AFTER payment simulation!
    await savePrivateObject('masters/xg.wav', Buffer.from('XG_WAV_MASTER'), 'audio/wav');
    await savePrivateObject('masters/vet.wav', Buffer.from('VET_WAV_MASTER'), 'audio/wav');
    await savePrivateObject('masters/vet.zip', Buffer.from('PK\x03\x04VET_STEMS_ZIP'), 'application/zip');
    await mutateStore((s) => {
      s.beats.find((x) => x.id === 'beat-xg').privateMasters.wav = 'masters/xg.wav';
      const vet = s.beats.find((x) => x.id === 'beat-vet');
      vet.privateMasters.wav = 'masters/vet.wav';
      vet.privateMasters.stems = 'masters/vet.zip';
      return s;
    });

    const created279 = await createExchangeOrder({
      artistName: 'Three Beat Buyer',
      email: 'three279@example.test',
      paymentMethod: 'paypal',
      locale: 'ru',
      siteUrl: baseUrl,
      items: [
        { beatId: 'beat-xort', licenseKey: 'mp3' },
        { beatId: 'beat-xg', licenseKey: 'wav' },
        { beatId: 'beat-vet', licenseKey: 'unlimited' },
      ],
    });
    assert.equal(created279.ok, true);
    assert.equal(created279.order.totalCents, 27997);
    order279Id = created279.order.id;
    order279Url = created279.orderUrl;

    // Simulate the 3 files disappearing AFTER checkout / before confirmation!
    await deletePrivateObject('masters/xg.wav');
    await deletePrivateObject('masters/vet.wav');
    await deletePrivateObject('masters/vet.zip');

    await submitBuyerPaymentProof({
      orderId: order279Id,
      paidAt: '2026-12-23T19:00',
      timezone: 'UTC+4',
      sanitizedReceipts: [pngC],
    });
    await new Promise((r) => setTimeout(r, 40));

    // Owner clicks "Выплату получил" in Telegram -> detects missing 3 files and switches CTA to "Подтвердить оплату без выдачи"!
    const cur279 = readStore().orders.find((o) => o.id === order279Id);
    const key279 = Object.entries(readStore().telegramState.actions).find(
      ([, v]) => v.orderId === order279Id && v.action === 'payout_received_review' && Number(v.orderVersion) === Number(cur279.version)
    )?.[0];
    const rev279 = await tgClick(key279);
    assert.equal(rev279.ok, true);
    assert.equal(rev279.incompleteAssets, true);
    const lastEdit = [...tgCalls].reverse().find((c) => c.method === 'editMessageText' || c.method === 'sendMessage');
    assert.ok(
      lastEdit.body.reply_markup.inline_keyboard.flat().some((b) => b.text.includes('Подтвердить оплату без выдачи')),
      'Incomplete order switches CTA to "Подтвердить оплату без выдачи"'
    );

    // Owner confirms without delivery -> payment saved, downloads locked, 0 delivery emails!
    const conf279 = await tgClick(rev279.confirmCallbackData);
    assert.equal(conf279.ok, true);
    const paid279 = readStore().orders.find((o) => o.id === order279Id);
    const job279 = readStore().deliveryJobs.find((j) => j.orderId === order279Id);
    assert.equal(paid279.paymentState, 'paid');
    assert.equal(job279.status, 'failed');
    assert.equal(serializeOrderForBuyer(paid279, readStore()).filesReady, false);
    assert.equal(inbox.filter((m) => m.orderId === order279Id && m.kind === 'delivery').length, 0);

    // Restore 2 WAVs only -> retry STILL blocked needing VET stems ZIP!
    await savePrivateObject('masters/xg.wav', Buffer.from('XG_WAV_RESTORED'), 'audio/wav');
    await savePrivateObject('masters/vet.wav', Buffer.from('VET_WAV_RESTORED'), 'audio/wav');
    const retryPartial = await processDeliveryJob(job279.id, { siteUrl: baseUrl });
    assert.equal(retryPartial.ok, false);
    assert.equal(retryPartial.packageReady, false);
    assert.match(retryPartial.error, /VET.*Trackout Stems/i);

    // Restore VET stems ZIP -> retry succeeds on SAME job: 1 package, 3 personal PDFs, 1 email!
    await savePrivateObject('masters/vet.zip', Buffer.from('PK\x03\x04VET_STEMS_RESTORED'), 'application/zip');
    const retryFull = await processDeliveryJob(job279.id, { siteUrl: baseUrl });
    assert.equal(retryFull.ok, true);
    assert.equal(retryFull.packageReady, true);
    assert.equal(retryFull.emailSent, true);
    const doneJob = readStore().deliveryJobs.find((j) => j.id === job279.id);
    assert.equal(doneJob.items.length, 3);
    assert.ok(doneJob.items.every((it) => it.pdfReady && it.pdfCount === 1), 'Exactly 3 personal PDFs generated (1 per beat)');
    assert.equal(inbox.filter((m) => m.orderId === order279Id && m.kind === 'delivery').length, 1);

    // Re-running retry produces ZERO duplicate PDFs, ZERO duplicate emails, ZERO duplicate sales!
    const retryAgain = await processDeliveryJob(job279.id, { siteUrl: baseUrl });
    assert.equal(retryAgain.ok, true);
    assert.equal(retryAgain.alreadyComplete, true);
    assert.equal(inbox.filter((m) => m.orderId === order279Id && m.kind === 'delivery').length, 1);
    console.log('  [PASS] 6. $279.97 (27997c) staged recovery: 0 files -> +2 WAVs (needs VET ZIP) -> +ZIP -> 1 job, 3 PDFs, 1 email, idempotent');
  }

  // 7. Playwright UI Check: disabled unavailable tiers, saved cart warning, OrderStatusPage 4 stages + paid-preparing copy, Admin "Нет файлов" filter!
  {
    // Delete XG WAV again so storefront disables XG WAV while XORT MP3 remains available
    await deletePrivateObject('masters/xg.wav');
    const browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ru-RU' });
      const page = await ctx.newPage();
      await blockExternalRequests(page, baseUrl);
      await page.addInitScript((xgBeat) => {
        localStorage.setItem('miray_lang_v1', 'ru');
        // Pre-seed old saved cart with unavailable XG WAV (must NOT silently switch to MP3!)
        localStorage.setItem('miray_beat_cart_v1', JSON.stringify([{ beat: xgBeat, licenseKey: 'wav', addedAt: Date.now() }]));
      }, readStore().beats.find((b) => b.id === 'beat-xg'));

      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await page.locator('header button[aria-label*="Корзина"], header button:has-text("Корзина")').first().click();
      await page.waitForSelector('[data-testid="cart-tier-select-beat-xg"]', { timeout: 5000 });
      const selectedCartVal = await page.locator('[data-testid="cart-tier-select-beat-xg"]').inputValue();
      assert.equal(selectedCartVal, 'wav', 'Old cart license MUST NOT be silently mutated');
      assert.equal(await page.locator('[data-testid="cart-checkout-submit-btn"]').isDisabled(), true, 'Checkout disabled until unavailable item fixed');

      // Check OrderStatusPage for paid-but-not-ready state (RU & EN exact copy!)
      await mutateStore((s) => {
        const o = s.orders.find((x) => x.id === order279Id);
        o.deliveryState = 'failed';
        const j = s.deliveryJobs.find((x) => x.orderId === order279Id);
        if (j) j.status = 'failed';
        return s;
      });
      await page.goto(order279Url, { waitUntil: 'networkidle' });
      const ruOrderBody = await page.locator('body').innerText();
      assert.ok(ruOrderBody.includes('Оплата подтверждена. Готовим файлы. Повторно платить не нужно.'), 'RU paid-preparing copy exact');
      assert.ok(ruOrderBody.includes('Чек получен') && ruOrderBody.includes('Подготавливаем файлы'), 'RU 4 buyer stages visible');

      // Check EN via clean browser context (no RU addInitScript!)
      const ctxEn = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US' });
      const pageEn = await ctxEn.newPage();
      await blockExternalRequests(pageEn, baseUrl);
      await pageEn.addInitScript(() => localStorage.setItem('miray_lang_v1', 'en'));
      await pageEn.goto(order279Url, { waitUntil: 'networkidle' });
      const enOrderBody = await pageEn.locator('body').innerText();
      assert.ok(enOrderBody.includes('Payment confirmed. Preparing your files. No need to pay again.'), 'EN paid-preparing copy exact');
      assert.ok(enOrderBody.includes('Receipt received') && enOrderBody.includes('Preparing files'), 'EN 4 buyer stages visible');
      await ctxEn.close();

      // Check Admin Beats "Нет файлов" filter!
      await page.goto(`${baseUrl}/admin`, { waitUntil: 'networkidle' });
      await page.locator('#studio-password').fill('payout-accept-admin-pw');
      await page.locator('button[type="submit"]').click();
      await page.waitForSelector('[data-testid="admin-filter-missing-files"]', { timeout: 6000 });
      await page.locator('[data-testid="admin-filter-missing-files"]').click();
      await page.waitForTimeout(200);
      const adminText = await page.locator('.studio-content').innerText();
      assert.ok(adminText.includes('XG') && adminText.includes('нет объекта'), 'Admin missing-files filter highlights XG missing WAV object');
      await ctx.close();
    } finally {
      await browser.close();
    }
    console.log('  [PASS] 7. Playwright UI: old cart preserves choice & blocks checkout, RU/EN OrderStatusPage 4 stages + paid copy, Admin "Нет файлов" filter');
  }

  console.log('\n✅ ALL 7/7 EXCHANGERBOTALI PAYOUT & ASSET READINESS ACCEPTANCE CHECKS PASSED!\n');
} finally {
  setPrivateStorageInspector(null);
  setExternalUrlChecker(null);
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
