import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { blockExternalRequests, isolateStore, localBrowser, serveLocalStore } from './test-local-store.mjs';
import {
  MIX_IDLE_TTL_MS,
  buildCatalogMix,
  reconcileMixOrder,
  resolveSessionCatalogMix,
} from '../src/utils/catalogMix.ts';

const tempRoot = isolateStore('miray-mix-vhs-mail-');
process.env.ADMIN_PASSWORD = 'mix-vhs-mail-test-pass';
process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_MIX_VHS_TOKEN';
process.env.TELEGRAM_OWNER_ID = '6519737468';
process.env.TELEGRAM_OWNER_CHAT_ID = '6519737468';
process.env.TELEGRAM_WEBHOOK_SECRET = 'mix-vhs-mail-webhook-secret';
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
const { clearAssetReadinessCache } = await import('../server/assetReadiness.js');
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
  const seedHash = crc32(Buffer.from(String(seed), 'utf8'));
  const a = seedHash & 0xff;
  const b = (seedHash >>> 8) & 0xff;
  const c = (seedHash >>> 16) & 0xff;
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
      row[1 + x * 3] = (x * 13 + a) & 0xff;
      row[1 + x * 3 + 1] = (y * 9 + b) & 0xff;
      row[1 + x * 3 + 2] = (x * 5 + y * 7 + c) & 0xff;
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

function createSilentWav(seconds = 3) {
  const sampleRate = 8000;
  const numSamples = sampleRate * seconds;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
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
  for (let i = 0; i < numSamples; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 2000);
    buf.writeInt16LE(v, 44 + i * 2);
  }
  return buf;
}

const sentEmails = [];
const tgCalls = [];
let tgSeq = 500;
let updateSeq = 9000;

setOrderEngineAdapters({
  emailSender: async (_s, payload) => {
    sentEmails.push(payload);
    return { deliveryMode: 'email', accepted: true, messageId: `mvm-${sentEmails.length}` };
  },
  telegramNotifier: (eventType, order, extra) =>
    notifyOwnerTelegram(eventType, order, extra || {}, process.env.SITE_URL),
});
setGrowthAdapters({
  emailSender: async (_s, payload) => {
    sentEmails.push(payload);
    return { deliveryMode: 'email', accepted: true, messageId: `mvmg-${sentEmails.length}` };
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

async function tgClick(callbackData, messageId = 501) {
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

function makeMemStorage() {
  const m = new Map();
  return {
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { m.set(k, String(v)); },
    removeItem(k) { m.delete(k); },
  };
}

// ============================================================================
// PART A: Pure unit tests for Catalog Mix algorithm (0, 1, 2, 6, 10, 50 beats)
// ============================================================================
await runTest('A1. Catalog Mix math for 0, 1, 2, 6, 10, and 50 beats', async () => {
  assert.deepEqual(buildCatalogMix([], []), [], '0 beats -> empty');
  assert.deepEqual(buildCatalogMix(['b1'], ['b1']), ['b1'], '1 beat -> [b1]');

  // 2 beats: #1 must always change
  for (let i = 0; i < 30; i++) {
    const prev = ['b1', 'b2'];
    const next = buildCatalogMix(['b1', 'b2'], prev);
    assert.equal(next.length, 2);
    assert.deepEqual([...next].sort(), ['b1', 'b2']);
    assert.notEqual(next[0], prev[0], '2 beats: #1 always changes');
  }

  // 6 beats: top-5 can have AT MOST 4 common IDs (1 outside prevTop5 MUST enter top-5) and #1 must change
  const ids6 = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'];
  let prev6 = ids6.slice(0, 5);
  for (let i = 0; i < 30; i++) {
    const next = buildCatalogMix(ids6, prev6);
    assert.equal(next.length, 6);
    assert.equal(new Set(next).size, 6, '6 beats: every ID once');
    const prevSet = new Set(prev6);
    const common = next.slice(0, 5).filter((id) => prevSet.has(id)).length;
    assert.equal(common, 4, `6 beats: exact minimum 4 common IDs in top-5 (got ${common})`);
    assert.notEqual(next[0], prev6[0], '6 beats: #1 always changes');
    prev6 = next.slice(0, 5);
  }

  // 10 beats: 0 overlap between consecutive top-5s
  const ids10 = Array.from({ length: 10 }, (_, i) => `b${i + 1}`);
  let prev10 = ids10.slice(0, 5);
  for (let i = 0; i < 30; i++) {
    const next = buildCatalogMix(ids10, prev10);
    assert.equal(next.length, 10);
    assert.equal(new Set(next).size, 10, '10 beats: every ID once');
    const prevSet = new Set(prev10);
    const common = next.slice(0, 5).filter((id) => prevSet.has(id)).length;
    assert.equal(common, 0, `10 beats: 0 overlap in top-5 (got ${common})`);
    prev10 = next.slice(0, 5);
  }

  // 50 beats: 0 overlap between consecutive top-5s
  const ids50 = Array.from({ length: 50 }, (_, i) => `b${i + 1}`);
  let prev50 = ids50.slice(0, 5);
  for (let i = 0; i < 30; i++) {
    const next = buildCatalogMix(ids50, prev50);
    assert.equal(next.length, 50);
    assert.equal(new Set(next).size, 50, '50 beats: every ID once');
    const prevSet = new Set(prev50);
    const common = next.slice(0, 5).filter((id) => prevSet.has(id)).length;
    assert.equal(common, 0, `50 beats: 0 overlap in top-5 (got ${common})`);
    prev50 = next.slice(0, 5);
  }
});

await runTest('A2. Reconcile order, 30-min idle TTL, empty-load safety, and disabled storage fallback', async () => {
  const reconciled = reconcileMixOrder(['b3', 'b1', 'b2', 'b99'], ['b1', 'b2', 'b3', 'b4']);
  assert.deepEqual(reconciled, ['b3', 'b1', 'b2', 'b4'], 'Removed b99, kept b3/b1/b2 order, appended b4');

  const sessionStore = makeMemStorage();
  const localStore = makeMemStorage();
  const ids20 = Array.from({ length: 20 }, (_, i) => `id-${i + 1}`);

  // Empty load before beats arrive must not corrupt prevTop5 or session state
  const emptyRes = resolveSessionCatalogMix([], { now: 1000, sessionStore, localStore });
  assert.deepEqual(emptyRes.order, []);
  assert.equal(sessionStore.getItem('miray_catalog_mix_session_v1'), null);

  // Initial load
  const first = resolveSessionCatalogMix(ids20, { now: 10_000, sessionStore, localStore });
  assert.equal(first.order.length, 20);
  assert.equal(first.refreshed, true);

  // Within 29 minutes -> exact same order (simulating StrictMode double mount or F5)
  const same = resolveSessionCatalogMix(ids20, {
    now: 10_000 + MIX_IDLE_TTL_MS - 60_000,
    sessionStore,
    localStore,
  });
  assert.deepEqual(same.order, first.order, 'Same session within 30 min keeps exact order');
  assert.equal(same.refreshed, false);

  // After 31 minutes of inactivity since last active timestamp -> fresh mix with 0 top-5 overlap
  const afterIdle = resolveSessionCatalogMix(ids20, {
    now: 10_000 + 2 * MIX_IDLE_TTL_MS + 60_000,
    sessionStore,
    localStore,
  });
  assert.equal(afterIdle.refreshed, true);
  const firstTop5 = new Set(first.order.slice(0, 5));
  const overlap = afterIdle.order.slice(0, 5).filter((id) => firstTop5.has(id)).length;
  assert.equal(overlap, 0, 'After 30-min idle, top-5 has 0 overlap with previous mix');

  // Disabled storage (null/throwing) falls back to memory without throwing
  const mem1 = resolveSessionCatalogMix(ids20, { now: 100_000, sessionStore: null, localStore: null });
  const mem2 = resolveSessionCatalogMix(ids20, { now: 105_000, sessionStore: null, localStore: null });
  assert.deepEqual(mem2.order, mem1.order, 'In-memory fallback preserves mix within session');
  const memForce = resolveSessionCatalogMix(ids20, { now: 106_000, forceFresh: true, sessionStore: null, localStore: null });
  const memSet = new Set(mem1.order.slice(0, 5));
  assert.equal(memForce.order.slice(0, 5).filter((id) => memSet.has(id)).length, 0, 'In-memory forceRefresh avoids prevTop5');
});

// ============================================================================
// Setup local isolated server with 50 real beats for Part B & Part C
// ============================================================================
await initStorage();
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
const previewWavPath = path.join(UPLOADS_DIR, 'mix-preview.wav');
fs.writeFileSync(previewWavPath, createSilentWav(4));

const genres = ['Rage', 'Dark Trap', 'Trap'];
const keys = ['Cm', 'Am', 'Fm', 'Gm', 'Dm'];
const moods = ['Dark', 'Aggressive', 'Atmospheric', 'Hypnotic'];
const seededBeats = [];

for (let i = 1; i <= 50; i++) {
  const id = `b-mix-${String(i).padStart(2, '0')}`;
  const isLongTitle = i === 1;
  const title = isLongTitle
    ? 'MIDNIGHT PHANTOM OVERDRIVE (DELUXE EXTENDED MIX 2026)'
    : `TRACK ${String(i).padStart(2, '0')} ${genres[i % genres.length].toUpperCase()}`;
  const slug = isLongTitle ? 'midnight-phantom-overdrive' : `track-${String(i).padStart(2, '0')}`;
  const masterRel = `masters/${id}.mp3`;
  await savePrivateObject(masterRel, Buffer.from(`CLEAN-MP3-${id}`), 'audio/mpeg');
  const bpm = i <= 6 ? 150 : 128 + (i % 38);
  const genre = i <= 14 ? 'Dark Trap' : genres[i % genres.length];
  seededBeats.push({
    id,
    slug,
    title,
    producer: 'MIRAY',
    genre,
    bpm,
    musicalKey: keys[i % keys.length],
    mood: moods[i % moods.length],
    duration: 132 + (i % 45),
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
    privateMasters: { mp3: masterRel },
    deliveryLinks: {},
    audioUrl: '/uploads/mix-preview.wav',
    demoAudioUrl: '/uploads/mix-preview.wav',
    audioIsTaggedPreview: true,
    coverUrl: '/covers-ah/v1/flagship-xort.webp?v=ah2',
    coverThumbUrl: '/covers-ah/v1/thumbs/flagship-xort.webp?v=ah2',
    tags: [genre, 'Underground', i <= 10 ? 'Che' : 'Rage'],
    plays: 100 + i * 7,
    featured: i === 1,
    status: 'active',
    createdAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
    waveform: Array.from({ length: 48 }, (_, k) => 0.25 + ((k * 7 + i * 3) % 70) / 100),
  });
}

await mutateStore((s) => {
  s.beats = seededBeats;
  s.exchangeSettings.methods.paypal = {
    ...s.exchangeSettings.methods.paypal,
    enabled: true,
    url: 'https://www.paypal.com/ncp/payment/MIXTEST2026',
    urlVersion: 1,
    amountMode: 'manual',
    currency: 'USD',
    requireReceipt: true,
    recipientName: 'MIRAY STUDIO',
  };
  s.exchangeSettings.offerEnabledLicenses = ['exclusive'];
  return s;
});
clearAssetReadinessCache();

const { server, base: baseUrl } = await serveLocalStore(app);
process.env.SITE_URL = baseUrl;

const mixTrace = {
  entryTop5: [],
  f5Top5: [],
  newVisitTop5: [],
  remixTop5: [],
  computedFonts: {},
};

const browser = await localBrowser();

try {
  // ============================================================================
  // PART B: Browser E2E — Mix, REMIX, Filters, Back nav, Player, VHS fonts, Sizes
  // ============================================================================
  await runTest('B1. Entry, F5 preserve, new tab 0-overlap, REMIX + focus + reset + full 50 beats, language/like stability', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' });
    await blockExternalRequests(context, baseUrl);
    const page = await context.newPage();
    const font404s = [];
    page.on('response', (res) => {
      if (res.status() === 404 && /fonts|\.(woff2?|ttf|otf)/i.test(res.url())) {
        font404s.push(res.url());
      }
    });

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('.miray-track-row .mr-title');

    const sortVal = await page.locator('.mr-sort').inputValue();
    assert.equal(sortVal, 'mix', 'Default catalog sort is mix');

    const remixBtn = page.getByTestId('catalog-remix-btn');
    assert.equal(await remixBtn.isVisible(), true, 'REMIX button visible in Mix mode');
    assert.equal(await remixBtn.getAttribute('aria-label'), 'Shuffle catalog');

    const readTitles = () => page.locator('.miray-track-row .mr-title').allTextContents();
    const entryTitles = await readTitles();
    assert.equal(entryTitles.length, 20, 'Initial page renders 20 beats');
    mixTrace.entryTop5 = entryTitles.slice(0, 5);

    // F5 in same tab preserves exact Mix order
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.miray-track-row .mr-title');
    const f5Titles = await readTitles();
    mixTrace.f5Top5 = f5Titles.slice(0, 5);
    assert.deepEqual(mixTrace.f5Top5, mixTrace.entryTop5, 'F5 preserves exact top-5 order');

    // Language switch & liking a track do NOT reshuffle
    await page.getByTestId('nav-lang-toggle').click();
    await page.waitForTimeout(150);
    assert.equal(await remixBtn.getAttribute('aria-label'), 'Перемешать каталог', 'RU aria-label on REMIX');
    assert.deepEqual((await readTitles()).slice(0, 5), mixTrace.entryTop5, 'Language toggle does NOT reshuffle');
    await page.getByTestId('nav-lang-toggle').click();
    await page.waitForTimeout(150);
    await page.locator('.miray-track-row .mr-actions button').first().click();
    await page.waitForTimeout(150);
    assert.deepEqual((await readTitles()).slice(0, 5), mixTrace.entryTop5, 'Liking beat does NOT reshuffle');

    // Capture VHS computed font telemetry (wait for document.fonts.ready)
    await page.evaluate(() => document.fonts?.ready);
    mixTrace.computedFonts = await page.evaluate(() => {
      const pick = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontVariantNumeric: cs.fontVariantNumeric };
      };
      const loadedFaces = Array.from(document.fonts || []).map((f) => `${f.family}:${f.status}`);
      return {
        index: pick('.mr-index'),
        spec: pick('.mr-spec'),
        remix: pick('.mr-remix'),
        timecode: pick('.booth-frame span'),
        loadedFaces: [...new Set(loadedFaces)],
      };
    });
    assert.ok(mixTrace.computedFonts.remix?.fontFamily.includes('VCR OSD Mono'), 'VHS font stack applied to REMIX');
    assert.ok(mixTrace.computedFonts.spec?.fontFamily.includes('VCR OSD Mono'), 'VHS font stack applied to BPM/Key specs');
    assert.ok(
      mixTrace.computedFonts.loadedFaces.some((f) => f.includes('VCR OSD Mono') && f.endsWith(':loaded')),
      `VCR OSD Mono webfont actually loaded (got ${mixTrace.computedFonts.loadedFaces.join(', ')})`
    );
    assert.equal(font404s.length, 0, `Zero 404 font requests (got ${font404s.join(', ')})`);

    // Expand pagination via «Показать ещё» then click REMIX -> resets to 20, 0 top-5 overlap, keeps focus on REMIX
    const loadMoreBtn = page.getByRole('button', { name: /Показать ещё|Load More/i });
    await loadMoreBtn.click();
    await page.waitForTimeout(150);
    assert.equal((await readTitles()).length, 40, 'Expanded to 40 beats');

    await remixBtn.focus();
    await remixBtn.click();
    await page.waitForTimeout(200);

    const remixTitles = await readTitles();
    mixTrace.remixTop5 = remixTitles.slice(0, 5);
    assert.equal(remixTitles.length, 20, 'REMIX resets pagination to 20 beats');
    const entrySet = new Set(mixTrace.entryTop5);
    const remixOverlap = mixTrace.remixTop5.filter((t) => entrySet.has(t)).length;
    assert.equal(remixOverlap, 0, `REMIX top-5 has 0 overlap with previous top-5 (got ${remixOverlap})`);
    const focusedTestId = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    assert.equal(focusedTestId, 'catalog-remix-btn', 'Focus remains on REMIX button');

    // Click «Показать ещё» until all 50 beats are shown -> 50 unique beats, 0 duplicates
    for (let step = 0; step < 3; step++) {
      const btn = page.getByRole('button', { name: /Показать ещё|Load More/i });
      if (await btn.isVisible().catch(() => false)) {
        await btn.click();
        await page.waitForTimeout(120);
      }
    }
    const allAfterRemix = await readTitles();
    assert.equal(allAfterRemix.length, 50, 'All 50 beats loaded after Load More');
    assert.equal(new Set(allAfterRemix).size, 50, 'All 50 beats are unique with 0 duplicates');

    // Simulate new tab visit (same localStorage prevTop5, fresh empty sessionStorage)
    const savedPrevTop5 = await page.evaluate(() => localStorage.getItem('miray_catalog_mix_prev_top5_v1'));
    assert.ok(savedPrevTop5, 'localStorage stores previous top-5 IDs');
    const newTabPage = await context.newPage();
    await newTabPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await newTabPage.waitForSelector('.miray-track-row .mr-title');
    const newTabTitles = await newTabPage.locator('.miray-track-row .mr-title').allTextContents();
    mixTrace.newVisitTop5 = newTabTitles.slice(0, 5);
    const remixSet = new Set(mixTrace.remixTop5);
    const newVisitOverlap = mixTrace.newVisitTop5.filter((t) => remixSet.has(t)).length;
    assert.equal(newVisitOverlap, 0, `New tab visit top-5 has 0 overlap with previous top-5 (got ${newVisitOverlap})`);

    await context.close();
  });

  await runTest('B2. URL ?sort=newest priority, search & filtered REMIX isolation, Back nav restore, disabled storage fallback', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' });
    await blockExternalRequests(context, baseUrl);
    const page = await context.newPage();

    // 1. Explicit URL sort takes priority over Mix
    await page.goto(`${baseUrl}/?sort=newest`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.miray-track-row .mr-title');
    assert.equal(await page.locator('.mr-sort').inputValue(), 'newest', 'URL ?sort=newest honored');
    assert.equal(await page.getByTestId('catalog-remix-btn').isVisible(), false, 'REMIX hidden on non-mix sort');

    // 2. Switch back to Mix, test search hides REMIX & restores mix when cleared
    await page.locator('.mr-sort').selectOption('mix');
    await page.waitForTimeout(150);
    const baseTop5 = (await page.locator('.miray-track-row .mr-title').allTextContents()).slice(0, 5);
    const searchInput = page.locator('.mr-search input');
    await searchInput.fill('150');
    await page.waitForTimeout(300);
    assert.equal(await page.getByTestId('catalog-remix-btn').isVisible(), false, 'REMIX hidden during text search');
    await searchInput.fill('');
    await page.waitForTimeout(300);
    assert.deepEqual((await page.locator('.miray-track-row .mr-title').allTextContents()).slice(0, 5), baseTop5, 'Clearing search restores previous Mix');

    // 3. Filtered REMIX never overwrites global localStorage prevTop5
    const globalPrevBefore = await page.evaluate(() => localStorage.getItem('miray_catalog_mix_prev_top5_v1'));
    await page.locator('.mr-toolbar').getByRole('button', { name: /Фильтры|Filters/i }).first().click();
    await page.waitForTimeout(150);
    const genreSelect = page.locator('.mr-fields select').first();
    await genreSelect.selectOption('Dark Trap');
    await page.waitForTimeout(200);
    const filteredBefore = (await page.locator('.miray-track-row .mr-title').allTextContents()).slice(0, 5);
    await page.getByTestId('catalog-remix-btn').click();
    await page.waitForTimeout(200);
    const filteredAfter = (await page.locator('.miray-track-row .mr-title').allTextContents()).slice(0, 5);
    assert.notEqual(filteredAfter[0], filteredBefore[0], 'Filtered REMIX changes #1');
    const globalPrevAfter = await page.evaluate(() => localStorage.getItem('miray_catalog_mix_prev_top5_v1'));
    assert.equal(globalPrevAfter, globalPrevBefore, 'Filtered REMIX does NOT mutate global localStorage prevTop5');

    // Clear filter -> general mix intact
    await genreSelect.selectOption('All');
    await page.waitForTimeout(200);
    assert.deepEqual((await page.locator('.miray-track-row .mr-title').allTextContents()).slice(0, 5), baseTop5, 'Clearing filter restores general Mix');

    // 4. Back navigation from /beats/:slug restores Mix + expanded rows + scroll
    await page.getByRole('button', { name: /Показать ещё|Load More/i }).click();
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.miray-track-row').count(), 40);
    await page.evaluate(() => window.scrollTo(0, 900));
    await page.waitForTimeout(150);
    await page.locator('.miray-track-row .mr-title').nth(25).click();
    await page.waitForURL(/\/beats\//, { timeout: 5000 });
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.miray-track-row .mr-title');
    await page.waitForTimeout(300);
    assert.deepEqual((await page.locator('.miray-track-row .mr-title').allTextContents()).slice(0, 5), baseTop5, 'Back restores exact Mix');
    assert.equal(await page.locator('.miray-track-row').count(), 40, 'Back restores expanded 40 rows');
    const restoredScrollY = await page.evaluate(() => window.scrollY);
    assert.ok(restoredScrollY >= 400, `Back restores scroll position (got ${restoredScrollY})`);
    await context.close();

    // 5. Disabled sessionStorage / localStorage fallback
    const blockedCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await blockExternalRequests(blockedCtx, baseUrl);
    await blockedCtx.addInitScript(() => {
      Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
    });
    const blockedPage = await blockedCtx.newPage();
    const pageErrors = [];
    blockedPage.on('pageerror', (e) => pageErrors.push(e.message));
    await blockedPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await blockedPage.waitForSelector('.miray-track-row .mr-title');
    const bBefore = (await blockedPage.locator('.miray-track-row .mr-title').allTextContents()).slice(0, 5);
    await blockedPage.getByTestId('catalog-remix-btn').click();
    await blockedPage.waitForTimeout(150);
    const bAfter = (await blockedPage.locator('.miray-track-row .mr-title').allTextContents()).slice(0, 5);
    assert.notEqual(bAfter[0], bBefore[0], 'REMIX works with disabled storage via in-memory fallback');
    assert.equal(pageErrors.length, 0, `Zero uncaught errors when storage is disabled (${pageErrors.join('; ')})`);
    await blockedCtx.close();
  });

  await runTest('B3. Active player uninterrupted during REMIX + responsive layout & screenshots (360/390/768/1280)', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' });
    await context.addInitScript(() => {
      try { localStorage.setItem('miray_lang_v1', 'ru'); } catch {}
    });
    await blockExternalRequests(context, baseUrl);
    const page = await context.newPage();
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('.miray-track-row .mr-cover');

    // Start playing row #1
    const firstTitle = (await page.locator('.miray-track-row .mr-title').first().textContent())?.trim();
    await page.locator('.miray-track-row .mr-cover').first().click();
    await page.waitForSelector('.miray-deck');
    await page.waitForTimeout(250);

    // Adjust volume slider to 55% (input range min=0 max=100)
    const volRange = page.locator('.deck-volume input[type="range"]');
    if (await volRange.isVisible().catch(() => false)) {
      const maxVal = Number(await volRange.getAttribute('max')) || 100;
      const targetVal = maxVal > 1 ? '55' : '0.55';
      await volRange.fill(targetVal);
      await volRange.dispatchEvent('input');
      await page.waitForTimeout(100);
    }

    // Check player VHS timer styling
    const deckTimeStyle = await page.evaluate(() => {
      const el = document.querySelector('.miray-deck time');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { fontFamily: cs.fontFamily, fontVariantNumeric: cs.fontVariantNumeric, minWidth: cs.minWidth };
    });
    mixTrace.computedFonts.playerTimer = deckTimeStyle;
    assert.ok(deckTimeStyle?.fontFamily.includes('VCR OSD Mono'), 'Player timer uses VHS font stack');

    // Click REMIX while playing -> active track & volume unchanged!
    const volBefore = (await volRange.isVisible().catch(() => false)) ? Number(await volRange.inputValue()) : null;
    await page.getByTestId('catalog-remix-btn').click();
    await page.waitForTimeout(200);
    const deckTitleAfterRemix = (await page.locator('.miray-deck .deck-info a').textContent())?.trim();
    assert.equal(deckTitleAfterRemix, firstTitle, 'REMIX does NOT switch or interrupt currently playing track');
    if (volBefore !== null) {
      const volAfter = Number(await volRange.inputValue());
      assert.equal(volAfter, volBefore, `Player volume unchanged after REMIX (before=${volBefore}, after=${volAfter})`);
    }

    // Screenshot 1280px catalog + player (scroll catalog into view so REMIX, VHS specs & deck are all visible!)
    await page.locator('#catalog').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    if (SHOT_DIR) {
      await page.screenshot({ path: path.join(SHOT_DIR, 'catalog-player-1280-ru.png') });
    }

    // Check widths 1280, 768, 390, 360 for zero horizontal overflow & capture screenshots
    for (const [w, h, langSwitch, shotName] of [
      [1280, 800, false, null],
      [768, 1024, false, 'catalog-player-768-ru.png'],
      [390, 844, false, 'catalog-player-390-ru.png'],
      [360, 800, true, 'catalog-player-360-en.png'],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      if (langSwitch) {
        await page.getByTestId('nav-lang-toggle').click();
      }
      await page.waitForTimeout(200);
      await page.locator('#catalog').scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `No horizontal overflow at ${w}x${h} (overflow=${overflow}px)`);
      if (SHOT_DIR && shotName) {
        await page.screenshot({ path: path.join(SHOT_DIR, shotName) });
      }
    }

    // Next explicit Play All uses the reshuffled order!
    const reshuffledFirst = (await page.locator('.miray-track-row .mr-title').first().textContent())?.trim();
    await page.getByRole('button', { name: /Играть всё|Play All/i }).click();
    await page.waitForTimeout(250);
    const deckAfterPlayAll = (await page.locator('.miray-deck .deck-info a').textContent())?.trim();
    assert.equal(deckAfterPlayAll, reshuffledFirst, 'Play All starts from the current reshuffled catalog order');

    await context.close();
  });

  // ============================================================================
  // PART C: Delivery Email (MP3-only & Mixed WAV+Trackout, RU & EN) + Visual Check
  // ============================================================================
  let mp3DeliveryRu = null;
  let mixedDeliveryRu = null;
  let mixedDeliveryEn = null;

  await runTest('C1. Pure MP3 order (long title, RU): locked pre-approval & on hold, unlocked after confirm, prominent downloads, no manual-wait text, dedup', async () => {
    const ord = await createExchangeOrder({
      artistName: 'Pure MP3 Buyer',
      email: 'pure-mp3@example.test',
      locale: 'ru',
      paymentMethod: 'paypal',
      items: [{ beatId: 'b-mix-01', licenseKey: 'mp3' }],
      siteUrl: baseUrl,
    });
    assert.equal(ord.ok, true);

    await submitBuyerPaymentProof({
      orderId: ord.order.id,
      payerEmail: 'payer-mp3@example.test',
      paidAt: '2026-12-25 20:00',
      sanitizedReceipts: [validateAndSanitizeReceiptImage(createTinyPng('mp3-1'))],
    });
    assert.equal(
      serializeOrderForBuyer(readStore().orders.find((o) => o.id === ord.order.id), readStore()).filesReady,
      false,
      'Files locked after receipt upload before owner confirmation'
    );

    // Put on hold (request info) -> still locked
    const holdBtn = await waitForCallback('Нужно уточнение', ord.order.orderCode);
    if (holdBtn) {
      await tgClick(holdBtn.callbackData, holdBtn.messageId);
      assert.equal(
        serializeOrderForBuyer(readStore().orders.find((o) => o.id === ord.order.id), readStore()).filesReady,
        false,
        'Files remain locked while on hold'
      );
    }

    const emailsBefore = sentEmails.length;
    const revBtn = await waitForCallback('Выплату получил', ord.order.orderCode);
    assert.ok(revBtn, 'Found Выплату получил button');
    const r1 = await tgClick(revBtn.callbackData, revBtn.messageId);
    const r2 = await tgClick(r1.confirmCallbackData, revBtn.messageId);
    assert.equal(r2.ok, true);

    const fresh = readStore().orders.find((o) => o.id === ord.order.id);
    const view = serializeOrderForBuyer(fresh, readStore());
    assert.equal(view.filesReady, true, 'MP3 + PDF unlocked after confirmation');
    assert.ok(view.items[0].downloads.mp3 && view.items[0].downloads.pdf);

    const deliveryMail = sentEmails.slice(emailsBefore).find((e) => e.kind === 'delivery');
    assert.ok(deliveryMail, 'Delivery email sent');
    mp3DeliveryRu = deliveryMail;

    assert.ok(deliveryMail.html.includes('Скачать MP3'), 'Has prominent Скачать MP3 button');
    assert.ok(deliveryMail.html.includes('Скачать PDF-лицензию'), 'Has prominent Скачать PDF-лицензию button');
    assert.ok(deliveryMail.html.includes('data-mail-cta="primary-download"'), 'Primary download CTA marked');
    assert.ok(deliveryMail.html.includes('data-mail-cta="secondary-recovery"'), 'My orders demoted to secondary recovery');
    assert.ok(deliveryMail.html.includes('48 часов'), 'Matches real 48h server TTL');
    assert.ok(deliveryMail.html.includes('лицензия не истекает'), 'Explains permanent license');
    assert.ok(!deliveryMail.html.includes('Продюсер отправит на почту'), 'Pure MP3 email has NO manual-wait block');
    assert.ok(deliveryMail.text.includes('Скачать MP3:'), 'Plain text has download URL');

    // Repeat confirm -> deduplicated!
    const countAfterFirst = sentEmails.filter((e) => e.orderId === ord.order.id && e.kind === 'delivery').length;
    await tgClick(r1.confirmCallbackData, revBtn.messageId);
    const countAfterRepeat = sentEmails.filter((e) => e.orderId === ord.order.id && e.kind === 'delivery').length;
    assert.equal(countAfterRepeat, countAfterFirst, 'Repeat confirmation does NOT duplicate delivery email');
  });

  await runTest('C2. Mixed orders (MP3 + WAV + Trackout, RU & EN): separated Available now vs Producer will email separately, owner TG alert & dedup', async () => {
    for (const locale of ['ru', 'en']) {
      const ord = await createExchangeOrder({
        artistName: locale === 'ru' ? 'Смешанный Артист' : 'Mixed Artist',
        email: `mixed-${locale}@example.test`,
        locale,
        paymentMethod: 'paypal',
        items: [
          { beatId: 'b-mix-01', licenseKey: 'mp3' },
          { beatId: 'b-mix-02', licenseKey: 'wav' },
          { beatId: 'b-mix-03', licenseKey: 'stems' },
        ],
        siteUrl: baseUrl,
      });
      assert.equal(ord.ok, true);

      await submitBuyerPaymentProof({
        orderId: ord.order.id,
        payerEmail: `paypal-${locale}@example.test`,
        paidAt: '2026-12-25 20:10',
        sanitizedReceipts: [validateAndSanitizeReceiptImage(createTinyPng(`mix-${locale}`))],
      });
      assert.equal(
        serializeOrderForBuyer(readStore().orders.find((o) => o.id === ord.order.id), readStore()).filesReady,
        false,
        `Mixed ${locale}: locked before confirmation`
      );

      const emailsBefore = sentEmails.length;
      const tgBefore = tgCalls.length;
      const revBtn = await waitForCallback('Выплату получил', ord.order.orderCode);
      assert.ok(revBtn);
      const r1 = await tgClick(revBtn.callbackData, revBtn.messageId);
      const r2 = await tgClick(r1.confirmCallbackData, revBtn.messageId);
      assert.equal(r2.ok, true);

      const mail = sentEmails.slice(emailsBefore).find((e) => e.kind === 'delivery');
      assert.ok(mail, `Mixed ${locale}: delivery email sent`);
      if (locale === 'ru') {
        mixedDeliveryRu = mail;
        assert.ok(mail.subject.includes('доп. файлы отправит продюсер'), `RU mixed subject honest: ${mail.subject}`);
        assert.ok(mail.html.includes('Уже доступно'), 'RU mixed has Уже доступно section');
        assert.ok(mail.html.includes('Продюсер отправит на почту'), 'RU mixed has Продюсер отправит на почту section');
        assert.ok(mail.html.includes('mixed-ru@example.test'), 'RU mixed shows delivery email');
        assert.ok(mail.html.includes('Скачать MP3') && mail.html.includes('Скачать PDF-лицензию'));
        assert.ok(mail.text.includes('УЖЕ ДОСТУПНО') && mail.text.includes('ПРОДЮСЕР ОТПРАВИТ НА ПОЧТУ'));
      } else {
        mixedDeliveryEn = mail;
        assert.ok(mail.subject.includes('extra files sent by producer'), `EN mixed subject honest: ${mail.subject}`);
        assert.ok(mail.html.includes('Available now'), 'EN mixed has Available now section');
        assert.ok(mail.html.includes('Producer will email separately'), 'EN mixed has Producer will email separately section');
        assert.ok(mail.html.includes('mixed-en@example.test'), 'EN mixed shows delivery email');
        assert.ok(mail.html.includes('Download MP3') && mail.html.includes('Download PDF License'));
        assert.ok(mail.html.includes('48 hours') && mail.html.includes('does not expire'));
        assert.ok(mail.text.includes('AVAILABLE NOW') && mail.text.includes('PRODUCER WILL EMAIL SEPARATELY'));
      }

      // Owner TG manual-send alert check + repeat dedup
      const manualAlerts = tgCalls
        .slice(tgBefore)
        .filter((c) => c.method === 'sendMessage' && String(c.body.text).includes('Нужно отправить файлы'));
      assert.equal(manualAlerts.length, 1, `Mixed ${locale}: exactly 1 manual-send TG alert`);
      assert.ok(manualAlerts[0].body.text.includes(`mixed-${locale}@example.test`));
      assert.ok(!manualAlerts[0].body.text.includes(`paypal-${locale}@example.test`), 'TG alert never uses payerEmail');

      await tgClick(r1.confirmCallbackData, revBtn.messageId);
      const manualAlertsAfter = tgCalls
        .slice(tgBefore)
        .filter((c) => c.method === 'sendMessage' && String(c.body.text).includes('Нужно отправить файлы'));
      assert.equal(manualAlertsAfter.length, 1, `Mixed ${locale}: repeat confirm does NOT duplicate TG manual alert`);
    }
  });

  await runTest('C3. Render RU & EN delivery email HTML with images disabled (640px & 390px), verify layout & CTA hierarchy', async () => {
    const context = await browser.newContext({ viewport: { width: 640, height: 960 } });
    // Block all images & external requests to simulate email clients with images disabled
    await context.route('**/*', (route) => route.abort());
    const page = await context.newPage();

    const cases = [
      { name: 'mp3-ru-640', mail: mp3DeliveryRu, width: 640, height: 820, shot: 'mail-delivery-mp3-ru-640.png' },
      { name: 'mixed-ru-640', mail: mixedDeliveryRu, width: 640, height: 1180, shot: 'mail-delivery-mixed-ru-640.png' },
      { name: 'mixed-ru-390', mail: mixedDeliveryRu, width: 390, height: 1220, shot: 'mail-delivery-mixed-ru-390.png' },
      { name: 'mixed-en-640', mail: mixedDeliveryEn, width: 640, height: 1180, shot: 'mail-delivery-mixed-en-640.png' },
    ];

    for (const c of cases) {
      await page.setViewportSize({ width: c.width, height: c.height });
      await page.setContent(c.mail.html, { waitUntil: 'domcontentloaded' });
      const metrics = await page.evaluate(() => {
        const dl = document.querySelector('[data-mail-cta="primary-download"]');
        const pdf = document.querySelector('[data-mail-cta="pdf-download"]');
        const rec = document.querySelector('[data-mail-cta="secondary-recovery"]');
        const dlRect = dl?.getBoundingClientRect();
        const pdfRect = pdf?.getBoundingClientRect();
        const recRect = rec?.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          dlTop: dlRect?.top ?? -1,
          dlHeight: dlRect?.height ?? 0,
          pdfTop: pdfRect?.top ?? -1,
          pdfHeight: pdfRect?.height ?? 0,
          recTop: recRect?.top ?? -1,
          hasImgTags: document.querySelectorAll('img').length,
        };
      });
      assert.equal(metrics.hasImgTags, 0, `${c.name}: zero external <img> tags (100% safe with images disabled)`);
      assert.ok(metrics.overflow <= 1, `${c.name}: zero horizontal overflow (got ${metrics.overflow}px)`);
      assert.ok(metrics.dlHeight >= 42, `${c.name}: primary download button height >= 42px (got ${metrics.dlHeight})`);
      assert.ok(metrics.pdfHeight >= 42, `${c.name}: PDF license button height >= 42px (got ${metrics.pdfHeight})`);
      assert.ok(metrics.dlTop < metrics.pdfTop, `${c.name}: MP3 and PDF buttons stacked vertically`);
      assert.ok(metrics.pdfTop < metrics.recTop, `${c.name}: Downloads appear prominently ABOVE secondary My orders link`);

      if (SHOT_DIR) {
        await page.screenshot({ path: path.join(SHOT_DIR, c.shot), fullPage: true });
      }
    }

    await context.close();
  });
} finally {
  await browser.close().catch(() => {});
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log('\n=== MIX & VHS TRACE ===');
console.log(JSON.stringify(mixTrace, null, 2));

const failed = results.filter((r) => !r.ok);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) {
  process.exit(1);
}
process.exit(0);
