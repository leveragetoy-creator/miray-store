/**
 * MIRAY STORE — License Availability, Admin Diagnostics, Pre-Payment Gate & Telegram Payout Suite
 * Covers every requirement of MIRAY-172-Codex.md in 100% isolated temp storage (DISABLE_SUPABASE=1).
 * NEVER touches live production Supabase, orders (MR-1045), real Telegram bot, or real SMTP.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  isolateStore,
  serveLocalStore,
  localBrowser,
  blockExternalRequests,
} from './test-local-store.mjs';

const SCRATCH_DIR = isolateStore('miray-172-');
const SHOT_DIR = process.env.MIRAY_172_SHOTS_DIR || '';
if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

process.env.ADMIN_PASSWORD = 'test-172-admin-password';
process.env.TELEGRAM_ORDERS_BOT_TOKEN = '999888:TEST_BOT_172';
process.env.TELEGRAM_OWNER_ID = '777172';
process.env.TELEGRAM_OWNER_CHAT_ID = '777172';
process.env.TELEGRAM_WEBHOOK_SECRET = 'secret_172_webhook';
process.env.ORDER_TOKEN_SECRET = 'secret_172_order_token';

const { app } = await import('../server/index.js');
const {
  initStorage,
  mutateStore,
  readStore,
  savePrivateObject,
  deletePrivateObject,
  setPrivateStorageInspector,
  UPLOADS_DIR,
} = await import('../server/storage.js');
const {
  clearAssetReadinessCache,
  inspectBeatCatalogReadiness,
  setExternalUrlChecker,
} = await import('../server/assetReadiness.js');
const {
  createExchangeOrder,
  confirmOrderPaymentByOwner,
  processDeliveryJob,
  setOrderEngineAdapters,
  submitBuyerPaymentProof,
} = await import('../server/orderEngine.js');
const {
  acceptPriceOfferToOrder,
  createPriceOffer,
  respondToPriceOffer,
  setGrowthAdapters,
} = await import('../server/growthEngine.js');
const { validateAndSanitizeReceiptImage } = await import('../server/exchange.js');
const {
  handleTelegramWebhookUpdate,
  notifyOwnerTelegram,
  setTelegramTransport,
} = await import('../server/telegramBot.js');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildMiniZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const crc = crc32(dataBuf);
    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(lfh, 30);
    localParts.push(lfh, dataBuf);

    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(dataBuf.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);
    nameBuf.copy(cdh, 46);
    cdParts.push(cdh);
    offset += lfh.length + dataBuf.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function makePng(seedByte) {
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
      row[1 + x * 3] = (x * 13 + seedByte) & 0xff;
      row[1 + x * 3 + 1] = (y * 9 + seedByte) & 0xff;
      row[1 + x * 3 + 2] = 180;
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
let tgSeq = 100;

setOrderEngineAdapters({
  emailSender: async (_s, payload) => {
    sentEmails.push(payload);
    return { deliveryMode: 'email', accepted: true, messageId: `m172-${sentEmails.length}` };
  },
  telegramNotifier: (eventType, order, extra) =>
    notifyOwnerTelegram(eventType, order, extra || {}, process.env.SITE_URL),
});
setGrowthAdapters({
  emailSender: async (_s, payload) => {
    sentEmails.push(payload);
    return { deliveryMode: 'email', accepted: true, messageId: `m172-${sentEmails.length}` };
  },
  telegramNotifier: (eventType, order, extra) =>
    notifyOwnerTelegram(eventType, order, extra || {}, process.env.SITE_URL),
});
setTelegramTransport(async (method, body) => {
  tgCalls.push({ method, body });
  if (method === 'sendMessage' || method === 'sendPhoto') {
    return { message_id: ++tgSeq, chat: { id: body.chat_id } };
  }
  return true;
});

await initStorage();
fs.mkdirSync(path.join(UPLOADS_DIR, 'audio'), { recursive: true });
fs.writeFileSync(path.join(UPLOADS_DIR, 'audio', 'preview.mp3'), Buffer.from('ID3PREVIEW_TAGGED'));

const zipNoMidi = buildMiniZip([{ name: '01_808.wav', content: 'WAV808' }]);
const zipWithMidi = buildMiniZip([
  { name: '01_808.wav', content: 'WAV808' },
  { name: 'melody.mid', content: 'MThd\x00\x00\x00\x06\x00\x01\x00\x01\x00\x60' },
]);

await savePrivateObject('masters/kit-mp3.mp3', Buffer.from('CLEAN-MP3-A'), 'audio/mpeg');
await savePrivateObject('masters/kit-wav.mp3', Buffer.from('CLEAN-MP3-B'), 'audio/mpeg');
await savePrivateObject('masters/kit-wav.wav', Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt '), 'audio/wav');
await savePrivateObject('masters/kit-stems.mp3', Buffer.from('CLEAN-MP3-C'), 'audio/mpeg');
await savePrivateObject('masters/kit-stems.wav', Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt '), 'audio/wav');
await savePrivateObject('masters/kit-stems.zip', zipNoMidi, 'application/zip');
await savePrivateObject('masters/kit-full.mp3', Buffer.from('CLEAN-MP3-D'), 'audio/mpeg');
await savePrivateObject('masters/kit-full.wav', Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt '), 'audio/wav');
await savePrivateObject('masters/kit-full.zip', zipWithMidi, 'application/zip');

function makeBeat(overrides) {
  return {
    id: overrides.id,
    slug: overrides.slug || overrides.id,
    title: overrides.title,
    producer: 'MIRAY',
    genre: overrides.genre || 'Rage',
    bpm: overrides.bpm || 150,
    musicalKey: overrides.musicalKey || 'C Min',
    mood: overrides.mood || 'Dark',
    tags: overrides.tags || ['Rage'],
    duration: 120,
    audioUrl: '/uploads/audio/preview.mp3',
    demoAudioUrl: '/uploads/audio/preview.mp3',
    audioIsTaggedPreview: true,
    coverUrl: '/brand/cover-xg.webp',
    waveform: Array.from({ length: 48 }, (_, i) => 0.25 + ((i * 5) % 8) * 0.08),
    prices: overrides.prices || { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
    privateMasters: overrides.privateMasters || {},
    availableLicenses: overrides.availableLicenses,
    deliveryLinks: overrides.deliveryLinks || {},
    assetVersion: overrides.assetVersion || 'v1',
    masterVersions: overrides.masterVersions || {},
    status: overrides.status || 'active',
    featured: Boolean(overrides.featured),
    plays: overrides.plays || 5,
    createdAt: overrides.createdAt || new Date().toISOString(),
  };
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

const { server, base: baseUrl } = await serveLocalStore(app);
process.env.SITE_URL = baseUrl;

const adminLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
});
const { token: adminToken } = await adminLoginRes.json();
const adminHeaders = { Authorization: `Bearer ${adminToken}` };

console.log(`\n=== MIRAY 172 LICENSE AVAILABILITY, DIAGNOSTICS & PAYOUT SUITE (${baseUrl}) ===\n`);

try {
  // 1. 4-Kit readiness matrix + preview-never-substitutes + price-only never opens tier
  await runTest('1. 4-kit readiness (MP3-only, MP3+WAV no stems, Stems+Unlimited, Full+MIDI) & preview protection', async () => {
    const bMp3 = makeBeat({ id: 'kit-mp3', title: 'KIT MP3', privateMasters: { mp3: 'masters/kit-mp3.mp3' } });
    const bWav = makeBeat({ id: 'kit-wav', title: 'KIT WAV', privateMasters: { mp3: 'masters/kit-wav.mp3', wav: 'masters/kit-wav.wav' } });
    const bStems = makeBeat({
      id: 'kit-stems',
      title: 'KIT STEMS',
      privateMasters: { mp3: 'masters/kit-stems.mp3', wav: 'masters/kit-stems.wav', stems: 'masters/kit-stems.zip' },
    });
    const bFull = makeBeat({
      id: 'kit-full',
      title: 'KIT FULL',
      privateMasters: { mp3: 'masters/kit-full.mp3', wav: 'masters/kit-full.wav', stems: 'masters/kit-full.zip' },
    });
    const bPreviewOnly = makeBeat({
      id: 'preview-only',
      title: 'PREVIEW ONLY',
      privateMasters: {},
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: 500 },
    });

    const rMp3 = await inspectBeatCatalogReadiness(bMp3, { fresh: true });
    assert.deepEqual(rMp3.availableLicenses, ['mp3', 'wav', 'stems', 'unlimited'], 'Clean MP3 only -> MP3 (auto) + WAV/Trackout/Unlimited (manual_extra); Exclusive remains strictly blocked');
    assert.equal(rMp3.tierFulfillment.mp3, 'auto');
    assert.equal(rMp3.tierFulfillment.wav, 'manual_extra');
    assert.equal(rMp3.tierFulfillment.stems, 'manual_extra');
    assert.equal(rMp3.tierFulfillment.unlimited, 'manual_extra');

    const rWav = await inspectBeatCatalogReadiness(bWav, { fresh: true });
    assert.deepEqual(rWav.availableLicenses, ['mp3', 'wav', 'stems', 'unlimited'], 'MP3 + WAV -> MP3 & WAV auto, Trackout & Unlimited manual_extra');
    assert.equal(rWav.tierFulfillment.wav, 'auto');
    assert.equal(rWav.tierFulfillment.stems, 'manual_extra');
    assert.equal(rWav.tierFulfillment.unlimited, 'manual_extra');

    const rStems = await inspectBeatCatalogReadiness(bStems, { fresh: true });
    assert.deepEqual(rStems.availableLicenses, ['mp3', 'wav', 'stems', 'unlimited'], 'MP3 + WAV + Stems ZIP opens Trackout & Unlimited (not Exclusive without MIDI)');

    const rFull = await inspectBeatCatalogReadiness(bFull, { fresh: true });
    assert.deepEqual(rFull.availableLicenses, ['mp3', 'wav', 'stems', 'unlimited', 'exclusive'], 'Full kit with MIDI in ZIP opens all 5 tiers');

    const rPrev = await inspectBeatCatalogReadiness(bPreviewOnly, { fresh: true });
    assert.deepEqual(rPrev.availableLicenses, [], 'Tagged preview NEVER substitutes for clean master even when all prices exist');
  });

  // 2. Admin diagnostics: all 6 failure reasons, tier summary, no leaked paths, live upload invalidates cache
  await runTest('2. Admin diagnostics distinguishes all 6 reasons + live private WAV upload invalidates cache immediately', async () => {
    const now = Date.now();
    await mutateStore((s) => {
      s.exchangeSettings.methods.paypal = {
        ...s.exchangeSettings.methods.paypal,
        enabled: true,
        url: 'https://www.paypal.com/ncp/payment/TEST172PAYPAL',
        urlVersion: 1,
        amountMode: 'manual',
        currency: 'USD',
        requireReceipt: true,
        recipientName: 'MIRAY TEST',
      };
      s.beats = [
        makeBeat({ id: 'b-mp3', title: 'XORT', bpm: 152, musicalKey: 'F Min', createdAt: new Date(now - 1000).toISOString(), privateMasters: { mp3: 'masters/kit-mp3.mp3' } }),
        makeBeat({ id: 'b-missing-obj', title: 'XG', bpm: 150, musicalKey: 'A Min', createdAt: new Date(now - 2000).toISOString(), privateMasters: { mp3: 'masters/kit-mp3.mp3', wav: 'masters/does-not-exist.wav' } }),
        makeBeat({ id: 'b-access-denied', title: 'DENIED', bpm: 148, createdAt: new Date(now - 3000).toISOString(), privateMasters: { mp3: 'masters/kit-mp3.mp3', wav: 'masters/denied.wav' } }),
        makeBeat({ id: 'b-temp-err', title: 'TEMPERR', bpm: 146, createdAt: new Date(now - 4000).toISOString(), privateMasters: { mp3: 'masters/kit-mp3.mp3', wav: 'masters/temperr.wav' } }),
        makeBeat({
          id: 'b-bad-ver',
          title: 'OLDVER',
          bpm: 144,
          createdAt: new Date(now - 5000).toISOString(),
          assetVersion: 'v2',
          masterVersions: { mp3: 'v2', wav: 'v1' },
          privateMasters: { mp3: 'masters/kit-mp3.mp3', wav: 'masters/kit-wav.wav' },
        }),
        makeBeat({
          id: 'b-ext',
          title: 'EXTURL',
          bpm: 142,
          createdAt: new Date(now - 6000).toISOString(),
          privateMasters: { mp3: 'masters/kit-mp3.mp3' },
          deliveryLinks: { wavUrl: 'https://drive.google.com/file/d/fake/view' },
        }),
      ];
      return s;
    });

    setPrivateStorageInspector(async (key) => {
      if (key === 'masters/denied.wav') return { ok: false, status: 'access_denied', error: 'HTTP 403 Forbidden' };
      if (key === 'masters/temperr.wav') return { ok: false, status: 'temporary_error', error: 'HTTP 503 Timeout' };
      if (key === 'masters/does-not-exist.wav') return { ok: false, status: 'missing_object', error: 'Not found' };
      return { ok: true, status: 'ready', size: 128 };
    });

    try {
      const diagRes = await fetch(`${baseUrl}/api/admin/exchange/catalog-readiness?fresh=1`, { headers: adminHeaders });
      assert.equal(diagRes.status, 200);
      const diag = await diagRes.json();
      assert.equal(diag.publishedBeats, 6);
      assert.equal(diag.tierSummary.mp3.readyCount, 6);
      assert.equal(diag.tierSummary.wav.readyCount, 1, 'Unlinked WAV on MP3-ready beat opens in manual_extra mode while 5 broken WAV links stay blocked');
      assert.equal(diag.tierSummary.wav.manualExtraCount, 1);
      assert.equal(diag.tierSummary.unlimited.readyCount, 1, 'Unlimited mirrors Trackout manual_extra on clean MP3 beat');
      assert.equal(diag.tierSummary.unlimited.manualExtraCount, 1);
      assert.equal(diag.tierSummary.exclusive.readyCount, 0, 'Exclusive stays strictly full-kit gated');
      assert.ok(diag.reasonSummary.missing_link >= 1, 'Detects missing_link');
      assert.ok(diag.reasonSummary.missing_object >= 1, 'Detects missing_object');
      assert.ok(diag.reasonSummary.access_denied >= 1, 'Detects access_denied');
      assert.ok(diag.reasonSummary.temporary_error >= 1, 'Detects temporary_error');
      assert.ok(diag.reasonSummary.missing_version >= 1, 'Detects missing_version');
      assert.ok(diag.reasonSummary.unsupported_external >= 1, 'Detects unsupported_external');

      // Filter by specific reason
      const verRes = await fetch(`${baseUrl}/api/admin/exchange/catalog-readiness?filter=missing_version`, { headers: adminHeaders });
      const verJson = await verRes.json();
      assert.deepEqual(verJson.items.map((x) => x.beatId), ['b-bad-ver']);

      // Public /api/store never leaks internal keys/links & exposes tierCatalogSummary
      const pubRes = await fetch(`${baseUrl}/api/store`);
      const pubJson = await pubRes.json();
      assert.equal(pubJson.tierCatalogSummary.totalPublished, 6);
      assert.equal(pubJson.tierCatalogSummary.tiers.mp3.eligibleCount, 6);
      assert.equal(pubJson.tierCatalogSummary.tiers.unlimited.status, 'ready', 'Unlimited mirrors Trackout manual_extra when clean MP3 is ready');
      assert.equal(pubJson.tierCatalogSummary.tiers.unlimited.eligibleCount, 1);
      assert.equal(pubJson.tierCatalogSummary.tiers.exclusive.status, 'error', 'Exclusive shows error status when temp/access errors exist & 0 eligible');
      for (const b of pubJson.beats) {
        assert.equal(b.privateMasters, undefined, 'Public beat must not leak privateMasters');
        assert.equal(b.deliveryLinks, undefined, 'Public beat must not leak deliveryLinks');
      }
    } finally {
      setPrivateStorageInspector(null);
      clearAssetReadinessCache();
    }

    // Live upload of private WAV to XORT invalidates readiness cache immediately (manual_extra -> auto)!
    const beforeStore = await (await fetch(`${baseUrl}/api/store`)).json();
    assert.equal(beforeStore.beats.find((b) => b.id === 'b-mp3').tierFulfillment.wav, 'manual_extra');

    const fd = new FormData();
    fd.append('masterWav', new Blob([Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt NEWWAV')], { type: 'audio/wav' }), 'xort.wav');
    const upRes = await fetch(`${baseUrl}/api/admin/beats/b-mp3/masters`, {
      method: 'POST',
      headers: adminHeaders,
      body: fd,
    });
    assert.equal(upRes.status, 200);
    const afterStore = await (await fetch(`${baseUrl}/api/store`)).json();
    const xortAfter = afterStore.beats.find((b) => b.id === 'b-mp3');
    assert.equal(xortAfter.tierAvailability.wav, 'ready');
    assert.equal(xortAfter.tierFulfillment.wav, 'auto', 'WAV immediately upgrades from manual_extra to auto without manual cache clear');
  });

  // 3. Server gate on ALL pre-payment paths: cart, old unpaid order with vanished file, accepted Exclusive offer + receipt fallback & post-payment recovery
  await runTest('3. Server gate blocks cart, old unpaid order payment link, & Exclusive offer; allows receipt if buyer already paid', async () => {
    await mutateStore((s) => {
      s.beats = [
        makeBeat({
          id: 'gate-wav',
          title: 'GATE WAV',
          privateMasters: { mp3: 'masters/kit-wav.mp3', wav: 'masters/kit-wav.wav' },
        }),
        makeBeat({
          id: 'gate-excl',
          title: 'GATE EXCL',
          privateMasters: { mp3: 'masters/kit-full.mp3', wav: 'masters/kit-full.wav', stems: 'masters/kit-full.zip' },
        }),
      ];
      return s;
    });
    await savePrivateObject('masters/gate-wav-temp.wav', Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt '), 'audio/wav');
    await mutateStore((s) => {
      s.beats[0].privateMasters.wav = 'masters/gate-wav-temp.wav';
      return s;
    });

    // 3A: Create valid WAV order (gets PayPal link)
    const ordRes = await createExchangeOrder({
      artistName: 'Early Buyer',
      email: 'early@example.test',
      items: [{ beatId: 'gate-wav', licenseKey: 'wav' }],
      paymentMethod: 'paypal',
      siteUrl: baseUrl,
    });
    assert.equal(ordRes.ok, true);
    const code = ordRes.order.orderCode;
    const access = ordRes.guestAccessToken;

    // Before deletion: GET order shows valid payment link
    const okGet = await (await fetch(`${baseUrl}/api/exchange/orders/${code}?access=${encodeURIComponent(access)}`)).json();
    assert.equal(okGet.order.paymentLinkBlocked, false);
    assert.ok(okGet.order.paymentLink.url.includes('paypal.com'));

    // Now WAV object disappears BEFORE payment!
    await deletePrivateObject('masters/gate-wav-temp.wav');
    clearAssetReadinessCache();

    // GET old unpaid order MUST block payment link, while keeping receipt upload & support available!
    const blockedGet = await (await fetch(`${baseUrl}/api/exchange/orders/${code}?access=${encodeURIComponent(access)}`)).json();
    assert.equal(blockedGet.order.paymentLinkBlocked, true, 'Old unpaid order blocks launching payment when files vanish');
    assert.equal(blockedGet.order.paymentLink.url, '', 'Payment link URL blanked when kit unavailable');
    assert.equal(blockedGet.order.canSubmitReceipt, true, 'Buyer who may already have paid can still submit receipt');
    assert.ok(blockedGet.order.paymentLinkAvailabilityError?.summaryRu);

    // Cart checkout for same beat WAV is ALSO blocked (409)
    const cartBlocked = await createExchangeOrder({
      artistName: 'Late Buyer',
      email: 'late@example.test',
      items: [{ beatId: 'gate-wav', licenseKey: 'wav' }],
      paymentMethod: 'paypal',
      siteUrl: baseUrl,
    });
    assert.equal(cartBlocked.ok, false);
    assert.equal(cartBlocked.status, 409);

    // Buyer who already paid submits receipt -> moves to under_review -> owner confirms -> paid preserved -> file restored -> delivery recovers!
    const proofRes = await submitBuyerPaymentProof({
      orderId: ordRes.order.id,
      payerName: 'Early Buyer',
      paidAt: '2026-12-25T14:00',
      timezone: 'UTC+0',
      sanitizedReceipts: [validateAndSanitizeReceiptImage(makePng(11))],
    });
    assert.equal(proofRes.ok, true);
    assert.equal(proofRes.order.paymentState, 'under_review');

    const confRes = await confirmOrderPaymentByOwner({
      orderId: ordRes.order.id,
      channel: 'owner_admin',
      source: 'paypal',
      verificationMode: 'manual_exchange_payout',
      ownerConfirmedPayout: true,
      confirmWithoutDelivery: true,
      autoRunDelivery: false,
      siteUrl: baseUrl,
    });
    assert.equal(confRes.ok, true);
    assert.equal(confRes.order.paymentState, 'paid');

    // Restore WAV & retry delivery
    await savePrivateObject('masters/gate-wav-temp.wav', Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt RESTORED'), 'audio/wav');
    clearAssetReadinessCache();
    const job = readStore().deliveryJobs.find((j) => j.orderId === ordRes.order.id);
    const retry = await processDeliveryJob(job.id, { siteUrl: baseUrl });
    assert.equal(retry.ok, true);
    assert.equal(retry.packageReady, true);

    // 3B: Accepted Exclusive price offer blocked when MIDI missing before accept, succeeds once restored
    const offer = await createPriceOffer({
      beatId: 'gate-excl',
      licenseKey: 'exclusive',
      offeredCents: 60000,
      artistName: 'Excl Buyer',
      email: 'excl@example.test',
      siteUrl: baseUrl,
    });
    assert.equal(offer.ok, true);
    const accepted = await respondToPriceOffer({
      offerId: offer.offer.id,
      decision: 'accept',
      expiresInHours: 24,
      siteUrl: baseUrl,
    });
    assert.equal(accepted.ok, true);

    // Swap stems to non-MIDI zip before buyer converts offer -> MUST block!
    await mutateStore((s) => {
      s.beats.find((b) => b.id === 'gate-excl').privateMasters.stems = 'masters/kit-stems.zip';
      return s;
    });
    clearAssetReadinessCache();
    const blockedOfferAcc = await acceptPriceOfferToOrder({
      offerCode: offer.offer.offerCode,
      accessToken: accepted.buyerAccessToken,
      paymentMethod: 'paypal',
      siteUrl: baseUrl,
    });
    assert.equal(blockedOfferAcc.ok, false, 'Accepted Exclusive offer blocked when MIDI disappears before checkout');
    assert.equal(blockedOfferAcc.status, 409);

    // Restore MIDI stems -> accept succeeds, files stay locked!
    await mutateStore((s) => {
      s.beats.find((b) => b.id === 'gate-excl').privateMasters.stems = 'masters/kit-full.zip';
      return s;
    });
    clearAssetReadinessCache();
    const okOfferAcc = await acceptPriceOfferToOrder({
      offerCode: offer.offer.offerCode,
      accessToken: accepted.buyerAccessToken,
      paymentMethod: 'paypal',
      siteUrl: baseUrl,
    });
    assert.equal(okOfferAcc.ok, true);
    assert.equal(okOfferAcc.order.paymentState, 'awaiting_payment');
  });

  // 4. Existing Telegram 2-click ExchangerBotAli payout flow verification (no ID/order code/amount, gross/net separated, duplicates, ambiguity)
  await runTest('4. Telegram 2-click payout flow (no ID/sum), duplicate & ambiguity guards, gross vs net separated', async () => {
    await mutateStore((s) => {
      s.beats = [
        makeBeat({ id: 'tg-b1', title: 'TG BEAT 1', privateMasters: { mp3: 'masters/kit-mp3.mp3' } }),
        makeBeat({ id: 'tg-b2', title: 'TG BEAT 2', privateMasters: { mp3: 'masters/kit-mp3.mp3' } }),
      ];
      return s;
    });

    // Two equal-amount orders ($29.99 each)
    const ord1 = await createExchangeOrder({
      artistName: 'TG Buyer 1',
      email: 'tg1@example.test',
      items: [{ beatId: 'tg-b1', licenseKey: 'mp3' }],
      paymentMethod: 'paypal',
      siteUrl: baseUrl,
    });
    const ord2 = await createExchangeOrder({
      artistName: 'TG Buyer 2',
      email: 'tg2@example.test',
      items: [{ beatId: 'tg-b2', licenseKey: 'mp3' }],
      paymentMethod: 'paypal',
      siteUrl: baseUrl,
    });
    assert.ok(ord1.ok && ord2.ok);

    // Submit distinct receipts -> files & PDF strictly locked (403)
    const r1 = await submitBuyerPaymentProof({
      orderId: ord1.order.id,
      payerName: 'TG Buyer 1',
      paidAt: '2026-12-25T15:00',
      timezone: 'UTC+0',
      sanitizedReceipts: [validateAndSanitizeReceiptImage(makePng(31))],
    });
    const r2 = await submitBuyerPaymentProof({
      orderId: ord2.order.id,
      payerName: 'TG Buyer 2',
      paidAt: '2026-12-25T15:02',
      timezone: 'UTC+0',
      sanitizedReceipts: [validateAndSanitizeReceiptImage(makePng(41))],
    });
    assert.ok(r1.ok && r2.ok);

    // Locked files & PDF before decision
    const lockedOrderView = await (
      await fetch(`${baseUrl}/api/exchange/orders/${ord1.order.orderCode}?access=${encodeURIComponent(ord1.guestAccessToken)}`)
    ).json();
    assert.equal(lockedOrderView.order.filesReady, false, 'Files locked before owner decision');
    assert.equal(lockedOrderView.order.items[0].downloads, null, 'Downloads null before owner decision');
    const lockedPdfRes = await fetch(
      `${baseUrl}/api/orders/${ord1.order.id}/contract/0.pdf?guestToken=${encodeURIComponent(ord1.guestAccessToken)}`
    );
    assert.ok([401, 403].includes(lockedPdfRes.status), `PDF locked before owner decision, got ${lockedPdfRes.status}`);

    // Find "Выплату получил" callback_data for ord1
    const stActions = readStore().telegramState?.actions || {};
    const reviewEntry = Object.entries(stActions).find(
      ([, v]) => v.orderId === ord1.order.id && v.action === 'payout_received_review'
    );
    assert.ok(reviewEntry, 'Card has payout_received_review button');

    // Click #1: "Выплату получил" -> warns about equal-amount order ord2!
    const tgBefore = tgCalls.length;
    const click1 = await handleTelegramWebhookUpdate({
      update_id: 70001,
      callback_query: {
        id: 'cb-70001',
        from: { id: 777172 },
        message: { message_id: 101, chat: { id: 777172, type: 'private' } },
        data: reviewEntry[0],
      },
    }, { siteUrl: baseUrl });
    assert.equal(click1.ok, true);
    const editCall = tgCalls.slice(tgBefore).find((c) => c.method === 'editMessageText' || c.method === 'sendMessage');
    assert.ok(editCall?.body?.text?.includes(ord2.order.orderCode), 'Same-amount ambiguity warning names ord2');

    // Wrong actor rejected
    const wrongActor = await handleTelegramWebhookUpdate({
      update_id: 70002,
      callback_query: {
        id: 'cb-70002',
        from: { id: 999999 },
        message: { message_id: 101, chat: { id: 999999, type: 'private' } },
        data: click1.confirmCallbackData,
      },
    }, { siteUrl: baseUrl });
    assert.equal(wrongActor.unauthorized, true);

    // Click #2: "Подтвердить и выдать" (NO PayPal ID, NO order code, NO payout sum!)
    const emailsBefore = sentEmails.filter((e) => e.orderId === ord1.order.id && e.kind === 'delivery').length;
    const click2 = await handleTelegramWebhookUpdate({
      update_id: 70003,
      callback_query: {
        id: 'cb-70003',
        from: { id: 777172 },
        message: { message_id: 101, chat: { id: 777172, type: 'private' } },
        data: click1.confirmCallbackData,
      },
    }, { siteUrl: baseUrl });
    assert.equal(click2.ok, true);

    const paid1 = readStore().orders.find((o) => o.id === ord1.order.id);
    assert.equal(paid1.paymentState, 'paid');
    assert.equal(paid1.verification.verificationMode, 'manual_exchange_payout');
    assert.equal(paid1.verification.verifiedPaymentId, null, 'No fabricated external ID');
    assert.equal(paid1.verification.netPayoutCents, null, 'Net payout stays null unless explicitly recorded');
    assert.equal(paid1.verification.grossCents, 2999);
    assert.equal(sentEmails.filter((e) => e.orderId === ord1.order.id && e.kind === 'delivery').length, emailsBefore + 1);

    // Repeat callback does NOT duplicate sale/delivery/email
    await handleTelegramWebhookUpdate({
      update_id: 70004,
      callback_query: {
        id: 'cb-70004',
        from: { id: 777172 },
        message: { message_id: 101, chat: { id: 777172, type: 'private' } },
        data: click1.confirmCallbackData,
      },
    }, { siteUrl: baseUrl });
    assert.equal(readStore().deliveryJobs.filter((j) => j.orderId === ord1.order.id).length, 1);
    assert.equal(sentEmails.filter((e) => e.orderId === ord1.order.id && e.kind === 'delivery').length, emailsBefore + 1);
  });

  // 5. Playwright Browser UI across 360, 390, 1440 px in RU & EN + Screenshots
  await runTest('5. Playwright UI (360/390/1440 RU+EN): catalog-wide counts, 0-beat Licensing, partial tier filter, RU copy & live upload', async () => {
    // Seed 25 beats (> 20 pagination page size!): initially 25 MP3-only (0 WAV/Stems/Unlimited/Exclusive)
    const now = Date.now();
    await mutateStore((s) => {
      s.beats = Array.from({ length: 25 }, (_, i) =>
        makeBeat({
          id: `ui-b-${i + 1}`,
          slug: `ui-beat-${i + 1}`,
          title: i === 0 ? 'XORT' : i === 1 ? 'XG' : i === 2 ? 'VET' : `TRACK ${String(i + 1).padStart(2, '0')}`,
          genre: i % 3 === 0 ? 'Dark Trap' : 'Rage',
          bpm: 145 + (i % 15),
          musicalKey: i % 2 === 0 ? 'C Min' : 'F Min',
          createdAt: new Date(now - i * 1000).toISOString(),
          privateMasters: { mp3: 'masters/kit-mp3.mp3' },
          availableLicenses: ['mp3', 'wav', 'stems'], // Unlimited disabled by owner for 5A 0-beat empty-tier UI check
        })
      );
      return s;
    });
    clearAssetReadinessCache();

    const browser = await localBrowser();
    try {
      // 5A: 0-beat WAV/Stems/Unlimited store in RU & EN across 1440, 390, 360
      for (const lang of ['ru', 'en']) {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        await blockExternalRequests(page, baseUrl);
        await page.addInitScript((l) => localStorage.setItem('miray_lang_v1', l), lang);
        await page.goto(`${baseUrl}/?sort=newest`, { waitUntil: 'networkidle' });

        // Licensing counts reflect ALL 25 published beats (even though only 20 cards are paginated!)
        assert.equal(await page.locator('.miray-track-row').count(), 20, 'Catalog paginated to 20');
        const mp3CountText = await page.getByTestId('license-tier-count-mp3').innerText();
        const wavCountText = await page.getByTestId('license-tier-count-wav').innerText();
        const stemsCountText = await page.getByTestId('license-tier-count-stems').innerText();
        const unlCountText = await page.getByTestId('license-tier-count-unlimited').innerText();
        assert.ok(mp3CountText.includes('25'), `${lang} MP3 shows 25 of 25: ${mp3CountText}`);
        assert.ok(wavCountText.includes('25'), `${lang} WAV shows 25 of 25 (manual extra): ${wavCountText}`);
        assert.ok(stemsCountText.includes('25'), `${lang} Trackout shows 25 of 25 (manual extra): ${stemsCountText}`);
        assert.ok(unlCountText.includes('0') && unlCountText.includes('25'), `${lang} Unlimited shows 0 of 25: ${unlCountText}`);

        // 0-beat Unlimited has NO active jump button, shows available licenses button, keeps contract preview!
        assert.equal(await page.getByTestId('select-license-tier-unlimited').count(), 0, '0-beat Unlimited has no active jump into empty catalog');
        await page.getByTestId('show-available-licenses-unlimited').waitFor({ state: 'visible' });
        await page.getByTestId('preview-contract-unlimited').waitFor({ state: 'visible' });

        // Open XG LicenseModal -> RU has "Пока недоступно" and ZERO "Недоступен"
        await page.locator('.miray-track-row', { hasText: 'XG' }).locator('.mr-price').click();
        await page.locator('[data-license-choice="unlimited"]').waitFor({ state: 'visible' });
        const modalText = await page.locator('[role="dialog"]').innerText();
        if (lang === 'ru') {
          assert.ok(modalText.includes('Пока недоступно'), 'RU LicenseModal shows Пока недоступно');
          assert.ok(!modalText.includes('Недоступен'), 'RU LicenseModal has ZERO ungrammatical Недоступен');
        } else {
          assert.ok(modalText.includes('Currently unavailable'), 'EN LicenseModal shows Currently unavailable');
        }

        if (SHOT_DIR) {
          await page.waitForTimeout(200);
          await page.locator('[role="dialog"]').screenshot({ path: path.join(SHOT_DIR, `modal_1440_${lang}.png`) });
        }
        await page.keyboard.press('Escape');
        await page.waitForTimeout(150);

        // Capture Licensing section at 1440, 390, and 360 px with 0 horizontal overflow!
        for (const vp of [
          { width: 1440, height: 900 },
          { width: 390, height: 844 },
          { width: 360, height: 740 },
        ]) {
          await page.setViewportSize(vp);
          await page.waitForTimeout(150);
          const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
          assert.equal(noOverflow, true, `${lang} ${vp.width}px zero horizontal overflow`);
          await page.locator('#licenses').scrollIntoViewIfNeeded();
          await page.waitForTimeout(150);
          if (SHOT_DIR) {
            await page.screenshot({ path: path.join(SHOT_DIR, `licensing_${vp.width}_${lang}.png`) });
          }
        }
        await ctx.close();
      }

      // 5B: Partial catalog (enable Unlimited + attach WAV & Stems to XORT & XG!) -> Unlimited shows 2 of 25, filters catalog, preserves search/filters on reset, persists across reload & detail return
      await mutateStore((s) => {
        for (const id of ['ui-b-1', 'ui-b-2']) {
          const b = s.beats.find((x) => x.id === id);
          if (b) b.availableLicenses = ['mp3', 'wav', 'stems', 'unlimited'];
        }
        return s;
      });
      clearAssetReadinessCache();
      const fd1 = new FormData();
      fd1.append('masterWav', new Blob([Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt XORT')], { type: 'audio/wav' }), 'xort.wav');
      fd1.append('masterStems', new Blob([zipNoMidi], { type: 'application/zip' }), 'xort-stems.zip');
      assert.equal((await fetch(`${baseUrl}/api/admin/beats/ui-b-1/masters`, { method: 'POST', headers: adminHeaders, body: fd1 })).status, 200);
      const fd2 = new FormData();
      fd2.append('masterWav', new Blob([Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt XG')], { type: 'audio/wav' }), 'xg.wav');
      fd2.append('masterStems', new Blob([zipNoMidi], { type: 'application/zip' }), 'xg-stems.zip');
      assert.equal((await fetch(`${baseUrl}/api/admin/beats/ui-b-2/masters`, { method: 'POST', headers: adminHeaders, body: fd2 })).status, 200);

      const ctxP = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const pageP = await ctxP.newPage();
      await blockExternalRequests(pageP, baseUrl);
      await pageP.addInitScript(() => localStorage.setItem('miray_lang_v1', 'ru'));
      await pageP.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });

      const unlPartialText = await pageP.getByTestId('license-tier-count-unlimited').innerText();
      assert.ok(unlPartialText.includes('2') && unlPartialText.includes('25'), `Partial Unlimited count 2 of 25: ${unlPartialText}`);

      // Select Unlimited -> catalog shows ONLY 2 eligible beats (XORT, XG)
      await pageP.getByTestId('select-license-tier-unlimited').click();
      await pageP.waitForTimeout(200);
      assert.equal(await pageP.locator('.miray-track-row').count(), 2, 'Unlimited filters catalog to 2 eligible beats');

      // Apply search query "XG" -> narrows to 1 beat
      await pageP.locator('.mr-search input').fill('XG');
      await pageP.waitForTimeout(300);
      assert.equal(await pageP.locator('.miray-track-row').count(), 1);

      // Reload preserves Unlimited selection & search filter
      await pageP.reload({ waitUntil: 'networkidle' });
      assert.equal(await pageP.locator('.miray-track-row').count(), 1, 'Reload preserves Unlimited + search');

      // Open beat detail page & return -> preserves state
      await pageP.locator('.miray-track-row .mr-title').first().click();
      await pageP.waitForURL('**/beats/**');
      await pageP.locator('button', { hasText: /каталог|Catalog/i }).first().click();
      await pageP.waitForTimeout(250);
      assert.equal(await pageP.locator('.miray-track-row').count(), 1, 'Returning from beat detail preserves Unlimited + search');

      // Reset ONLY tier -> preserves search "XG"
      await pageP.getByTestId('active-license-indicator').locator('button').click();
      await pageP.waitForTimeout(200);
      assert.equal(await pageP.locator('.mr-search input').inputValue(), 'XG', 'Resetting tier preserves search query');

      // Distinct empty state for store-wide unavailable tier (user had 'exclusive' stored in localStorage with 0 MIDI kits)
      await pageP.evaluate(() => {
        localStorage.setItem('miray_global_license_v1', 'exclusive');
      });
      await pageP.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await pageP.getByTestId('tier-unavailable-empty-state').waitFor({ state: 'visible' });
      const emptyTierText = await pageP.getByTestId('tier-unavailable-empty-state').innerText();
      assert.ok(emptyTierText.includes('пока недоступен') || emptyTierText.includes('пока недоступно'), `Store-wide tier empty state: ${emptyTierText}`);
      if (SHOT_DIR) {
        await pageP.screenshot({ path: path.join(SHOT_DIR, 'empty_tier_1440_ru.png') });
      }
      await ctxP.close();
    } finally {
      await browser.close();
    }
  });
} finally {
  setPrivateStorageInspector(null);
  setExternalUrlChecker(null);
  clearAssetReadinessCache();
  await new Promise((r) => server.close(r));
}

console.log(`\nMIRAY 172 SUITE RESULTS: ${passed} passed, ${failed} failed.\n`);
if (failed > 0) process.exit(1);
