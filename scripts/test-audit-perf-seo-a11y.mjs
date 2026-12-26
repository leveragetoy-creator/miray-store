import assert from 'node:assert/strict';
import fs from 'node:fs';
import { blockExternalRequests, isolateStore, localBrowser, serveLocalStore } from './test-local-store.mjs';

const tempRoot = isolateStore('miray-audit-perf-seo-');
process.env.ADMIN_PASSWORD = 'audit-perf-seo-pass';

const { initStorage, mutateStore } = await import('../server/storage.js');
const { app } = await import('../server/index.js');

await initStorage();
await mutateStore((s) => {
  s.beats = [
    {
      id: 'b-audit-1',
      slug: 'siren',
      title: 'SIREN',
      producer: 'MIRAY',
      genre: 'Rage',
      bpm: 155,
      musicalKey: 'Cm',
      mood: 'Dark',
      tags: ['Che', 'Rage'],
      duration: 138,
      audioUrl: '/uploads/preview.mp3',
      coverUrl: '/covers-ah/v1/flagship-xort.webp?v=ah2',
      coverThumbUrl: '/covers-ah/v1/thumbs/flagship-xort.webp?v=ah2',
      waveform: Array.from({ length: 48 }, (_, i) => 0.3 + ((i * 5) % 60) / 100),
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
      privateMasters: {},
      status: 'active',
      featured: true,
      plays: 10,
      createdAt: new Date().toISOString(),
    },
  ];
  // Simulate legacy Supabase license strings containing 320kbps to verify client normalization!
  const mp3Tier = (s.licenses || []).find((l) => l.key === 'mp3');
  if (mp3Tier) {
    mp3Tier.format = 'Untagged MP3 (320kbps)';
    mp3Tier.formatRu = 'MP3 без тегов (320 кбит/с)';
    mp3Tier.features = ['Untagged High-Quality MP3 (320kbps)', 'Up to 50,000 Monetized Streams'];
    mp3Tier.featuresRu = ['MP3 высокого качества без тегов (320 кбит/с)', 'До 50 000 монетизируемых прослушиваний'];
  }
  return s;
});

const { server, base: baseUrl } = await serveLocalStore(app);
const browser = await localBrowser();

try {
  // 1. SSR HTML & static asset checks
  const homeRes = await fetch(`${baseUrl}/`);
  assert.equal(homeRes.status, 200);
  const homeHtml = await homeRes.text();
  assert.ok(!homeHtml.includes('telegram-widget.js'), 'Homepage HTML must NOT load telegram-widget.js');
  assert.ok(!homeHtml.includes('og-cover.svg'), 'Homepage HTML must NOT use SVG og:image');
  assert.ok(homeHtml.includes('/brand/og-cover.jpg'), 'Homepage uses raster /brand/og-cover.jpg');
  assert.ok(homeHtml.includes('property="og:image:width" content="1200"'), 'og:image:width=1200 present');
  assert.ok(homeHtml.includes('property="og:image:height" content="630"'), 'og:image:height=630 present');
  assert.ok(homeHtml.includes('name="twitter:image"'), 'twitter:image present');
  assert.ok(homeHtml.includes('rel="manifest" href="/manifest.webmanifest"'), 'manifest link present');

  const ogRes = await fetch(`${baseUrl}/brand/og-cover.jpg`);
  assert.equal(ogRes.status, 200);
  assert.ok((ogRes.headers.get('content-type') || '').includes('image/jpeg'));
  assert.ok((await ogRes.arrayBuffer()).byteLength > 20_000, 'og-cover.jpg is a real raster JPEG');

  const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
  assert.equal(manifestRes.status, 200);
  assert.ok((manifestRes.headers.get('content-type') || '').includes('manifest+json'));
  const manifest = await manifestRes.json();
  assert.equal(manifest.short_name, 'MIRAY');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  for (const icon of manifest.icons) {
    const iconRes = await fetch(`${baseUrl}${icon.src}`);
    assert.equal(iconRes.status, 200, `Icon ${icon.src} returns 200`);
    assert.ok((iconRes.headers.get('content-type') || '').includes('image/png'));
  }

  // 2. Private routes: X-Robots-Tag + <meta name="robots" content="noindex, nofollow"> + private title
  for (const [route, expectedTitle] of [
    ['/admin', 'Producer Studio'],
    ['/my-orders', 'My Orders'],
    ['/order/MR-1042', 'Order Status'],
    ['/offer/sample-token', 'Exclusive Offer'],
    ['/checkout/success', 'Checkout'],
  ]) {
    const res = await fetch(`${baseUrl}${route}`);
    assert.equal(res.status, 200, `${route} returns 200`);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow', `${route} X-Robots-Tag header`);
    const html = await res.text();
    assert.ok(html.includes('<meta name="robots" content="noindex, nofollow" />'), `${route} has meta robots noindex`);
    assert.ok(html.includes(`<title>${expectedTitle}`), `${route} has accurate title (${expectedTitle})`);
  }

  // 3. Browser checks: zero telegram.org request on homepage, real H1 text, no 320kbps over-promise, >=44px mobile tags
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const requestedExternal = [];
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseUrl || url.protocol === 'data:' || url.protocol === 'blob:') {
      return route.continue();
    }
    requestedExternal.push(url.href);
    return route.abort();
  });
  const page = await ctx.newPage();
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('.miray-track-row');

  assert.equal(
    requestedExternal.filter((u) => u.includes('telegram.org')).length,
    0,
    `Homepage must make ZERO requests to telegram.org (got ${requestedExternal.join(', ')})`
  );

  const h1Text = (await page.locator('h1#hero-heading').textContent())?.trim() || '';
  assert.ok(h1Text.includes('MIRAY'), `H1 has real readable text: "${h1Text}"`);

  const bodyText = await page.locator('body').innerText();
  assert.ok(!/320\s*(?:kbps|кбит\/с)/i.test(bodyText), 'Storefront EN contains zero 320kbps over-promises');

  // Switch to RU and check again + mobile 390px tag touch targets
  await page.getByTestId('nav-lang-toggle').click();
  await page.waitForTimeout(150);
  const bodyTextRu = await page.locator('body').innerText();
  assert.ok(!/320\s*(?:kbps|кбит\/с)/i.test(bodyTextRu), 'Storefront RU contains zero 320kbps/320 кбит/с over-promises');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  const tagHeight = await page.locator('.miray-track-row .mr-tags button').first().evaluate((el) => el.getBoundingClientRect().height);
  assert.ok(tagHeight >= 44, `Mobile tag chip touch target height >= 44px (got ${tagHeight}px)`);
  const overflow390 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow390 <= 1, `No horizontal overflow at 390px (got ${overflow390}px)`);

  await ctx.close();
  console.log('PASS: All perf, SEO, OG raster, manifest, noindex, H1, MP3 copy & mobile a11y checks passed!');
} finally {
  await browser.close().catch(() => {});
  await new Promise((r) => server.close(r));
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
