#!/usr/bin/env node
/**
 * Comprehensive verification suite for MIRAY First-Frame Playhead & After Hours Cover Art System.
 * Runs against an isolated temporary DATA_ROOT (DISABLE_SUPABASE=1) — never touches production.
 *
 * Set MIRAY_CAPTURE_SHOTS=1 and MIRAY_SHOTS_DIR=<dir> to also generate before/after screenshots,
 * flagship comparison sheet, and 172-beat contact sheets.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import {
  COVER_ART_VERSION,
  FLAGSHIP_COVERS_BY_ID,
  resolveBeatCoverPresentation,
} from '../server/afterHoursCovers.js';
import { migrateStoreCovers } from './migrate-covers-afterhours.mjs';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const PUBLIC_COVERS_DIR = path.join(ROOT, 'public', 'covers-ah', 'v1');
const CAPTURE_SHOTS = process.env.MIRAY_CAPTURE_SHOTS === '1';
const SHOTS_DIR =
  process.env.MIRAY_SHOTS_DIR ||
  path.join(os.tmpdir(), 'miray-playhead-shots');
const LIVE_SNAP_CANDIDATE =
  process.env.MIRAY_LIVE_SNAP ||
  'C:/Users/Стас/.gemini/antigravity/brain/cfce0f41-dfdf-4933-81d2-47af23f4dfcf/scratch/live-store-readonly.json';

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Chrome/Edge executable not found');
  return found;
}

function loadTestSnapshot() {
  if (fs.existsSync(LIVE_SNAP_CANDIDATE)) {
    return JSON.parse(fs.readFileSync(LIVE_SNAP_CANDIDATE, 'utf8'));
  }
  // Fallback synthetic 24-beat fixture with the 4 exact flagship UUIDs when running in CI without live snapshot
  const baseStore = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'server', 'data', 'store.json'), 'utf8')
  );
  const flagshipDefs = [
    ['ca6aecb4-f33f-4cd4-b850-6ee051454285', 'XORT', 'xort', 152, 'F Min', 126],
    ['bc3792f9-e7a2-4f26-bb17-2e86bf79e0ee', 'XG', 'xg', 150, 'A Min', 128],
    ['6361d01a-1c1a-43c1-8572-011e1b75d83b', 'XAM', 'xam', 168, 'E Maj', 103],
    ['5655cc5d-3ee1-44a2-903c-ffe9ddbe59ad', 'WORLDWIDE', 'worldwide', 145, 'G Min', 172],
  ];
  const sample = baseStore.beats?.[0] || {
    producer: 'MIRAY',
    genre: 'Rage',
    mood: 'Dark',
    tags: ['Che', 'Rage'],
    audioUrl: '/uploads/audio/sample.mp3',
    waveform: Array.from({ length: 64 }, () => 0.45),
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
    status: 'active',
    plays: 10,
    featured: false,
    freeDownload: false,
    createdAt: new Date().toISOString(),
  };
  const existingIds = new Set((baseStore.beats || []).map((b) => b.id));
  const prepended = flagshipDefs
    .filter(([id]) => !existingIds.has(id))
    .map(([id, title, slug, bpm, musicalKey, duration], idx) => ({
      ...sample,
      id,
      title,
      slug,
      bpm,
      musicalKey,
      duration,
      coverUrl: `/uploads/covers/177000000000${idx}-abcd123${idx}.svg`,
    }));
  baseStore.beats = [...prepended, ...(baseStore.beats || [])];
  return baseStore;
}

// ==================== 1. BUNDLE HYGIENE ====================
console.log('[1/6] Checking production bundle hygiene & inline Playhead...');
assert.ok(fs.existsSync(path.join(DIST_DIR, 'index.html')), 'dist/index.html must exist (run npm run build first)');
const builtHtml = fs.readFileSync(path.join(DIST_DIR, 'index.html'), 'utf8');
assert.ok(builtHtml.includes('id="mr-boot-playhead"'), 'index.html must inline #mr-boot-playhead');
assert.ok(builtHtml.includes('data-ph-retry'), 'index.html must inline retry button');
assert.ok(builtHtml.includes('miray.motion'), 'index.html must read miray.motion preference on frame 0');
assert.ok(builtHtml.includes('miray_lang_v1'), 'index.html must read miray_lang_v1 on frame 0');
const htmlSizeKB = Buffer.byteLength(builtHtml, 'utf8') / 1024;
assert.ok(htmlSizeKB < 20, `dist/index.html should stay lightweight (<20KB), got ${htmlSizeKB.toFixed(1)}KB`);

// Ensure demo HTML and heavy 570KB sample SVGs are NOT bundled in dist/ or public/
const walkFiles = (dir) =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walkFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]
      )
    : [];
for (const f of [...walkFiles(DIST_DIR), ...walkFiles(path.join(ROOT, 'public'))]) {
  const base = path.basename(f);
  assert.notEqual(base, 'MIRAY-Playhead.html', 'Demo HTML must never be in dist/public');
  assert.ok(
    !['XORT.svg', 'XG.svg', 'XAM.svg', 'WORLDWIDE.svg'].includes(base),
    `Heavy 570KB sample SVG ${base} must never be in dist/public`
  );
}
console.log(`  OK: dist/index.html = ${htmlSizeKB.toFixed(1)} KB, zero demo/heavy SVG bloat.`);

// ==================== 2. REVERSIBLE & IDEMPOTENT MIGRATION ====================
console.log('[2/6] Verifying reversible & idempotent cover migration...');
const snap = loadTestSnapshot();
const migStore = structuredClone(snap);
const originalCount = migStore.beats.length;
const origUrlsById = new Map(migStore.beats.map((b) => [b.id, b.coverUrl]));

// Inject 1 manual raster beat + 1 uncertain custom SVG beat to prove neither is touched
migStore.beats.push(
  {
    ...migStore.beats[0],
    id: 'test-manual-cover-id',
    slug: 'test-manual-cover',
    title: 'MANUAL ART',
    coverUrl: '/uploads/covers/owner-uploaded-art.webp',
  },
  {
    ...migStore.beats[0],
    id: 'test-uncertain-svg-id',
    slug: 'test-uncertain-svg',
    title: 'CUSTOM LOGO',
    coverUrl: 'https://example.com/custom-logo.svg',
  }
);

const dryRep = migrateStoreCovers(migStore, 'dry-run');
assert.equal(dryRep.skippedManual, 1, 'Manual raster beat must be skipped in dry-run');
assert.equal(dryRep.skippedUncertain, 1, 'Uncertain SVG must be skipped in dry-run');
assert.equal(dryRep.flagshipsApplied.length, 4, 'All 4 flagship IDs must match');

const apply1 = migrateStoreCovers(migStore, 'apply');
assert.equal(apply1.updated, dryRep.updated, 'Apply must update exact dry-run count');
assert.equal(apply1.skippedManual, 1);
assert.equal(apply1.skippedUncertain, 1);

// Verify manual & uncertain untouched
const manualAfter = migStore.beats.find((b) => b.id === 'test-manual-cover-id');
assert.equal(manualAfter.coverUrl, '/uploads/covers/owner-uploaded-art.webp');
const uncertainAfter = migStore.beats.find((b) => b.id === 'test-uncertain-svg-id');
assert.equal(uncertainAfter.coverUrl, 'https://example.com/custom-logo.svg');

// Verify idempotency on 2nd apply
const apply2 = migrateStoreCovers(migStore, 'apply');
assert.equal(apply2.updated, 0, 'Second apply must be 100% idempotent (0 updates)');

// Verify original URLs preserved & rollback restores exact original URLs
const xortBeat = migStore.beats.find((b) => b.id === 'ca6aecb4-f33f-4cd4-b850-6ee051454285');
assert.equal(xortBeat.coverUrl, `/covers-ah/v1/flagship-xort.webp?v=${COVER_ART_VERSION}`);
assert.equal(xortBeat.coverOriginalUrl, origUrlsById.get(xortBeat.id));

const rb = migrateStoreCovers(migStore, 'rollback');
assert.equal(rb.rolledBack, apply1.updated, 'Rollback must revert every migrated beat');
assert.equal(xortBeat.coverUrl, origUrlsById.get(xortBeat.id), 'XORT original coverUrl restored');
assert.equal(
  resolveBeatCoverPresentation(xortBeat).coverUrl,
  origUrlsById.get(xortBeat.id),
  'Presentation resolver must respect rolledBack state'
);

// Re-apply after rollback must succeed cleanly
const apply3 = migrateStoreCovers(migStore, 'apply');
assert.equal(apply3.updated, apply1.updated, 'Re-apply after rollback must succeed');
console.log(
  `  OK: ${originalCount} beats tested — dry-run=${dryRep.updated}, apply=${apply1.updated}, 2nd-apply=0, rollback=${rb.rolledBack}, manual/uncertain protected.`
);

// ==================== 3. START ISOLATED SERVER ====================
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'miray-ph-test-'));
const dataDir = path.join(tmpRoot, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const privMastersDir = path.join(tmpRoot, 'private', 'masters');
fs.mkdirSync(privMastersDir, { recursive: true });
fs.writeFileSync(path.join(privMastersDir, 'demo.mp3'), Buffer.from('ID3DEMO_MP3'));
fs.writeFileSync(path.join(privMastersDir, 'demo.wav'), Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt '));
fs.writeFileSync(path.join(privMastersDir, 'demo.zip'), Buffer.from('PK\x05\x06' + '\x00'.repeat(18)));
fs.writeFileSync(path.join(privMastersDir, 'demo.mid'), Buffer.from('MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0'));
const serverStore = structuredClone(snap);
for (const b of serverStore.beats || []) {
  if (!b.privateMasters) {
    b.privateMasters = { mp3: 'masters/demo.mp3', wav: 'masters/demo.wav', stems: 'masters/demo.zip', midi: 'masters/demo.mid' };
  }
}
serverStore.settings = {
  ...serverStore.settings,
  adminPassword: 'test-admin-pw-99',
};
fs.writeFileSync(path.join(dataDir, 'store.json'), JSON.stringify(serverStore, null, 2));

const port = 4470 + Math.floor(Math.random() * 400);
const baseUrl = `http://127.0.0.1:${port}`;
const serverProc = spawn(process.execPath, ['server/index.js'], {
  env: {
    ...process.env,
    PORT: String(port),
    DATA_ROOT: tmpRoot,
    DISABLE_SUPABASE: '1',
    ADMIN_PASSWORD: 'test-admin-pw-99',
    NODE_ENV: 'production',
  },
  stdio: 'pipe',
});

let serverStderr = '';
serverProc.stdout.resume();
serverProc.stderr.on('data', (d) => {
  serverStderr += String(d);
});

async function waitServer() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Test server failed to start:\n${serverStderr}`);
}

const metrics = {
  htmlFirstByteMs: 0,
  htmlToReadyMs: 0,
  warmReloadReadyMs: 0,
  coversChecked: 0,
  assetsDecoded: 0,
  neighborRepeats: 0,
};

try {
  await waitServer();

  // ==================== 3. API, OG PREVIEW, NEW BEAT & MANUAL PRIORITY ====================
  console.log('[3/6] Checking API catalog covers, immutable cache headers, OG preview, new beat & manual priority...');
  const storeRes = await fetch(`${baseUrl}/api/store`);
  assert.equal(storeRes.status, 200);
  const storeJson = await storeRes.json();
  const apiBeats = storeJson.beats || [];
  metrics.coversChecked = apiBeats.length;
  assert.ok(apiBeats.length >= 4, 'Must have beats');

  // Verify 4 flagships pinned strictly to immutable IDs
  for (const [id, spec] of Object.entries(FLAGSHIP_COVERS_BY_ID)) {
    const b = apiBeats.find((x) => x.id === id);
    assert.ok(b, `Flagship beat ${spec.expectedTitle} (${id}) missing`);
    assert.equal(b.coverUrl, spec.coverUrl, `${spec.expectedTitle} full coverUrl mismatch`);
    assert.equal(b.coverThumbUrl, spec.coverThumbUrl, `${spec.expectedTitle} thumb coverUrl mismatch`);
    assert.equal(b.coverBakedTypography, true, `${spec.expectedTitle} must have coverBakedTypography=true`);
  }

  // Verify zero old green SVGs and zero adjacent motif repeats
  let prevCover = null;
  let adjRepeats = 0;
  for (const b of apiBeats) {
    assert.ok(b.coverUrl.startsWith('/covers-ah/v1/'), `Beat ${b.title} still has non-AH cover: ${b.coverUrl}`);
    assert.ok(!b.coverUrl.endsWith('.svg'), `Beat ${b.title} must not serve legacy SVG`);
    if (b.coverUrl === prevCover) adjRepeats++;
    prevCover = b.coverUrl;
  }
  metrics.neighborRepeats = adjRepeats;
  assert.equal(adjRepeats, 0, `Adjacent catalog beats must never share a cover motif (found ${adjRepeats})`);

  // Verify immutable cache header on cover asset
  const sampleCoverRes = await fetch(`${baseUrl}/covers-ah/v1/flagship-xort.webp?v=${COVER_ART_VERSION}`);
  assert.equal(sampleCoverRes.status, 200);
  assert.match(sampleCoverRes.headers.get('cache-control') || '', /immutable/i);

  // Verify SSR OG meta preview on /beats/xort (1200x630 raster JPEG card!)
  const ogRes = await fetch(`${baseUrl}/beats/xort`);
  assert.equal(ogRes.status, 200);
  const ogHtml = await ogRes.text();
  assert.ok(
    ogHtml.includes('/api/beats/xort/og.jpg'),
    'SSR OG meta on /beats/xort must reference 1200x630 raster Beat OG JPEG'
  );
  const ogImgRes = await fetch(`${baseUrl}/api/beats/xort/og.jpg`);
  assert.equal(ogImgRes.status, 200);
  assert.equal(ogImgRes.headers.get('content-type'), 'image/jpeg');

  // Admin login -> test new beat without cover gets After Hours cover + manual cover upload wins #1 priority
  const adminLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({ password: 'test-admin-pw-99' }),
  });
  assert.equal(adminLoginRes.status, 200, 'Admin login failed');
  const { token: adminToken } = await adminLoginRes.json();

  // Create tiny valid MP3-like buffer + tiny PNG buffer
  const fakeMp3 = Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x0fTIT2\x00\x00\x00\x05\x00\x00\x00TEST\xFF\xFB\x90\x00' + '0'.repeat(512));
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
    'base64'
  );

  const createFd = new FormData();
  createFd.append('title', 'NEW AFTER HOURS BEAT');
  createFd.append('bpm', '154');
  createFd.append('musicalKey', 'D Min');
  createFd.append('genre', 'Rage');
  createFd.append('mood', 'Dark');
  createFd.append('audio', new Blob([fakeMp3], { type: 'audio/mpeg' }), 'new-beat.mp3');

  const createRes = await fetch(`${baseUrl}/api/beats`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}`, Origin: baseUrl },
    body: createFd,
  });
  assert.equal(createRes.status, 201, `Create beat failed: ${await createRes.clone().text()}`);
  const { beat: createdBeat } = await createRes.json();
  assert.ok(
    createdBeat.coverUrl.startsWith('/covers-ah/v1/motifs/'),
    `New beat without manual cover must get After Hours art, got ${createdBeat.coverUrl}`
  );
  assert.equal(createdBeat.coverSource, 'after_hours_auto');

  // Now upload a manual PNG cover onto that new beat -> must override After Hours with #1 priority
  const editFd = new FormData();
  editFd.append('title', 'NEW AFTER HOURS BEAT');
  editFd.append('cover', new Blob([tinyPng], { type: 'image/png' }), 'custom-manual.png');
  const editRes = await fetch(`${baseUrl}/api/beats/${createdBeat.id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminToken}`, Origin: baseUrl },
    body: editFd,
  });
  assert.equal(editRes.status, 200);
  const { beat: editedBeat } = await editRes.json();
  assert.equal(editedBeat.coverSource, 'manual', 'Manual upload must set coverSource=manual');
  assert.ok(editedBeat.coverUrl.startsWith('/uploads/covers/'), 'Manual upload must serve uploaded raster URL');

  const storeAfterManual = await (await fetch(`${baseUrl}/api/store`)).json();
  const pubManual = storeAfterManual.beats.find((b) => b.id === createdBeat.id);
  assert.equal(pubManual.coverUrl, editedBeat.coverUrl, 'Public API must keep manual cover #1 priority');
  assert.equal(pubManual.coverBakedTypography, true, 'Manual cover must not get synthetic overlay');

  // Remove synthetic test beat so browser tests see exact live catalog order
  await fetch(`${baseUrl}/api/beats/${createdBeat.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}`, Origin: baseUrl },
  });
  console.log('  OK: 4 flagships, 0 neighbor repeats, immutable cache, OG preview, new-beat AH cover & manual priority verified.');

  // ==================== 4. BROWSER PLAYHEAD & COVERS E2E ====================
  console.log('[4/6] Running Playwright Playhead lifecycle, reduced-motion, retry, warm reload & click-through checks...');
  if (CAPTURE_SHOTS) fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const browser = await chromium.launch({ executablePath: findChrome(), headless: true });

  try {
    // 4a. Slow network first entry (1280x720 RU): Playhead visible on frame 0, ZERO .mr-loading flash, delay note, clean dismiss, zero click interception
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ru-RU' });
      const page = await ctx.newPage();
      const consoleErrors = [];
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      await page.addInitScript(() => { localStorage.setItem('miray_lang_v1', 'ru'); });

      await page.route('**/api/store', async (route) => {
        await new Promise((r) => setTimeout(r, 1200));
        await route.continue();
      });

      const t0 = Date.now();
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      metrics.htmlFirstByteMs = Date.now() - t0;

      // Immediately after DOMContentLoaded, Playhead MUST be visible and .mr-loading MUST NOT exist
      const bootState = await page.evaluate(() => {
        const ph = document.getElementById('mr-boot-playhead');
        const oldLoader = document.querySelector('.mr-loading');
        const status = ph?.querySelector('[data-ph-status]')?.textContent?.trim() || '';
        const allIds = [...document.querySelectorAll('[id]')].map((el) => el.id);
        const dupIds = allIds.length - new Set(allIds).size;
        return {
          phVisible: ph ? getComputedStyle(ph).opacity !== '0' && !ph.hidden : false,
          compact: ph?.getAttribute('data-ph-compact'),
          oldLoaderCount: oldLoader ? 1 : 0,
          status,
          dupIds,
          phCount: document.querySelectorAll('#mr-boot-playhead').length,
        };
      });
      assert.equal(bootState.phVisible, true, 'Playhead must be visible on frame 0');
      assert.equal(bootState.compact, null, 'Cold first visit to / should show full Playhead intro');
      assert.equal(bootState.oldLoaderCount, 0, 'Old .mr-loading must never flash');
      assert.equal(bootState.status, 'Загрузка каталога');
      assert.equal(bootState.phCount, 1, 'Exactly one Playhead mount node');
      assert.equal(bootState.dupIds, 0, 'Zero duplicate SVG/DOM IDs');

      if (CAPTURE_SHOTS) {
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(SHOTS_DIR, 'after_playhead_1280_ru.png') });
      }

      // Wait for catalog to appear and Playhead to dismiss
      await page.waitForSelector('.miray-track-row', { timeout: 10000 });
      await page.waitForFunction(() => {
        const ph = document.getElementById('mr-boot-playhead');
        return !ph || getComputedStyle(ph).pointerEvents === 'none';
      }, { timeout: 2000 });

      // Click first beat buy button immediately -> Playhead must NOT intercept clicks!
      const firstPriceBtn = page.locator('.miray-track-row .mr-price').first();
      await firstPriceBtn.click();
      await page.waitForSelector('[role="dialog"]', { timeout: 4000 });
      await page.keyboard.press('Escape');
      assert.equal(consoleErrors.length, 0, `Console errors during slow load: ${consoleErrors.join('; ')}`);

      // Warm reload in same session -> Playhead MUST enter compact mode (no intro replay)
      await page.unroute('**/api/store');
      await page.route('**/api/store', async (route) => {
        await new Promise((r) => setTimeout(r, 450));
        await route.continue();
      });
      const tw0 = Date.now();
      await page.reload({ waitUntil: 'domcontentloaded' });
      const warmCompact = await page.evaluate(() =>
        document.getElementById('mr-boot-playhead')?.getAttribute('data-ph-compact')
      );
      assert.equal(warmCompact, 'true', 'Warm same-session reload must use compact Playhead');
      await page.waitForSelector('.miray-track-row', { timeout: 8000 });
      metrics.warmReloadReadyMs = Date.now() - tw0;
      await ctx.close();
    }

    // 4b. Fast load timing measurement (no artificial min delay!)
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ru-RU' });
      const page = await ctx.newPage();
      const tStart = Date.now();
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      const tDom = Date.now();
      await page.waitForSelector('.miray-track-row', { timeout: 8000 });
      metrics.htmlToReadyMs = Date.now() - tDom;
      assert.ok(metrics.htmlToReadyMs < 2500, `Fast response should be ready promptly without artificial delay (${metrics.htmlToReadyMs}ms)`);
      await ctx.close();
    }

    // 4c. Direct internal route /beats/xort -> compact mode with "Загрузка бита" / "Loading beat"
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US' });
      const page = await ctx.newPage();
      await page.addInitScript(() => { localStorage.setItem('miray_lang_v1', 'en'); });
      await page.route('**/api/store', async (route) => {
        await new Promise((r) => setTimeout(r, 700));
        await route.continue();
      });
      await page.goto(`${baseUrl}/beats/xort`, { waitUntil: 'domcontentloaded' });
      const routeInfo = await page.evaluate(() => ({
        compact: document.getElementById('mr-boot-playhead')?.getAttribute('data-ph-compact'),
        status: document.querySelector('#mr-boot-playhead [data-ph-status]')?.textContent?.trim(),
      }));
      assert.equal(routeInfo.compact, 'true', 'Direct internal route must use compact Playhead');
      assert.equal(routeInfo.status, 'Loading beat');
      await page.waitForSelector('.mr-detail-art', { timeout: 8000 });
      await ctx.close();
    }

    // 4d. Network error -> Retry (double click sends only 1 request -> recovers cleanly)
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ru-RU' });
      const page = await ctx.newPage();
      await page.addInitScript(() => { localStorage.setItem('miray_lang_v1', 'ru'); });
      let apiCalls = 0;
      await page.route('**/api/store', async (route) => {
        apiCalls++;
        if (apiCalls === 1) {
          await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Upstream unavailable' }) });
        } else {
          await new Promise((r) => setTimeout(r, 200));
          await route.continue();
        }
      });
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.getElementById('mr-boot-playhead')?.getAttribute('data-ph-error') === 'true', { timeout: 6000 });
      if (CAPTURE_SHOTS) {
        await page.screenshot({ path: path.join(SHOTS_DIR, 'after_playhead_error_1280_ru.png') });
      }
      // Rapid double click on Retry button
      await page.evaluate(() => {
        const btn = document.querySelector('#mr-boot-playhead [data-ph-retry]');
        btn?.click();
        btn?.click();
      });
      await page.waitForSelector('.miray-track-row', { timeout: 8000 });
      assert.equal(apiCalls, 2, `Double-clicking Retry must not trigger parallel fetches (got ${apiCalls} total calls)`);
      await ctx.close();
    }

    // 4e. Reduced motion (prefers-reduced-motion, ?motion=still, localStorage miray.motion=off)
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      await page.route('**/api/store', async (route) => {
        await new Promise((r) => setTimeout(r, 600));
        await route.continue();
      });
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      const stillAttr = await page.evaluate(() => document.documentElement.dataset.motion);
      assert.equal(stillAttr, 'off', 'prefers-reduced-motion must set html[data-motion=off]');
      if (CAPTURE_SHOTS) {
        await page.screenshot({ path: path.join(SHOTS_DIR, 'after_playhead_still_1280.png') });
      }
      await ctx.close();

      // Also verify miray.motion=off without OS reducedMotion
      const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page2 = await ctx2.newPage();
      await page2.addInitScript(() => { localStorage.setItem('miray.motion', 'off'); localStorage.setItem('miray_lang_v1', 'ru'); });
      await page2.route('**/api/store', async (route) => {
        await new Promise((r) => setTimeout(r, 600));
        await route.continue();
      });
      await page2.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      const stillLocal = await page2.evaluate(() => document.documentElement.dataset.motion);
      assert.equal(stillLocal, 'off', 'localStorage miray.motion=off must pause Playhead motion');
      await ctx2.close();
    }

    // ==================== 5. COVERS, OLD CART SYNC, FALLBACK & MULTI-VIEWPORT ====================
    console.log('[5/6] Verifying all 57 WebP cover assets, Grid overlay safety, old localStorage cart sync, fallback & 5 viewports...');

    // 5a. Decode every single WebP file in public/covers-ah/v1/ in Chromium
    {
      const allWebpPaths = walkFiles(PUBLIC_COVERS_DIR)
        .filter((f) => f.endsWith('.webp'))
        .map((f) => '/' + path.relative(path.join(ROOT, 'public'), f).replace(/\\/g, '/') + `?v=${COVER_ART_VERSION}`);
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      const decodeReport = await page.evaluate(async (urls) => {
        const broken = [];
        for (const u of urls) {
          const ok = await new Promise((resolve) => {
            const t = setTimeout(() => resolve(false), 5000);
            const img = new Image();
            img.onload = () => { clearTimeout(t); resolve(img.naturalWidth > 0 && img.naturalHeight === img.naturalWidth); };
            img.onerror = () => { clearTimeout(t); resolve(false); };
            img.src = u;
          });
          if (!ok) broken.push(u);
        }
        return { total: urls.length, broken };
      }, allWebpPaths);
      assert.equal(decodeReport.broken.length, 0, `Broken cover assets: ${decodeReport.broken.join(', ')}`);
      metrics.assetsDecoded = decodeReport.total;
      console.log(`  5a OK: ${decodeReport.total} WebP assets decoded.`);
      await ctx.close();
    }

    // 5b. Old localStorage cart cover sync (WITHOUT altering price/license!) + Broken image fallback + Grid play-button clearance
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ru-RU' });
      const page = await ctx.newPage();
      const xortRaw = apiBeats.find((b) => b.id === 'ca6aecb4-f33f-4cd4-b850-6ee051454285');
      await page.addInitScript((legacyBeat) => {
        localStorage.setItem('miray_lang_v1', 'ru');
        localStorage.setItem(
          'miray_beat_cart_v1',
          JSON.stringify([
            {
              beat: {
                ...legacyBeat,
                coverUrl: '/uploads/covers/1770000000000-oldgreen.svg',
                coverThumbUrl: undefined,
              },
              licenseKey: 'wav',
            },
          ])
        );
      }, xortRaw);

      await page.goto(`${baseUrl}/?sort=newest`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.miray-track-row', { timeout: 8000 });

      // Check list row uses clean silhouette thumb (no .mr-ah-overlay inside .miray-track-row)
      const listInfo = await page.evaluate(() => {
        const firstImg = document.querySelector('.miray-track-row .mr-cover img');
        const overlaysInList = document.querySelectorAll('.miray-track-row .mr-ah-overlay').length;
        return { src: firstImg?.getAttribute('src') || '', overlaysInList };
      });
      assert.ok(listInfo.src.includes('/covers-ah/v1/thumbs/flagship-xort.webp'), `List row must use clean thumb, got ${listInfo.src}`);
      assert.equal(listInfo.overlaysInList, 0, 'List thumbnails must never render tiny text overlays');

      await page.evaluate(() => document.querySelector('#catalog')?.scrollIntoView({ behavior: 'instant' }));
      if (CAPTURE_SHOTS) {
        await page.waitForTimeout(350);
        await page.screenshot({ path: path.join(SHOTS_DIR, 'after_catalog_list_1280_ru.png') });
      }

      // Switch to Grid view (3rd mode button: hybrid / list / grid) and verify overlay titles NEVER collide with .mr-play button
      const gridBtn = page.locator('.mr-modes button').last();
      await gridBtn.click();
      await page.waitForSelector('.mr-sleeve', { timeout: 5000 });
      await page.evaluate(async () => {
        const imgs = [...document.querySelectorAll('.mr-sleeve img')].slice(0, 8);
        await Promise.all(
          imgs.map((img) => {
            img.loading = 'eager';
            return img.complete
              ? img.decode().catch(() => {})
              : new Promise((r) => {
                  const t = setTimeout(r, 4000);
                  img.onload = () => { clearTimeout(t); r(); };
                  img.onerror = () => { clearTimeout(t); r(); };
                });
          })
        );
      });
      await page.waitForTimeout(150);
      const gridOverlap = await page.evaluate(() => {
        const cards = [...document.querySelectorAll('.mr-sleeve')];
        let overlaps = 0;
        let nonBakedChecked = 0;
        for (const card of cards.slice(0, 12)) {
          const titleEl = card.querySelector('.mr-ah-title');
          const playEl = card.querySelector('.mr-play');
          if (titleEl && playEl) {
            nonBakedChecked++;
            const tr = titleEl.getBoundingClientRect();
            const pr = playEl.getBoundingClientRect();
            // Check right edge of text content area vs left edge of play button
            // Since titleEl has padding-right: 52px, check actual text Range rects!
            const range = document.createRange();
            range.selectNodeContents(titleEl);
            const textRects = [...range.getClientRects()];
            for (const r of textRects) {
              const hitX = r.right > pr.left + 2 && r.left < pr.right - 2;
              const hitY = r.bottom > pr.top + 2 && r.top < pr.bottom - 2;
              if (hitX && hitY) overlaps++;
            }
          }
        }
        return { overlaps, nonBakedChecked };
      });
      assert.ok(gridOverlap.nonBakedChecked > 0, 'Grid should render non-flagship After Hours overlay cards');
      assert.equal(gridOverlap.overlaps, 0, 'Grid cover title text must never overlap Play button');

      if (CAPTURE_SHOTS) {
        await page.screenshot({ path: path.join(SHOTS_DIR, 'after_catalog_grid_1280_ru.png') });
      }

      // Open CartDrawer -> verify old localStorage XORT cover synced to new After Hours thumb WITHOUT changing WAV ($49.99)
      await page.locator('header button[aria-label*="Корзина"], header button:has-text("Корзина")').first().click();
      await page.waitForSelector('.cart-cover', { timeout: 5000 });
      const cartCheck = await page.evaluate(() => {
        const img = document.querySelector('.cart-cover img');
        const saved = JSON.parse(localStorage.getItem('miray_beat_cart_v1') || '[]');
        return {
          imgSrc: img?.getAttribute('src') || '',
          licenseKey: saved[0]?.licenseKey,
          wavPrice: saved[0]?.beat?.prices?.wav,
        };
      });
      assert.ok(cartCheck.imgSrc.includes('/covers-ah/v1/thumbs/flagship-xort.webp'), `Old cart cover did not sync: ${cartCheck.imgSrc}`);
      assert.equal(cartCheck.licenseKey, 'wav', 'Cart cover sync must NOT change licenseKey');
      assert.equal(cartCheck.wavPrice, 49.99, 'Cart cover sync must NOT change price');
      if (CAPTURE_SHOTS) {
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(SHOTS_DIR, 'after_cart_sync_1280_ru.png') });
      }
      await page.keyboard.press('Escape');

      // Open /beats/xort detail page
      await page.goto(`${baseUrl}/beats/xort`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.mr-detail-art img', { timeout: 6000 });
      if (CAPTURE_SHOTS) {
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(SHOTS_DIR, 'after_detail_xort_1280_ru.png') });
      }
      await ctx.close();
      console.log('  5b OK: list thumb, grid overlay, cart sync & detail verified.');
    }

    // 5c. Broken image fallback test
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      await page.route('**/covers-ah/v1/thumbs/flagship-xort.webp*', (route) => route.fulfill({ status: 404 }));
      await page.goto(`${baseUrl}/?sort=newest`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.miray-track-row .mr-cover img', { timeout: 8000 });
      await page.waitForFunction(() => {
        const img = document.querySelector('.miray-track-row .mr-cover img');
        return img && img.getAttribute('src')?.includes('fallback.webp') && img.naturalWidth > 0;
      }, { timeout: 5000 });
      await ctx.close();
      console.log('  5c OK: broken image fallback verified.');
    }

    // 5d. Multi-viewport checks (320, 360, 390, 768 — RU & EN — zero horizontal overflow + clean Playhead)
    for (const [vw, vh, langCode] of [
      [320, 640, 'en'],
      [360, 780, 'ru'],
      [390, 844, 'ru'],
      [768, 1024, 'ru'],
    ]) {
      const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, locale: langCode === 'ru' ? 'ru-RU' : 'en-US' });
      const page = await ctx.newPage();
      await page.addInitScript((lc) => { localStorage.setItem('miray_lang_v1', lc); }, langCode);

      if (CAPTURE_SHOTS && (vw === 390 || vw === 320)) {
        await page.route('**/api/store', async (route) => {
          await new Promise((r) => setTimeout(r, 900));
          await route.continue();
        });
        await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(SHOTS_DIR, `after_playhead_${vw}_${langCode}.png`) });
        await page.waitForSelector('.miray-track-row', { timeout: 8000 });
      } else {
        await page.goto(`${baseUrl}/?sort=newest`, { waitUntil: 'networkidle' });
        await page.waitForSelector('.miray-track-row', { timeout: 8000 });
      }

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 2, `Horizontal overflow at ${vw}px (${langCode}): ${overflow}px`);

      if (CAPTURE_SHOTS && (vw === 390 || vw === 320 || vw === 768)) {
        await page.evaluate(() => document.querySelector('#catalog')?.scrollIntoView({ behavior: 'instant' }));
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(SHOTS_DIR, `after_catalog_${vw}_${langCode}.png`) });
      }
      await ctx.close();
    }

    // ==================== 6. COMPARISON SHEET & 172-COVER CONTACT SHEETS ====================
    if (CAPTURE_SHOTS) {
      console.log('[6/6] Rendering 4-flagship Before/After comparison sheet & 172-beat contact sheets...');
      const { buildBespokeCoverSvg } = await import('../server/covers.js');
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
      const page = await ctx.newPage();

      // 6a. Flagship 4 Before vs After sheet
      const flagRows = [
        ['ca6aecb4-f33f-4cd4-b850-6ee051454285', 'XORT', 152, 'F Min', 'Rage'],
        ['bc3792f9-e7a2-4f26-bb17-2e86bf79e0ee', 'XG', 150, 'A Min', 'Rage'],
        ['6361d01a-1c1a-43c1-8572-011e1b75d83b', 'XAM', 168, 'E Maj', 'Rage'],
        ['5655cc5d-3ee1-44a2-903c-ffe9ddbe59ad', 'WORLDWIDE', 145, 'G Min', 'Rage'],
      ].map(([id, title, bpm, musicalKey, genre]) => {
        const beforeSvg = buildBespokeCoverSvg({ title, genre, bpm, musicalKey });
        const beforeData = 'data:image/svg+xml;base64,' + Buffer.from(beforeSvg).toString('base64');
        const afterUrl = `${baseUrl}${FLAGSHIP_COVERS_BY_ID[id].coverUrl}`;
        const thumbUrl = `${baseUrl}${FLAGSHIP_COVERS_BY_ID[id].coverThumbUrl}`;
        return { title, bpm, musicalKey, beforeData, afterUrl, thumbUrl };
      });

      await page.setViewportSize({ width: 1320, height: 1120 });
      await page.setContent(`<!doctype html><html><head><style>
        body{margin:0;background:#080707;color:#f1e8d6;font-family:system-ui,sans-serif;padding:28px;}
        h1{margin:0 0 6px;font-size:24px;letter-spacing:.06em;text-transform:uppercase;}
        p.sub{margin:0 0 22px;color:#caa86c;font:12px monospace;letter-spacing:.12em;text-transform:uppercase;}
        .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;}
        .col{display:flex;flex-direction:column;gap:12px;background:#110d0d;border:1px solid rgba(202,168,108,.24);padding:14px;border-radius:6px;}
        .lbl{font:700 11px monospace;letter-spacing:.12em;color:#caa86c;text-transform:uppercase;}
        .ttl{font:800 18px sans-serif;letter-spacing:.04em;}
        img.sq{width:100%;aspect-ratio:1;object-fit:cover;border:1px solid rgba(255,255,255,.12);display:block;}
        .thumb-row{display:flex;align-items:center;gap:10px;padding-top:4px;}
        .thumb-row img{width:54px;height:54px;object-fit:cover;border:1px solid rgba(202,168,108,.3);}
        .thumb-row span{font:11px monospace;color:#bdb2a1;}
      </style></head><body>
        <h1>MIRAY STORE — Flagship 4 Covers (Before vs After Hours)</h1>
        <p class="sub">Immutable UUID-bound 624×624 WebP + clean 200×200 silhouette thumbs</p>
        <div class="grid">
          ${flagRows
            .map(
              (r) => `<div class="col">
                <div class="ttl">${r.title}</div>
                <div class="lbl">BEFORE · Legacy Green SVG</div>
                <img class="sq" src="${r.beforeData}" />
                <div class="lbl">AFTER · After Hours 624×624 WebP</div>
                <img class="sq" src="${r.afterUrl}" />
                <div class="thumb-row">
                  <img src="${r.thumbUrl}" />
                  <span>Thumb 200×200<br/>${r.bpm} BPM · ${r.musicalKey}</span>
                </div>
              </div>`
            )
            .join('')}
        </div>
      </body></html>`, { waitUntil: 'networkidle' });
      await page.screenshot({ path: path.join(SHOTS_DIR, 'compare_flagship_4.png'), fullPage: true });

      // 6b. Contact sheets for all 172 covers (3 pages of up to 60 tiles each, 10×6 grid)
      const coversCss = fs.readFileSync(path.join(ROOT, 'src', 'covers.css'), 'utf8');
      const perPage = 60;
      const totalPages = Math.ceil(apiBeats.length / perPage);
      await page.setViewportSize({ width: 1500, height: 1120 });

      for (let p = 0; p < totalPages; p++) {
        const slice = apiBeats.slice(p * perPage, (p + 1) * perPage);
        const startNo = p * perPage + 1;
        const endNo = startNo + slice.length - 1;
        const tilesHtml = slice
          .map((b, idx) => {
            const no = String(startNo + idx).padStart(2, '0');
            const baked = b.coverBakedTypography !== false;
            const title = String(b.title || '').replace(/[<>&"]/g, '');
            const len = title.length <= 7 ? 'short' : title.length <= 14 ? 'med' : 'long';
            return `<div class="tile">
              <div class="mr-ah-cover mr-ah-cover--card" data-baked="${baked}" data-grade="${b.coverGrade ?? 0}">
                <img src="${baseUrl}${b.coverUrl}" />
                ${
                  !baked
                    ? `<span class="mr-ah-overlay"><span class="mr-ah-top"><span class="mr-ah-serial"><span class="mr-ah-dot"></span>MR / ${no}</span></span><span class="mr-ah-title" data-len="${len}" style="padding-right:4px;font-size:${len === 'short' ? '15px' : len === 'med' ? '12px' : '10px'}">${title}</span></span>`
                    : ''
                }
              </div>
              <div class="cap">#${no} ${title}</div>
            </div>`;
          })
          .join('');

        await page.setContent(`<!doctype html><html><head><style>
          ${coversCss}
          body{margin:0;background:#080707;color:#f1e8d6;font-family:system-ui,sans-serif;padding:18px;}
          h2{margin:0 0 12px;font:700 16px monospace;letter-spacing:.1em;color:#caa86c;text-transform:uppercase;}
          .sheet{display:grid;grid-template-columns:repeat(10,1fr);gap:10px;}
          .tile{display:flex;flex-direction:column;gap:4px;}
          .cap{font:10px monospace;color:#bdb2a1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
        </style></head><body>
          <h2>MIRAY AFTER HOURS — Contact Sheet ${p + 1}/${totalPages} (Beats #${startNo}–#${endNo} of ${apiBeats.length})</h2>
          <div class="sheet">${tilesHtml}</div>
        </body></html>`, { waitUntil: 'networkidle' });
        await page.screenshot({ path: path.join(SHOTS_DIR, `contact_sheet_172_p${p + 1}.png`), fullPage: true });
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  console.log('\n[PASS] Playhead & After Hours Covers suite completed successfully.');
  console.log('METRICS:', JSON.stringify(metrics));
} finally {
  serverProc.kill();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
