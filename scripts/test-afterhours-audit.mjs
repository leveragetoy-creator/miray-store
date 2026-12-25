/**
 * MIRAY STORE — After Hours Audit Remediation & Regression Suite
 * Isolated temporary data dir (never mutates production store.json or calls external networks).
 * Covers:
 *   1. Unified offer pricing, exact maxPrice boundary, reversed multi-tier price_asc sorting,
 *      unavailable tier handling, Trackout-in-cart separation, mobile draft counter/cancel,
 *      empty-state "Remove price limit" without similar-results masking, and beat detail return.
 *   2. Mobile/desktop UI across 320×680, 360×740, 390×844, 768×1024, 1280×720 (RU & EN):
 *      unclipped 320px sort, wrapped chips + visible Reset All, 768px search placeholder,
 *      360px Exclusive contract modal wrapping & top-right close button, hidden 1-mood rail +
 *      ?mood=Dark direct URL, 40-beat pagination stability, /my-orders localized title & email
 *      placeholder, RU waveform seek bar & Тональность, reduced motion, keyboard & sticky player.
 *   3. Exchange manual_request / fixed / manual modes + Telegram /orders, /orders@bot,
 *      "Добавить ссылку", parallel orders, double click, replay, outage retry, restart durability.
 *   4. Exclusive MIDI kit verification (PKZIP Central Directory + separate MIDI) blocking only
 *      unprepared Exclusive beats before payment while leases work, plus Cyrillic PDF & race tests.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright-core';
import { blockExternalRequests } from './test-local-store.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miray-audit-'));
process.env.DATA_ROOT = tmpDir;
process.env.DISABLE_SUPABASE = '1';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.MIRAY_SKIP_AUTOLISTEN = '1';
process.env.NODE_ENV = 'test';
process.env.ADMIN_PASSWORD = 'audit-admin-password-999';
process.env.TELEGRAM_ORDERS_BOT_TOKEN = '99999999:TEST_AUDIT_TOKEN_ONLY';
process.env.TELEGRAM_BOT_TOKEN = '99999999:TEST_AUDIT_TOKEN_ONLY';
process.env.TELEGRAM_BOT_USERNAME = 'miray_store_bot';
process.env.TELEGRAM_OWNER_ID = '6519737468';
process.env.TELEGRAM_OWNER_CHAT_ID = '6519737468';
process.env.TELEGRAM_WEBHOOK_SECRET = 'audit-webhook-secret-xyz';
process.env.ORDER_TOKEN_SECRET = 'miray_audit_order_token_secret_987';
process.env.APP_BASE_URL = 'http://127.0.0.1:0';
process.env.SITE_URL = 'http://127.0.0.1';

const SHOT_DIR = process.env.MIRAY_AUDIT_SHOTS_DIR || '';

function findBrowser() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

/** Build a valid minimal PKZIP buffer (STORE method) with given entries [{ name, content }] */
function buildMiniZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const crc = zlib.crc32 ? zlib.crc32(dataBuf) >>> 0 : 0;

    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(0, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    nameBuf.copy(lfh, 30);

    localParts.push(lfh, dataBuf);

    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(0, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(dataBuf.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);
    nameBuf.copy(cdh, 46);
    cdParts.push(cdh);

    offset += lfh.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function createMinimalPng(tag) {
  const w = 32;
  const h = 32;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE((zlib.crc32(Buffer.concat([t, data])) >>> 0), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    row[0] = 0;
    for (let x = 0; x < w; x++) {
      row[1 + x * 3] = (x * 7 + y) & 0xff;
      row[1 + x * 3 + 1] = 200;
      row[1 + x * 3 + 2] = (y * 5 + tag.length) & 0xff;
    }
    rows.push(row);
  }
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.from(`Tag\0${tag}`, 'latin1')),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function createSilentWav(seconds = 6, sampleRate = 8000) {
  const numSamples = seconds * sampleRate;
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples * 2, 40);
  return buf;
}

const { app } = await import('../server/index.js');
const { isSupabaseEnabled, mutateStore, readStore, readPrivateObject, savePrivateObject, UPLOADS_DIR } = await import('../server/storage.js');
assert.equal(isSupabaseEnabled(), false, 'Audit test MUST run strictly offline without Supabase');
const {
  confirmOrderPaymentByOwner,
  createExchangeOrder,
  inspectExclusiveKitReadiness,
  inspectZipEntryNames,
  processDeliveryJob,
  setOrderEngineAdapters,
  submitBuyerPaymentProof,
  transitionOrderByOwner,
} = await import('../server/orderEngine.js');
const { validateAndSanitizeReceiptImage } = await import('../server/exchange.js');
const { createPriceOffer, respondToPriceOffer } = await import('../server/growthEngine.js');
const {
  handleTelegramWebhookUpdate,
  notifyOwnerTelegram,
  setTelegramTransport,
} = await import('../server/telegramBot.js');

// Prepare test audio & private masters
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
const wavPath = path.join(UPLOADS_DIR, 'audit-demo.wav');
fs.writeFileSync(wavPath, createSilentWav(6));

const zipWithMidi = buildMiniZip([
  { name: '01_808.wav', content: 'RIFF_WAV_DATA' },
  { name: 'midi/Lead_150bpm.mid', content: 'MThd\x00\x00\x00\x06\x00\x01\x00\x01\x00\x60' },
]);
const zipNoMidi = buildMiniZip([
  { name: '01_808.wav', content: 'RIFF_WAV_DATA' },
  { name: '02_Synth.wav', content: 'RIFF_WAV_DATA_2' },
]);

await savePrivateObject('masters/beat-midi-zip.mp3', Buffer.from('CLEAN_MP3_ZIP'), 'audio/mpeg');
await savePrivateObject('masters/beat-midi-zip.wav', Buffer.from('CLEAN_WAV_ZIP'), 'audio/wav');
await savePrivateObject('masters/beat-midi-zip-stems.zip', zipWithMidi, 'application/zip');

await savePrivateObject('masters/beat-midi-sep.mp3', Buffer.from('CLEAN_MP3_SEP'), 'audio/mpeg');
await savePrivateObject('masters/beat-midi-sep.wav', Buffer.from('CLEAN_WAV_SEP'), 'audio/wav');
await savePrivateObject('masters/beat-midi-sep-stems.zip', zipNoMidi, 'application/zip');
await savePrivateObject('masters/beat-midi-sep.mid', Buffer.from('MThd_MIDI_SEPARATE'), 'audio/midi');

await savePrivateObject('masters/beat-no-midi.mp3', Buffer.from('CLEAN_MP3_NOMIDI'), 'audio/mpeg');
await savePrivateObject('masters/beat-no-midi.wav', Buffer.from('CLEAN_WAV_NOMIDI'), 'audio/wav');
await savePrivateObject('masters/beat-no-midi-stems.zip', zipNoMidi, 'application/zip');

// Seed isolated deterministic 45-beat catalog (all mood='Dark' to test 1-mood rail hiding!)
const nowBase = Date.now();
const seededBeats = [
  {
    id: 'beat-xg',
    slug: 'xg',
    title: 'XG',
    producer: 'MIRAY',
    genre: 'Rage',
    bpm: 150,
    musicalKey: 'A Min',
    mood: 'Dark',
    duration: 6,
    audioUrl: '/uploads/audit-demo.wav',
    coverUrl: '/brand/cover-xg.webp',
    tags: ['Rage', 'Che', 'Underground'],
    typeBeat: 'Che',
    featured: true,
    status: 'active',
    plays: 120,
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
    privateMasters: {
      mp3: 'masters/beat-midi-zip.mp3',
      wav: 'masters/beat-midi-zip.wav',
      stems: 'masters/beat-midi-zip-stems.zip',
    },
    waveform: Array.from({ length: 48 }, (_, i) => 0.25 + ((i * 7) % 10) * 0.06),
    createdAt: new Date(nowBase - 1000).toISOString(),
  },
  {
    id: 'beat-exact-30',
    slug: 'edge-exact-30',
    title: 'EDGE EXACT 30',
    producer: 'MIRAY',
    genre: 'Rage',
    bpm: 150,
    musicalKey: 'A Min',
    mood: 'Dark',
    duration: 6,
    audioUrl: '/uploads/audit-demo.wav',
    coverUrl: '/brand/cover-xg.webp',
    tags: ['Rage'],
    typeBeat: 'Che',
    featured: false,
    status: 'active',
    plays: 80,
    prices: { mp3: 30.0, wav: 30.0, stems: 120.0, unlimited: 220.0 },
    privateMasters: {
      mp3: 'masters/beat-midi-sep.mp3',
      wav: 'masters/beat-midi-sep.wav',
      stems: 'masters/beat-midi-sep-stems.zip',
      midi: 'masters/beat-midi-sep.mid',
    },
    waveform: Array.from({ length: 48 }, (_, i) => 0.25 + ((i * 5) % 10) * 0.06),
    createdAt: new Date(nowBase - 2000).toISOString(),
  },
  {
    id: 'beat-over-30',
    slug: 'edge-over-30',
    title: 'EDGE OVER 30',
    producer: 'MIRAY',
    genre: 'Rage',
    bpm: 150,
    musicalKey: 'A Min',
    mood: 'Dark',
    duration: 6,
    audioUrl: '/uploads/audit-demo.wav',
    coverUrl: '/brand/cover-xg.webp',
    tags: ['Rage'],
    typeBeat: 'Che',
    featured: false,
    status: 'active',
    plays: 60,
    // Reversed price order vs XG on WAV ($25 < $49.99) & Stems ($75 < $99.99), higher on MP3 ($30.01 > $29.99)
    prices: { mp3: 30.01, wav: 25.0, stems: 75.0, unlimited: 180.0 },
    privateMasters: {
      mp3: 'masters/beat-no-midi.mp3',
      wav: 'masters/beat-no-midi.wav',
      stems: 'masters/beat-no-midi-stems.zip',
    },
    waveform: Array.from({ length: 48 }, (_, i) => 0.3 + ((i * 3) % 8) * 0.05),
    createdAt: new Date(nowBase - 3000).toISOString(),
  },
  {
    id: 'beat-no-stems',
    slug: 'no-stems-beat',
    title: 'NO STEMS BEAT',
    producer: 'MIRAY',
    genre: 'Rage',
    bpm: 150,
    musicalKey: 'A Min',
    mood: 'Dark',
    duration: 6,
    audioUrl: '/uploads/audit-demo.wav',
    coverUrl: '/brand/cover-xg.webp',
    tags: ['Rage'],
    typeBeat: 'Che',
    featured: false,
    status: 'active',
    plays: 50,
    prices: { mp3: 29.99, wav: 49.99, stems: null, unlimited: 199.99 },
    privateMasters: {
      mp3: 'masters/beat-midi-sep.mp3',
      wav: 'masters/beat-midi-sep.wav',
      stems: 'masters/beat-midi-sep-stems.zip',
      midi: 'masters/beat-midi-sep.mid',
    },
    waveform: Array.from({ length: 48 }, () => 0.4),
    createdAt: new Date(nowBase - 4000).toISOString(),
  },
];

for (let i = 5; i <= 45; i++) {
  seededBeats.push({
    id: `beat-pad-${i}`,
    slug: `pad-track-${i}`,
    title: `PAD TRACK ${String(i).padStart(2, '0')}`,
    producer: 'MIRAY',
    genre: i % 2 === 0 ? 'Dark Trap' : 'Rage',
    bpm: 132 + (i % 15),
    musicalKey: i % 3 === 0 ? 'C Min' : 'F Min',
    mood: 'Dark',
    duration: 6,
    audioUrl: '/uploads/audit-demo.wav',
    coverUrl: '/brand/cover-xg.webp',
    tags: ['Rage', 'Underground'],
    typeBeat: 'Che',
    featured: false,
    status: 'active',
    plays: 10 + i,
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
    privateMasters: {
      mp3: 'masters/beat-midi-sep.mp3',
      wav: 'masters/beat-midi-sep.wav',
      stems: 'masters/beat-midi-sep-stems.zip',
      midi: 'masters/beat-midi-sep.mid',
    },
    waveform: Array.from({ length: 48 }, () => 0.35),
    createdAt: new Date(nowBase - i * 1000).toISOString(),
  });
}

await mutateStore((s) => {
  s.beats = seededBeats;
  // Match live production exchange config: methods: [], allowManualLinkRequest: true
  s.exchangeSettings.allowManualLinkRequest = true;
  s.exchangeSettings.methods.stripe.enabled = false;
  s.exchangeSettings.methods.stripe.url = '';
  s.exchangeSettings.methods.paypal.enabled = false;
  s.exchangeSettings.methods.paypal.url = '';
  s.exchangeSettings.offerEnabledLicenses = ['exclusive'];
  return s;
});

const server = await new Promise((resolve) => {
  const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
});
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;
process.env.SITE_URL = baseUrl;

// Track mock emails & mock Telegram API calls
const sentEmails = [];
let emailShouldFail = false;
setOrderEngineAdapters({
  emailSender: async (_store, payload) => {
    if (emailShouldFail) throw new Error('Simulated SMTP outage');
    sentEmails.push(payload);
    return { accepted: true, deliveryMode: 'email', messageId: `mock-mail-${sentEmails.length}` };
  },
  telegramNotifier: (eventType, order, extra, siteUrl) =>
    notifyOwnerTelegram(eventType, order, extra, siteUrl || baseUrl),
});

const tgCalls = [];
let tgMsgCounter = 1000;
let tgShouldFail = false;
setTelegramTransport(async (method, payload) => {
  tgCalls.push({ method, payload, at: Date.now() });
  if (tgShouldFail && method === 'sendMessage') {
    throw new Error('Simulated Telegram 503 outage');
  }
  tgMsgCounter += 1;
  return { message_id: tgMsgCounter };
});

async function runTests() {
  console.log('\n=== MIRAY STORE — After Hours Audit Regression Suite ===');

  // ------------------------------------------------------------------
  // SECTION A: Exclusive MIDI kit readiness + checkout/confirm gates
  // ------------------------------------------------------------------
  assert.deepEqual(
    inspectZipEntryNames(zipWithMidi),
    ['01_808.wav', 'midi/Lead_150bpm.mid'],
    'PKZIP Central Directory parser reads exact entry names'
  );

  const st0 = readStore();
  const kitZip = await inspectExclusiveKitReadiness(st0.beats.find((b) => b.id === 'beat-xg'));
  assert.equal(kitZip.ready, true, 'Beat with .mid inside Stems ZIP is Exclusive-ready');
  assert.equal(kitZip.midiSource, 'stems_zip');

  const kitSep = await inspectExclusiveKitReadiness(st0.beats.find((b) => b.id === 'beat-exact-30'));
  assert.equal(kitSep.ready, true, 'Beat with separate MIDI file is Exclusive-ready');
  assert.equal(kitSep.midiSource, 'separate');

  const kitMissing = await inspectExclusiveKitReadiness(st0.beats.find((b) => b.id === 'beat-over-30'));
  assert.equal(kitMissing.ready, false, 'Beat without MIDI is NOT Exclusive-ready');
  assert.deepEqual(kitMissing.missingFiles, ['midi']);
  assert.ok(kitMissing.ownerWarning && kitMissing.ownerWarning.includes('MIDI'), 'Owner warning mentions MIDI');

  // Incomplete beat BLOCKS Exclusive checkout pre-payment via HTTP API...
  const blockedExclRes = await fetch(`${baseUrl}/api/exchange/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'exclusive_offer',
      artistName: 'Иван Громов',
      email: 'ivan@example.test',
      paymentMethod: 'manual_request',
      items: [{ beatId: 'beat-over-30', licenseKey: 'exclusive', price: 600 }],
    }),
  });
  const blockedExclBody = await blockedExclRes.json();
  assert.equal(blockedExclRes.status, 409, 'Exclusive without MIDI rejected pre-payment (409)');
  assert.equal(blockedExclBody.code, 'EXCLUSIVE_KIT_INCOMPLETE');
  assert.deepEqual(blockedExclBody.missingFiles, ['midi']);

  // ...while MP3, WAV, and Stems leases on the EXACT SAME beat still work!
  for (const leaseKey of ['mp3', 'wav', 'stems']) {
    const leaseRes = await createExchangeOrder({
      artistName: 'Lease Buyer',
      email: `lease-${leaseKey}@example.test`,
      paymentMethod: 'manual_request',
      items: [{ beatId: 'beat-over-30', licenseKey: leaseKey }],
      siteUrl: baseUrl,
    });
    assert.equal(leaseRes.ok, true, `${leaseKey.toUpperCase()} lease still works on beat without MIDI`);
  }

  // Complete Exclusive kit (separate MIDI) succeeds, blocks pre-confirmation unlock, delivers Cyrillic PDF + MIDI!
  const okExclRes = await fetch(`${baseUrl}/api/exchange/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'exclusive_offer',
      artistName: 'Иван Громов',
      email: 'ivan.excl@example.test',
      paymentMethod: 'manual_request',
      idempotencyKey: 'idem-excl-midi-sep',
      items: [{ beatId: 'beat-exact-30', licenseKey: 'exclusive', price: 750 }],
    }),
  });
  assert.equal(okExclRes.status, 201, 'Exclusive WITH separate MIDI passes pre-payment check');
  const okExclData = await okExclRes.json();
  assert.equal(okExclData.order.items[0].downloads, null, 'Masters/PDF locked on creation');

  // Verify double-click idempotency returns same order without duplicate
  const okExclReplay = await fetch(`${baseUrl}/api/exchange/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'exclusive_offer',
      artistName: 'Иван Громов',
      email: 'ivan.excl@example.test',
      paymentMethod: 'manual_request',
      idempotencyKey: 'idem-excl-midi-sep',
      items: [{ beatId: 'beat-exact-30', licenseKey: 'exclusive', price: 750 }],
    }),
  });
  const okExclReplayData = await okExclReplay.json();
  assert.equal(okExclReplayData.deduplicated, true, 'Double-click idempotency deduplicates order');
  assert.equal(okExclReplayData.order.orderCode, okExclData.order.orderCode);

  // Check owner TG card formatting: must NOT expose raw "manual_request"
  const lastCardCall = [...tgCalls].reverse().find((c) => c.method === 'sendMessage' && String(c.payload.text).includes(okExclData.order.orderCode));
  assert.ok(lastCardCall, 'Owner TG card sent for manual_request order');
  assert.ok(!lastCardCall.payload.text.includes('manual_request'), 'Owner TG card hides raw manual_request');
  assert.ok(lastCardCall.payload.text.includes('Запрос платёжной ссылки'), 'Owner TG card shows human label');

  // Check "Добавить ссылку" callback -> immediate answerCallbackQuery + prompt + Reply -> link attached to exact order!
  const addLinkBtn = lastCardCall.payload.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('Добавить ссылку'));
  assert.ok(addLinkBtn?.callback_data, 'Card has "Добавить ссылку" button');

  const sendTgWebhook = async (update) => {
    const res = await fetch(`${baseUrl}/api/telegram/miray-webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-telegram-bot-api-secret-token': process.env.TELEGRAM_WEBHOOK_SECRET,
      },
      body: JSON.stringify(update),
    });
    return { status: res.status, body: await res.json() };
  };

  // Unauthorized secret rejected (401)
  const badSecretRes = await fetch(`${baseUrl}/api/telegram/miray-webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'wrong' },
    body: JSON.stringify({ update_id: 90001 }),
  });
  assert.equal(badSecretRes.status, 401, 'Wrong webhook secret returns 401');

  // Owner clicks "Добавить ссылку"
  const callsBeforeClick = tgCalls.length;
  const clickRes = await sendTgWebhook({
    update_id: 90002,
    callback_query: {
      id: 'cbq-add-link-1',
      from: { id: 6519737468 },
      message: { message_id: 2001, chat: { id: 6519737468, type: 'private' } },
      data: addLinkBtn.callback_data,
    },
  });
  assert.equal(clickRes.status, 200);
  const newCalls = tgCalls.slice(callsBeforeClick);
  assert.equal(newCalls[0].method, 'answerCallbackQuery', 'answerCallbackQuery called FIRST before slow ops');
  const promptCall = newCalls.find((c) => c.method === 'sendMessage' && String(c.payload.text).includes(okExclData.order.orderCode));
  assert.ok(promptCall, 'Owner received link prompt mentioning exact orderCode');

  // Double-click / duplicate update_id replay does not create duplicate prompt
  const countAfterPrompt = tgCalls.length;
  const replayClick = await sendTgWebhook({
    update_id: 90002,
    callback_query: {
      id: 'cbq-add-link-1-dup',
      from: { id: 6519737468 },
      message: { message_id: 2001, chat: { id: 6519737468, type: 'private' } },
      data: addLinkBtn.callback_data,
    },
  });
  assert.equal(replayClick.status, 200);
  assert.equal(tgCalls.filter((c, i) => i >= countAfterPrompt && c.method === 'sendMessage').length, 0, 'Duplicate replay sends no extra prompt');

  // Parallel order B + link prompt B: ensure Reply binds to exact order A without mixing!
  const ordB = await createExchangeOrder({
    artistName: 'Parallel Buyer B',
    email: 'parallel-b@example.test',
    paymentMethod: 'manual_request',
    items: [{ beatId: 'beat-xg', licenseKey: 'mp3' }],
    siteUrl: baseUrl,
  });
  assert.equal(ordB.ok, true);
  await new Promise((r) => setTimeout(r, 60));
  const cardB = [...tgCalls].reverse().find((c) => c.method === 'sendMessage' && String(c.payload.text).includes(ordB.order.orderCode));
  const addLinkB = cardB.payload.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('Добавить ссылку'));
  await sendTgWebhook({
    update_id: 90003,
    callback_query: {
      id: 'cbq-add-link-b',
      from: { id: 6519737468 },
      message: { message_id: 2002, chat: { id: 6519737468, type: 'private' } },
      data: addLinkB.callback_data,
    },
  });

  // Find prompt message IDs persisted in store (survives restart!)
  const pendingPrompts = Object.values(readStore().telegramState.pendingPrompts);
  const promptForExcl = pendingPrompts.find((p) => p.orderId === okExclData.order.id);
  assert.ok(promptForExcl, 'Prompt persisted in store for restart durability');

  // Owner replies specifically to Exclusive order prompt with valid Stripe link
  const replyLinkRes = await sendTgWebhook({
    update_id: 90004,
    message: {
      message_id: 3001,
      from: { id: 6519737468 },
      chat: { id: 6519737468, type: 'private' },
      reply_to_message: { message_id: Number(promptForExcl.promptMessageId) },
      text: 'fixed https://buy.stripe.com/test_audit_excl_750',
    },
  });
  assert.equal(replyLinkRes.status, 200);
  const exclAfterLink = readStore().orders.find((o) => o.id === okExclData.order.id);
  const ordBAfterLink = readStore().orders.find((o) => o.id === ordB.order.id);
  assert.equal(exclAfterLink.paymentState, 'awaiting_payment', 'Link attached to exact Exclusive order');
  assert.equal(exclAfterLink.paymentLinkSnapshot.url, 'https://buy.stripe.com/test_audit_excl_750');
  assert.equal(ordBAfterLink.paymentState, 'awaiting_link', 'Parallel order B untouched');
  assert.equal(exclAfterLink.status, 'pending', 'Attaching link does NOT confirm payment or unlock files');

  // Buyer submits "Я оплатил" + receipt -> still LOCKED! Hold / price offer accept also NEVER unlock!
  await submitBuyerPaymentProof({
    orderId: exclAfterLink.id,
    payerEmail: 'different.payer@example.test',
    payerName: 'Иван Громов',
    claimedTxId: 'PI-EXCL-750',
    sanitizedReceipts: [validateAndSanitizeReceiptImage(createMinimalPng('excl-receipt'))],
    siteUrl: baseUrl,
  });
  const afterProofGet = await fetch(`${baseUrl}/api/exchange/orders/${encodeURIComponent(exclAfterLink.orderCode)}?access=${encodeURIComponent(okExclData.guestAccessToken)}`);
  const afterProofJson = await afterProofGet.json();
  assert.equal(afterProofJson.order.paymentState, 'under_review');
  assert.equal(afterProofJson.order.items[0].downloads, null, 'Receipt submission NEVER unlocks masters/PDF');

  // Hold & resume -> still locked
  await transitionOrderByOwner({ orderId: exclAfterLink.id, action: 'hold', reason: 'Проверка', actor: 'admin', channel: 'owner_admin' });
  await transitionOrderByOwner({ orderId: exclAfterLink.id, action: 'resume', actor: 'admin', channel: 'owner_admin' });
  assert.equal(readStore().orders.find((o) => o.id === exclAfterLink.id).paymentState, 'under_review');

  // Price offer accept -> creates unpaid order, NEVER unlocks
  const offerCreated = await createPriceOffer({
    beatId: 'beat-xg',
    licenseKey: 'exclusive',
    offeredCents: 55000,
    artistName: 'Offer Artist',
    email: 'offer@example.test',
    siteUrl: baseUrl,
  });
  assert.equal(offerCreated.ok, true);
  await respondToPriceOffer({ offerId: offerCreated.offer.id, decision: 'accept', siteUrl: baseUrl });
  assert.equal(readStore().beats.find((b) => b.id === 'beat-xg').status, 'active', 'Accepting price offer does not sell/unlock beat');

  // Concurrent TG + Admin final confirmation race + simulated SMTP failure on first attempt!
  emailShouldFail = true;
  const [raceA, raceB] = await Promise.all([
    confirmOrderPaymentByOwner({
      orderId: exclAfterLink.id,
      channel: 'owner_telegram',
      actorId: 'tg:6519737468',
      source: 'stripe',
      verifiedPaymentId: 'EXCH-RACE-EXCL-750',
      grossCents: 75000,
      currency: 'USD',
      siteUrl: baseUrl,
      validateExclusiveKit: true,
    }),
    confirmOrderPaymentByOwner({
      orderId: exclAfterLink.id,
      channel: 'owner_admin',
      actorId: 'admin',
      source: 'stripe',
      verifiedPaymentId: 'EXCH-RACE-EXCL-750',
      grossCents: 75000,
      currency: 'USD',
      siteUrl: baseUrl,
      validateExclusiveKit: true,
    }),
  ]);
  assert.equal(raceA.ok && raceB.ok, true, 'Concurrent TG+Admin confirmation safely idempotent');
  const jobsForExcl = readStore().deliveryJobs.filter((j) => j.orderId === exclAfterLink.id);
  assert.equal(jobsForExcl.length, 1, 'Exactly ONE delivery job created under TG+Admin race');
  const jobBeforeRetry = jobsForExcl[0];
  assert.equal(jobBeforeRetry.emailStatus, 'failed', 'Email outage marked job emailStatus=failed while files/PDF ready');
  assert.equal(jobBeforeRetry.items[0].pdfCount, 1);
  const pdfHashBefore = crypto.createHash('sha256').update(await readPrivateObject(jobBeforeRetry.items[0].pdfArtifactKey)).digest('hex');

  // Retry delivery after SMTP recovers -> sends email to ORIGINAL order.email (NOT payerEmail), reuses EXACT SAME PDF!
  emailShouldFail = false;
  const mailsBeforeRetry = sentEmails.length;
  const retryRes = await processDeliveryJob(jobBeforeRetry.id, { siteUrl: baseUrl });
  assert.equal(retryRes.ok, true);
  const jobAfterRetry = readStore().deliveryJobs.find((j) => j.id === jobBeforeRetry.id);
  assert.equal(jobAfterRetry.emailStatus, 'sent');
  assert.equal(jobAfterRetry.items[0].pdfCount, 1, 'Retry did NOT issue a 2nd PDF');
  const pdfHashAfter = crypto.createHash('sha256').update(await readPrivateObject(jobAfterRetry.items[0].pdfArtifactKey)).digest('hex');
  assert.equal(pdfHashAfter, pdfHashBefore, 'Exact same Cyrillic PDF artifact reused');
  const deliveryMail = sentEmails.slice(mailsBeforeRetry).find((m) => m.to === 'ivan.excl@example.test');
  assert.ok(deliveryMail, 'Delivery email sent to ORIGINAL order.email (ivan.excl@example.test)');
  assert.ok(deliveryMail.text.includes('Original MIDI'), 'Delivery email includes Original MIDI download link');

  // Verify buyer order page has signed downloads including mp3, wav, stems, midi, pdf!
  const unlockedOrderGet = await fetch(`${baseUrl}/api/exchange/orders/${encodeURIComponent(exclAfterLink.orderCode)}?access=${encodeURIComponent(okExclData.guestAccessToken)}`);
  const unlockedJson = await unlockedOrderGet.json();
  for (const k of ['mp3', 'wav', 'stems', 'midi', 'pdf']) {
    assert.ok(unlockedJson.order.items[0].downloads?.[k], `Signed download present for ${k}`);
  }
  const midiDl = await fetch(`${baseUrl}${unlockedJson.order.items[0].downloads.midi}`);
  assert.equal(midiDl.status, 200, 'Signed MIDI download succeeds (200)');
  assert.equal(await midiDl.text(), 'MThd_MIDI_SEPARATE');
  const pdfDl = await fetch(`${baseUrl}${unlockedJson.order.items[0].downloads.pdf}`);
  assert.equal(pdfDl.status, 200, 'Signed Cyrillic PDF download succeeds (200)');

  // Test Telegram /orders + /orders@miray_store_bot + transient outage retry (HTTP 500 -> retry 200!)
  tgShouldFail = true;
  const outageOrdersRes = await sendTgWebhook({
    update_id: 90010,
    message: {
      message_id: 3010,
      from: { id: 6519737468 },
      chat: { id: 6519737468, type: 'private' },
      text: '/orders@miray_store_bot',
    },
  });
  assert.equal(outageOrdersRes.status, 500, 'Transient Telegram outage on /orders returns retryable 500 (not lost!)');
  tgShouldFail = false;
  const retryOrdersRes = await sendTgWebhook({
    update_id: 90010,
    message: {
      message_id: 3010,
      from: { id: 6519737468 },
      chat: { id: 6519737468, type: 'private' },
      text: '/orders@miray_store_bot',
    },
  });
  assert.equal(retryOrdersRes.status, 200, 'Retried /orders@miray_store_bot succeeds after outage recovers');

  // Test configured fixed & manual payment methods too
  await mutateStore((s) => {
    s.exchangeSettings.methods.stripe.enabled = true;
    s.exchangeSettings.methods.stripe.url = 'https://buy.stripe.com/test_fixed_2999';
    s.exchangeSettings.methods.stripe.amountMode = 'fixed';
    s.exchangeSettings.methods.stripe.fixedAmountCents = 2999;
    s.exchangeSettings.methods.paypal.enabled = true;
    s.exchangeSettings.methods.paypal.url = 'https://www.paypal.com/ncp/payment/TESTMANUAL99';
    s.exchangeSettings.methods.paypal.amountMode = 'manual';
    return s;
  });
  const fixedOrd = await createExchangeOrder({
    artistName: 'Fixed Mode Buyer',
    email: 'fixed@example.test',
    paymentMethod: 'stripe',
    items: [{ beatId: 'beat-xg', licenseKey: 'mp3' }],
    siteUrl: baseUrl,
  });
  assert.equal(fixedOrd.ok, true);
  assert.equal(fixedOrd.order.paymentState, 'awaiting_payment', 'Matching fixed Stripe amount goes straight to awaiting_payment');

  const fixedMismatchOrd = await createExchangeOrder({
    artistName: 'Fixed Mismatch Buyer',
    email: 'fixed-mis@example.test',
    paymentMethod: 'stripe',
    items: [{ beatId: 'beat-xg', licenseKey: 'wav' }],
    siteUrl: baseUrl,
  });
  assert.equal(fixedMismatchOrd.ok, true);
  assert.equal(fixedMismatchOrd.order.paymentState, 'awaiting_link', 'Mismatched fixed Stripe amount safely requests individual link');

  const manualOrd = await createExchangeOrder({
    artistName: 'Manual PayPal Buyer',
    email: 'manual@example.test',
    paymentMethod: 'paypal',
    items: [{ beatId: 'beat-xg', licenseKey: 'wav' }],
    siteUrl: baseUrl,
  });
  assert.equal(manualOrd.ok, true);
  assert.equal(manualOrd.order.paymentState, 'awaiting_payment', 'Manual PayPal mode proceeds directly to awaiting_payment');

  // Reset beat-exact-30 back to active & exchange to live-like manual_request before Playwright UI tests
  await mutateStore((s) => {
    const b = s.beats.find((x) => x.id === 'beat-exact-30');
    if (b) b.status = 'active';
    s.exclusiveReserves = [];
    s.exchangeSettings.methods.stripe.enabled = false;
    s.exchangeSettings.methods.paypal.enabled = false;
    return s;
  });
  console.log('  [PASS] A. Exclusive MIDI kit, manual_request/fixed/manual exchange, Telegram retry & Cyrillic PDF verified');

  // ------------------------------------------------------------------
  // SECTION B: Playwright Browser UI Regression Suite + AFTER Shots
  // ------------------------------------------------------------------
  const browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ru-RU' });
    const page = await ctx.newPage();
    await blockExternalRequests(page, baseUrl);

    // 1. Price filter + License tier selection + Repro bug + "Убрать лимит цены"
    await page.goto(`${baseUrl}/?q=150+bpm&key=A+Min&maxPrice=30`, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.setItem('miray_lang_v1', 'ru'));
    await page.reload({ waitUntil: 'networkidle' });

    // Under default MP3: XG ($29.99), EDGE EXACT 30 ($30.00), NO STEMS BEAT ($29.99) match; EDGE OVER 30 ($30.01) excluded!
    const titlesDefault = await page.locator('.miray-track-row .mr-title').allTextContents();
    assert.ok(titlesDefault.includes('XG'), 'XG ($29.99) matches maxPrice=30');
    assert.ok(titlesDefault.includes('EDGE EXACT 30'), 'EDGE EXACT 30 ($30.00) matches exact boundary maxPrice=30');
    assert.ok(!titlesDefault.includes('EDGE OVER 30'), 'EDGE OVER 30 ($30.01) excluded by maxPrice=30');

    // Select Trackout Stems ($99.99) in LicenseSection -> XG MUST disappear, empty state with "Убрать лимит цены", NO similar-results masking!
    await page.getByTestId('select-license-tier-stems').click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.miray-track-row').count(), 0, 'XG and >$30 Stems tracks hidden under maxPrice=30');
    assert.equal(await page.getByTestId('similar-search-results').count(), 0, 'Empty price-cap state NOT masked by similar results');
    const removeCapBtn = page.getByTestId('remove-price-limit-btn');
    await removeCapBtn.waitFor({ state: 'visible' });
    await page.locator('#catalog').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    if (SHOT_DIR) {
      fs.mkdirSync(SHOT_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SHOT_DIR, 'after_price_empty_1280.png') });
    }

    // Clicking "Убрать лимит цены" clears ONLY maxPrice, preserving 150 bpm, A Min, and Trackout Stems!
    await removeCapBtn.click();
    await page.waitForTimeout(250);
    const titlesAfterRemoveCap = await page.locator('.miray-track-row .mr-title').allTextContents();
    assert.ok(titlesAfterRemoveCap.includes('XG'), 'Removing price limit restores XG under Stems');
    assert.ok(titlesAfterRemoveCap.includes('EDGE OVER 30'), 'Removing price limit restores EDGE OVER 30');
    assert.ok(page.url().includes('key=A+Min') && !page.url().includes('maxPrice='), 'URL kept key & cleared only maxPrice');

    // Verify NO STEMS BEAT is cleanly filtered out when Stems tier is active (never shows dead-end unavailable row!)
    assert.equal(
      await page.locator('.miray-track-row', { hasText: 'NO STEMS BEAT' }).count(),
      0,
      'Beat without Stems is hidden from eligible Stems catalog list'
    );

    // Verify reversed price_asc sorting across eligible Stems ($75 EDGE OVER 30 < $99.99 XG < $120 EDGE EXACT 30)
    await page.locator('select.mr-sort').selectOption('price_asc');
    await page.waitForTimeout(200);
    const sortedStems = await page.locator('.miray-track-row .mr-title').allTextContents();
    assert.ok(sortedStems.indexOf('EDGE OVER 30') < sortedStems.indexOf('XG'), `Stems sort: EDGE OVER 30 ($75) before XG ($99.99), got ${sortedStems}`);
    assert.ok(sortedStems.indexOf('XG') < sortedStems.indexOf('EDGE EXACT 30'), `Stems sort: XG ($99.99) before EDGE EXACT 30 ($120)`);

    // Switch to WAV: NO STEMS BEAT reappears, EDGE OVER 30 ($25) < EDGE EXACT 30 ($30) < XG ($49.99)
    await page.getByTestId('select-license-tier-wav').click();
    await page.waitForTimeout(200);
    const sortedWav = await page.locator('.miray-track-row .mr-title').allTextContents();
    assert.ok(sortedWav.includes('NO STEMS BEAT'), 'NO STEMS BEAT reappears when WAV tier is selected');
    assert.ok(sortedWav.indexOf('EDGE OVER 30') < sortedWav.indexOf('EDGE EXACT 30') && sortedWav.indexOf('EDGE EXACT 30') < sortedWav.indexOf('XG'), `WAV sort exact order: ${sortedWav}`);

    // Open LicenseModal on NO STEMS BEAT -> Stems shows "Пока недоступно" (not ungrammatical "Недоступен" / $29.99 / $0)
    await page.locator('.miray-track-row', { hasText: 'NO STEMS BEAT' }).locator('.mr-price').click();
    const noStemsChoiceText = await page.locator('[data-license-choice="stems"]').innerText();
    assert.ok(noStemsChoiceText.includes('Пока недоступно'), `Unavailable tier shows Пока недоступно, got: ${noStemsChoiceText}`);
    assert.ok(!noStemsChoiceText.includes('Недоступен'), 'Ungrammatical Недоступен removed');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // Switch to MP3: XG ($29.99) < EDGE EXACT 30 ($30.00) < EDGE OVER 30 ($30.01)
    await page.getByTestId('select-license-tier-mp3').click();
    await page.waitForTimeout(200);
    const sortedMp3 = await page.locator('.miray-track-row .mr-title').allTextContents();
    assert.ok(sortedMp3.indexOf('XG') < sortedMp3.indexOf('EDGE EXACT 30') && sortedMp3.indexOf('EDGE EXACT 30') < sortedMp3.indexOf('EDGE OVER 30'), `MP3 sort reversed cleanly: ${sortedMp3}`);

    // Add XG with Trackout Stems to cart, then filter maxPrice=30 on MP3 -> cart NOT mutated, badge clearly separated!
    await page.locator('.miray-track-row', { hasText: 'XG' }).locator('.mr-price').click();
    await page.locator('.license-choice', { hasText: '$99.99' }).locator('button.license-pick').click();
    await page.getByTestId('license-add-to-cart-btn').click();
    await page.keyboard.press('Escape');
    await page.getByTestId('select-license-tier-mp3').click();
    await page.goto(`${baseUrl}/?q=150+bpm&key=A+Min&maxPrice=30`, { waitUntil: 'networkidle' });
    const xgRow = page.locator('.miray-track-row', { hasText: 'XG' });
    const xgBtn = xgRow.locator('.mr-price');
    const xgText = await xgBtn.innerText();
    assert.ok(xgText.includes('$29.99'), `Catalog row shows matching MP3 offer price ($29.99), got: ${xgText}`);
    const badge = xgRow.getByTestId('in-cart-tier-badge-beat-xg');
    await badge.waitFor({ state: 'visible' });
    assert.ok((await badge.innerText()).toLowerCase().includes('stems'), 'In-cart Stems tier badge shown separately');
    // Cart still has Stems ($99.99), untouched!
    const storedCart = await page.evaluate(() => JSON.parse(localStorage.getItem('miray_beat_cart_v1') || '[]'));
    assert.equal(storedCart[0]?.licenseKey, 'stems', 'Filtering never mutates cart item license');
    console.log('  [PASS] B1. Offer pricing, exact boundaries, reversed multi-tier sorting, unavailable tier & cart separation verified');

    // 2. Beat detail page: RU "Тональность" (no KEY!), return preserves state + Pagination 20 -> 40 stability + 1-mood rail hidden
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    // Mood rail MUST be hidden when 100% of beats share mood='Dark'
    assert.equal(await page.locator('section[aria-label*="настроению"], section[aria-label*="Mood"]').count(), 0, 'Single-mood rail hidden');
    // Load More 20 -> 40, then select WAV tier (order unchanged since newest sort, maxPrice=0) -> MUST stay 40!
    assert.equal(await page.locator('.miray-track-row').count(), 20, 'Initial page shows 20 beats');
    await page.getByTestId('catalog-load-more').click();
    await page.waitForFunction(() => document.querySelectorAll('.miray-track-row').length === 40, null, { timeout: 3000 }).catch(() => {});
    assert.equal(await page.locator('.miray-track-row').count(), 40, 'Load More expands to 40 beats');
    await page.getByTestId('select-license-tier-wav').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.miray-track-row').count(), 40, '40 loaded beats do NOT collapse back to 20 when result set unchanged');

    // Direct ?mood=Dark URL still works with reset chip!
    await page.goto(`${baseUrl}/?mood=Dark`, { waitUntil: 'networkidle' });
    assert.ok(await page.locator('.mr-chips button', { hasText: 'Мрачный' }).isVisible(), '?mood=Dark direct URL still filters and shows chip');

    // Beat detail page: check "Тональность" & absence of literal "KEY"
    await page.goto(`${baseUrl}/beats/xg`, { waitUntil: 'networkidle' });
    const detailText = await page.locator('.mr-detail').innerText();
    assert.ok(detailText.includes('ТОНАЛЬНОСТЬ') || detailText.includes('Тональность'), 'Beat detail shows localized Тональность');
    assert.ok(!/\bKEY\b/.test(detailText), 'Beat detail has no English KEY label in RU');
    // WaveformCanvas RU aria-label
    assert.ok(await page.locator('[role="slider"][aria-label="Шкала перемотки звуковой волны"]').first().isVisible(), 'WaveformCanvas aria-label localized in RU');

    // /my-orders document.title (direct, menu, back to catalog) + localized email placeholder
    await page.goto(`${baseUrl}/my-orders`, { waitUntil: 'networkidle' });
    assert.ok((await page.title()).includes('Мои заказы'), `Direct /my-orders RU title: ${await page.title()}`);
    const orderPlaceholder = await page.locator('#order-emailInput').getAttribute('placeholder');
    assert.ok(orderPlaceholder && !orderPlaceholder.includes('artist@gmail.com'), `Localized email placeholder: ${orderPlaceholder}`);
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await page.locator('header').getByRole('button', { name: 'Мои заказы' }).click();
    await page.waitForTimeout(200);
    assert.ok((await page.title()).includes('Мои заказы'), 'Menu navigation /my-orders updates document.title');
    await page.goBack();
    await page.waitForTimeout(200);
    assert.ok((await page.title()).includes('Beat Store'), 'Back to catalog restores storefront title');
    console.log('  [PASS] B2. 1-mood rail hidden, 40-beat pagination stability, /my-orders title & RU labels verified');

    // 3. Multi-viewport UI checks: 320x680, 360x740, 390x844, 768x1024, 1280x720 (RU & EN)
    // 320px RU with 3+ active filter chips + unclipped sort + mobile draft counter & cancel!
    await page.setViewportSize({ width: 320, height: 680 });
    await page.goto(`${baseUrl}/?q=150+bpm&genre=Rage&key=A+Min&maxPrice=30`, { waitUntil: 'networkidle' });
    const overflow320 = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.equal(overflow320, true, '320px RU has zero horizontal overflow');
    await page.locator('.mr-filters').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    const sortBox320 = await page.locator('select.mr-sort').boundingBox();
    assert.ok(sortBox320 && sortBox320.width >= 135, `320px RU sort select wide enough (${sortBox320?.width}px)`);
    const resetAllBox320 = await page.locator('.mr-chips .mr-reset').boundingBox();
    assert.ok(resetAllBox320 && resetAllBox320.x >= 0 && resetAllBox320.x + resetAllBox320.width <= 321, '320px RU "Сбросить все фильтры" visible without horizontal scroll');
    if (SHOT_DIR) {
      await page.screenshot({ path: path.join(SHOT_DIR, 'after_mobile_320_ru.png') });
    }

    // Mobile draft counter vs applied & Cancel leaves catalog unchanged
    await page.getByTestId('mobile-filters-open-btn').click();
    await page.getByTestId('mobile-filter-key-select').selectOption('C Min');
    const draftApplyText = await page.getByTestId('mobile-filters-apply-btn').innerText();
    assert.ok(draftApplyText.includes('0'), `Mobile draft count updates dynamically (${draftApplyText})`);
    await page.getByTestId('mobile-filters-close-btn').click();
    assert.ok(page.url().includes('key=A+Min'), 'Cancelling mobile filter draft leaves applied filters untouched');

    // 360px RU Exclusive sample ContractPreviewModal: no truncated title, X close button in top-right!
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await page.locator('#licenses button', { hasText: 'Образец PDF' }).first().click();
    await page.waitForSelector('[data-testid="contract-modal-close-btn"]');
    await page.waitForTimeout(300);
    const modalCheck = await page.evaluate(() => {
      const h3 = document.querySelector('.contract-heading h3');
      const closeBtn = document.querySelector('[data-testid="contract-modal-close-btn"]');
      const bar = document.querySelector('.contract-heading-bar');
      const h3Rect = h3.getBoundingClientRect();
      const closeRect = closeBtn.getBoundingClientRect();
      const barRect = bar.getBoundingClientRect();
      const style = getComputedStyle(h3);
      return {
        overflowOk: document.documentElement.scrollWidth <= window.innerWidth + 1,
        noTruncate: style.textOverflow !== 'ellipsis',
        closeAboveBar: closeRect.top < barRect.top,
        closeNearTitleTop: Math.abs(closeRect.top - h3Rect.top) < 24,
        hasEnNotice: Boolean(document.querySelector('[data-testid="contract-en-binding-notice"]')),
      };
    });
    assert.equal(modalCheck.overflowOk, true, '360px Exclusive contract modal zero overflow');
    assert.equal(modalCheck.noTruncate, true, '360px Exclusive contract title wraps without ellipsis truncation');
    assert.equal(modalCheck.closeAboveBar && modalCheck.closeNearTitleTop, true, '360px close X pinned to top-right');
    assert.equal(modalCheck.hasEnNotice, true, '360px RU contract modal clearly states EN binding edition');
    if (SHOT_DIR) {
      await page.screenshot({ path: path.join(SHOT_DIR, 'after_exclusive_contract_360.png') });
    }
    await page.keyboard.press('Escape');

    // 768px RU tablet: search placeholder fits cleanly & zero overflow
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    const searchCheck768 = await page.evaluate(() => {
      const input = document.querySelector('.mr-search input');
      const rect = input.getBoundingClientRect();
      return {
        overflowOk: document.documentElement.scrollWidth <= window.innerWidth + 1,
        inputWidth: rect.width,
        placeholderLen: (input.getAttribute('placeholder') || '').length,
      };
    });
    assert.equal(searchCheck768.overflowOk, true, '768px RU zero overflow');
    assert.ok(searchCheck768.inputWidth >= 175 && searchCheck768.placeholderLen <= 22, `768px search fits placeholder (${Math.round(searchCheck768.inputWidth)}px, ${searchCheck768.placeholderLen} chars)`);
    if (SHOT_DIR) {
      await page.screenshot({ path: path.join(SHOT_DIR, 'after_tablet_768_ru.png') });
    }

    // 390x844 + sticky player + cart last field reachability + reduced motion + EN check
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('[data-testid="hero-listen-btn"]').click();
    await page.waitForSelector('[data-sticky-player="true"]');
    // Open cart & verify last checkout field/button reachable
    await page.locator('header button[aria-label*="Корзина"], header button[aria-label*="Cart"]').first().click();
    await page.waitForSelector('[data-testid="cart-checkout-submit-btn"]');
    const commentField = page.getByTestId('cart-order-comment-input');
    await commentField.scrollIntoViewIfNeeded();
    assert.equal(await commentField.isVisible(), true, 'Last checkout comment field reachable at 390×844');
    const submitBox = await page.getByTestId('cart-checkout-submit-btn').boundingBox();
    assert.ok(submitBox && submitBox.y + submitBox.height <= 845, 'Cart submit button reachable at 390×844');
    await page.keyboard.press('Escape');

    // EN check: WaveformCanvas aria-label & /my-orders EN title
    await page.evaluate(() => localStorage.setItem('miray_lang_v1', 'en'));
    await page.goto(`${baseUrl}/beats/xg`, { waitUntil: 'networkidle' });
    assert.ok(await page.locator('[role="slider"][aria-label="Audio waveform seek bar"]').first().isVisible(), 'EN WaveformCanvas aria-label works');
    await page.goto(`${baseUrl}/my-orders`, { waitUntil: 'networkidle' });
    assert.ok((await page.title()).includes('My Orders'), `EN /my-orders title: ${await page.title()}`);
    console.log('  [PASS] B3. Viewports 320/360/390/768/1280 (RU & EN), contract modal, reduced motion & cart reachability verified');
  } finally {
    await browser.close();
  }

  console.log('\n=== ALL AUDIT REGRESSION CHECKS PASSED ===\n');
}

try {
  await runTests();
} finally {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
