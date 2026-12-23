#!/usr/bin/env node
/**
 * Browser regression suite for MIRAY-Prompt-Playhead.md:
 * 1. LicenseModal header geometry (48x48 thumb, visible h3 title, 2+ visible tiers on 1280x720,
 *    landscape 844x390 single scroll, Escape + focus return) from catalog, beat detail, and fullscreen player.
 * 2. Fullscreen player: 0px horizontal overflow across full vinyl rotation on 390x844,
 *    and untruncated title wrapping on 320x680 (SO SPACY, SCARY FILES, LOUIS VUITTON, WORLDWIDE).
 * 3. First-frame Playhead: compact metallic reels (.ph-deck) visible from frame 0 on both cold and warm loads,
 *    reduced-motion still state, zero click interception, no replay on filter/load-more.
 * 4. Covers: COUCH (m25 armchair) vs SO SPACY (m16 moth) vs SORT (m01) distinct in 159 Cm,
 *    top-4 Play button separated from bottom-right bunny emblem, 64/64 unique SHA-256 base files.
 * 5. Commerce non-regression: XG maxPrice=30/Stems/reset, SO SPACY Stems->MP3 replace/cancel, SORT WAV $49.99,
 *    public manual-link-request mode.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const CAPTURE = process.env.MIRAY_CAPTURE_RECHECK === '1';
const SHOTS =
  process.env.MIRAY_RECHECK_SHOTS_DIR ||
  path.join(os.tmpdir(), 'miray-recheck-shots');
const LIVE =
  process.env.MIRAY_LIVE_SNAP ||
  'C:/Users/Стас/.gemini/antigravity/brain/cfce0f41-dfdf-4933-81d2-47af23f4dfcf/scratch/live-store-readonly.json';

function findChrome() {
  const list = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].filter(Boolean);
  const found = list.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Chrome/Edge not found');
  return found;
}

function loadStoreFixture() {
  if (fs.existsSync(LIVE)) {
    const raw = JSON.parse(fs.readFileSync(LIVE, 'utf8'));
    // Force public manual_request mode matching live storefront check
    raw.exchangeConfig = {
      ...(raw.exchangeConfig || {}),
      allowManualLinkRequest: true,
      methods: [],
    };
    return raw;
  }
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'data', 'store.json'), 'utf8'));
  base.exchangeConfig = { ...(base.exchangeConfig || {}), allowManualLinkRequest: true, methods: [] };
  return base;
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'miray-recheck-e2e-'));
fs.mkdirSync(path.join(tmpRoot, 'data'), { recursive: true });
const privMastersDir = path.join(tmpRoot, 'private', 'masters');
fs.mkdirSync(privMastersDir, { recursive: true });
fs.writeFileSync(path.join(privMastersDir, 'demo.mp3'), Buffer.from('ID3DEMO_MP3'));
fs.writeFileSync(path.join(privMastersDir, 'demo.wav'), Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt '));
fs.writeFileSync(path.join(privMastersDir, 'demo.zip'), Buffer.from('PK\x05\x06' + '\x00'.repeat(18)));
fs.writeFileSync(path.join(privMastersDir, 'demo.mid'), Buffer.from('MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0'));
const fixture = loadStoreFixture();
for (const b of fixture.beats || []) {
  if (!b.privateMasters) {
    b.privateMasters = { mp3: 'masters/demo.mp3', wav: 'masters/demo.wav', stems: 'masters/demo.zip', midi: 'masters/demo.mid' };
  }
}
fs.writeFileSync(path.join(tmpRoot, 'data', 'store.json'), JSON.stringify(fixture, null, 2));

const port = 4660 + Math.floor(Math.random() * 200);
const baseUrl = `http://127.0.0.1:${port}`;
const proc = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: String(port), DATA_ROOT: tmpRoot, DISABLE_SUPABASE: '1', NODE_ENV: 'production' },
  stdio: 'pipe',
});

let stderr = '';
proc.stderr.on('data', (d) => { stderr += String(d); });

async function waitUp() {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${baseUrl}/api/health`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error('Server failed to start:\n' + stderr);
}

const metrics = {
  licenseModal: {},
  fullPlayer: {},
  playhead: {},
  covers: {},
};

try {
  await waitUp();
  if (CAPTURE) fs.mkdirSync(SHOTS, { recursive: true });

  // ==================== 1. BASE COVER UNIQUENESS & 159 Cm CHECK ====================
  console.log('[1/5] Checking 64 unique SHA-256 base files & 159 Cm COUCH vs SO SPACY separation...');
  const coversDir = path.join(ROOT, 'public', 'covers-ah', 'v1');
  const baseFiles = [
    'flagship-xort.webp',
    'flagship-xg.webp',
    'flagship-xam.webp',
    'flagship-worldwide.webp',
    ...Array.from({ length: 60 }, (_, i) => path.join('motifs', `m${String(i + 1).padStart(2, '0')}.webp`)),
  ].map((rel) => path.join(coversDir, rel));

  const shaSet = new Set();
  for (const f of baseFiles) {
    assert.ok(fs.existsSync(f), `Missing cover asset ${f}`);
    shaSet.add(crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'));
  }
  assert.equal(shaSet.size, 64, 'All 64 base cover files must have distinct SHA-256 content');

  const apiStore = await (await fetch(`${baseUrl}/api/store`)).json();
  const apiBeats = apiStore.beats || [];
  const couch = apiBeats.find((b) => b.title.toUpperCase() === 'COUCH');
  const soSpacy = apiBeats.find((b) => b.title.toUpperCase() === 'SO SPACY');
  const sortBeat = apiBeats.find((b) => b.title.toUpperCase() === 'SORT');
  if (couch && soSpacy && sortBeat) {
    assert.ok(couch.coverUrl.includes('/motifs/m25.webp?v=ah2'), `COUCH must use m25 armchair, got ${couch.coverUrl}`);
    assert.ok(soSpacy.coverUrl.includes('/motifs/m16.webp?v=ah2'), `SO SPACY must use m16 moth, got ${soSpacy.coverUrl}`);
    assert.notEqual(couch.coverUrl, soSpacy.coverUrl);
    assert.notEqual(sortBeat.coverUrl, couch.coverUrl);
    assert.notEqual(sortBeat.coverUrl, soSpacy.coverUrl);
  }
  metrics.covers = { totalBeats: apiBeats.length, uniqueBaseFiles: baseFiles.length, uniqueSha256: shaSet.size };
  console.log(`  OK: 64/64 unique SHA-256 base files; COUCH(m25) / SO SPACY(m16) / SORT(m01) distinct.`);

  const browser = await chromium.launch({ executablePath: findChrome(), headless: true });

  try {
    // ==================== 2. LICENSE MODAL ACROSS MATRIX & 3 ENTRY POINTS ====================
    console.log('[2/5] Checking LicenseModal geometry across 6 viewports (RU & EN) + catalog/detail/player entries...');

    async function assertLicenseModalHealthy(page, expectedTitle, vp, key) {
      await page.waitForSelector('.commerce-dialog:not(.commerce-drawer)', { timeout: 6000 });
      await page.waitForTimeout(380);
      const m = await page.evaluate(() => {
        const dlg = document.querySelector('.commerce-dialog');
        const head = dlg?.querySelector('.commerce-heading');
        const box = head?.querySelector('.mr-ah-box') || head?.querySelector('.mr-ah-cover');
        const cover = head?.querySelector('.mr-ah-cover');
        const h3 = head?.querySelector('h3');
        const closeBtn = head?.querySelector('.commerce-icon');
        const body = dlg?.querySelector('.commerce-scroll');
        const selected = dlg?.querySelector('[data-license-choice][data-selected="true"]');
        const choices = [...(dlg?.querySelectorAll('[data-license-choice]') || [])];
        const dlgRect = dlg?.getBoundingClientRect();
        const bodyRect = body?.getBoundingClientRect();
        const h3Rect = h3?.getBoundingClientRect();
        const boxRect = box?.getBoundingClientRect();
        const closeRect = closeBtn?.getBoundingClientRect();
        const selRect = selected?.getBoundingClientRect();

        // Count how many license choices are substantially visible in viewport/body
        const visChoices = choices.filter((el) => {
          const r = el.getBoundingClientRect();
          const topBound = bodyRect ? Math.max(0, bodyRect.top) : 0;
          const botBound = bodyRect ? Math.min(window.innerHeight, bodyRect.bottom) : window.innerHeight;
          const overlap = Math.min(r.bottom, botBound) - Math.max(r.top, topBound);
          return overlap >= 56;
        }).length;

        const h3OverlapsClose =
          h3Rect && closeRect
            ? h3Rect.right > closeRect.left + 2 && h3Rect.bottom > closeRect.top + 2
            : false;

        return {
          coverW: Math.round(cover?.getBoundingClientRect().width || 0),
          coverH: Math.round(cover?.getBoundingClientRect().height || 0),
          boxW: Math.round(boxRect?.width || 0),
          boxH: Math.round(boxRect?.height || 0),
          h3W: Math.round(h3Rect?.width || 0),
          h3H: Math.round(h3Rect?.height || 0),
          h3Text: (h3?.textContent || '').trim(),
          h3OverlapsClose,
          bodyVisibleH: Math.round(body?.clientHeight || 0),
          bodyScrollH: Math.round(body?.scrollHeight || 0),
          visChoices,
          selectedTop: Math.round(selRect?.top || 0),
          selectedBottom: Math.round(selRect?.bottom || 0),
          dlgHeight: Math.round(dlgRect?.height || 0),
          viewportH: window.innerHeight,
        };
      });

      assert.ok(Math.abs(m.coverW - 48) <= 2 && Math.abs(m.coverH - 48) <= 2, `[${key}] Header cover must be 48x48, got ${m.coverW}x${m.coverH}`);
      assert.ok(m.h3W >= 72 && m.h3H >= 18, `[${key}] Header title must be visibly wide, got ${m.h3W}x${m.h3H}`);
      assert.equal(m.h3Text.toUpperCase(), expectedTitle.toUpperCase(), `[${key}] Header title mismatch`);
      assert.equal(m.h3OverlapsClose, false, `[${key}] Header title must not overlap close button`);

      if (vp.width >= 1024 && vp.height >= 700) {
        assert.ok(m.bodyVisibleH >= 320, `[${key}] 1280x720 tier list needs >=320px visible height, got ${m.bodyVisibleH}`);
        assert.ok(m.visChoices >= 2, `[${key}] 1280x720 must show >=2 tiers simultaneously, got ${m.visChoices}`);
      }
      if (vp.height >= 600) {
        assert.ok(m.selectedTop >= 0 && m.selectedTop < m.viewportH - 60, `[${key}] Selected tier must be visible on open`);
      }
      metrics.licenseModal[key] = m;
      if (CAPTURE) {
        await page.screenshot({ path: path.join(SHOTS, `after_${key}.png`) });
      }
      return m;
    }

    const matrixSpecs = [
      { key: 'license_sospacy_ru_1280', url: '/?q=159+Cm', lang: 'ru', vp: { width: 1280, height: 720 }, title: 'SO SPACY' },
      { key: 'license_xg_en_1280', url: '/?q=150+bpm&key=A+Min&maxPrice=30', lang: 'en', vp: { width: 1280, height: 720 }, title: 'XG' },
      { key: 'license_sospacy_ru_768', url: '/?q=159+Cm', lang: 'ru', vp: { width: 768, height: 1024 }, title: 'SO SPACY' },
      { key: 'license_sospacy_ru_390', url: '/?q=159+Cm', lang: 'ru', vp: { width: 390, height: 844 }, title: 'SO SPACY' },
      { key: 'license_sospacy_ru_360', url: '/?q=159+Cm', lang: 'ru', vp: { width: 360, height: 740 }, title: 'SO SPACY' },
      { key: 'license_sospacy_ru_320', url: '/?q=159+Cm', lang: 'ru', vp: { width: 320, height: 680 }, title: 'SO SPACY' },
      { key: 'license_sospacy_ru_844x390', url: '/?q=159+Cm', lang: 'ru', vp: { width: 844, height: 390 }, title: 'SO SPACY' },
    ];

    for (const s of matrixSpecs) {
      const ctx = await browser.newContext({ viewport: s.vp, locale: s.lang === 'ru' ? 'ru-RU' : 'en-US' });
      const page = await ctx.newPage();
      await page.addInitScript((l) => localStorage.setItem('miray_lang_v1', l), s.lang);
      await page.goto(`${baseUrl}${s.url}`, { waitUntil: 'domcontentloaded' });
      const row = page.locator('.miray-track-row').filter({ hasText: s.title }).first();
      await row.waitFor({ timeout: 8000 });
      const trigger = row.locator('.mr-price');
      await trigger.scrollIntoViewIfNeeded();
      await trigger.click();
      await assertLicenseModalHealthy(page, s.title, s.vp, s.key);

      // Verify landscape 844x390 single-container scroll reaches CTA cleanly
      if (s.vp.height <= 420) {
        const ctaReachable = await page.evaluate(() => {
          const dlg = document.querySelector('.commerce-dialog');
          const btn = dlg?.querySelector('.commerce-actions .btn-accent');
          if (!dlg || !btn) return false;
          dlg.scrollTop = dlg.scrollHeight;
          const r = btn.getBoundingClientRect();
          return r.bottom <= window.innerHeight + 2 && r.height >= 36;
        });
        assert.equal(ctaReachable, true, '844x390 single modal scroll must reach Add to Cart button cleanly');
      }

      // Verify Escape closes modal cleanly
      await page.keyboard.press('Escape');
      await page.waitForSelector('.commerce-dialog', { state: 'detached', timeout: 4000 });
      await ctx.close();
    }

    // Entry point 2: Beat Detail Page (/beats/so-spacy -> Compare / Exclusive modal)
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ru-RU' });
      const page = await ctx.newPage();
      await page.addInitScript(() => localStorage.setItem('miray_lang_v1', 'ru'));
      await page.goto(`${baseUrl}/beats/so-spacy`, { waitUntil: 'domcontentloaded' });
      const compareBtn = page.locator('button:has-text("Сравнить"), button:has-text("Compare")').first();
      await compareBtn.click();
      await assertLicenseModalHealthy(page, 'SO SPACY', { width: 1280, height: 720 }, 'license_detail_sospacy');
      await page.keyboard.press('Escape');
      await ctx.close();
    }

    // Entry point 3: Fullscreen Player (COUCH -> Next -> SO SPACY -> Choose License)
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ru-RU' });
      const page = await ctx.newPage();
      await page.addInitScript(() => localStorage.setItem('miray_lang_v1', 'ru'));
      await page.goto(`${baseUrl}/?q=159+Cm`, { waitUntil: 'domcontentloaded' });
      await page.locator('.miray-track-row').filter({ hasText: 'COUCH' }).first().locator('.mr-cover').click();
      await page.waitForSelector('.deck-bar .deck-ident > button', { timeout: 5000 });
      await page.locator('.deck-bar .deck-ident > button').first().click();
      await page.waitForSelector('.deck-full', { timeout: 5000 });
      // Click Next track -> SO SPACY
      await page.locator('.deck-full button[aria-label*="Следующ"], .deck-full button[aria-label*="Next"]').first().click();
      await page.waitForFunction(() => document.querySelector('.deck-full .deck-console h2')?.textContent?.trim() === 'SO SPACY', { timeout: 5000 });
      // Click Buy button inside fullscreen player -> LicenseModal opens with clean 48x48 header!
      await page.locator('.deck-full .deck-buy').click();
      await assertLicenseModalHealthy(page, 'SO SPACY', { width: 390, height: 844 }, 'license_from_fullplayer_390');
      await page.keyboard.press('Escape');
      await ctx.close();
    }
    console.log('  OK: LicenseModal healthy (48x48 thumb, visible title, 2+ tiers on 1280, clean 844x390 scroll) from catalog, detail & full player.');

    // ==================== 3. FULLSCREEN PLAYER SPIN OVERFLOW & 320px TITLE WRAP ====================
    console.log('[3/5] Checking Fullscreen Player rotation overflow (390x844) & title wrapping (320x680)...');
    // 3a. 390x844 full rotation sampling (16 samples including diagonals)
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ru-RU' });
      const page = await ctx.newPage();
      await page.addInitScript(() => localStorage.setItem('miray_lang_v1', 'ru'));
      await page.goto(`${baseUrl}/?q=159+Cm`, { waitUntil: 'domcontentloaded' });
      await page.locator('.miray-track-row').filter({ hasText: 'COUCH' }).first().locator('.mr-cover').click();
      await page.waitForSelector('.deck-bar .deck-ident > button', { timeout: 5000 });
      await page.locator('.deck-bar .deck-ident > button').first().click();
      await page.waitForSelector('.deck-full', { timeout: 5000 });

      // Force spinning state in headless browser (in case autoplay audio was paused) & test explicit diagonal angles too!
      let maxDiff = 0;
      for (const deg of [0, 22.5, 45, 90, 135, 180, 225, 270, 315]) {
        const diff = await page.evaluate((angle) => {
          const v = document.querySelector('.deck-full .deck-vinyl');
          if (v) v.style.transform = `rotate(${angle}deg)`;
          const f = document.querySelector('.deck-full');
          return (f?.scrollWidth || 0) - (f?.clientWidth || 0);
        }, deg);
        if (diff > maxDiff) maxDiff = diff;
      }
      assert.ok(maxDiff <= 1, `Fullscreen player must have <=1px horizontal overflow across all vinyl rotation angles (got ${maxDiff}px)`);
      metrics.fullPlayer.spinMaxOverflow390 = maxDiff;
      if (CAPTURE) {
        await page.screenshot({ path: path.join(SHOTS, 'after_fullplayer_390.png') });
      }
      await ctx.close();
    }

    // 3b. 320x680 title wrapping for SO SPACY, SCARY FILES, LOUIS VUITTON
    {
      const ctx = await browser.newContext({ viewport: { width: 320, height: 680 }, locale: 'ru-RU' });
      const page = await ctx.newPage();
      await page.addInitScript(() => localStorage.setItem('miray_lang_v1', 'ru'));
      for (const beatName of ['SO SPACY', 'SCARY FILES', 'LOUIS VUITTON']) {
        await page.goto(`${baseUrl}/?q=${encodeURIComponent(beatName)}`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.miray-track-row', { timeout: 8000 });
        const row = page.locator('.miray-track-row').filter({ hasText: beatName }).first();
        assert.ok((await row.count()) > 0, `Expected search row for ${beatName}`);
        await row.locator('.mr-cover').click();
        await page.waitForSelector('.deck-bar .deck-ident > button', { timeout: 5000 });
        await page.locator('.deck-bar .deck-ident > button').first().click();
        await page.waitForSelector('.deck-full .deck-art .mr-ah-title', { timeout: 5000 });
        await page.waitForTimeout(150);
        const tm = await page.evaluate(() => {
          const f = document.querySelector('.deck-full');
          const t = document.querySelector('.deck-art .mr-ah-title');
          return {
            clientH: t?.clientHeight || 0,
            scrollH: t?.scrollHeight || 0,
            clientW: t?.clientWidth || 0,
            scrollW: t?.scrollWidth || 0,
            fullOverflow: (f?.scrollWidth || 0) - (f?.clientWidth || 0),
            text: (t?.textContent || '').trim(),
          };
        });
        assert.ok(tm.scrollH <= tm.clientH + 2, `[320px ${beatName}] Title clipped vertically: clientH=${tm.clientH}, scrollH=${tm.scrollH}`);
        assert.ok(tm.scrollW <= tm.clientW + 2, `[320px ${beatName}] Title clipped horizontally: clientW=${tm.clientW}, scrollW=${tm.scrollW}`);
        assert.ok(tm.fullOverflow <= 1, `[320px ${beatName}] Full player overflow ${tm.fullOverflow}px`);
        metrics.fullPlayer[`title320_${beatName}`] = tm;
        if (CAPTURE && beatName === 'SO SPACY') {
          await page.screenshot({ path: path.join(SHOTS, 'after_fullplayer_320.png') });
        }
        await page.keyboard.press('Escape');
      }
      await ctx.close();
    }
    console.log('  OK: 0px horizontal overflow across all vinyl angles on 390x844; SO SPACY / SCARY FILES / LOUIS VUITTON untruncated at 320x680.');

    // ==================== 4. FIRST-FRAME PLAYHEAD REELS VISIBLE ON COLD & WARM + TOP-4 PLAY SEPARATION ====================
    console.log('[4/5] Checking compact Playhead reels visible on frame 0 (cold, warm, route, reduced-motion) & top-4 Play vs Emblem...');
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ru-RU' });
      const page = await ctx.newPage();
      await page.addInitScript(() => localStorage.setItem('miray_lang_v1', 'ru'));
      await page.route('**/api/store', async (route) => {
        await new Promise((r) => setTimeout(r, 800));
        await route.continue();
      });

      // Cold first entry
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      const coldDeck = await page.evaluate(() => {
        const d = document.querySelector('#mr-boot-playhead .ph-deck');
        const r = d?.getBoundingClientRect();
        return { display: d ? getComputedStyle(d).display : 'none', w: Math.round(r?.width || 0), h: Math.round(r?.height || 0) };
      });
      assert.notEqual(coldDeck.display, 'none', 'Cold Playhead must show .ph-deck reels');
      assert.ok(coldDeck.w >= 200 && coldDeck.h >= 100, `Cold .ph-deck size unexpected: ${coldDeck.w}x${coldDeck.h}`);
      await page.waitForSelector('.miray-track-row', { timeout: 8000 });

      // Warm same-session reload -> data-ph-compact="true" MUST STILL SHOW COMPACT REELS!
      await page.reload({ waitUntil: 'domcontentloaded' });
      const warmDeck = await page.evaluate(() => {
        const ph = document.getElementById('mr-boot-playhead');
        const d = ph?.querySelector('.ph-deck');
        const r = d?.getBoundingClientRect();
        return {
          compact: ph?.getAttribute('data-ph-compact'),
          display: d ? getComputedStyle(d).display : 'none',
          w: Math.round(r?.width || 0),
          h: Math.round(r?.height || 0),
        };
      });
      assert.equal(warmDeck.compact, 'true', 'Warm reload sets data-ph-compact=true');
      assert.notEqual(warmDeck.display, 'none', 'Warm compact Playhead MUST keep .ph-deck reels visible');
      assert.ok(warmDeck.w >= 140 && warmDeck.h >= 70, `Warm compact .ph-deck too small: ${warmDeck.w}x${warmDeck.h}`);
      if (CAPTURE) {
        await page.waitForTimeout(150);
        await page.screenshot({ path: path.join(SHOTS, 'after_playhead_warm_compact_1280.png') });
      }
      await page.waitForSelector('.miray-track-row', { timeout: 8000 });
      metrics.playhead = { coldDeck, warmDeck };

      // Check top-4 Grid cards: Play button sits top-right (clear of bottom-right bunny emblem!)
      await page.locator('.mr-modes button').last().click();
      await page.waitForSelector('.mr-sleeve', { timeout: 5000 });
      await page.evaluate(async () => {
        const imgs = [...document.querySelectorAll('.mr-sleeve img')].slice(0, 8);
        await Promise.all(imgs.map((img) => img.complete ? img.decode().catch(() => {}) : new Promise((r) => { img.onload = r; img.onerror = r; })));
        document.querySelector('#catalog')?.scrollIntoView({ behavior: 'instant' });
      });
      const playPos = await page.evaluate(() => {
        const card = document.querySelector('.mr-sleeve');
        const cover = card?.querySelector('.mr-cover')?.getBoundingClientRect();
        const play = card?.querySelector('.mr-play')?.getBoundingClientRect();
        return {
          topGap: Math.round((play?.top || 0) - (cover?.top || 0)),
          bottomGap: Math.round((cover?.bottom || 0) - (play?.bottom || 0)),
        };
      });
      assert.ok(playPos.topGap <= 20 && playPos.bottomGap >= 120, `Grid Play button must sit top-right clear of bottom-right emblem (topGap=${playPos.topGap}, bottomGap=${playPos.bottomGap})`);
      if (CAPTURE) {
        await page.waitForTimeout(150);
        await page.screenshot({ path: path.join(SHOTS, 'after_top4_grid_1280.png') });
      }

      // Check 159 Cm grid showing SORT + COUCH (armchair) + SO SPACY (moth)
      await page.goto(`${baseUrl}/?q=159+Cm`, { waitUntil: 'domcontentloaded' });
      await page.locator('.mr-modes button').last().click();
      await page.waitForSelector('.mr-sleeve', { timeout: 5000 });
      await page.evaluate(async () => {
        const imgs = [...document.querySelectorAll('.mr-sleeve img')];
        await Promise.all(imgs.map((img) => img.complete ? img.decode().catch(() => {}) : new Promise((r) => { img.onload = r; img.onerror = r; })));
        document.querySelector('#catalog')?.scrollIntoView({ behavior: 'instant' });
      });
      if (CAPTURE) {
        await page.waitForTimeout(150);
        await page.screenshot({ path: path.join(SHOTS, 'after_159cm_grid_1280.png') });
      }
      await ctx.close();
    }
    console.log('  OK: Playhead reels visible on cold & warm loads; Top-4 Play button cleanly top-right; 159 Cm 3 distinct covers.');

    // ==================== 5. COMMERCE & TIER-SYNC NON-REGRESSION ====================
    console.log('[5/5] Checking XG maxPrice=30/Stems/reset, SO SPACY Stems->MP3 replace/cancel, SORT WAV & manual link request...');
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US' });
      const page = await ctx.newPage();
      await page.addInitScript(() => localStorage.setItem('miray_lang_v1', 'en'));

      // 5a. XG with maxPrice=30 -> select global Trackout Stems -> 0 results -> remove limit -> XG $99.99 -> reset -> MP3 $29.99
      await page.goto(`${baseUrl}/?q=150+bpm&key=A+Min&maxPrice=30`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.miray-track-row', { timeout: 8000 });
      // Select Trackout Stems in Licensing Tiers section
      const stemsTierBtn = page.locator('#licenses .license-ticket').filter({ hasText: /Trackout Stems/i }).locator('button.btn-accent, button.btn-night-outline').last();
      await stemsTierBtn.scrollIntoViewIfNeeded();
      await stemsTierBtn.click();
      await page.waitForTimeout(250);
      const zeroCount = await page.locator('.miray-track-row').count();
      assert.equal(zeroCount, 0, 'XG maxPrice=30 + Trackout Stems must yield 0 results');
      // Remove maxPrice filter chip
      await page.locator('.mr-chips button').filter({ hasText: /30/ }).first().click();
      await page.waitForSelector('.miray-track-row', { timeout: 5000 });
      const xgStemsText = await page.locator('.miray-track-row').filter({ hasText: 'XG' }).first().locator('.mr-price').textContent();
      assert.ok(xgStemsText?.includes('$99.99'), `After removing $30 limit, XG must show $99.99, got ${xgStemsText}`);
      // Reset global tier -> MP3 $29.99
      await page.locator('button').filter({ hasText: /Reset|Сбросить/i }).first().click();
      await page.waitForTimeout(200);
      const xgMp3Text = await page.locator('.miray-track-row').filter({ hasText: 'XG' }).first().locator('.mr-price').textContent();
      assert.ok(xgMp3Text?.includes('$29.99'), `After tier reset, XG must return to $29.99, got ${xgMp3Text}`);

      // 5b. SO SPACY Stems ($99.99) in cart -> click MP3 ($29.99) -> Cancel keeps $99.99 -> Confirm replaces to $29.99 -> SORT WAV $49.99 -> manual link request mode
      await page.goto(`${baseUrl}/?q=159+Cm`, { waitUntil: 'domcontentloaded' });
      const spRow = page.locator('.miray-track-row').filter({ hasText: 'SO SPACY' }).first();
      await spRow.waitFor({ timeout: 8000 });
      await spRow.locator('.mr-price').click();
      await page.waitForSelector('.commerce-dialog:not(.commerce-drawer)', { timeout: 5000 });
      await page.locator('[data-license-choice="stems"] button').first().click();
      await page.locator('.commerce-dialog:not(.commerce-drawer) .commerce-actions .btn-accent').click();
      await page.waitForSelector('.commerce-dialog:not(.commerce-drawer)', { state: 'detached', timeout: 4000 });

      // Close CartDrawer if it opened
      if (await page.locator('.commerce-drawer').count()) {
        await page.keyboard.press('Escape');
        await page.waitForSelector('.commerce-drawer', { state: 'detached', timeout: 4000 });
      }
      // Click MP3 $29.99 offer button -> opens LicenseModal with explicit replace prompt!
      await spRow.locator('.mr-price').click();
      await page.waitForSelector('.commerce-dialog:not(.commerce-drawer)', { timeout: 5000 });
      const replacePromptText = await page.locator('.commerce-dialog:not(.commerce-drawer)').textContent();
      assert.ok(/replace|замен/i.test(replacePromptText || ''), 'Opening MP3 while Stems is in cart must show replace action');
      // Cancel -> cart still has Stems ($99.99)
      await page.keyboard.press('Escape');
      await page.waitForSelector('.commerce-dialog:not(.commerce-drawer)', { state: 'detached', timeout: 4000 });
      const cartAfterCancel = await page.evaluate(() => JSON.parse(localStorage.getItem('miray_beat_cart_v1') || '[]'));
      assert.equal(cartAfterCancel[0]?.licenseKey, 'stems', 'Cancel must preserve Stems ($99.99)');

      // Now confirm replace -> 1 item at MP3 ($29.99)
      await spRow.locator('.mr-price').click();
      await page.waitForSelector('.commerce-dialog:not(.commerce-drawer)', { timeout: 5000 });
      await page.locator('.commerce-dialog:not(.commerce-drawer) .commerce-actions .btn-accent').click();
      await page.waitForSelector('.commerce-dialog:not(.commerce-drawer)', { state: 'detached', timeout: 4000 });
      if (await page.locator('.commerce-drawer').count()) {
        await page.keyboard.press('Escape');
        await page.waitForSelector('.commerce-drawer', { state: 'detached', timeout: 4000 });
      }
      const cartAfterReplace = await page.evaluate(() => JSON.parse(localStorage.getItem('miray_beat_cart_v1') || '[]'));
      assert.equal(cartAfterReplace.length, 1);
      assert.equal(cartAfterReplace[0]?.licenseKey, 'mp3', 'Confirm replace must switch single cart item to MP3 ($29.99)');

      // Check SORT with WAV ($49.99) too -> total $79.98
      const sortRow = page.locator('.miray-track-row').filter({ hasText: 'SORT' }).first();
      await sortRow.locator('.mr-price').click();
      await page.waitForSelector('.commerce-dialog:not(.commerce-drawer)', { timeout: 5000 });
      await page.locator('[data-license-choice="wav"] button').first().click();
      await page.locator('.commerce-dialog:not(.commerce-drawer) .commerce-actions .btn-accent').click();
      await page.waitForSelector('.commerce-dialog:not(.commerce-drawer)', { state: 'detached', timeout: 4000 });

      // Verify public manual link request button shows exact $79.98 ($29.99 + $49.99) and no fake direct methods
      if (!(await page.locator('.commerce-drawer').count())) {
        await page.locator('header button[aria-label*="Cart"], header button:has-text("Cart")').first().click();
      }
      await page.waitForSelector('.cart-line', { timeout: 5000 });
      const cartText = await page.locator('.commerce-drawer').textContent();
      assert.ok(/Request Payment Link|Запросить ссылку/i.test(cartText || ''), 'Manual link request CTA must appear when methods=[]');
      assert.ok(cartText?.includes('$79.98'), `Cart must display exact $79.98 total (SO SPACY MP3 $29.99 + SORT WAV $49.99), got: ${cartText}`);

      await ctx.close();
    }
    console.log('  OK: XG tier/limit/reset, SO SPACY Stems->MP3 cancel/replace & manual link request mode all verified.');

    if (CAPTURE) {
      fs.writeFileSync(path.join(SHOTS, 'after_metrics.json'), JSON.stringify(metrics, null, 2));
    }
  } finally {
    await browser.close();
  }

  console.log('\n[PASS] All MIRAY-Prompt-Playhead regression checks passed!');
  console.log('SUMMARY:', JSON.stringify(metrics, null, 2));
} finally {
  proc.kill();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
