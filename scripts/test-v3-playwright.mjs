import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const CHROME_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const CHROME_PATH = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME_PATH) {
  console.error('No Chrome/Edge binary found. Set PLAYWRIGHT_CHROME_PATH.');
  process.exit(1);
}

const PORT = 3059;
const BASE_URL = `http://localhost:${PORT}`;
const QA_DATA_ROOT =
  process.env.QA_DATA_ROOT ||
  'C:\\Users\\Стас\\.gemini\\antigravity\\brain\\cfce0f41-dfdf-4933-81d2-47af23f4dfcf\\scratch\\qa-v3-browser';
const SCREENSHOT_DIR =
  process.env.QA_SCREENSHOT_DIR ||
  'C:\\Users\\Стас\\.gemini\\antigravity\\brain\\cfce0f41-dfdf-4933-81d2-47af23f4dfcf';

let passed = 0;
let failed = 0;

async function step(name, fn) {
  try {
    const info = await fn();
    console.log(`  PASS  ${name}${info ? ` — ${info}` : ''}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error('       ', err instanceof Error ? err.message : err);
    failed++;
  }
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function run() {
  console.log(`=== MIRAY STORE V3 PLAYWRIGHT E2E & 11-VIEWPORT SUITE ===`);
  console.log(`Browser binary: ${CHROME_PATH}\n`);

  const serverProc = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_ROOT: QA_DATA_ROOT,
      ADMIN_PASSWORD: 'testv3admin',
      SITE_URL: BASE_URL,
      PAYMENT_SANDBOX_ENABLED: 'true',
      SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      TELEGRAM_BOT_TOKEN: '',
      EMAIL_WEBHOOK_URL: '',
      SMTP_HOST: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });

  const consoleErrors = [];
  const failedRequests = [];

  try {
    const ready = await waitForServer(BASE_URL);
    assert.ok(ready, 'Isolated QA server on :3059 did not become ready');

    // Fresh clean browser context (ZERO stored localStorage/cookies!)
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message);
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('non-existent')) {
        failedRequests.push(`${res.status()} ${res.url()}`);
      }
    });
    // Abort external third-party scripts/fonts in local QA so local tests never stall on blocked external CDNs
    await page.route(/^https?:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|telegram\.org)\//, (route) =>
      route.abort('aborted')
    );

    const gotoLocal = async (url, waitSelector = '#catalog') => {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      if (waitSelector) {
        await page.waitForSelector(waitSelector, { timeout: 10000 });
      }
      await page.waitForTimeout(150);
    };

    // 1. Clean context volume = 75%, mute/unmute, intentional 0% reload persistence
    await step('BUG 1: Clean browser context starts at 75% volume, mute/unmute restores, intentional 0% persists', async () => {
      await gotoLocal(BASE_URL);
      // Click first beat row to open sticky player
      await page.locator('#catalog .group', { hasText: 'XORT' }).first().click();
      await page.waitForSelector('[data-testid="player-volume-slider"]', { timeout: 5000 });

      const initVal = await page.locator('[data-testid="player-volume-slider"]').inputValue();
      const initPct = await page.locator('[data-testid="player-volume-percent"]').textContent();
      const ariaNow = await page.locator('[data-testid="player-volume-slider"]').getAttribute('aria-valuenow');
      assert.equal(initVal, '75', `Expected initial volume 75, got ${initVal}`);
      assert.equal(initPct?.trim(), '75%', `Expected 75%, got ${initPct}`);
      assert.equal(ariaNow, '75');

      // Mute -> 0%, Unmute -> 75%
      const muteBtn = page.locator('[data-testid="player-mute-btn"]');
      await muteBtn.click();
      assert.equal(await page.locator('[data-testid="player-volume-slider"]').inputValue(), '0');
      await muteBtn.click();
      assert.equal(await page.locator('[data-testid="player-volume-slider"]').inputValue(), '75');

      // Intentional 0% persists across reload
      await page.locator('[data-testid="player-volume-slider"]').fill('0');
      await page.locator('[data-testid="player-volume-slider"]').dispatchEvent('change');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#catalog');
      await page.locator('#catalog .group', { hasText: 'XORT' }).first().click();
      await page.waitForSelector('[data-testid="player-volume-slider"]', { timeout: 5000 });
      assert.equal(await page.locator('[data-testid="player-volume-slider"]').inputValue(), '0');

      // Restore 75% for rest of suite
      await page.locator('[data-testid="player-volume-slider"]').fill('75');
      await page.locator('[data-testid="player-volume-slider"]').dispatchEvent('change');
      return 'init=75%, mute->0%->75%, intentional 0% persisted';
    });

    // 2. Exact 1280x720 /beats/looks with XORT playing: document.elementFromPoint on center of Add to Cart!
    await step('BUG 2: 1280x720 /beats/looks with XORT playing — Add to Cart center unoccluded (elementFromPoint)', async () => {
      await page.setViewportSize({ width: 1280, height: 720 });
      await gotoLocal(BASE_URL);
      // Start playing XORT so sticky player is visible
      await page.locator('#catalog .group', { hasText: 'XORT' }).first().click();
      await page.waitForSelector('[data-sticky-player="true"]');

      // Find LOOKS via visible desktop search box so we navigate via SPA without losing sticky player
      const searchBox = page.locator('[data-sticky-filter-bar="true"] input[type="text"]:visible').first();
      await searchBox.fill('LOOKS');
      await page.waitForTimeout(250);
      await page.locator('a[href="/beats/looks"]').first().click();
      await page.waitForSelector('[data-testid="beat-detail-add-to-cart"]', { timeout: 5000 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(150);

      const hitTest = await page.evaluate(() => {
        const btn = document.querySelector('[data-testid="beat-detail-add-to-cart"]');
        const player = document.querySelector('[data-sticky-player="true"]');
        if (!btn || !player) return { ok: false, reason: 'Missing btn or player' };
        const br = btn.getBoundingClientRect();
        const pr = player.getBoundingClientRect();
        const cx = br.left + br.width / 2;
        const cy = br.top + br.height / 2;
        const topEl = document.elementFromPoint(cx, cy);
        const isInsideBtn = Boolean(topEl && (topEl === btn || btn.contains(topEl)));
        const isInsidePlayer = Boolean(topEl && player.contains(topEl));
        return {
          ok: isInsideBtn && !isInsidePlayer,
          btnTop: Math.round(br.top),
          btnBottom: Math.round(br.bottom),
          playerTop: Math.round(pr.top),
          hitTag: topEl?.tagName || 'null',
          isInsideBtn,
          isInsidePlayer,
        };
      });

      assert.ok(
        hitTest.ok,
        `Button center overlapped! btnY=${hitTest.btnTop}..${hitTest.btnBottom}, playerTop=${hitTest.playerTop}, hit=${hitTest.hitTag}`
      );

      // Click center of Add to Cart and verify LOOKS added to cart!
      await page.locator('[data-testid="beat-detail-add-to-cart"]').click();
      await page.waitForSelector('[role="dialog"]', { timeout: 4000 });
      const cartText = await page.locator('[role="dialog"]').textContent();
      assert.ok(cartText?.includes('LOOKS'), 'Expected LOOKS in CartDrawer after clicking Add to Cart');

      // Close cart drawer
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
      return `btnY=${hitTest.btnTop}..${hitTest.btnBottom} (playerTop=${hitTest.playerTop}, margin=${hitTest.playerTop - hitTest.btnBottom}px)`;
    });

    // 3. Bug 3: License priority — add XORT/XG/XAM as MP3, delete from cart, pick WAV Lease $49.99 -> ALL show $49.99!
    await step('BUG 3: Removing XORT/XG/XAM from cart + selecting global WAV Lease ($49.99) applies to ALL beats', async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate(() => {
        localStorage.removeItem('miray_beat_cart_v1');
        localStorage.removeItem('miray_beat_overrides_v2');
        localStorage.removeItem('miray_global_license_v1');
      });
      await gotoLocal(BASE_URL);

      // Add XORT, XG, XAM via License Modal with MP3 ($29.99)
      for (const beatName of ['XORT', 'XG', 'XAM']) {
        const row = page.locator('#catalog .group', { hasText: beatName }).first();
        await row.locator('button', { hasText: '$29.99' }).first().click();
        await page.waitForSelector('[role="dialog"]');
        await page.locator('[role="dialog"] button', { hasText: /Add to Cart/i }).first().click();
        await page.waitForTimeout(150);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(150);
      }

      // Open cart and delete all 3 beats
      await page.locator('header button[aria-label="Cart"]').click();
      await page.waitForSelector('[role="dialog"]');
      for (let i = 0; i < 3; i++) {
        await page.locator('[role="dialog"] button[aria-label*="Remove"]').first().click();
        await page.waitForTimeout(120);
      }
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);

      // Select WAV Lease ($49.99) in #licenses
      const wavCard = page.locator('#licenses >> text=WAV Lease').first().locator('xpath=ancestor::div[contains(@class,"rounded-3xl")]');
      await wavCard.locator('button', { hasText: /Choose|Select/i }).first().click();
      await page.waitForSelector('[data-testid="active-license-indicator"]');

      const indicatorText = await page.locator('[data-testid="active-license-indicator"]').textContent();
      assert.ok(indicatorText?.includes('WAV Lease') && indicatorText?.includes('$49.99'));

      // Check XORT, XG, XAM all show $49.99 (NOT $29.99!)
      for (const beatName of ['XORT', 'XG', 'XAM']) {
        const row = page.locator('#catalog .group', { hasText: beatName }).first();
        const rowText = await row.textContent();
        assert.ok(rowText?.includes('$49.99'), `Expected ${beatName} to display $49.99, got: ${rowText}`);
        assert.ok(!rowText?.includes('$29.99'), `${beatName} still showed stale $29.99!`);
      }

      // Reset global license
      await page.locator('[data-testid="active-license-indicator"] button').click();
      return 'XORT, XG, XAM all updated cleanly to $49.99 after cart removal';
    });

    // 4. Bug 4 & 5: Structured Search ("Rage 150 BPM" = 15, typo "SNIPR" -> similar) & #Rage = 165
    await step('BUG 4 & 5: "Rage 150 BPM" returns exact 15 beats, "SNIPR" shows separate similar section, "#Rage" returns 165', async () => {
      const searchInput = page.locator('[data-sticky-filter-bar="true"] input[type="text"]:visible').first();
      await searchInput.fill('Rage 150 BPM');
      await page.waitForTimeout(300);
      const countText = await page.locator('[data-sticky-filter-bar="true"]').textContent();
      assert.ok(countText?.includes('15 beats'), `Expected "15 beats" for Rage 150 BPM, got: ${countText}`);

      // Typo "SNIPR" -> 0 exact + separate similar section with SNIPER
      await searchInput.fill('SNIPR');
      await page.waitForTimeout(300);
      await page.waitForSelector('[data-testid="similar-search-results"]', { timeout: 3000 });
      const simText = await page.locator('[data-testid="similar-search-results"]').textContent();
      assert.ok(simText?.includes('SNIPER'), 'Expected SNIPER in separate similar results');

      // Direct URL /?tag=Rage -> 165 beats (including LOOKS!)
      await gotoLocal(`${BASE_URL}/?tag=Rage`);
      const rageText = await page.locator('[data-sticky-filter-bar="true"]').textContent();
      assert.ok(rageText?.includes('165 beats'), `Expected 165 beats for ?tag=Rage, got: ${rageText}`);
      return 'Rage 150 BPM=15, SNIPR=similar(SNIPER), ?tag=Rage=165';
    });

    // 5. Bug 6 & Pagination (20 -> 40 of 172) & Full RU Localization
    await step('BUG 6 & Pagination: 20 of 172 -> Load More -> 40 of 172 & Full RU License Translation', async () => {
      await gotoLocal(BASE_URL);
      const st20 = await page.locator('[data-testid="catalog-pagination-status"]').textContent();
      assert.ok(st20?.includes('20') && st20?.includes('172'), `Expected 20 of 172, got: ${st20}`);

      await page.locator('[data-testid="catalog-load-more"]').click();
      await page.waitForTimeout(300);
      const st40 = await page.locator('[data-testid="catalog-pagination-status"]').textContent();
      assert.ok(st40?.includes('40') && st40?.includes('172'), `Expected 40 of 172, got: ${st40}`);

      // Switch to RU
      await page.locator('header button[aria-label="Switch language"]').click();
      await page.waitForTimeout(200);
      const st40Ru = await page.locator('[data-testid="catalog-pagination-status"]').textContent();
      assert.ok(st40Ru?.includes('Показано 40 из 172 битов'), `Expected RU pagination text, got: ${st40Ru}`);
      const licTextRu = await page.locator('#licenses').textContent();
      assert.ok(licTextRu?.includes('MP3 Лицензия'), 'Expected RU MP3 Лицензия');
      assert.ok(licTextRu?.includes('До 50 000 монетизируемых прослушиваний'), 'Expected RU streams cap');
      assert.ok(licTextRu?.includes('САМЫЙ ПОПУЛЯРНЫЙ'), 'Expected RU Most Popular badge');

      // Switch back to EN
      await page.locator('header button[aria-label="Сменить язык"]').click();
      await page.waitForTimeout(150);
      return '20->40/172 verified + RU license descriptions verified';
    });

    // 6. V3 New Pages: Type Beat Collection, Beat Packs, Discover, Admin Bulk Metadata & Packs & Ranged Analytics
    await step('V3 Pages: /type-beats/che, /packs, /discover, and /admin new tabs', async () => {
      await gotoLocal(`${BASE_URL}/type-beats/che`, 'h1');
      assert.ok((await page.locator('h1').textContent())?.includes('Che Type Beats'));

      await gotoLocal(`${BASE_URL}/packs`, 'h1');
      assert.ok((await page.textContent('body'))?.includes('Rage Essentials — 3 Beats'));

      await gotoLocal(`${BASE_URL}/discover`, '[data-testid="discover-counter"]');
      assert.ok((await page.locator('[data-testid="discover-counter"]').textContent())?.includes('1 / 172'));

      await gotoLocal(`${BASE_URL}/admin`, 'input[type="password"]');
      await page.locator('input[type="password"]').fill('testv3admin');
      await page.locator('button[type="submit"]').click();
      await page.waitForSelector('button:has-text("Bulk Metadata & Tags")', { timeout: 5000 });
      await page.locator('button:has-text("Bulk Metadata & Tags")').click();
      assert.ok((await page.textContent('body'))?.includes('Scan Duplicates'));
      await page.locator('button:has-text("Beat Packs (")').click();
      assert.ok((await page.textContent('body'))?.includes('Rage Essentials — 3 Beats'));
      await page.locator('button:has-text("Sales Analytics")').click();
      assert.ok((await page.textContent('body'))?.includes('Avg Listen Time'));
      return 'All V3 storefront + admin pages loaded cleanly';
    });

    // 7. All 11 Viewports: 0 horizontal overflow + measure mobile 390x844 height + capture desktop & mobile screenshots
    await step('11 Viewports (320x568 .. 1920x1080): 0 horizontal overflow + mobile height check + screenshots', async () => {
      const viewports = [
        [320, 568],
        [360, 800],
        [375, 812],
        [390, 844],
        [414, 896],
        [430, 932],
        [768, 1024],
        [1280, 720],
        [1366, 768],
        [1440, 900],
        [1920, 1080],
      ];

      let mobile390Height = 0;
      for (const [w, h] of viewports) {
        await page.setViewportSize({ width: w, height: h });
        if (w === 320) {
          await gotoLocal(BASE_URL);
        } else {
          await page.waitForTimeout(80);
        }
        const metrics = await page.evaluate(() => {
          const offenders = [];
          const vw = window.innerWidth;
          for (const el of document.querySelectorAll('*')) {
            const r = el.getBoundingClientRect();
            if (r.right > vw + 1 && r.width > 0) {
              offenders.push(`${el.tagName}.${String(el.className).slice(0, 45)}(r=${Math.round(r.right)})`);
            }
          }
          return {
            scrollW: document.documentElement.scrollWidth,
            innerW: vw,
            scrollH: document.body.scrollHeight,
            offenders: offenders.slice(0, 5),
          };
        });
        assert.ok(
          metrics.scrollW <= metrics.innerW + 1,
          `Horizontal overflow at ${w}x${h}: scrollWidth=${metrics.scrollW} > innerWidth=${metrics.innerW} | ${metrics.offenders.join(', ')}`
        );
        if (w === 390 && h === 844) {
          mobile390Height = metrics.scrollH;
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForTimeout(150);
          await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'v3_mobile_390x844.png') });
        }
        if (w === 1440 && h === 900) {
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForTimeout(150);
          await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'v3_desktop_1440x900.png') });
        }
      }

      assert.ok(
        mobile390Height < 12000,
        `Expected paginated mobile 390x844 height << 27,147px, got ${mobile390Height}px`
      );
      return `11/11 viewports 0 overflow; 390x844 height=${mobile390Height}px (was 27,147px!)`;
    });

    await step('Zero console errors & zero failed HTTP requests (>=400)', async () => {
      assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);
      assert.equal(failedRequests.length, 0, `Failed requests: ${failedRequests.join(' | ')}`);
      return '0 console errors, 0 failed network requests';
    });

    await context.close();
  } finally {
    await browser.close();
    serverProc.kill();
  }

  console.log(`\nPLAYWRIGHT V3 E2E RESULTS: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
