/**
 * MIRAY STORE — P1 Tier-Sync (Scenarios A & B) + P2 Cart Select & Unlimited Copy Regression Suite
 * Runs 100% isolated in a temporary DATA_ROOT with fixed test data (never touches live Supabase/store.json).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { blockExternalRequests } from './test-local-store.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miray-tier-sync-'));
process.env.DATA_ROOT = tmpDir;
process.env.DISABLE_SUPABASE = '1';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.MIRAY_SKIP_AUTOLISTEN = '1';
process.env.NODE_ENV = 'test';
process.env.APP_BASE_URL = 'http://127.0.0.1:0';

const SHOT_DIR = process.env.MIRAY_2324_SHOTS_DIR || '';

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
const { isSupabaseEnabled, mutateStore, savePrivateObject, UPLOADS_DIR } = await import('../server/storage.js');
assert.equal(isSupabaseEnabled(), false, 'Tier-sync test MUST run strictly offline without Supabase');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.writeFileSync(path.join(UPLOADS_DIR, 'tier-sync-demo.wav'), createSilentWav(6));
await savePrivateObject('masters/ts.mp3', Buffer.from('ID3TS_MP3'), 'audio/mpeg');
await savePrivateObject('masters/ts.wav', createSilentWav(1), 'audio/wav');
await savePrivateObject('masters/ts.zip', Buffer.from('PK\x05\x06' + '\x00'.repeat(18)), 'application/zip');
await savePrivateObject('masters/ts.mid', Buffer.from('MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0'), 'audio/midi');
const tsMasters = { mp3: 'masters/ts.mp3', wav: 'masters/ts.wav', stems: 'masters/ts.zip', midi: 'masters/ts.mid' };

const now = Date.now();
await mutateStore((s) => {
  // Simulate legacy RU Unlimited phrase from production store.json to verify runtime cleanup!
  const unl = (s.licenses || []).find((l) => l.key === 'unlimited');
  if (unl) {
    unl.featuresRu = [
      'Полные раздельные стемы + мастер WAV + MP3',
      'Безлимитные монетизируемые стримы и продажи',
      'Безлимитные клипы и подготовка под sync',
      'Неэксклюзивная коммерческая очистка прав',
    ];
  }
  s.beats = [
    {
      id: 'beat-sort',
      slug: 'sort',
      title: 'SORT',
      producer: 'MIRAY',
      genre: 'Rage',
      bpm: 159,
      musicalKey: 'C Min',
      mood: 'Dark',
      duration: 6,
      audioUrl: '/uploads/tier-sync-demo.wav',
      coverUrl: '/brand/cover-xg.webp',
      tags: ['Rage', 'Che'],
      typeBeat: 'Che',
      featured: true,
      status: 'active',
      plays: 120,
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
      privateMasters: tsMasters,
      waveform: Array.from({ length: 40 }, (_, i) => 0.3 + ((i * 5) % 8) * 0.06),
      createdAt: new Date(now - 1000).toISOString(),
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
      duration: 6,
      audioUrl: '/uploads/tier-sync-demo.wav',
      coverUrl: '/brand/cover-xg.webp',
      tags: ['Rage', 'Che'],
      typeBeat: 'Che',
      featured: false,
      status: 'active',
      plays: 110,
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
      privateMasters: tsMasters,
      waveform: Array.from({ length: 40 }, (_, i) => 0.25 + ((i * 7) % 9) * 0.06),
      createdAt: new Date(now - 2000).toISOString(),
    },
    {
      id: 'beat-long',
      slug: 'midnight-extended-edition-deluxe',
      title: 'MIDNIGHT EXTENDED EDITION DELUXE',
      producer: 'MIRAY',
      genre: 'Dark Trap',
      bpm: 142,
      musicalKey: 'F Min',
      mood: 'Dark',
      duration: 6,
      audioUrl: '/uploads/tier-sync-demo.wav',
      coverUrl: '/brand/cover-xg.webp',
      tags: ['Dark Trap'],
      featured: false,
      status: 'active',
      plays: 90,
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
      privateMasters: tsMasters,
      waveform: Array.from({ length: 40 }, () => 0.4),
      createdAt: new Date(now - 3000).toISOString(),
    },
  ];
  return s;
});

const server = await new Promise((resolve) => {
  const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
});
const baseUrl = `http://127.0.0.1:${server.address().port}`;

async function verifySelectNoClipping(page, selectLocator, labelForLog) {
  const result = await selectLocator.evaluate((el) => {
    const sel = /** @type {HTMLSelectElement} */ (el);
    const style = getComputedStyle(sel);
    const padL = parseFloat(style.paddingLeft) || 0;
    const padR = parseFloat(style.paddingRight) || 0;
    const available = sel.clientWidth - padL - padR;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const selectedText = sel.options[sel.selectedIndex]?.text || '';
    const textWidth = ctx.measureText(selectedText).width;
    return {
      selectedText,
      textWidth: Math.ceil(textWidth),
      available: Math.floor(available),
      fontSize: parseFloat(style.fontSize),
    };
  });
  assert.ok(result.fontSize >= 13, `${labelForLog}: readable font size (${result.fontSize}px)`);
  assert.ok(
    result.textWidth <= result.available,
    `${labelForLog}: "${result.selectedText}" (${result.textWidth}px) must fit inside select inner width (${result.available}px)`
  );
}

async function run() {
  console.log('\n=== MIRAY STORE — P1 Tier-Sync (A & B) & P2 Cart Select Suite ===');
  const browser = await chromium.launch({ executablePath: findBrowser(), headless: true });

  try {
    // ------------------------------------------------------------------
    // SCENARIO A: No price limit — SORT WAV in cart, MP3 offer vs WAV badge (320 & 1280 px, RU)
    // ------------------------------------------------------------------
    const ctxA = await browser.newContext({ viewport: { width: 320, height: 680 }, locale: 'ru-RU' });
    const pageA = await ctxA.newPage();
    await blockExternalRequests(pageA, baseUrl);
    await pageA.goto(`${baseUrl}/?q=159+Cm`, { waitUntil: 'networkidle' });
    await pageA.evaluate(() => localStorage.setItem('miray_lang_v1', 'ru'));
    await pageA.reload({ waitUntil: 'networkidle' });

    // Add SORT with WAV ($49.99), close cart
    const sortRowA = pageA.locator('.miray-track-row', { hasText: 'SORT' });
    await sortRowA.getByTestId('beat-offer-btn-beat-sort').click();
    await pageA.locator('.license-choice[data-license-choice="wav"] button.license-pick').click();
    await pageA.getByTestId('license-add-to-cart-btn').click();
    await pageA.keyboard.press('Escape');
    await pageA.waitForTimeout(180);

    // Check 320px AND 1280px button labels & aria-labels!
    for (const vp of [{ width: 320, height: 680 }, { width: 1280, height: 720 }]) {
      await pageA.setViewportSize(vp);
      await pageA.waitForTimeout(150);
      const offerBtn = sortRowA.getByTestId('beat-offer-btn-beat-sort');
      const cartBtn = sortRowA.getByTestId('in-cart-tier-badge-beat-sort');
      const offerAria = await offerBtn.getAttribute('aria-label');
      const cartAria = await cartBtn.getAttribute('aria-label');
      assert.ok(offerAria?.startsWith('MP3 · SORT · $29.99'), `${vp.width}px offer aria-label must match MP3 $29.99, got: ${offerAria}`);
      assert.ok(cartAria?.startsWith('В корзине · WAV · SORT · $49.99'), `${vp.width}px cart badge aria-label must match WAV $49.99, got: ${cartAria}`);

      if (SHOT_DIR && vp.width === 320) {
        fs.mkdirSync(SHOT_DIR, { recursive: true });
        await sortRowA.scrollIntoViewIfNeeded();
        await pageA.screenshot({ path: path.join(SHOT_DIR, 'after_scenario_a_320_ru.png') });
      }
      if (SHOT_DIR && vp.width === 1280) {
        await sortRowA.scrollIntoViewIfNeeded();
        await pageA.screenshot({ path: path.join(SHOT_DIR, 'after_scenario_a_1280_ru.png') });
      }
    }

    // Back to 320px: click MP3 $29.99 offer button -> MUST open MP3 ($29.99) + explicit replacement notice!
    await pageA.setViewportSize({ width: 320, height: 680 });
    await sortRowA.getByTestId('beat-offer-btn-beat-sort').click();
    await pageA.waitForSelector('[data-testid="license-add-to-cart-btn"]');
    assert.equal(await pageA.getByTestId('license-add-to-cart-btn').getAttribute('data-selected-tier'), 'mp3', 'Clicking MP3 $29.99 opens MP3 tier');
    const modalBtnText = await pageA.getByTestId('license-add-to-cart-btn').innerText();
    assert.ok(modalBtnText.includes('$29.99'), `Modal action shows $29.99, got: ${modalBtnText}`);
    const replaceNotice = await pageA.getByTestId('license-replace-notice').innerText();
    assert.ok(replaceNotice.includes('$49.99') && replaceNotice.includes('$29.99'), `Replacement notice shows both prices: ${replaceNotice}`);
    if (SHOT_DIR) {
      await pageA.waitForTimeout(380);
      await pageA.screenshot({ path: path.join(SHOT_DIR, 'after_scenario_a_modal_320_ru.png') });
    }

    // Cancel via Escape -> cart MUST remain unchanged (1 item: WAV $49.99)!
    await pageA.keyboard.press('Escape');
    let cartState = await pageA.evaluate(() => JSON.parse(localStorage.getItem('miray_beat_cart_v1') || '[]'));
    assert.equal(cartState.length, 1);
    assert.equal(cartState[0].licenseKey, 'wav', 'Escape leaves cart unchanged (still WAV)');

    // Click In-Cart WAV $49.99 badge -> MUST open WAV ($49.99)!
    await sortRowA.getByTestId('in-cart-tier-badge-beat-sort').click();
    await pageA.waitForSelector('[data-testid="license-add-to-cart-btn"]');
    assert.equal(await pageA.getByTestId('license-add-to-cart-btn').getAttribute('data-selected-tier'), 'wav', 'Clicking In-Cart WAV opens WAV tier');
    assert.ok((await pageA.getByTestId('license-add-to-cart-btn').innerText()).includes('$49.99'));
    // Pick MP3 inside modal then cancel via Escape -> cart STILL WAV!
    await pageA.locator('.license-choice[data-license-choice="mp3"] button.license-pick').click();
    await pageA.keyboard.press('Escape');
    cartState = await pageA.evaluate(() => JSON.parse(localStorage.getItem('miray_beat_cart_v1') || '[]'));
    assert.equal(cartState[0].licenseKey, 'wav', 'Switching tier inside modal & pressing Escape never mutates cart');

    // Now click MP3 $29.99 offer button & EXPLICITLY replace -> cart updates in-place to 1 item MP3 ($29.99) without duplicate!
    await sortRowA.getByTestId('beat-offer-btn-beat-sort').click();
    await pageA.getByTestId('license-add-to-cart-btn').click();
    await pageA.waitForTimeout(180);
    cartState = await pageA.evaluate(() => JSON.parse(localStorage.getItem('miray_beat_cart_v1') || '[]'));
    assert.equal(cartState.length, 1, 'Explicit replacement creates NO duplicate cart item');
    assert.equal(cartState[0].licenseKey, 'mp3', 'Explicit replacement updates cart to MP3');
    await ctxA.close();
    console.log('  [PASS] 1. Scenario A (320 & 1280px): offer vs in-cart sync, Escape preservation & explicit replacement verified');

    // ------------------------------------------------------------------
    // SCENARIO B: Price cap + StickyPlayer + BeatDetailPage (360 & 1280 px, RU)
    // ------------------------------------------------------------------
    const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ru-RU' });
    const pageB = await ctxB.newPage();
    await blockExternalRequests(pageB, baseUrl);
    await pageB.goto(`${baseUrl}/?q=150+bpm&key=A+Min&maxPrice=30`, { waitUntil: 'networkidle' });
    await pageB.evaluate(() => localStorage.setItem('miray_lang_v1', 'ru'));
    await pageB.reload({ waitUntil: 'networkidle' });

    // Select global Trackout ($99.99) -> 0 results -> Remove price limit -> 1 XG ($99.99) with 150 bpm & A Min preserved
    await pageB.getByTestId('select-license-tier-stems').click();
    await pageB.waitForTimeout(200);
    assert.equal(await pageB.locator('.miray-track-row').count(), 0, 'Trackout + maxPrice=30 yields 0 results');
    await pageB.getByTestId('remove-price-limit-btn').click();
    await pageB.waitForTimeout(200);
    assert.equal(await pageB.locator('.miray-track-row').count(), 1, 'Removing price limit restores 1 XG');
    assert.ok((await pageB.locator('.miray-track-row', { hasText: 'XG' }).getByTestId('beat-offer-btn-beat-xg').innerText()).includes('$99.99'));

    // Start XG playback, pause, add Trackout ($99.99), close cart, reset global tier, restore maxPrice=30
    const xgRowB = pageB.locator('.miray-track-row', { hasText: 'XG' });
    await xgRowB.locator('.mr-cover').click();
    await pageB.waitForSelector('[data-sticky-player="true"]');
    await pageB.waitForTimeout(200);
    await pageB.locator('[data-sticky-player="true"] .deck-play').click(); // pause
    await xgRowB.getByTestId('beat-offer-btn-beat-xg').click();
    await pageB.getByTestId('license-add-to-cart-btn').click();
    await pageB.keyboard.press('Escape');
    // Reset global tier & restore maxPrice=30
    await pageB.getByRole('button', { name: /Сбросить тариф/i }).click();
    await pageB.goto(`${baseUrl}/?q=150+bpm&key=A+Min&maxPrice=30`, { waitUntil: 'networkidle' });
    await pageB.locator('.miray-track-row', { hasText: 'XG' }).locator('.mr-cover').click();
    await pageB.waitForSelector('[data-sticky-player="true"]');
    await pageB.locator('[data-sticky-player="true"] .deck-play').click();

    // Switch to 360px and verify catalog offer ($29.99) vs StickyPlayer ($99.99) vs /beats/xg ($99.99)!
    await pageB.setViewportSize({ width: 360, height: 740 });
    await pageB.waitForTimeout(200);
    const xgOffer360 = pageB.locator('.miray-track-row', { hasText: 'XG' }).getByTestId('beat-offer-btn-beat-xg');
    const stickyBuy360 = pageB.getByTestId('sticky-player-buy-btn');
    assert.ok((await xgOffer360.innerText()).includes('$29.99'), 'Catalog row at maxPrice=30 offers MP3 $29.99');
    assert.ok((await stickyBuy360.innerText()).includes('$99.99'), 'StickyPlayer shows in-cart Trackout $99.99 (matches modal!)');

    // Click catalog $29.99 -> opens MP3 $29.99!
    await xgOffer360.click();
    await pageB.waitForSelector('[data-testid="license-add-to-cart-btn"]');
    assert.equal(await pageB.getByTestId('license-add-to-cart-btn').getAttribute('data-selected-tier'), 'mp3');
    assert.ok((await pageB.getByTestId('license-add-to-cart-btn').innerText()).includes('$29.99'));
    await pageB.keyboard.press('Escape');

    // Click StickyPlayer $99.99 -> opens Trackout $99.99 (with visible selected summary & scrolled into view!)
    await stickyBuy360.click();
    await pageB.waitForSelector('[data-testid="license-add-to-cart-btn"]');
    assert.equal(await pageB.getByTestId('license-add-to-cart-btn').getAttribute('data-selected-tier'), 'stems');
    assert.ok((await pageB.getByTestId('license-add-to-cart-btn').innerText()).includes('$99.99'));
    const summaryText = await pageB.getByTestId('license-selected-summary').innerText();
    assert.ok(summaryText.includes('Trackout') && summaryText.includes('$99.99'), `Selected tier named next to footer total: ${summaryText}`);
    if (SHOT_DIR) {
      await pageB.waitForTimeout(380);
      await pageB.screenshot({ path: path.join(SHOT_DIR, 'after_scenario_b_stems_modal_360_ru.png') });
    }
    await pageB.keyboard.press('Escape');

    // Open /beats/xg -> BOTH detail page CTA and StickyPlayer show $99.99 (no $99.99 vs $29.99 conflict!)
    await pageB.locator('.miray-track-row', { hasText: 'XG' }).locator('.mr-title').click();
    await pageB.waitForSelector('[data-testid="beat-detail-add-to-cart"]');
    assert.ok((await pageB.getByTestId('beat-detail-add-to-cart').innerText()).includes('$99.99'), 'Detail page CTA shows $99.99');
    assert.ok((await pageB.getByTestId('sticky-player-buy-btn').innerText()).includes('$99.99'), 'StickyPlayer on detail page also shows $99.99');
    if (SHOT_DIR) {
      await pageB.screenshot({ path: path.join(SHOT_DIR, 'after_scenario_b_detail_360_ru.png') });
    }
    // Cart STILL has Trackout $99.99 after all clicks/Escape/navigation!
    const cartB = await pageB.evaluate(() => JSON.parse(localStorage.getItem('miray_beat_cart_v1') || '[]'));
    assert.equal(cartB.length, 1);
    assert.equal(cartB[0].licenseKey, 'stems');
    await ctxB.close();
    console.log('  [PASS] 2. Scenario B (360 & 1280px): maxPrice=30, StickyPlayer & /beats/xg 100% price-synced');

    // ------------------------------------------------------------------
    // P2: Cart <select> non-clipping across 320, 360, 390, 768, 1280 (RU & EN) + Unlimited RU copy
    // ------------------------------------------------------------------
    for (const lang of ['ru', 'en']) {
      const ctxC = await browser.newContext({ viewport: { width: 320, height: 680 }, locale: lang === 'ru' ? 'ru-RU' : 'en-US' });
      const pageC = await ctxC.newPage();
      await blockExternalRequests(pageC, baseUrl);
      await pageC.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await pageC.evaluate((l) => {
        localStorage.setItem('miray_lang_v1', l);
        localStorage.setItem(
          'miray_beat_cart_v1',
          JSON.stringify([
            {
              beat: {
                id: 'beat-long',
                slug: 'midnight-extended-edition-deluxe',
                title: 'MIDNIGHT EXTENDED EDITION DELUXE',
                coverUrl: '/brand/cover-xg.webp',
                prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
              },
              licenseKey: 'stems',
              addedAt: Date.now(),
            },
            {
              beat: {
                id: 'beat-sort',
                slug: 'sort',
                title: 'SORT',
                coverUrl: '/brand/cover-xg.webp',
                prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
              },
              licenseKey: 'unlimited',
              addedAt: Date.now() - 500,
            },
          ])
        );
      }, lang);
      await pageC.reload({ waitUntil: 'networkidle' });

      // Check RU Unlimited phrase cleanup!
      if (lang === 'ru') {
        const licText = await pageC.locator('#licenses').innerText();
        assert.ok(licText.includes('Неэксклюзивные коммерческие права'), 'RU Unlimited uses natural studio Russian phrase');
        assert.ok(!licText.includes('очистка прав'), 'Legacy "очистка прав" phrase completely removed from RU UI');
      }

      // Start playback so StickyPlayer stays open while testing Cart drawer!
      await pageC.locator('[data-testid="hero-listen-btn"]').click();
      await pageC.waitForSelector('[data-sticky-player="true"]');
      await pageC.locator('[data-sticky-player="true"] .deck-play').click();

      // Open Cart drawer
      await pageC.locator('header button[aria-label*="Корзина"], header button[aria-label*="Cart"]').first().click();
      await pageC.waitForSelector('[data-testid="cart-tier-select-beat-long"]');

      for (const vp of [
        { width: 320, height: 680 },
        { width: 360, height: 740 },
        { width: 390, height: 844 },
        { width: 768, height: 1024 },
        { width: 1280, height: 720 },
      ]) {
        await pageC.setViewportSize(vp);
        await pageC.waitForTimeout(160);
        const overflowOk = await pageC.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
        assert.equal(overflowOk, true, `${lang.toUpperCase()} ${vp.width}px cart drawer zero overflow`);

        const selLong = pageC.getByTestId('cart-tier-select-beat-long');
        const selSort = pageC.getByTestId('cart-tier-select-beat-sort');
        for (const tierKey of ['mp3', 'wav', 'stems', 'unlimited']) {
          await selLong.selectOption(tierKey);
          await verifySelectNoClipping(pageC, selLong, `${lang.toUpperCase()} ${vp.width}px long-title ${tierKey}`);
        }
        await selLong.selectOption('stems');
        await selSort.selectOption('unlimited');
        await verifySelectNoClipping(pageC, selSort, `${lang.toUpperCase()} ${vp.width}px second-item unlimited`);

        if (SHOT_DIR) {
          fs.mkdirSync(SHOT_DIR, { recursive: true });
          await pageC.evaluate(() => {
            const sc = document.querySelector('.commerce-drawer .commerce-scroll');
            if (sc) sc.scrollTop = 0;
          });
          await pageC.waitForTimeout(120);
          await pageC.screenshot({
            path: path.join(SHOT_DIR, `after_cart_select_${vp.width}_${lang}.png`),
          });
        }

        // Scroll to last comment input & verify submit button reachable above viewport bottom
        const comment = pageC.getByTestId('cart-order-comment-input');
        await comment.scrollIntoViewIfNeeded();
        assert.equal(await comment.isVisible(), true, `${lang.toUpperCase()} ${vp.width}px last comment field reachable`);
        const submitBox = await pageC.getByTestId('cart-checkout-submit-btn').boundingBox();
        assert.ok(submitBox && submitBox.y + submitBox.height <= vp.height + 1, `${lang.toUpperCase()} ${vp.width}px submit button reachable`);
      }
      await ctxC.close();
    }
    console.log('  [PASS] 3. P2 Cart <select> zero clipping (all 4 tiers, 2 items, long title, open player) across 320–1280 RU & EN + Unlimited RU copy verified');
  } finally {
    await browser.close();
  }

  console.log('\n=== ALL TIER-SYNC & CART-SELECT REGRESSION CHECKS PASSED ===\n');
}

try {
  await run();
} finally {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
