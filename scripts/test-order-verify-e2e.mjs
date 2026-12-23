/**
 * MIRAY STORE — Repeatable End-to-End Integration & Visual Verification Suite
 *
 * Runs 100% isolated in a temporary DATA_ROOT directory with synthetic catalog,
 * test MP3/WAV/ZIP masters, local email inbox, and mocked Telegram transport.
 * NEVER touches production Supabase/store.json, real Telegram bot, or real email.
 *
 * Run via: npm run test:order-e2e
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright-core';
import { blockExternalRequests } from './test-local-store.mjs';

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'miray-verify-e2e-'));
process.env.DATA_ROOT = TEST_ROOT;
process.env.DISABLE_SUPABASE = '1';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.TELEGRAM_ORDERS_BOT_TOKEN = '999999:TEST_BOT_TOKEN_DO_NOT_USE';
process.env.TELEGRAM_OWNER_ID = '777001122';
process.env.TELEGRAM_OWNER_CHAT_ID = '777001122';
process.env.TELEGRAM_WEBHOOK_SECRET = 'miray_verify_secret_987654';
process.env.ORDER_TOKEN_SECRET = 'miray_order_token_secret_verify_987';
process.env.APP_BASE_URL = 'http://127.0.0.1:0';
process.env.NODE_ENV = 'test';
process.env.MIRAY_SKIP_AUTOLISTEN = '1';

const ARTIFACT_DIR = process.env.VERIFY_SCREENSHOT_DIR || path.join(TEST_ROOT, 'screenshots');
fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

// Helpers to build valid minimal binary test assets
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createStoredZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const crc = crc32(dataBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, dataBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + dataBuf.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function listZipEntries(zipBuf) {
  assert.equal(zipBuf.readUInt32LE(0), 0x04034b50, 'Valid ZIP magic header');
  const names = [];
  let pos = 0;
  while (pos + 30 <= zipBuf.length && zipBuf.readUInt32LE(pos) === 0x04034b50) {
    const compSize = zipBuf.readUInt32LE(pos + 18);
    const nameLen = zipBuf.readUInt16LE(pos + 26);
    const extraLen = zipBuf.readUInt16LE(pos + 28);
    names.push(zipBuf.subarray(pos + 30, pos + 30 + nameLen).toString('utf8'));
    pos += 30 + nameLen + extraLen + compSize;
  }
  return names;
}

function createMinimalWav(marker) {
  const sampleRate = 8000;
  const numSamples = 800;
  const dataSize = numSamples * 2;
  const markerBuf = Buffer.from(marker, 'utf8');
  const buf = Buffer.alloc(44 + dataSize + markerBuf.length);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize + markerBuf.length, 4);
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
  buf.writeUInt32LE(dataSize, 40);
  markerBuf.copy(buf, 44 + dataSize);
  return buf;
}

function createMinimalMp3(marker) {
  // Valid ID3v2 header + silent MPEG frame + unique clean-master marker
  const tag = Buffer.from(`ID3\x03\x00\x00\x00\x00\x00\x00${marker}`, 'utf8');
  const frame = Buffer.alloc(417, 0);
  frame[0] = 0xff;
  frame[1] = 0xfb;
  frame[2] = 0x90;
  frame[3] = 0x00;
  return Buffer.concat([tag, frame]);
}

function createMinimalPngWithText(label) {
  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }
  const w = 32;
  const h = 32;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    row[0] = 0;
    for (let x = 0; x < w; x++) {
      row[1 + x * 3] = (x * 7 + y) & 0xff;
      row[1 + x * 3 + 1] = 200;
      row[1 + x * 3 + 2] = (y * 5 + label.length) & 0xff;
    }
    rows.push(row);
  }
  const idat = zlib.deflateSync(Buffer.concat(rows));
  const textChunk = chunk('tEXt', Buffer.from(`Comment\0SecretEXIF_${label}`, 'latin1'));
  return Buffer.concat([sig, chunk('IHDR', ihdr), textChunk, chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function extractPdfReadableText(pdfBuf) {
  const s = pdfBuf.toString('latin1');
  const objs = new Map();
  for (const m of s.matchAll(/(\d+)\s+0\s+obj([\s\S]*?)endobj/g)) {
    objs.set(m[1], m[2]);
  }
  const extractStreamBytes = (body) => {
    const startMatch = /stream\r?\n/.exec(body);
    if (!startMatch) return null;
    const startIdx = startMatch.index + startMatch[0].length;
    const lenMatch = /\/Length\s+(\d+)/.exec(body.slice(0, startMatch.index));
    if (lenMatch) {
      const len = Number(lenMatch[1]);
      if (len >= 0 && startIdx + len <= body.length) {
        return Buffer.from(body.slice(startIdx, startIdx + len), 'latin1');
      }
    }
    const endIdx = body.lastIndexOf('\nendstream');
    if (endIdx < startIdx) return null;
    return Buffer.from(body.slice(startIdx, endIdx), 'latin1');
  };
  const fontCmaps = new Map();
  for (const [id, body] of objs) {
    const tu = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(body);
    if (!tu) continue;
    const tuBody = objs.get(tu[1]) || '';
    const rawStream = extractStreamBytes(tuBody);
    if (!rawStream) continue;
    let txt;
    try {
      txt = zlib.inflateSync(rawStream).toString('latin1');
    } catch {
      txt = rawStream.toString('latin1');
    }
    const map = new Map();
    for (const blk of txt.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      const inner = blk[1];
      for (const r of inner.matchAll(/<([0-9a-fA-F]{4})>\s*<([0-9a-fA-F]{4})>\s*\[([^\]]+)\]/g)) {
        let g = parseInt(r[1], 16);
        for (const u of r[3].matchAll(/<([0-9a-fA-F]{4})>/g)) {
          map.set((g++).toString(16).padStart(4, '0'), String.fromCharCode(parseInt(u[1], 16)));
        }
      }
    }
    for (const blk of txt.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const r of blk[1].matchAll(/<([0-9a-fA-F]{4})>\s*<([0-9a-fA-F]{4})>/g)) {
        map.set(r[1].toLowerCase(), String.fromCharCode(parseInt(r[2], 16)));
      }
    }
    fontCmaps.set(id, map);
  }
  const fontRefByName = new Map();
  for (const [, body] of objs) {
    const fm = /\/Font\s*<<([\s\S]*?)>>/.exec(body);
    if (fm) {
      for (const r of fm[1].matchAll(/\/(F\d+)\s+(\d+)\s+0\s+R/g)) {
        fontRefByName.set(r[1], r[2]);
      }
    }
  }
  let decoded = '';
  for (const [, body] of objs) {
    if (!body.includes('stream') || body.includes('/Subtype /Image') || body.includes('/Length1')) continue;
    const rawStream = extractStreamBytes(body);
    if (!rawStream) continue;
    let txt;
    try {
      txt = zlib.inflateSync(rawStream).toString('latin1');
    } catch {
      txt = rawStream.toString('latin1');
    }
    if (!txt.includes('BT')) continue;
    let curMap = null;
    for (const tok of txt.matchAll(/\/(F\d+)\s+[\d.]+\s+Tf|<([0-9a-fA-F]{4,})>|\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)) {
      if (tok[1]) {
        curMap = fontCmaps.get(fontRefByName.get(tok[1])) || null;
      } else if (tok[2] && curMap) {
        const h = tok[2].toLowerCase();
        for (let i = 0; i < h.length; i += 4) decoded += curMap.get(h.slice(i, i + 4)) || '';
      } else if (tok[3]) {
        decoded += tok[3].replace(/\\([()\\])/g, '$1');
      }
    }
    decoded += '\n';
  }
  return decoded;
}

// Import server modules AFTER setting isolated DATA_ROOT
const {
  createDefaultStore,
  ensureDirectories,
  mutateStore,
  readPrivateObject,
  readStore,
  savePrivateObject,
  writeStore,
  AUDIO_DIR,
  COVERS_DIR,
} = await import('../server/storage.js');
const { applyExchangePaymentsMigration } = await import('../server/migrations/exchangePaymentsMigration.js');
const {
  assignOrderPaymentLink,
  confirmOrderPaymentByOwner,
  createExchangeOrder,
  dispatchDeliveryEmail,
  processDeliveryJob,
  revokePaymentLink,
  setOrderEngineAdapters,
  submitBuyerPaymentProof,
  transitionOrderByOwner,
} = await import('../server/orderEngine.js');
const {
  handleTelegramWebhookUpdate,
  notifyOwnerTelegram,
  setTelegramTransport,
} = await import('../server/telegramBot.js');
const {
  acceptPriceOfferToOrder,
  createPersonalDiscount,
  createPriceOffer,
  requestGuestHistoryCode,
  respondToPriceOffer,
  setGrowthAdapters,
  verifyGuestHistoryCode,
} = await import('../server/growthEngine.js');
const { validateAndSanitizeReceiptImage, validatePaymentMethodUrl } = await import('../server/exchange.js');
const { app } = await import('../server/index.js');

// Local email & Telegram capture sinks (ZERO external traffic)
const emailInbox = [];
const tgOutboxLog = [];
let emailBehavior = 'ok'; // 'ok' | 'fail' | 'uncertain'

const testEmailAdapter = async (_store, payload) => {
  if (emailBehavior === 'fail') {
    throw new Error('Simulated local SMTP timeout');
  }
  if (emailBehavior === 'uncertain') {
    return { sent: false, uncertain: true, error: 'Simulated ambiguous relay response' };
  }
  const msg = {
    id: `local-mail-${emailInbox.length + 1}`,
    at: new Date().toISOString(),
    ...payload,
  };
  emailInbox.push(msg);
  return { deliveryMode: 'email', accepted: true, messageId: msg.id };
};

let tgMsgSeq = 500;
const testTgTransport = async (method, body) => {
  tgMsgSeq += 1;
  tgOutboxLog.push({ method, body, at: new Date().toISOString() });
  if (method === 'sendMessage') {
    return { message_id: tgMsgSeq, chat: { id: body.chat_id }, text: body.text };
  }
  return true;
};

setTelegramTransport(testTgTransport);
setOrderEngineAdapters({
  emailSender: testEmailAdapter,
  telegramNotifier: async (eventType, order, extra) => notifyOwnerTelegram(eventType, order, extra),
});
setGrowthAdapters({
  emailSender: testEmailAdapter,
  telegramNotifier: async (eventType, order, extra) => notifyOwnerTelegram(eventType, order, extra),
});

const chronology = [];
const logChrono = (stage, detail) => {
  chronology.push({ at: new Date().toISOString(), stage, detail });
};

let server;
let baseUrl = '';
let passed = 0;
const results = [];

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    results.push({ name, ok: true });
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err?.message || String(err) });
    console.error(`  [FAIL] ${name}:`, err);
    throw err;
  }
}

try {
  ensureDirectories();

  // Start local isolated server on ephemeral port
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  baseUrl = `http://127.0.0.1:${port}`;
  process.env.APP_BASE_URL = baseUrl;

  console.log(`\n=== MIRAY STORE Isolated E2E & Visual Verification (${baseUrl}, DATA_ROOT=${TEST_ROOT}) ===\n`);

  // Prepare synthetic beats + real binary audio/master/ZIP files
  const coverSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#101015"/><circle cx="200" cy="200" r="110" fill="#B9FF38" opacity="0.22"/></svg>`;
  fs.writeFileSync(path.join(COVERS_DIR, 'test-cover.svg'), coverSvg, 'utf8');
  fs.writeFileSync(path.join(AUDIO_DIR, 'preview-tagged.mp3'), createMinimalMp3('PUBLIC_TAGGED_PREVIEW_ONLY'));

  const beatDefs = [
    { id: 'beat-xort', slug: 'xort', title: 'XORT', bpm: 152, musicalKey: 'F Min', genre: 'Rage', mood: 'Dark', tags: ['Che', 'Rage', 'Underground'] },
    { id: 'beat-sort', slug: 'sort', title: 'SORT', bpm: 159, musicalKey: 'C Min', genre: 'Rage', mood: 'Dark', tags: ['Che', 'Rage', 'Underground'] },
    { id: 'beat-couch', slug: 'couch', title: 'COUCH', bpm: 159, musicalKey: 'C Min', genre: 'Rage', mood: 'Dark', tags: ['Che', 'Rage', 'Underground'] },
    { id: 'beat-xg', slug: 'xg', title: 'XG', bpm: 159, musicalKey: 'C Min', genre: 'Rage', mood: 'Dark', tags: ['Che', 'Rage', 'Underground'] },
    { id: 'beat-looks', slug: 'looks', title: 'LOOKS', bpm: 159, musicalKey: 'G Min', genre: 'Dark Trap', mood: 'Dark', tags: ['Dark Trap'] },
    { id: 'beat-sniper', slug: 'sniper', title: 'SNIPER', bpm: 159, musicalKey: 'A Min', genre: 'Rage', mood: 'Dark', tags: ['Che', 'Rage'] },
    { id: 'beat-moving', slug: 'moving', title: 'MOVING', bpm: 159, musicalKey: 'D Min', genre: 'Rage', mood: 'Dark', tags: ['Che', 'Rage'] },
    { id: 'beat-drops', slug: 'drops', title: 'DROPS', bpm: 159, musicalKey: 'E Min', genre: 'Rage', mood: 'Dark', tags: ['Che', 'Rage'] },
    { id: 'beat-eva', slug: 'eva', title: 'EVA', bpm: 159, musicalKey: 'B Min', genre: 'Rage', mood: 'Dark', tags: ['Che', 'Rage'] },
    { id: 'beat-zan', slug: 'zan', title: 'ZAN', bpm: 159, musicalKey: 'F# Min', genre: 'Dark Trap', mood: 'Dark', tags: ['Dark Trap'] },
    { id: 'beat-excl', slug: 'exclusive-gem', title: 'EXCLUSIVE GEM', bpm: 148, musicalKey: 'C# Min', genre: 'Rage', mood: 'Dark', tags: ['Che', 'Rage'] },
  ];

  // Persist distinct private masters for each beat
  const privateMap = {};
  for (const b of beatDefs) {
    const mp3Key = `masters/${b.id}_clean.mp3`;
    const wavKey = `masters/${b.id}_master.wav`;
    const stemsKey = `masters/${b.id}_stems.zip`;
    await savePrivateObject(mp3Key, createMinimalMp3(`CLEAN_MP3_${b.title}_V1`), 'audio/mpeg');
    await savePrivateObject(wavKey, createMinimalWav(`CLEAN_WAV_${b.title}_V1`), 'audio/wav');
    await savePrivateObject(
      stemsKey,
      createStoredZip([
        { name: `${b.title}_808.wav`, content: createMinimalWav(`STEM_808_${b.title}`) },
        { name: `${b.title}_SYNTH.wav`, content: createMinimalWav(`STEM_SYNTH_${b.title}`) },
      ]),
      'application/zip'
    );
    const midiKey = await savePrivateObject(
      `masters/${b.slug}-midi.mid`,
      Buffer.from('MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0'),
      'audio/midi'
    );
    privateMap[b.id] = { mp3: mp3Key, wav: wavKey, stems: stemsKey, midi: midiKey };
  }

  // 1. Legacy DB migration test (verifies catalog license normalization WITHOUT touching old issued orders!)
  await test('1. Legacy DB license copy migration preserves already-issued orders & normalizes catalog', async () => {
    const seeded = createDefaultStore();
    // Inject legacy strings just like production Supabase DB had
    seeded.licenses[0].features[3] = 'Instant Lease Contract PDF';
    seeded.licenses[0].featuresRu[3] = 'Мгновенный договор аренды в PDF';
    seeded.settings.paymentInstructions =
      'Message me on Telegram... Files & signed PDF license are delivered right after payment.';
    seeded.settings.adminPassword = 'verify_admin_password_123';
    // Inject a legacy already-issued paid order that MUST remain untouched
    seeded.orders = [
      {
        id: 'legacy-paid-001',
        orderCode: 'MR-1001',
        artistName: 'Prior Buyer',
        email: 'prior.buyer@example.test',
        status: 'delivered',
        paymentState: 'paid',
        deliveryState: 'delivered',
        items: [
          {
            lineId: 'line-1',
            beatId: 'beat-excl',
            beatTitle: 'EXCLUSIVE GEM',
            licenseKey: 'mp3',
            licenseName: 'MP3 Lease',
            price: 29.99,
            priceCents: 2999,
            termsSnapshot: {
              name: 'MP3 Lease',
              features: ['Instant Lease Contract PDF'], // legacy snapshot MUST NOT be altered!
            },
          },
        ],
        subtotal: 29.99,
        discount: 0,
        total: 29.99,
        createdAt: '2026-10-01T10:00:00.000Z',
      },
    ];
    seeded.beats = beatDefs.map((b, i) => ({
      ...b,
      producer: 'MIRAY STORE',
      description: `Synthetic test beat ${b.title}`,
      duration: 120,
      audioUrl: '/uploads/audio/preview-tagged.mp3',
      demoAudioUrl: '/uploads/audio/preview-tagged.mp3',
      coverUrl: '/uploads/covers/test-cover.svg',
      waveform: Array.from({ length: 60 }, (_, k) => Number((0.25 + ((k + i) % 7) * 0.1).toFixed(2))),
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: 500 },
      featured: i < 4,
      freeDownload: false,
      status: 'active',
      plays: 0,
      likesCount: 0,
      cartAddsCount: 0,
      privateMasters: { ...privateMap[b.id] },
      assetVersion: 'v1',
      createdAt: new Date(Date.now() - i * 3600_000).toISOString(),
    }));

    const migrated = applyExchangePaymentsMigration(seeded);
    writeStore(migrated);

    const s = readStore();
    assert.ok(!s.licenses[0].features.some((f) => /Instant Lease Contract PDF/i.test(f)), 'EN legacy instant copy removed');
    assert.ok(!s.licenses[0].featuresRu.some((f) => /Мгновенный договор/i.test(f)), 'RU legacy instant copy removed');
    assert.ok(!/right after payment/i.test(s.settings.paymentInstructions), 'Legacy paymentInstructions normalized');
    assert.equal(
      s.orders[0].items[0].termsSnapshot.features[0],
      'Instant Lease Contract PDF',
      'Already-issued legacy order snapshot preserved verbatim'
    );
  });

  // Authenticate as admin on local test server
  const adminLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'verify_admin_password_123' }),
  });
  assert.equal(adminLoginRes.status, 200);
  const { token: adminToken } = await adminLoginRes.json();
  const adminHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  // 2. Payment Modes, Validation, Manual Link Request, Support-Only Mode, Revoke & Net/Gross Accounting
  await test('2. Payment modes (manual_request, support-only block, Stripe/PayPal URL validation, fixed/manual/unknown)', async () => {
    // URL validation checks
    assert.equal(validatePaymentMethodUrl('stripe', 'http://buy.stripe.com/abc12345').ok, false, 'HTTP blocked');
    assert.equal(validatePaymentMethodUrl('stripe', 'https://buy.stripe.com/abc12345?amount=1').ok, false, 'amount query param blocked');
    assert.equal(validatePaymentMethodUrl('paypal', 'https://paypal.me/someone/29.99').ok, false, 'paypal.me F&F blocked');
    assert.equal(validatePaymentMethodUrl('paypal', 'https://www.paypal.com/ncp/payment/TESTVALID123').ok, true, 'PayPal NCP valid');
    assert.equal(validatePaymentMethodUrl('stripe', 'https://buy.stripe.com/test_validlink123').ok, true, 'Stripe link valid');

    // A) Methods empty + allowManualLinkRequest=false -> rejects order creation (no empty order!)
    await mutateStore((st) => {
      st.exchangeSettings.allowManualLinkRequest = false;
      return st;
    });
    const blockedRes = await fetch(`${baseUrl}/api/exchange/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        artistName: 'NoPay Guest',
        email: 'nopay@example.test',
        items: [{ beatId: 'beat-xort', licenseKey: 'mp3' }],
        paymentMethod: 'manual_request',
      }),
    });
    assert.equal(blockedRes.status, 400, 'Disabled methods + disabled manual request blocks empty order');

    // B) Full Manual Request exchange: client request -> owner TG alert -> owner attaches link -> visible to buyer
    await mutateStore((st) => {
      st.exchangeSettings.allowManualLinkRequest = true;
      return st;
    });
    const tgBefore = tgOutboxLog.length;
    const manualRes = await fetch(`${baseUrl}/api/exchange/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        artistName: 'Manual Link Artist',
        email: 'manual.buyer@example.test',
        items: [{ beatId: 'beat-xort', licenseKey: 'mp3' }],
        paymentMethod: 'manual_request',
      }),
    });
    if (manualRes.status !== 201) {
      throw new Error(`manualRes status ${manualRes.status}: ${await manualRes.text()}`);
    }
    const manualJson = await manualRes.json();
    assert.equal(manualJson.order.paymentState, 'awaiting_link');
    assert.ok(tgOutboxLog.length > tgBefore, 'Owner Telegram bot notified on manual link request');

    // Owner assigns a validated Stripe link to this exact order
    const assignRes = await assignOrderPaymentLink({
      orderId: manualJson.order.id,
      rawUrl: 'https://buy.stripe.com/test_manual_assigned_01',
      recipientName: 'MIRAY EXCHANGER TEST',
      amountMode: 'fixed',
      actor: 'owner_test',
      channel: 'owner_telegram',
      siteUrl: baseUrl,
    });
    assert.equal(assignRes.ok, true);
    assert.equal(assignRes.order.paymentState, 'awaiting_payment');
    assert.equal(assignRes.order.paymentMethod, 'stripe');

    // Buyer refreshes protected status page -> link is now available!
    const statusRes = await fetch(`${baseUrl}/api/exchange/orders/${manualJson.order.orderCode}`, {
      headers: { 'x-order-access': manualJson.guestAccessToken },
    });
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.order.paymentLink.url, 'https://buy.stripe.com/test_manual_assigned_01');

    // Configure Stripe (manual amount) & PayPal (fixed $29.99) via Admin API and verify persistence
    const saveCfgRes = await fetch(`${baseUrl}/api/admin/exchange/settings`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        currency: 'USD',
        exchangerBotUrl: 'https://t.me/ExchangerBotAli',
        supportContact: '@miraystore',
        allowManualLinkRequest: true,
        methods: {
          stripe: {
            enabled: true,
            url: 'https://buy.stripe.com/test_stripe_manual_open',
            amountMode: 'manual',
            currency: 'USD',
            recipientName: 'EXCHANGER TEST STRIPE',
            requireReceipt: true,
          },
          paypal: {
            enabled: true,
            url: 'https://www.paypal.com/ncp/payment/TESTPAYPALFIXED2999',
            amountMode: 'fixed',
            fixedAmountCents: 2999,
            currency: 'USD',
            recipientName: 'EXCHANGER TEST PAYPAL',
            paypalEmail: 'exchanger-test@example.test',
            requireReceipt: true,
          },
        },
      }),
    });
    assert.equal(saveCfgRes.status, 200);

    // Fixed match ($29.99 PayPal -> awaiting_payment with direct link) vs Fixed mismatch ($49.99 PayPal -> awaiting_link)
    const ppMatch = await createExchangeOrder({
      artistName: 'PP Match',
      email: 'pp.match@example.test',
      items: [{ beatId: 'beat-xort', licenseKey: 'mp3' }],
      paymentMethod: 'paypal',
      siteUrl: baseUrl,
    });
    assert.equal(ppMatch.ok, true);
    assert.equal(ppMatch.order.paymentState, 'awaiting_payment');
    assert.equal(ppMatch.order.paymentLinkSnapshot.url, 'https://www.paypal.com/ncp/payment/TESTPAYPALFIXED2999');

    const ppMismatch = await createExchangeOrder({
      artistName: 'PP Mismatch',
      email: 'pp.mismatch@example.test',
      items: [{ beatId: 'beat-xort', licenseKey: 'wav' }],
      paymentMethod: 'paypal',
      siteUrl: baseUrl,
    });
    assert.equal(ppMismatch.ok, true);
    assert.equal(ppMismatch.order.paymentState, 'awaiting_link', 'Fixed price mismatch switches to link request');
    assert.equal(ppMismatch.order.paymentLinkSnapshot.url, '');

    // Revoke PayPal link on unpaid orders without touching paid history
    const rev = await revokePaymentLink({ methodId: 'paypal', reason: 'Test rotation' });
    assert.equal(rev.ok, true);
    assert.ok(rev.affected >= 1);
  });

  // 3. ONE COMPLETE TRACEABLE MULTI-TIER GUEST ORDER (Section 5 Table!)
  let tracedOrderCode = '';
  let tracedOrderId = '';
  let tracedGuestToken = '';
  await test('3. Traceable multi-tier guest order: checkout -> receipt -> hold -> TG 2-step confirm -> files/ZIP/PDF -> email -> /my-orders', async () => {
    // Stage 1: Guest creates 1 order with TWO different tiers: XORT WAV ($49.99) + COUCH Trackout Stems ($99.99) = $149.98
    const createRes = await fetch(`${baseUrl}/api/exchange/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        artistName: 'Traced Artist Кирилл',
        email: 'delivery.artist@example.test',
        socialHandle: '@traced_artist',
        contactChannel: 'telegram',
        items: [
          { beatId: 'beat-xort', licenseKey: 'wav' },
          { beatId: 'beat-couch', licenseKey: 'stems' },
        ],
        paymentMethod: 'stripe',
        idempotencyKey: 'trace-order-idem-1',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    tracedOrderCode = created.order.orderCode;
    tracedOrderId = created.order.id;
    tracedGuestToken = created.guestAccessToken;
    assert.equal(created.order.totalCents, 14998, 'Exact total $149.98');
    assert.equal(created.order.items.length, 2);
    assert.equal(created.order.paymentState, 'awaiting_payment');
    logChrono('1_guest_checkout', `${tracedOrderCode}: XORT WAV ($49.99) + COUCH Stems ($99.99) = $149.98 USD (awaiting_payment)`);

    // Verify status page locked without token, accessible with token (even after closing tab)
    const noTok = await fetch(`${baseUrl}/api/exchange/orders/${tracedOrderCode}`);
    assert.equal(noTok.status, 401, 'Order status closed without access token');
    const withTok = await fetch(`${baseUrl}/api/exchange/orders/${tracedOrderCode}`, {
      headers: { 'x-order-access': tracedGuestToken },
    });
    assert.equal(withTok.status, 200);
    assert.equal((await withTok.json()).order.filesReady, false);

    // Stage 2: Guest returns from payment and uploads PNG receipt (with different payerEmail + EXIF tEXt chunk)
    const rawPng = createMinimalPngWithText('TRACE_ORDER_001');
    const sanitized = validateAndSanitizeReceiptImage(rawPng, 'receipt.png');
    assert.equal(sanitized.ok, true);
    assert.ok(!sanitized.buffer.toString('latin1').includes('SecretEXIF_TRACE_ORDER_001'), 'EXIF/tEXt metadata stripped');

    const proofRes = await submitBuyerPaymentProof({
      orderId: tracedOrderId,
      payerEmail: 'different.payer@example.test', // MUST NOT overwrite delivery email!
      paidAt: '2026-12-20 14:15',
      timezone: 'UTC+3',
      claimedTxId: 'pi_3TraceUnique9988',
      payerName: 'John Payer',
      comment: 'Paid via Apple Pay on Stripe',
      sanitizedReceipts: [sanitized],
    });
    assert.equal(proofRes.ok, true);
    assert.equal(proofRes.order.paymentState, 'under_review');
    assert.equal(proofRes.order.email, 'delivery.artist@example.test', 'Delivery email unchanged by payerEmail');
    logChrono('2_receipt_uploaded', `${tracedOrderCode}: receipt sanitized & stored privately -> under_review; delivery still locked`);

    // Verify ALL downloads AND personalized PDF endpoint are STRICTLY LOCKED (403) before owner confirmation!
    const prePdfRes = await fetch(
      `${baseUrl}/api/orders/${tracedOrderId}/contract/0.pdf?guestToken=${encodeURIComponent(tracedGuestToken)}`
    );
    assert.ok([401, 403].includes(prePdfRes.status), `Pre-payment contract PDF blocked (got ${prePdfRes.status})`);
    const preStatus = await (
      await fetch(`${baseUrl}/api/exchange/orders/${tracedOrderCode}`, {
        headers: { 'x-order-access': tracedGuestToken },
      })
    ).json();
    assert.equal(preStatus.order.filesReady, false);
    assert.equal(preStatus.order.items[0].downloads, null);
    assert.equal(emailInbox.filter((e) => e.kind === 'delivery').length, 0, 'No delivery email sent before confirmation');

    // Stage 3: Owner puts order on HOLD -> still locked -> resumes -> under_review
    const holdRes = await transitionOrderByOwner({
      orderId: tracedOrderId,
      action: 'hold',
      reason: 'Checking ExchangerBotAli incoming statement',
      actor: '777001122',
      channel: 'owner_telegram',
    });
    assert.equal(holdRes.ok, true);
    assert.equal(holdRes.order.paymentState, 'on_hold');
    logChrono('3_owner_hold', `${tracedOrderCode}: placed on_hold -> downloads remain locked`);

    const resumeRes = await transitionOrderByOwner({
      orderId: tracedOrderId,
      action: 'resume',
      actor: '777001122',
      channel: 'owner_telegram',
    });
    assert.equal(resumeRes.ok, true);
    assert.equal(resumeRes.order.paymentState, 'under_review');

    // Stage 4: Owner confirms via Telegram Bot webhook (two-step: review -> enter ID -> final "Подтвердить и выдать")
    await notifyOwnerTelegram('proof_submitted', resumeRes.order);
    const storeNow = readStore();
    const confirmActionEntry = Object.entries(storeNow.telegramState.actions)
      .reverse()
      .find(
        ([, v]) =>
          v.orderId === tracedOrderId &&
          v.action === 'prompt_confirm' &&
          Number(v.orderVersion) === Number(resumeRes.order.version)
      );
    assert.ok(confirmActionEntry, 'Telegram card has fresh prompt_confirm button matching current version');

    // Step 4a: Owner clicks "Подтвердить оплату" via real webhook handler with secret header
    const wh1 = await fetch(`${baseUrl}/api/telegram/miray-webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-telegram-bot-api-secret-token': process.env.TELEGRAM_WEBHOOK_SECRET,
      },
      body: JSON.stringify({
        update_id: 90001,
        callback_query: {
          id: 'cb-trace-1',
          from: { id: 777001122 },
          message: { message_id: 510, chat: { id: 777001122, type: 'private' } },
          data: confirmActionEntry[0],
        },
      }),
    });
    assert.equal(wh1.status, 200);

    const pendingPromptMsgId = Object.keys(readStore().telegramState.pendingPrompts || {}).find(
      (mid) => readStore().telegramState.pendingPrompts[mid]?.orderId === tracedOrderId
    );
    assert.ok(pendingPromptMsgId, 'Pending confirm prompt registered');

    // Step 4b: Owner enters verified payment ID in private chat (triggers final confirmation summary)
    const wh2 = await fetch(`${baseUrl}/api/telegram/miray-webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-telegram-bot-api-secret-token': process.env.TELEGRAM_WEBHOOK_SECRET,
      },
      body: JSON.stringify({
        update_id: 90002,
        message: {
          message_id: 511,
          from: { id: 777001122 },
          chat: { id: 777001122, type: 'private' },
          reply_to_message: { message_id: Number(pendingPromptMsgId) },
          text: 'EXCH-STRIPE-TRACE-7701',
        },
      }),
    });
    assert.equal(wh2.status, 200);

    // Still NOT paid yet before step 2 final click!
    assert.equal(readStore().orders.find((o) => o.id === tracedOrderId).paymentState, 'under_review');

    const finalActionEntry = Object.entries(readStore().telegramState.actions).find(
      ([, v]) => v.orderId === tracedOrderId && v.action === 'final_confirm_deliver'
    );
    assert.ok(finalActionEntry, 'Step 2 final_confirm_deliver button created');

    // Step 4c: Owner clicks final "Подтвердить и выдать"
    const wh3 = await fetch(`${baseUrl}/api/telegram/miray-webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-telegram-bot-api-secret-token': process.env.TELEGRAM_WEBHOOK_SECRET,
      },
      body: JSON.stringify({
        update_id: 90003,
        callback_query: {
          id: 'cb-trace-2',
          from: { id: 777001122 },
          message: { message_id: 512, chat: { id: 777001122, type: 'private' } },
          data: finalActionEntry[0],
        },
      }),
    });
    assert.equal(wh3.status, 200);

    // Stage 5: Verify atomic state, single job, exact binary files, ZIP entries, and PDF contents!
    const afterStore = readStore();
    const paidOrder = afterStore.orders.find((o) => o.id === tracedOrderId);
    const jobsForOrder = afterStore.deliveryJobs.filter((j) => j.orderId === tracedOrderId);
    assert.equal(paidOrder.paymentState, 'paid');
    assert.equal(paidOrder.deliveryState, 'delivered');
    assert.equal(paidOrder.verification.confirmedBy, 'tg:777001122');
    assert.ok(paidOrder.verification.confirmedAt, 'Verification timestamp recorded');
    assert.equal(jobsForOrder.length, 1, 'EXACTLY ONE durable delivery job created');
    assert.equal(jobsForOrder[0].items.every((i) => i.pdfCount === 1 && i.pdfReady), true, 'EXACTLY ONE PDF per item');
    logChrono('4_owner_confirmed_tg', `${tracedOrderCode}: confirmed by owner 777001122 via Telegram -> 1 delivery job -> delivered`);

    // Download EVERY file via buyer signed URLs and inspect contents
    const buyerAfter = await (
      await fetch(`${baseUrl}/api/exchange/orders/${tracedOrderCode}`, {
        headers: { 'x-order-access': tracedGuestToken },
      })
    ).json();
    assert.equal(buyerAfter.order.filesReady, true);
    const [itemWav, itemStems] = buyerAfter.order.items;

    // XORT WAV: has mp3, wav, pdf — NO stems!
    assert.ok(itemWav.downloads.mp3 && itemWav.downloads.wav && itemWav.downloads.pdf);
    assert.equal(itemWav.downloads.stems, undefined, 'WAV tier must NOT expose stems');

    const xortMp3Buf = Buffer.from(await (await fetch(`${baseUrl}${itemWav.downloads.mp3}`)).arrayBuffer());
    assert.ok(xortMp3Buf.toString('utf8').includes('CLEAN_MP3_XORT_V1'), 'Clean XORT MP3 served');
    assert.ok(!xortMp3Buf.toString('utf8').includes('PUBLIC_TAGGED_PREVIEW'), 'Not public preview');

    const xortWavBuf = Buffer.from(await (await fetch(`${baseUrl}${itemWav.downloads.wav}`)).arrayBuffer());
    assert.equal(xortWavBuf.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.ok(xortWavBuf.toString('utf8').includes('CLEAN_WAV_XORT_V1'), 'Clean XORT WAV served');

    const xortPdfBuf = Buffer.from(await (await fetch(`${baseUrl}${itemWav.downloads.pdf}`)).arrayBuffer());
    assert.equal(xortPdfBuf.subarray(0, 4).toString('ascii'), '%PDF');
    const xortPdfText = extractPdfReadableText(xortPdfBuf);
    assert.ok(xortPdfText.includes('XORT'), 'PDF 1 contains beat title XORT');
    assert.ok(xortPdfText.includes('WAV Lease'), 'PDF 1 contains tier WAV Lease');
    assert.ok(xortPdfText.includes(tracedOrderCode), 'PDF 1 contains order code');
    assert.ok(xortPdfText.includes('Terms: v1'), 'PDF 1 contains terms revision v1');
    assert.ok(xortPdfText.includes('Traced Artist'), 'PDF 1 contains licensee name');

    // COUCH Trackout Stems: has mp3, wav, stems ZIP, pdf
    const couchZipBuf = Buffer.from(await (await fetch(`${baseUrl}${itemStems.downloads.stems}`)).arrayBuffer());
    const zipNames = listZipEntries(couchZipBuf);
    assert.deepEqual(zipNames, ['COUCH_808.wav', 'COUCH_SYNTH.wav'], 'ZIP contains ONLY COUCH stems (no foreign stems)');

    const couchPdfBuf = Buffer.from(await (await fetch(`${baseUrl}${itemStems.downloads.pdf}`)).arrayBuffer());
    const couchPdfText = extractPdfReadableText(couchPdfBuf);
    assert.ok(couchPdfText.includes('COUCH'), 'PDF 2 contains beat title COUCH');
    assert.ok(couchPdfText.includes('Trackout Stems'), 'PDF 2 contains tier Trackout Stems');
    assert.ok(couchPdfText.includes(tracedOrderCode), 'PDF 2 contains order code');
    logChrono('5_files_and_pdfs_verified', `${tracedOrderCode}: MP3, WAV, COUCH ZIP (${zipNames.join(', ')}), and 2 personalized PDFs verified`);

    // Stage 6: Delivery email sent to ORIGINAL delivery email (never payerEmail) + /my-orders 1-time code + expiry + isolation
    const delivEmails = emailInbox.filter((e) => e.kind === 'delivery' && e.orderId === tracedOrderId);
    assert.equal(delivEmails.length, 1);
    assert.equal(delivEmails[0].to, 'delivery.artist@example.test', 'Delivered to original order email, NOT payerEmail');

    // Request one-time code for delivery email
    await requestGuestHistoryCode({ email: 'delivery.artist@example.test', siteUrl: baseUrl });
    const codeMail = emailInbox.filter((e) => e.kind === 'guest_history_code').slice(-1)[0];
    assert.ok(codeMail);
    const otp = /\b(\d{6})\b/.exec(codeMail.text)?.[1];
    assert.ok(otp, '6-digit OTP sent to delivery email');

    const v1 = await verifyGuestHistoryCode({ email: 'delivery.artist@example.test', code: otp });
    assert.equal(v1.ok, true);
    // 2nd use of SAME OTP must fail!
    const v2 = await verifyGuestHistoryCode({ email: 'delivery.artist@example.test', code: otp });
    assert.equal(v2.ok, false, 'OTP cannot be reused');

    // Guest history API returns traced order for delivery email
    const ghRes = await fetch(`${baseUrl}/api/exchange/guest-history/orders`, {
      headers: { 'x-guest-history-token': v1.sessionToken },
    });
    assert.equal(ghRes.status, 200);
    const ghJson = await ghRes.json();
    assert.ok(ghJson.orders.some((o) => o.orderCode === tracedOrderCode));

    // Expired OTP must fail!
    await requestGuestHistoryCode({ email: 'delivery.artist@example.test', siteUrl: baseUrl });
    const codeMail2 = emailInbox.filter((e) => e.kind === 'guest_history_code').slice(-1)[0];
    const otp2 = /\b(\d{6})\b/.exec(codeMail2.text)?.[1];
    await mutateStore((st) => {
      const rec = st.guestHistoryCodes[st.guestHistoryCodes.length - 1];
      if (rec) rec.expiresAt = new Date(Date.now() - 60_000).toISOString();
      return st;
    });
    const vExp = await verifyGuestHistoryCode({ email: 'delivery.artist@example.test', code: otp2 });
    assert.equal(vExp.ok, false, 'Expired OTP rejected');

    // Another buyer (including payerEmail!) gets identical external HTTP response, ZERO code email, and ZERO access!
    const payerEmailsBefore = emailInbox.filter((e) => e.to === 'different.payer@example.test').length;
    const otherCodeHttp = await fetch(`${baseUrl}/api/exchange/guest-history/request-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'different.payer@example.test' }),
    });
    assert.equal(otherCodeHttp.status, 200);
    assert.equal((await otherCodeHttp.json()).ok, true, 'Identical external HTTP response');
    assert.equal(
      emailInbox.filter((e) => e.to === 'different.payer@example.test').length,
      payerEmailsBefore,
      'Zero code email sent to payerEmail (strictly scoped to delivery email)'
    );
    const otherRes = await fetch(`${baseUrl}/api/exchange/orders/${tracedOrderCode}`, {
      headers: { 'x-order-access': 'forged_token_from_other_buyer' },
    });
    assert.equal(otherRes.status, 401, 'Other buyer blocked from order status');
    logChrono('6_email_and_recovery_verified', `${tracedOrderCode}: delivery email, OTP single-use/expiry, and buyer isolation verified`);
  });

  // 4. Admin Confirmation across MP3, Unlimited, Exclusive + Email failure & retry without 2nd license
  await test('4. Admin confirmation (MP3, Unlimited, Exclusive) + email failure keeps paid & retry does not create 2nd PDF', async () => {
    // MP3 + Unlimited order confirmed via Admin Panel with simulated email failure first
    const ord = await createExchangeOrder({
      artistName: 'Admin Flow Artist',
      email: 'admin.flow@example.test',
      items: [
        { beatId: 'beat-sort', licenseKey: 'mp3' },
        { beatId: 'beat-xg', licenseKey: 'unlimited' },
      ],
      paymentMethod: 'stripe',
      siteUrl: baseUrl,
    });
    assert.equal(ord.ok, true);
    await submitBuyerPaymentProof({
      orderId: ord.order.id,
      payerEmail: 'admin.flow@example.test',
      sanitizedReceipts: [validateAndSanitizeReceiptImage(createMinimalPngWithText('ADMIN_FLOW_1'), 'r.png')],
    });

    // Simulate email outage during Admin confirm
    emailBehavior = 'fail';
    const confirmApiRes = await fetch(`${baseUrl}/api/admin/exchange/orders/${ord.order.id}/confirm`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        expectedVersion: readStore().orders.find((o) => o.id === ord.order.id).version,
        source: 'stripe',
        verifiedPaymentId: 'EXCH-ADMIN-001',
        grossCents: ord.order.totalCents,
        currency: 'USD',
      }),
    });
    assert.equal(confirmApiRes.status, 200);
    let st = readStore();
    let job = st.deliveryJobs.find((j) => j.orderId === ord.order.id);
    assert.equal(st.orders.find((o) => o.id === ord.order.id).paymentState, 'paid', 'Email failure does NOT cancel paid status');
    assert.equal(job.status, 'ready', 'Files/PDFs remain ready despite email outage');
    assert.equal(job.emailStatus, 'failed');
    const pdfHashBefore = crypto.createHash('sha256').update(await readPrivateObject(job.items[0].pdfArtifactKey)).digest('hex');

    // Restore email & retry delivery -> email succeeds, STILL only 1 PDF (identical artifact!)
    emailBehavior = 'ok';
    const retryRes = await processDeliveryJob(job.id, { siteUrl: baseUrl });
    assert.equal(retryRes.ok, true);
    st = readStore();
    job = st.deliveryJobs.find((j) => j.orderId === ord.order.id);
    assert.equal(job.emailStatus, 'sent');
    assert.equal(job.items[0].pdfCount, 1, 'Retry did NOT issue a second PDF');
    const pdfHashAfter = crypto.createHash('sha256').update(await readPrivateObject(job.items[0].pdfArtifactKey)).digest('hex');
    assert.equal(pdfHashAfter, pdfHashBefore, 'Exact same PDF artifact reused');

    // Exclusive buyout via Admin retires beat to status='sold' & preserves prior legacy buyer
    const exclOrd = await createExchangeOrder({
      artistName: 'Exclusive Winner',
      email: 'excl.winner@example.test',
      items: [{ beatId: 'beat-excl', licenseKey: 'exclusive', price: 500 }],
      type: 'exclusive_offer',
      paymentMethod: 'stripe',
      siteUrl: baseUrl,
    });
    assert.equal(exclOrd.ok, true);

    // Concurrent 2nd Exclusive order on SAME beat is blocked while reserved!
    const exclSecond = await createExchangeOrder({
      artistName: 'Exclusive Latecomer',
      email: 'excl.late@example.test',
      items: [{ beatId: 'beat-excl', licenseKey: 'exclusive', price: 550 }],
      type: 'exclusive_offer',
      paymentMethod: 'stripe',
      siteUrl: baseUrl,
    });
    assert.equal(exclSecond.ok, false);
    assert.equal(exclSecond.status, 409, '2nd Exclusive blocked during active reserve');

    // Confirm 1st Exclusive
    const exclConf = await confirmOrderPaymentByOwner({
      orderId: exclOrd.order.id,
      channel: 'owner_admin',
      actorId: 'admin',
      source: 'stripe',
      verifiedPaymentId: 'EXCH-EXCL-WIN-1',
      grossCents: 50000,
      currency: 'USD',
      siteUrl: baseUrl,
    });
    assert.equal(exclConf.ok, true);
    assert.equal(readStore().beats.find((b) => b.id === 'beat-excl').status, 'sold', 'Exclusive retired beat to sold');
    assert.equal(readStore().orders.find((o) => o.id === 'legacy-paid-001').paymentState, 'paid', 'Prior buyer order preserved');
  });

  // 5. Section 6 Mandatory Error, Security & Concurrency Tests
  await test('5. Errors & concurrency: identical amounts, TX reuse (card=apple_pay), dup receipt, underpay, wrong currency, TG security, simultaneous race, missing file', async () => {
    // Two distinct payments of identical $29.99 amount -> both succeed with distinct TX IDs
    const a1 = await createExchangeOrder({ artistName: 'SameAmt1', email: 's1@example.test', items: [{ beatId: 'beat-sniper', licenseKey: 'mp3' }], paymentMethod: 'stripe', siteUrl: baseUrl });
    const a2 = await createExchangeOrder({ artistName: 'SameAmt2', email: 's2@example.test', items: [{ beatId: 'beat-moving', licenseKey: 'mp3' }], paymentMethod: 'stripe', siteUrl: baseUrl });
    const dupPng = validateAndSanitizeReceiptImage(createMinimalPngWithText('SHARED_RECEIPT_99'), 'dup.png');
    await submitBuyerPaymentProof({ orderId: a1.order.id, sanitizedReceipts: [dupPng] });
    const p2 = await submitBuyerPaymentProof({ orderId: a2.order.id, sanitizedReceipts: [dupPng] });
    assert.equal(p2.order.payerSubmission.receipts[0].duplicateWarning, true, 'Duplicate receipt flagged');
    assert.equal(p2.order.paymentState, 'under_review', 'Receipt never auto-approves');

    // Confirm a1 with source='card' (normalized to 'stripe')
    const c1 = await confirmOrderPaymentByOwner({
      orderId: a1.order.id, channel: 'owner_admin', actorId: 'admin', source: 'card', verifiedPaymentId: 'STRIPE-SHARED-TX-1', grossCents: 2999, currency: 'USD', siteUrl: baseUrl,
    });
    assert.equal(c1.ok, true);

    // Attempt to reuse SAME TX ID on a2 with source='apple_pay' (also normalized to 'stripe') -> BLOCKED!
    const cDup = await confirmOrderPaymentByOwner({
      orderId: a2.order.id, channel: 'owner_admin', actorId: 'admin', source: 'apple_pay', verifiedPaymentId: 'STRIPE-SHARED-TX-1', grossCents: 2999, currency: 'USD', siteUrl: baseUrl,
    });
    assert.equal(cDup.ok, false);
    assert.equal(cDup.code, 'DUPLICATE_PAYMENT_ID', 'Card & Apple Pay share stripe namespace; TX reuse blocked');

    // Confirm a2 with its OWN unique TX ID -> succeeds!
    const c2 = await confirmOrderPaymentByOwner({
      orderId: a2.order.id, channel: 'owner_admin', actorId: 'admin', source: 'apple_pay', verifiedPaymentId: 'STRIPE-UNIQUE-TX-2', grossCents: 2999, currency: 'USD', siteUrl: baseUrl,
    });
    assert.equal(c2.ok, true);

    // Underpayment & wrong currency -> conflict, ZERO delivery!
    const u1 = await createExchangeOrder({ artistName: 'UnderPay', email: 'up@example.test', items: [{ beatId: 'beat-drops', licenseKey: 'mp3' }], paymentMethod: 'stripe', siteUrl: baseUrl });
    const uRes = await confirmOrderPaymentByOwner({
      orderId: u1.order.id, channel: 'owner_admin', actorId: 'admin', source: 'stripe', verifiedPaymentId: 'UNDERPAY-1', grossCents: 1999, currency: 'USD', siteUrl: baseUrl,
    });
    assert.equal(uRes.ok, false);
    assert.equal(uRes.code, 'AMOUNT_MISMATCH');
    assert.equal(readStore().deliveryJobs.filter((j) => j.orderId === u1.order.id).length, 0);

    const w1 = await createExchangeOrder({ artistName: 'WrongCur', email: 'wc@example.test', items: [{ beatId: 'beat-eva', licenseKey: 'mp3' }], paymentMethod: 'stripe', siteUrl: baseUrl });
    const wRes = await confirmOrderPaymentByOwner({
      orderId: w1.order.id, channel: 'owner_admin', actorId: 'admin', source: 'stripe', verifiedPaymentId: 'WRONGCUR-1', grossCents: 2999, currency: 'EUR', siteUrl: baseUrl,
    });
    assert.equal(wRes.ok, false);
    assert.equal(wRes.code, 'AMOUNT_MISMATCH');

    // Telegram webhook security: wrong secret, foreign user, group chat, duplicate update_id
    const badSec = await fetch(`${baseUrl}/api/telegram/miray-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'WRONG' },
      body: JSON.stringify({ update_id: 91001 }),
    });
    assert.ok([401, 403].includes(badSec.status), `Wrong Telegram secret blocked (got ${badSec.status})`);

    const foreign = await handleTelegramWebhookUpdate({
      update_id: 91002,
      message: { message_id: 1, from: { id: 123456 }, chat: { id: 123456, type: 'private' }, text: '/start' },
    });
    assert.equal(foreign.unauthorized, true, 'Foreign Telegram ID rejected');

    const groupChat = await handleTelegramWebhookUpdate({
      update_id: 91003,
      message: { message_id: 2, from: { id: 777001122 }, chat: { id: -10012345, type: 'supergroup' }, text: '/start' },
    });
    assert.equal(groupChat.unauthorized, true, 'Group chat rejected');

    const dupUpdate = await handleTelegramWebhookUpdate({
      update_id: 91003,
      message: { message_id: 2, from: { id: 777001122 }, chat: { id: 777001122, type: 'private' }, text: '/start' },
    });
    assert.equal(dupUpdate.deduplicated, true, 'Duplicate update_id deduplicated');

    // Simultaneous Telegram + Admin confirmation race -> 1 sale, 1 job, 1 license, revenue counted ONCE
    const raceOrd = await createExchangeOrder({ artistName: 'RaceArtist', email: 'race@example.test', items: [{ beatId: 'beat-zan', licenseKey: 'mp3' }], paymentMethod: 'stripe', siteUrl: baseUrl });
    const revBefore = Object.values(readStore().dailyStats || {}).reduce((s, d) => s + Number(d.revenue || 0), 0);
    const [rAdmin, rTg] = await Promise.all([
      confirmOrderPaymentByOwner({ orderId: raceOrd.order.id, channel: 'owner_admin', actorId: 'admin', source: 'stripe', verifiedPaymentId: 'RACE-TX-555', grossCents: 2999, currency: 'USD', siteUrl: baseUrl }),
      confirmOrderPaymentByOwner({ orderId: raceOrd.order.id, channel: 'owner_telegram', actorId: '777001122', source: 'stripe', verifiedPaymentId: 'RACE-TX-555', grossCents: 2999, currency: 'USD', siteUrl: baseUrl }),
    ]);
    assert.ok(rAdmin.ok && rTg.ok);
    assert.ok(rAdmin.deduplicated !== rTg.deduplicated, 'Exactly one won and one deduplicated');
    assert.equal(readStore().deliveryJobs.filter((j) => j.orderId === raceOrd.order.id).length, 1, 'Single delivery job');
    const revAfter = Object.values(readStore().dailyStats || {}).reduce((s, d) => s + Number(d.revenue || 0), 0);
    assert.equal(Number((revAfter - revBefore).toFixed(2)), 29.99, 'Revenue incremented ONCE');

    // Missing master file stops delivery without sending fake "ready" email, then recovers on attach + retry
    const missOrd = await createExchangeOrder({ artistName: 'MissingWav', email: 'miss@example.test', items: [{ beatId: 'beat-looks', licenseKey: 'wav' }], paymentMethod: 'stripe', siteUrl: baseUrl });
    assert.equal(missOrd.ok, true, `missOrd failed: ${JSON.stringify(missOrd)}`);
    // Simulate WAV file missing after checkout & before delivery
    await mutateStore((st) => {
      const b = st.beats.find((x) => x.id === 'beat-looks');
      b.privateMasters.wav = '';
      const ord = st.orders.find((o) => o.id === missOrd.order.id);
      if (ord?.items?.[0]?.fileVersions) ord.items[0].fileVersions.wav = null;
      return st;
    });
    const emailsBeforeMiss = emailInbox.filter((e) => e.kind === 'delivery').length;
    const missConf = await confirmOrderPaymentByOwner({
      orderId: missOrd.order.id, channel: 'owner_admin', actorId: 'admin', source: 'stripe', verifiedPaymentId: 'MISS-WAV-1', grossCents: 4999, currency: 'USD', siteUrl: baseUrl,
    });
    assert.equal(missConf.ok, true);
    assert.equal(readStore().orders.find((o) => o.id === missOrd.order.id).deliveryState, 'failed');
    assert.equal(emailInbox.filter((e) => e.kind === 'delivery').length, emailsBeforeMiss, 'NO ready email sent for missing file');

    // Attach missing WAV & retry
    await mutateStore((st) => {
      st.beats.find((x) => x.id === 'beat-looks').privateMasters.wav = privateMap['beat-looks'].wav;
      return st;
    });
    const missJob = readStore().deliveryJobs.find((j) => j.orderId === missOrd.order.id);
    const recoverRes = await processDeliveryJob(missJob.id, { siteUrl: baseUrl });
    assert.equal(recoverRes.ok, true, `recoverRes failed: ${JSON.stringify(recoverRes)}`);
    assert.equal(readStore().orders.find((o) => o.id === missOrd.order.id).deliveryState, 'delivered');

    // Payout batch accounting: $60 gross vs $42.40 net compatible; payout ref rejected as payment ID
    const payoutCreateRes = await fetch(`${baseUrl}/api/admin/exchange/payouts`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        source: 'stripe',
        payoutRef: 'PAYOUT-BATCH-99',
        netReceivedCents: 4240,
        currency: 'USD',
        orderIds: [a1.order.id, a2.order.id],
        note: 'ExchangerBotAli batch payout ($59.98 gross -> $42.40 net)',
      }),
    });
    assert.equal(payoutCreateRes.status, 201, 'Payout batch recorded');
    const pBatchTry = await createExchangeOrder({ artistName: 'BatchCheck', email: 'bc@example.test', items: [{ beatId: 'beat-sniper', licenseKey: 'mp3' }], paymentMethod: 'stripe', siteUrl: baseUrl });
    const pBatchConfirm = await confirmOrderPaymentByOwner({
      orderId: pBatchTry.order.id, channel: 'owner_admin', actorId: 'admin', source: 'stripe', verifiedPaymentId: 'PAYOUT-BATCH-99', grossCents: 2999, currency: 'USD', siteUrl: baseUrl,
    });
    assert.equal(pBatchConfirm.ok, false);
    assert.equal(pBatchConfirm.code, 'PAYOUT_REF_NOT_ALLOWED', 'Payout batch ref rejected for order confirmation');
  });

  // 6. Deals (2+1 & 3+2 with FREE PDFs), Personal Discounts & Price Offers
  await test('6. Deals (2+1=$149.98, 3+2=$89.97 + FREE PDFs), personal discounts, price offers (accept never unlocks files)', async () => {
    // 2+1 deal: 29.99 + 49.99 + 99.99 = 179.97 -> cheapest 29.99 FREE -> 149.98
    await mutateStore((st) => {
      st.settings.bulkDeal = 'BUY2GET1';
      st.settings.dealConfig = { ...st.settings.dealConfig, type: 'BUY2GET1', active: true, buyCount: 2, freeCount: 1 };
      return st;
    });
    const b2g1 = await createExchangeOrder({
      artistName: 'Bogo Artist',
      email: 'bogo@example.test',
      items: [
        { beatId: 'beat-xort', licenseKey: 'wav' },    // 49.99
        { beatId: 'beat-sort', licenseKey: 'mp3' },    // 29.99 -> FREE
        { beatId: 'beat-couch', licenseKey: 'stems' }, // 99.99
      ],
      paymentMethod: 'stripe',
      siteUrl: baseUrl,
    });
    assert.equal(b2g1.ok, true);
    assert.equal(b2g1.order.totalCents, 14998, '2+1 total is $149.98');
    assert.equal(b2g1.order.items.filter((i) => i.isFreeBogo).length, 1);

    const b2Conf = await confirmOrderPaymentByOwner({
      orderId: b2g1.order.id, channel: 'owner_admin', actorId: 'admin', source: 'stripe', verifiedPaymentId: 'B2G1-TX-1', grossCents: 14998, currency: 'USD', siteUrl: baseUrl,
    });
    assert.equal(b2Conf.ok, true);
    const b2Job = readStore().deliveryJobs.find((j) => j.orderId === b2g1.order.id);
    assert.equal(b2Job.items.length, 3);
    assert.equal(b2Job.items.every((i) => i.pdfReady && i.pdfCount === 1), true, 'FREE gift beat also receives its own PDF license');

    // 3+2 deal: 5 x 29.99 = 149.95 -> 2 FREE -> 89.97
    await mutateStore((st) => {
      st.settings.bulkDeal = 'BUY3GET2';
      st.settings.dealConfig = { ...st.settings.dealConfig, type: 'BUY3GET2', active: true, buyCount: 3, freeCount: 2 };
      return st;
    });
    const b3g2 = await createExchangeOrder({
      artistName: 'B3G2 Artist',
      email: 'b3g2@example.test',
      items: [
        { beatId: 'beat-xort', licenseKey: 'mp3' },
        { beatId: 'beat-sort', licenseKey: 'mp3' },
        { beatId: 'beat-couch', licenseKey: 'mp3' },
        { beatId: 'beat-xg', licenseKey: 'mp3' },
        { beatId: 'beat-sniper', licenseKey: 'mp3' },
      ],
      paymentMethod: 'stripe',
      siteUrl: baseUrl,
    });
    assert.equal(b3g2.ok, true);
    assert.equal(b3g2.order.totalCents, 8997, '3+2 total is $89.97');

    // Reset deal back to inactive (default safe state)
    await mutateStore((st) => {
      st.settings.bulkDeal = 'NONE';
      st.settings.dealConfig = { ...st.settings.dealConfig, type: 'NONE', active: false };
      return st;
    });

    // Personal email-bound discount
    const disc = await createPersonalDiscount({
      code: 'VIP20TEST',
      targetEmail: 'vip.artist@example.test',
      discountType: 'percent',
      value: 20,
      maxUses: 1,
    });
    assert.equal(disc.ok, true);
    // Wrong email cannot use it
    const wrongEmailOrd = await createExchangeOrder({
      artistName: 'Intruder',
      email: 'other@example.test',
      items: [{ beatId: 'beat-xort', licenseKey: 'wav' }],
      promoCode: disc.discount.code,
      paymentMethod: 'stripe',
      siteUrl: baseUrl,
    });
    assert.equal(wrongEmailOrd.ok, false, 'Personal discount blocked for other email');
    // Right email gets 20% off $49.99 -> $39.99
    const vipOrd = await createExchangeOrder({
      artistName: 'VIP Artist',
      email: 'vip.artist@example.test',
      items: [{ beatId: 'beat-xort', licenseKey: 'wav' }],
      promoCode: disc.discount.code,
      paymentMethod: 'stripe',
      siteUrl: baseUrl,
    });
    assert.equal(vipOrd.ok, true);
    assert.equal(vipOrd.order.totalCents, 3999);

    // Price Offer on WAV tier: counter -> accept -> creates UNPAID order (files LOCKED!)
    await mutateStore((st) => {
      st.exchangeSettings.offerEnabledLicenses = ['wav', 'exclusive'];
      return st;
    });
    const ofr = await createPriceOffer({
      beatId: 'beat-xort',
      licenseKey: 'wav',
      offeredCents: 3500,
      artistName: 'Offer Artist',
      email: 'offer.artist@example.test',
      siteUrl: baseUrl,
    });
    assert.equal(ofr.ok, true);
    const countered = await respondToPriceOffer({
      offerId: ofr.offer.id,
      decision: 'counter',
      counterCents: 4000,
      siteUrl: baseUrl,
    });
    assert.equal(countered.ok, true);
    assert.equal(countered.offer.status, 'countered');

    const acceptedToOrder = await acceptPriceOfferToOrder({
      offerCode: ofr.offer.offerCode,
      accessToken: countered.buyerAccessToken,
      paymentMethod: 'stripe',
      siteUrl: baseUrl,
    });
    assert.equal(acceptedToOrder.ok, true);
    assert.equal(acceptedToOrder.order.totalCents, 4000);
    assert.equal(acceptedToOrder.order.paymentState, 'awaiting_payment', 'Accepting price NEVER unlocks files!');
    assert.equal(readStore().deliveryJobs.filter((j) => j.orderId === acceptedToOrder.order.id).length, 0);
  });

  // 7. Browser Playwright Visual, Regression & Multi-Viewport Verification (320, 360, 360-kb, 390, 1440 RU/EN)
  await test('7. Playwright storefront & mobile cart (320/360/390/1440 RU+EN), FAQ, smart filters, draft cancel/apply, player', async () => {
    const chromePath = [
      process.env.CHROME_PATH,
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ].find((p) => p && fs.existsSync(p));
    const browser = await chromium.launch({
      ...(chromePath ? { executablePath: chromePath } : {}),
      headless: true,
    });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      page.setDefaultTimeout(10000);
      await blockExternalRequests(page, baseUrl);

      const gotoHome = async (url) => {
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#full-catalog-list');
        await page.waitForTimeout(250);
      };

      const ensureLang = async (target) => {
        const cur = await page.evaluate(() => localStorage.getItem('miray_lang_v1') || 'en');
        if (cur !== target) {
          await page.evaluate((l) => localStorage.setItem('miray_lang_v1', l), target);
          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.waitForSelector('#full-catalog-list');
          await page.waitForTimeout(250);
        }
      };

      // Check EN & RU Licenses + FAQ wording + Smart filter hiding (Mood hidden since all Dark, Type Beat visible since Che narrows 11->9)
      await gotoHome(baseUrl);
      await ensureLang('en');
      const enBody = await page.textContent('body');
      assert.ok(!/Instant Lease Contract PDF/i.test(enBody || ''), 'No "Instant Lease Contract PDF" in EN');
      const filters = page.getByTestId('desktop-filters-toggle');
      assert.equal(await filters.getAttribute('aria-expanded'), 'false', 'No active filters on first load');
      await filters.click();
      assert.equal(await filters.getAttribute('aria-expanded'), 'true');
      assert.equal(await page.locator('[data-testid="desktop-filter-mood-select"]').count(), 0, 'Non-narrowing Mood filter hidden');

      // Switch to RU
      await ensureLang('ru');
      const ruBody = await page.textContent('body');
      assert.ok(!/Мгновенный договор/i.test(ruBody || ''), 'No "Мгновенный договор" in RU');

      // Open FAQ #3 in RU and verify «Загрузки» + /my-orders and NO raw "Downloads"
      const faqBtn = page.getByRole('button', { name: /Как происходит доставка файлов/i });
      await faqBtn.scrollIntoViewIfNeeded();
      await faqBtn.click();
      await page.waitForTimeout(150);
      const faqText = await page.locator('#faq').textContent();
      assert.ok(faqText?.includes('«Загрузки»'), 'RU FAQ references «Загрузки»');
      assert.ok(faqText?.includes('/my-orders'), 'RU FAQ includes /my-orders guest path');
      assert.ok(!/\bDownloads\b/.test(faqText || ''), 'No English "Downloads" in RU FAQ');

      // Verify URL filter restoration for hidden mood (?mood=Dark) still shows removable chip!
      await gotoHome(`${baseUrl}/?mood=Dark`);
      assert.equal(await filters.getAttribute('aria-expanded'), 'true', 'URL filters automatically expand the panel');
      await page.getByTestId('desktop-filter-mood-select').waitFor({ state: 'visible' });
      assert.equal(await page.getByTestId('desktop-filter-mood-select').inputValue(), 'Dark');

      // Regressions: XORT Unlimited ($199.99) + SORT MP3 ($29.99) = $229.98; switch XORT to WAV = $79.98; player XORT -> XG
      await gotoHome(baseUrl);
      await ensureLang('ru');

      // Start playing XORT via catalog row click, then press Next track
      const catalogRow = (slug) => page.locator('#catalog .miray-track-row').filter({
        has: page.locator(`a[href="/beats/${slug}"]`),
      });
      const xortRow = catalogRow('xort');
      await xortRow.scrollIntoViewIfNeeded();
      await xortRow.locator('button.mr-cover').click();
      const activeTitle = page.locator('#catalog .miray-track-row.is-current .mr-title');
      await activeTitle.waitFor({ state: 'visible' });
      assert.equal(await activeTitle.textContent(), 'XORT');
      const nextBtn = page.locator('[data-sticky-player="true"]').locator('button[aria-label*="Следующий"], button[aria-label*="Next"]').first();
      await nextBtn.click();
      await page.locator('#catalog .miray-track-row.is-current .mr-title:not([href="/beats/xort"])').waitFor();

      // Open XORT license modal -> Unlimited -> Add to cart; then SORT -> MP3 -> Add to cart
      const addBeatViaModal = async (slug, tierNameRegex) => {
        const row = catalogRow(slug);
        const buyBtn = row.locator('button').filter({ hasText: /\$/ }).first();
        await buyBtn.scrollIntoViewIfNeeded();
        await buyBtn.click();
        await page.waitForSelector('[data-testid="license-add-to-cart-btn"]');
        await page.locator('[role="dialog"]').getByText(tierNameRegex).first().click();
        await page.locator('[data-testid="license-add-to-cart-btn"]').click();
        await page.waitForTimeout(200);
        const closeCart = page.locator('[role="dialog"] button[aria-label*="Закрыть"], [role="dialog"] button[aria-label*="Close"]').first();
        if (await closeCart.isVisible().catch(() => false)) await closeCart.click();
        await page.waitForTimeout(150);
      };

      await addBeatViaModal('xort', /Безлимитная|Unlimited/i);
      await addBeatViaModal('sort', /MP3/i);

      // Reload to verify cart & language persistence
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#full-catalog-list');
      await page.waitForTimeout(250);

      // Open Cart & verify $229.98, short contact options, manual verification notice, and ZERO overflow across viewports!
      const openCart = async (expectSubmit = true) => {
        const btn = page.locator('header button[aria-label*="Корзин"], header button[aria-label*="Cart"]').first();
        await btn.click();
        await page.waitForSelector(expectSubmit ? '[data-testid="cart-checkout-submit-btn"]' : '[data-testid="cart-payments-unavailable"]');
      };

      const checkCartViewport = async (w, h, shotName) => {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(200);
        const metrics = await page.evaluate(() => {
          const dialog = document.querySelector('[role="dialog"]');
          if (!dialog) return { ok: false, reason: 'no dialog' };
          const dRect = dialog.getBoundingClientRect();
          const prices = Array.from(dialog.querySelectorAll('[data-testid^="cart-item-price-"]')).map((el) => {
            const r = el.getBoundingClientRect();
            return { text: el.textContent?.trim(), right: Math.round(r.right), dialogRight: Math.round(dRect.right) };
          });
          const sel = dialog.querySelector('[data-testid="cart-contact-channel-select"]');
          const opts = sel ? Array.from(sel.querySelectorAll('option')).map((o) => o.textContent?.trim()) : [];
          const comment = dialog.querySelector('[data-testid="cart-order-comment-input"]');
          if (comment) comment.scrollIntoView({ block: 'center' });
          const cRect = comment ? comment.getBoundingClientRect() : null;
          const submit = dialog.querySelector('[data-testid="cart-checkout-submit-btn"]');
          const sRect = submit ? submit.getBoundingClientRect() : null;
          const notice = dialog.querySelector('[data-testid="cart-manual-verification-notice"]');
          return {
            ok: true,
            overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
            prices,
            opts,
            hasNotice: Boolean(notice && notice.textContent && notice.textContent.length > 20),
            commentAboveFooter: cRect && sRect ? cRect.bottom <= sRect.top + 4 : false,
          };
        });
        assert.equal(metrics.ok, true, `${shotName}: dialog open`);
        assert.equal(metrics.overflowX, false, `${shotName}: zero horizontal page overflow`);
        assert.deepEqual(metrics.opts, ['Telegram', 'Instagram', 'Email'], `${shotName}: short contact labels`);
        assert.equal(metrics.hasNotice, true, `${shotName}: manual verification notice visible`);
        for (const p of metrics.prices) {
          assert.ok(p.right <= p.dialogRight + 1, `${shotName}: price ${p.text} fits inside drawer (${p.right} <= ${p.dialogRight})`);
        }
        assert.equal(metrics.commentAboveFooter, true, `${shotName}: last input visible above sticky CTA on scroll`);
        await page.screenshot({ path: path.join(ARTIFACT_DIR, shotName) });
      };

      await openCart(true);
      const cartTxt = await page.locator('[role="dialog"]').textContent();
      assert.ok(cartTxt?.includes('$229.98'), 'XORT Unlimited + SORT MP3 = $229.98');

      // Capture RU screenshots: 1440, 390, 360, 360x480 (reduced keyboard height), 320
      await checkCartViewport(1440, 900, 'verify_cart_desktop_ru.png');
      await checkCartViewport(390, 844, 'verify_cart_390_ru.png');
      await checkCartViewport(360, 740, 'verify_cart_360_ru.png');
      await checkCartViewport(360, 480, 'verify_cart_360_kb_ru.png');
      await checkCartViewport(320, 680, 'verify_cart_320_ru.png');

      // Switch XORT from Unlimited -> WAV and verify total becomes $79.98!
      await page.locator('[role="dialog"] select[aria-label*="XORT"]').selectOption('wav');
      await page.waitForTimeout(150);
      assert.ok((await page.locator('[role="dialog"]').textContent())?.includes('$79.98'), 'Switching XORT to WAV gives $79.98');

      // Switch to EN, open cart and capture EN 1440/390/360/320 screenshots
      await page.setViewportSize({ width: 1440, height: 900 });
      await ensureLang('en');
      await openCart(true);
      await checkCartViewport(1440, 900, 'verify_cart_desktop_en.png');
      await checkCartViewport(390, 844, 'verify_cart_390_en.png');
      await checkCartViewport(360, 740, 'verify_cart_360_en.png');
      await checkCartViewport(320, 680, 'verify_cart_320_en.png');

      // Test Mobile Draft Filters: ?q=159+bpm -> 9 beats -> open sheet -> C Min -> "3 бита" -> close X -> still 9 -> Apply -> 3!
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoHome(`${baseUrl}/?q=159+bpm`);
      await ensureLang('ru');
      const countBefore = await page.locator('[data-testid="catalog-result-count-mobile"]').textContent();
      assert.ok(/9\s+бит/.test(countBefore || ''), `Expected 9 beats for 159 bpm, got: ${countBefore}`);

      await page.getByTestId('mobile-filters-open-btn').click();
      await page.waitForSelector('[data-testid="mobile-filter-key-select"]');
      await page.locator('[data-testid="mobile-filter-key-select"]').selectOption('C Min');
      await page.waitForTimeout(150);
      const applyBtnTxt = await page.locator('[data-testid="mobile-filters-apply-btn"]').textContent();
      assert.ok(/3\s+бита|3\s+beats/.test(applyBtnTxt || ''), `Draft preview shows 3 beats: ${applyBtnTxt}`);

      // Cancel with X -> stays 9 beats and URL untouched!
      await page.locator('[data-testid="mobile-filters-close-btn"]').click();
      await page.waitForTimeout(150);
      const countAfterCancel = await page.locator('[data-testid="catalog-result-count-mobile"]').textContent();
      assert.ok(/9\s+бит/.test(countAfterCancel || ''), `Cancel preserved 9 beats: ${countAfterCancel}`);
      assert.ok(!page.url().includes('key=C'), 'Cancel preserved URL');

      // Reopen & Apply -> becomes 3 beats!
      await page.getByTestId('mobile-filters-open-btn').click();
      await page.locator('[data-testid="mobile-filter-key-select"]').selectOption('C Min');
      await page.locator('[data-testid="mobile-filters-apply-btn"]').click();
      await page.waitForTimeout(200);
      const countAfterApply = await page.locator('[data-testid="catalog-result-count-mobile"]').textContent();
      assert.ok(/3\s+бита|3\s+beats/.test(countAfterApply || ''), `Apply gave 3 beats: ${countAfterApply}`);

      // Test support-only CartDrawer when methods=[] AND allowManualLinkRequest=false
      await mutateStore((st) => {
        st.exchangeSettings.methods.stripe.enabled = false;
        st.exchangeSettings.methods.paypal.enabled = false;
        st.exchangeSettings.allowManualLinkRequest = false;
        return st;
      });
      await gotoHome(baseUrl);
      await openCart(false);
      assert.equal(await page.locator('[data-testid="cart-payments-unavailable"]').count(), 1, 'Support-only fallback visible');
      assert.equal(await page.locator('[data-testid="cart-checkout-submit-btn"]').count(), 0, 'No empty-order checkout button');
    } finally {
      await browser.close();
    }
  });

  // Print summary & anonymized chronology
  const finalStore = readStore();
  console.log(`\n✅ ALL ${passed}/${results.length} E2E & VISUAL VERIFICATION TESTS PASSED!`);
  console.log(`   Orders created in test DB: ${finalStore.orders.length}`);
  console.log(`   Delivery jobs created: ${finalStore.deliveryJobs.length}`);
  console.log(`   Verified payments recorded: ${finalStore.verifiedPayments.length}`);
  console.log(`   Test emails captured locally: ${emailInbox.length}`);
  console.log(`   Screenshots saved to: ${ARTIFACT_DIR}`);
  console.log('\n--- Anonymized Chronology of Traced Order ---');
  for (const c of chronology) {
    console.log(`  [${c.at}] ${c.stage}: ${c.detail}`);
  }
} finally {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  try {
    fs.rmSync(TEST_ROOT, { recursive: true, force: true });
  } catch {
    // ignore cleanup lock
  }
}
