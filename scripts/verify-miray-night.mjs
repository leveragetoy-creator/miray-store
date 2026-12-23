/**
 * MIRAY After Hours theme and storefront verification
 *
 * Verifies in an isolated temp DATA_ROOT (zero prod/Render impact):
 * - RU & EN layouts from 320 to 1440 pixels (no horizontal page overflow)
 * - Theatrical hero poster (brand/miray.svg + brand/stage.webp + no slogans + viewfinder)
 * - Keyboard navigation, visible focus ring (:focus-visible), '/' search shortcut, Escape closes modals
 * - BPM & key search (159, Cm) + active player track & position preserved across search/filter/cart
 * - Track switch, waveform seek, license selection & total recalculation
 * - StickyPlayer never overlaps modal Add-to-Cart button (document.elementFromPoint)
 * - Guest order + manual_request link flow + locked files before owner confirmation + /my-orders recovery
 * - Captures desktop (1440) and mobile (390 & 360) screenshots for visual inspection
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { blockExternalRequests } from './test-local-store.mjs';

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'miray-night-verify-'));
const SHOT_DIR = process.env.SHOT_DIR || path.join(TEST_ROOT, 'screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

process.env.DATA_ROOT = TEST_ROOT;
process.env.DISABLE_SUPABASE = '1';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.ADMIN_PASSWORD = 'night_test_admin_pw';
process.env.MIRAY_SKIP_AUTOLISTEN = '1';
process.env.NODE_ENV = 'test';

const {
  createDefaultStore,
  ensureDirectories,
  savePrivateObject,
  writeStore,
  AUDIO_DIR,
  COVERS_DIR,
} = await import('../server/storage.js');
const { applyExchangePaymentsMigration } = await import('../server/migrations/exchangePaymentsMigration.js');
const { setOrderEngineAdapters } = await import('../server/orderEngine.js');
const { setGrowthAdapters } = await import('../server/growthEngine.js');
const { app } = await import('../server/index.js');

const localEmails = [];
const mockEmailSender = async (_s, payload) => {
  localEmails.push(payload);
  return { deliveryMode: 'email', accepted: true, messageId: `night-${localEmails.length}` };
};
setOrderEngineAdapters({
  emailSender: mockEmailSender,
  telegramNotifier: async () => ({ ok: true, mocked: true }),
});
setGrowthAdapters({
  emailSender: mockEmailSender,
});

function makeSilentWav(seconds = 6) {
  const sampleRate = 8000;
  const numSamples = sampleRate * seconds;
  const buf = Buffer.alloc(44 + numSamples);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples, 40);
  buf.fill(128, 44);
  return buf;
}

ensureDirectories();
const wavBuf = makeSilentWav(8);
fs.writeFileSync(path.join(AUDIO_DIR, 'xort.wav'), wavBuf);
fs.writeFileSync(path.join(AUDIO_DIR, 'sort.wav'), wavBuf);
fs.writeFileSync(path.join(AUDIO_DIR, 'xg.wav'), wavBuf);
fs.writeFileSync(path.join(AUDIO_DIR, 'so-spacy.wav'), wavBuf);

const coverSvg = (title, c1, c2) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><radialGradient id="g" cx="50%" cy="42%" r="60%"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></radialGradient></defs><rect width="400" height="400" fill="url(#g)"/><rect x="18" y="18" width="364" height="364" fill="none" stroke="#cab38b" stroke-opacity="0.35"/><text x="200" y="212" text-anchor="middle" fill="#f2eade" font-family="Times New Roman,serif" font-size="38" font-weight="700">${title}</text></svg>`;

fs.writeFileSync(path.join(COVERS_DIR, 'xort.svg'), coverSvg('XORT', '#6d1c19', '#0c0808'));
fs.writeFileSync(path.join(COVERS_DIR, 'sort.svg'), coverSvg('SORT', '#3a241f', '#0a0909'));
fs.writeFileSync(path.join(COVERS_DIR, 'xg.svg'), coverSvg('XG', '#293236', '#0a0a0b'));
fs.writeFileSync(path.join(COVERS_DIR, 'so-spacy.svg'), coverSvg('SO SPACY', '#491b2b', '#090708'));

const privMp3Key = await savePrivateObject('masters/xort.mp3', Buffer.from('ID3NIGHTTESTMP3'), 'audio/mpeg');
const privWavKey = await savePrivateObject('masters/xort.wav', wavBuf, 'audio/wav');
const privStemsKey = await savePrivateObject('masters/xort-stems.zip', Buffer.from('PK\x05\x06' + '\x00'.repeat(18)), 'application/zip');
const privMidiKey = await savePrivateObject('masters/xort.mid', Buffer.from('MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0'), 'audio/midi');
const nightMasters = { mp3: privMp3Key, wav: privWavKey, stems: privStemsKey, midi: privMidiKey };

const seed = createDefaultStore();
seed.settings.storeName = 'MIRAY';
seed.settings.heroAnimationEnabled = true;
seed.beats = [
  {
    id: 'beat-xort',
    slug: 'xort',
    title: 'XORT',
    producer: 'MIRAY',
    genre: 'Rage',
    bpm: 152,
    musicalKey: 'F Min',
    mood: 'Dark',
    typeBeat: 'Che',
    tags: ['Rage', 'Che', 'Underground'],
    duration: 8,
    coverUrl: '/uploads/covers/xort.svg',
    audioUrl: '/uploads/audio/xort.wav',
    waveform: Array.from({ length: 64 }, (_, i) => 0.25 + 0.65 * Math.abs(Math.sin(i * 0.42))),
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
    privateMasters: nightMasters,
    deliveryAssets: { mp3: { storageKey: privMp3Key, fileName: 'XORT.mp3', sizeBytes: 15 }, wav: { storageKey: privWavKey, fileName: 'XORT.wav', sizeBytes: wavBuf.length } },
    featured: true,
    status: 'active',
    plays: 12,
    likesCount: 2,
    createdAt: new Date(Date.now() - 1000).toISOString(),
  },
  {
    id: 'beat-sort',
    slug: 'sort',
    title: 'SORT',
    producer: 'MIRAY',
    genre: 'Rage',
    bpm: 159,
    musicalKey: 'C Min',
    mood: 'Aggressive',
    typeBeat: 'Che',
    tags: ['Rage', 'Che'],
    duration: 8,
    coverUrl: '/uploads/covers/sort.svg',
    audioUrl: '/uploads/audio/sort.wav',
    waveform: Array.from({ length: 64 }, (_, i) => 0.2 + 0.72 * Math.abs(Math.cos(i * 0.35))),
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
    privateMasters: nightMasters,
    deliveryAssets: { mp3: { storageKey: privMp3Key, fileName: 'SORT.mp3', sizeBytes: 15 } },
    featured: false,
    status: 'active',
    plays: 9,
    likesCount: 1,
    createdAt: new Date(Date.now() - 2000).toISOString(),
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
    typeBeat: 'Yeat',
    tags: ['Rage', 'Yeat'],
    duration: 8,
    coverUrl: '/uploads/covers/xg.svg',
    audioUrl: '/uploads/audio/xg.wav',
    waveform: Array.from({ length: 64 }, (_, i) => 0.3 + 0.6 * Math.abs(Math.sin(i * 0.6))),
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
    privateMasters: nightMasters,
    deliveryAssets: { mp3: { storageKey: privMp3Key, fileName: 'XG.mp3', sizeBytes: 15 } },
    featured: false,
    status: 'active',
    plays: 8,
    likesCount: 0,
    createdAt: new Date(Date.now() - 3000).toISOString(),
  },
  {
    id: 'beat-so-spacy',
    slug: 'so-spacy',
    title: 'SO SPACY',
    producer: 'MIRAY',
    genre: 'Dark Trap',
    bpm: 159,
    musicalKey: 'C Min',
    mood: 'Atmospheric',
    typeBeat: 'Playboi Carti',
    tags: ['Dark Trap', 'Carti'],
    duration: 8,
    coverUrl: '/uploads/covers/so-spacy.svg',
    audioUrl: '/uploads/audio/so-spacy.wav',
    waveform: Array.from({ length: 64 }, (_, i) => 0.22 + 0.68 * Math.abs(Math.sin(i * 0.25 + 1))),
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
    privateMasters: nightMasters,
    deliveryAssets: { mp3: { storageKey: privMp3Key, fileName: 'SO_SPACY.mp3', sizeBytes: 15 } },
    featured: false,
    status: 'active',
    plays: 7,
    likesCount: 0,
    createdAt: new Date(Date.now() - 4000).toISOString(),
  },
];
applyExchangePaymentsMigration(seed);
// Keep manual_request flow active (no direct links configured -> tests manual link request end-to-end!)
seed.exchangeSettings.allowManualLinkRequest = true;
seed.exchangeSettings.methods.stripe.enabled = false;
seed.exchangeSettings.methods.paypal.enabled = false;
writeStore(seed);

const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;
console.log(`\n=== MIRAY NIGHT VISUAL & FUNCTIONAL VERIFICATION (${baseUrl}) ===\n`);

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
  page.setDefaultTimeout(12000);
  await blockExternalRequests(page, baseUrl);

  const ensureLang = async (lang) => {
    await page.evaluate((l) => localStorage.setItem('miray_lang_v1', l), lang);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#full-catalog-list');
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.waitForTimeout(620);
  };

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#full-catalog-list');
  await ensureLang('ru');

  // 1. Hero poster composition + brand assets loaded + no slogan
  const heroCheck = await page.evaluate(() => {
    const img = document.querySelector('#hero-heading img');
    const stageBg = document.querySelector('.miray-stage-bg');
    const bodyText = document.body.textContent || '';
    const bgImg = stageBg ? getComputedStyle(stageBg).backgroundImage : '';
    return {
      hasWordmark: Boolean(img && img.getAttribute('src')?.includes('/brand/miray.svg') && img.naturalWidth > 0),
      hasStageWebp: bgImg.includes('/brand/stage.webp'),
      hasSlogan: /Find your sound|Own your next hit/i.test(bodyText),
      hasDarkTrapRage: Boolean(document.querySelector('.booth-genre')) || /RAGE BEATS/i.test(bodyText),
    };
  });
  assert.equal(heroCheck.hasWordmark, true, 'MIRAY SVG wordmark renders cleanly');
  assert.equal(heroCheck.hasStageWebp, true, 'Stage WebP portrait background renders');
  assert.equal(heroCheck.hasSlogan, false, 'Old hero slogan removed');
  assert.equal(heroCheck.hasDarkTrapRage, false, 'DARK TRAP / RAGE BEATS branding subtitle removed');
  console.log('  [PASS] 1. Hero theatrical poster composition & brand assets verified');

  // Capture Desktop 1440 RU
  await page.screenshot({ path: path.join(SHOT_DIR, 'night_desktop_1440_ru.png') });

  await page.evaluate(async () => {
    const img = new Image();
    img.src = '/brand/studio.webp';
    await img.decode();
  });
  const sceneButton = page.getByTestId('stage-scene');
  const motionButton = page.getByTestId('stage-motion');
  await sceneButton.click();
  await page.waitForSelector('[data-scene="portrait"]');
  await page.waitForTimeout(740);
  await page.screenshot({path: path.join(SHOT_DIR, 'portrait.png')});
  await sceneButton.click();
  await page.waitForSelector('[data-scene="studio"]');
  await motionButton.click();
  await page.waitForSelector('html[data-motion="off"]');
  assert.equal(await page.locator('.booth-dust').count(), 0);
  await ensureLang('ru');
  assert.equal(await page.locator('html').getAttribute('data-motion'), 'off');
  await motionButton.click();
  await page.waitForSelector('.booth-dust');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('html[data-motion="off"]');
  assert.equal(await page.locator('.booth-dust').count(), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForSelector('html[data-motion="on"]');
  const filterToggle = page.getByTestId('desktop-filters-toggle');
  assert.equal(await filterToggle.getAttribute('aria-expanded'), 'false');
  await filterToggle.click();
  await page.waitForSelector('#mr-expanded-filters[aria-hidden="false"] select');
  await filterToggle.click();
  await page.waitForSelector('#mr-expanded-filters[aria-hidden="true"]');
  await page.locator('.house-profile').click();
  await page.waitForSelector('.pass-login');
  await page.waitForTimeout(410);
  await page.screenshot({path: path.join(SHOT_DIR, 'login.png')});
  await page.keyboard.press('Escape');
  await page.waitForSelector('.pass-login', {state:'detached'});
  console.log('  [PASS] Scene swap, persistent motion preference, reduced motion, desktop filters & sign-in panel');

  // 2. Check responsive viewports in RU & EN for zero overflow & clean rendering
  for (const lang of ['ru', 'en']) {
    await ensureLang(lang);
    for (const [w, h] of [
      [1440, 900],
      [1120, 800],
      [980, 960],
      [768, 1024],
      [720, 880],
      [390, 844],
      [360, 740],
      [320, 690],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(180);
      const overflow = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        heroVisible: Boolean(document.querySelector('[data-testid="hero-listen-btn"]')?.getBoundingClientRect().height),
      }));
      if (overflow.scrollW > overflow.clientW + 1) {
        await page.screenshot({path: path.join(SHOT_DIR, 'overflow.png')});
        console.log('Overflow candidates', await page.evaluate(() =>
          Array.from(document.querySelectorAll('body *')).filter(el =>
            el.getBoundingClientRect().right > window.innerWidth + 2 && el.clientWidth > 100)
            .filter(el => {
              let parent = el.parentElement;
              while (parent && parent !== document.body) {
                if (getComputedStyle(parent).overflowX !== 'visible') return false;
                parent = parent.parentElement;
              }
              return true;
            })
            .slice(0, 16).map(el => [el.tagName, el.getAttribute('class')?.slice(0,92), el.clientWidth, el.getBoundingClientRect().right])));
      }
      assert.ok(
        overflow.scrollW <= overflow.clientW + 1,
        `No horizontal overflow at ${w}x${h} (${lang}): scrollW=${overflow.scrollW}, clientW=${overflow.clientW}`
      );
      assert.equal(overflow.heroVisible, true, `Hero CTA visible at ${w}x${h} (${lang})`);
      if (w === 768 && lang === 'ru') await page.screenshot({ path: path.join(SHOT_DIR, 'tablet.png') });
      if (w === 390 && lang === 'ru') {
        await page.screenshot({ path: path.join(SHOT_DIR, 'night_mobile_390_ru.png') });
      }
      if (w === 360 && lang === 'en') {
        await page.screenshot({ path: path.join(SHOT_DIR, 'night_mobile_360_en.png') });
      }
      if (w === 1440 && lang === 'en') {
        await page.screenshot({ path: path.join(SHOT_DIR, 'night_desktop_1440_en.png') });
      }
    }
  }
  await page.locator('.house-hamburger').click();
  await page.waitForSelector('#house-menu[open]');
  await page.waitForTimeout(380);
  await page.screenshot({path: path.join(SHOT_DIR, 'menu_320.png')});
  await page.keyboard.press('Escape');
  await page.waitForSelector('#house-menu[open]', {state:'hidden'});
  await page.getByTestId('mobile-filters-open-btn').click();
  await page.getByTestId('mobile-filters-close-btn').click();
  console.log('  [PASS] 2. RU & EN verified across 320–1440 (zero horizontal overflow), mobile menu & filters');

  // 3. Keyboard shortcut '/', focus-visible, player persistence across search/filter/cart, seek & track switch
  await page.setViewportSize({ width: 1440, height: 900 });
  await ensureLang('ru');

  // Start playback from Hero button
  await page.locator('[data-testid="hero-listen-btn"]').click();
  await page.waitForSelector('[data-sticky-player="true"]');
  await page.waitForTimeout(350);

  // Seek on sticky player waveform to ~40%
  const stickyWave = page.locator('[data-sticky-player="true"] [role="slider"][aria-label="Шкала перемотки звуковой волны"]');
  const waveBox = await stickyWave.boundingBox();
  assert.ok(waveBox && waveBox.width > 50, 'Sticky player waveform visible');
  await page.mouse.click(waveBox.x + waveBox.width * 0.4, waveBox.y + waveBox.height / 2);
  await page.waitForTimeout(250);
  const pctAfterSeek = Number(await stickyWave.getAttribute('aria-valuenow') || '0');
  assert.ok(pctAfterSeek >= 25, `Seek updated waveform progress (${pctAfterSeek}%)`);

  // Press '/' shortcut to focus search, search by BPM + key ("159 Cm") -> finds SORT & SO SPACY while keeping active player track & position!
  await page.keyboard.press('Tab');
  const focusOutline = await page.evaluate(() => {
    const el = document.activeElement;
    return el ? getComputedStyle(el).outlineStyle : '';
  });
  assert.ok(focusOutline && focusOutline !== 'none', `Visible keyboard focus ring active (${focusOutline})`);

  await page.keyboard.press('/');
  await page.keyboard.type('159 Cm');
  await page.waitForTimeout(350);
  const searchRows = await page.locator('#catalog .miray-track-row').count();
  assert.equal(searchRows, 2, 'Search "159 Cm" narrows to exact 2 tracks (SORT & SO SPACY)');

  const activeTrackAfterSearch = await page.locator('[data-sticky-player="true"]').textContent();
  assert.ok(activeTrackAfterSearch?.includes('XORT'), 'Active player track XORT preserved during search');
  const pctAfterSearch = Number(await stickyWave.getAttribute('aria-valuenow') || '0');
  assert.ok(pctAfterSearch >= 25, `Audio playback position preserved during search/filter (${pctAfterSearch}%)`);

  // Clear search and test Next track
  await page.locator('button[aria-label*="Очистить"]:visible, button[aria-label*="Clear"]:visible').first().click();
  await page.waitForTimeout(250);
  await page.locator('[data-sticky-player="true"] button[aria-label*="Следующий"], [data-sticky-player="true"] button[aria-label*="Next"]').first().click();
  await page.waitForTimeout(250);
  const nextTrackText = await page.locator('[data-sticky-player="true"]').textContent();
  assert.ok(nextTrackText?.includes('SORT'), 'Next track switched player to SORT');
  console.log('  [PASS] 3. Keyboard "/", focus ring, BPM+Key search, seek & player persistence verified');

  await page.screenshot({path: path.join(SHOT_DIR, 'catalog-player.png')});
  // 4. Open License Modal with active StickyPlayer on mobile (390x844), check elementFromPoint & Escape close
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  const xortPriceBtn = page.locator('#catalog .miray-track-row').first().locator('button').filter({ hasText: /\$/ }).first();
  await xortPriceBtn.scrollIntoViewIfNeeded();
  await xortPriceBtn.click();
  await page.waitForSelector('[data-testid="license-add-to-cart-btn"]');

  // Verify Escape closes modal cleanly
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  assert.equal(await page.locator('[data-testid="license-add-to-cart-btn"]').count(), 0, 'Escape closed license modal');

  // Reopen, choose WAV ($49.99), verify Add-to-Cart center is NOT overlapped by StickyPlayer!
  await xortPriceBtn.click();
  await page.waitForSelector('[data-testid="license-add-to-cart-btn"]');
  await page.locator('[role="dialog"]').getByText(/WAV/i).first().click();
  await page.waitForTimeout(340);
  await page.screenshot({path: path.join(SHOT_DIR, 'license.png')});
  const hitCheck = await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="license-add-to-cart-btn"]');
    if (!btn) return { ok: false };
    const r = btn.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const topEl = document.elementFromPoint(cx, cy);
    return {
      ok: Boolean(topEl && (topEl === btn || btn.contains(topEl))),
      text: btn.textContent?.trim(),
      topTag: topEl?.tagName,
    };
  });
  assert.equal(hitCheck.ok, true, `Add to Cart center clickable and not overlapped by StickyPlayer (topTag=${hitCheck.topTag})`);
  assert.ok(hitCheck.text?.includes('49.99'), `License price updated to $49.99 (${hitCheck.text})`);

  await page.locator('[data-testid="license-add-to-cart-btn"]').click();
  await page.waitForSelector('[data-testid="cart-checkout-submit-btn"]');
  await page.waitForTimeout(200);

  // Verify single consolidated notice in Cart + short placeholders + total recalculation
  const cartCheck = await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const notice = dialog?.querySelector('[data-testid="cart-manual-verification-notice"]');
    const comment = dialog?.querySelector('[data-testid="cart-order-comment-input"]');
    return {
      noticeCount: dialog?.querySelectorAll('[data-testid="cart-manual-verification-notice"]').length || 0,
      noticeText: notice?.textContent?.trim() || '',
      commentPlaceholder: comment?.getAttribute('placeholder') || '',
      dialogText: dialog?.textContent || '',
    };
  });
  assert.equal(cartCheck.noticeCount, 1, 'Single consolidated cart explanation block');
  assert.ok(cartCheck.noticeText.includes('странице заказа') && cartCheck.noticeText.includes('PDF'), 'Cart manual-request notice explains link location & owner confirmation -> files + PDF');
  assert.ok(cartCheck.commentPlaceholder.length <= 16, `Short comment placeholder (${cartCheck.commentPlaceholder})`);
  assert.ok(cartCheck.dialogText.includes('$49.99'), 'Cart displays recalculated WAV total $49.99');

  await page.screenshot({ path: path.join(SHOT_DIR, 'night_cart_390_ru.png') });
  console.log('  [PASS] 4. Escape close, elementFromPoint above StickyPlayer, WAV recalc & consolidated cart copy verified');

  // 5. Submit guest manual_request order -> verify locked files before owner confirmation -> verify /my-orders recovery!
  await page.locator('[role="dialog"] input[placeholder*="никнейм"], [role="dialog"] input[placeholder*="artist"]').first().fill('Night Artist');
  await page.locator('[role="dialog"] input[type="email"]').first().fill('night.buyer@example.test');
  await page.locator('[data-testid="cart-checkout-submit-btn"]').click();
  await page.waitForURL(/\/order\/MR-/);
  await page.waitForTimeout(350);

  await page.screenshot({path: path.join(SHOT_DIR, 'order-status.png')});
  const orderUrl = page.url();
  const orderCode = orderUrl.match(/\/order\/(MR-\d+)/)?.[1];
  assert.ok(orderCode, `Guest manual_request order created (${orderCode})`);
  const orderText = await page.textContent('body');
  assert.ok(/Ожидает ссылку|Awaiting link|ссылка/i.test(orderText || ''), 'Order page shows manual link waiting status');

  // Verify API strictly locks files & contract PDF before owner confirmation
  const accessToken = new URL(orderUrl).searchParams.get('access') || '';
  const statusRes = await fetch(`${baseUrl}/api/exchange/orders/${orderCode}?access=${encodeURIComponent(accessToken)}`);
  assert.equal(statusRes.status, 200);
  const statusBody = await statusRes.json();
  assert.equal(statusBody.order.paymentState, 'awaiting_link', 'Order is awaiting_link');
  assert.equal(statusBody.order.deliveryState, 'not_started', 'Delivery strictly not_started before owner confirmation');
  assert.equal((statusBody.order.deliverables || []).length, 0, 'Zero deliverables exposed before confirmation');
  const pdfBlock = await fetch(`${baseUrl}/api/orders/${statusBody.order.id}/contract/0.pdf?access=${encodeURIComponent(accessToken)}`);
  assert.ok(pdfBlock.status === 401 || pdfBlock.status === 403, `Contract PDF strictly blocked before payment (status=${pdfBlock.status})`);

  // Verify /my-orders recovery flow via OTP email code
  await page.goto(`${baseUrl}/my-orders`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[type="email"]');
  await page.locator('input[type="email"]').fill('night.buyer@example.test');
  await page.locator('button[type="submit"]').click();
  await page.waitForTimeout(300);
  const otpMail = [...localEmails].reverse().find((m) => String(m.to).includes('night.buyer@example.test'));
  const codeMatch = String(otpMail?.text || otpMail?.html || '').match(/\b(\d{6})\b/);
  assert.ok(codeMatch, 'OTP recovery email captured');
  await page.locator('input[inputmode="numeric"], input[maxlength="6"], input[type="text"]').first().fill(codeMatch[1]);
  await page.locator('button[type="submit"]').click();
  await page.waitForTimeout(350);
  const historyText = await page.textContent('body');
  assert.ok(historyText?.includes(orderCode), `/my-orders recovery displays guest order ${orderCode}`);
  console.log(`  [PASS] 5. Guest manual_request order (${orderCode}), locked files (403), and /my-orders OTP recovery verified`);

  await page.goto(baseUrl + '/admin', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#studio-password');
  await page.waitForTimeout(350);
  await page.screenshot({path: path.join(SHOT_DIR, 'studio-gate.png')});
  await page.locator('#studio-password').fill(process.env.ADMIN_PASSWORD);
  await page.locator('.studio-gate button[type="submit"]').click();
  await page.waitForSelector('.studio-workspace');
  for (const width of [390, 1440]) {
    await page.setViewportSize({width, height: 900});
    await page.waitForTimeout(380);
    await page.screenshot({path: path.join(SHOT_DIR, 'studio-' + width + '.png')});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Studio overflow at ' + width);
  }
  await page.goto(baseUrl, {waitUntil:'domcontentloaded'});
  await page.getByTestId('hero-next').click();
  await page.waitForSelector('.booth-cue strong:text-is("SORT")');
  await page.getByTestId('hero-prev').click();
  await page.waitForSelector('.booth-cue strong:text-is("XORT")');
  await page.locator('.deck-ident > button').first().click();
  await page.waitForSelector('.deck-full');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.deck-full', {state:'hidden'});
  console.log('  [PASS] 6. Studio test login, responsive layout, hero queue and expanded player verified');
  console.log(`\n✅ ALL MIRAY AFTER HOURS VERIFICATION CHECKS PASSED!`);
  console.log(`   Screenshots saved to: ${SHOT_DIR}\n`);
} finally {
  await browser.close();
  server.close();
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
}
