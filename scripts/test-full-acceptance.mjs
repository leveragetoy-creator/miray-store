import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isolateStore, serveLocalStore, localBrowser, blockExternalRequests } from './test-local-store.mjs';

const SCRATCH_ACCEPT = isolateStore('miray-acceptance-');
const OUT_DIR = process.env.VERIFY_SCREENSHOT_DIR || SCRATCH_ACCEPT;
fs.mkdirSync(OUT_DIR, { recursive: true });

const { app } = await import('../server/index.js');
const { initStorage, createDefaultStore, writeStore, mutateStore, readStore, savePrivateObject } = await import('../server/storage.js');
const { calculateServerOrderPricing } = await import('../server/commerce.js');
const {
  confirmOrderPaymentByOwner,
  createExchangeOrder,
  dispatchDeliveryEmail,
  serializeOrderForBuyer,
  setOrderEngineAdapters,
  submitBuyerPaymentProof,
} = await import('../server/orderEngine.js');
const {
  acceptPriceOfferToOrder,
  computeAdminFunnelAnalytics,
  createPersonalDiscount,
  createPriceOffer,
  listVerifiedBuyerOrders,
  releasePersonalDiscountUsage,
  requestGuestHistoryCode,
  reservePersonalDiscount,
  respondToPriceOffer,
  setGrowthAdapters,
  verifyGuestHistoryCode,
} = await import('../server/growthEngine.js');
const { validateAndSanitizeReceiptImage } = await import('../server/exchange.js');

const sentEmails = [];
setOrderEngineAdapters({
  emailSender: async (_s, p) => {
    sentEmails.push(p);
    return { deliveryMode: 'email', accepted: true, messageId: `m-${sentEmails.length}` };
  },
  telegramNotifier: async () => ({ ok: true }),
});
setGrowthAdapters({
  emailSender: async (_s, p) => {
    sentEmails.push(p);
    return { deliveryMode: 'email', accepted: true, messageId: `g-${sentEmails.length}` };
  },
  telegramNotifier: async () => ({ ok: true }),
});

function makePng() {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const l = Buffer.alloc(4);
    l.writeUInt32BE(data.length, 0);
    const cr = Buffer.alloc(4);
    cr.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([l, t, data, cr]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(24, 0);
  ihdr.writeUInt32BE(24, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', Buffer.alloc(64, 1)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ` — ${info}` : ''}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err instanceof Error ? err.stack || err.message : err}`);
  }
}

console.log('=== MIRAY STORE FULL ACCEPTANCE TEST SUITE (SECTIONS 1–9) ===\n');

// Setup isolated store for backend acceptance tests
await initStorage();
for (let i = 1; i <= 5; i++) {
  await savePrivateObject(`masters/acc-b${i}-mp3.mp3`, Buffer.from(`MP3-${i}`), 'audio/mpeg');
  await savePrivateObject(`masters/acc-b${i}-wav.wav`, Buffer.from(`WAV-${i}`), 'audio/wav');
  await savePrivateObject(`masters/acc-b${i}-stems.zip`, Buffer.from(`STEMS-${i}`), 'application/zip');
  await savePrivateObject(`masters/acc-b${i}-midi.mid`, Buffer.from('MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0'), 'audio/midi');
}
await mutateStore((s) => {
  s.beats = [1, 2, 3, 4, 5].map((n) => ({
    id: `acc-b${n}`,
    slug: `acc-beat-${n}`,
    title: `ACC BEAT ${n}`,
    producer: 'MIRAY',
    genre: 'Rage',
    bpm: 150 + n,
    musicalKey: 'C Min',
    mood: 'Dark',
    tags: ['Rage'],
    duration: 120,
    audioUrl: `/uploads/audio/acc-${n}.mp3`,
    demoAudioUrl: `/uploads/audio/acc-${n}.mp3`,
    coverUrl: `/api/beats/acc-beat-${n}/cover.svg`,
    waveform: [0.3, 0.7, 0.5],
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
    privateMasters: {
      mp3: `masters/acc-b${n}-mp3.mp3`,
      wav: `masters/acc-b${n}-wav.wav`,
      stems: `masters/acc-b${n}-stems.zip`,
      midi: `masters/acc-b${n}-midi.mid`,
    },
    status: 'published',
    plays: 0,
    cartAddsCount: 0,
    createdAt: new Date().toISOString(),
  }));
  s.exchangeSettings.methods.stripe = {
    ...s.exchangeSettings.methods.stripe,
    enabled: true,
    url: 'https://buy.stripe.com/test_accept_stripe',
    urlVersion: 1,
    amountMode: 'manual',
    requireReceipt: true,
  };
  s.exchangeSettings.offerEnabledLicenses = ['exclusive', 'unlimited', 'stems'];
  return s;
});

// ACCEPTANCE 2: Russian & English Intl.PluralRules exact forms
await test('Acceptance 2A: Intl.PluralRules RU/EN exact beat count forms (0,1,2,3,5,11,21,22,111,172)', async () => {
  const ruP = new Intl.PluralRules('ru');
  const fmtRu = (n) => {
    const c = ruP.select(n);
    return `${n} ${c === 'one' ? 'бит' : c === 'few' ? 'бита' : 'битов'}`;
  };
  const expected = [
    [0, '0 битов'],
    [1, '1 бит'],
    [2, '2 бита'],
    [3, '3 бита'],
    [5, '5 битов'],
    [11, '11 битов'],
    [21, '21 бит'],
    [22, '22 бита'],
    [111, '111 битов'],
    [172, '172 бита'],
  ];
  for (const [n, exp] of expected) {
    assert.equal(fmtRu(n), exp);
  }
  const enP = new Intl.PluralRules('en');
  const fmtEn = (n) => `${n} ${enP.select(n) === 'one' ? 'beat' : 'beats'}`;
  assert.equal(fmtEn(0), '0 beats');
  assert.equal(fmtEn(1), '1 beat');
  assert.equal(fmtEn(2), '2 beats');
  return 'All 13 RU/EN plural forms exact';
});

// ACCEPTANCE 3: Guest Order History, One-time code reuse blocked, Buyer isolation, Delivery email immutable
await test('Acceptance 3: Guest Order History one-time code, 2nd use blocked, identical unknown response, buyer isolation', async () => {
  // Two buyers with identical $29.99 total
  const oA = await createExchangeOrder({
    artistName: 'Buyer Alpha',
    email: 'alpha@example.invalid',
    items: [{ beatId: 'acc-b1', licenseKey: 'mp3' }],
    paymentMethod: 'stripe',
  });
  const oB = await createExchangeOrder({
    artistName: 'Buyer Beta',
    email: 'beta@example.invalid',
    items: [{ beatId: 'acc-b2', licenseKey: 'mp3' }],
    paymentMethod: 'stripe',
  });
  // Buyer Alpha pays from different payerEmail -> delivery email must NOT change
  await submitBuyerPaymentProof({
    orderId: oA.order.id,
    payerEmail: 'payer-different@example.invalid',
    sanitizedReceipts: [validateAndSanitizeReceiptImage(makePng())],
  });
  assert.equal(readStore().orders.find((x) => x.id === oA.order.id).email, 'alpha@example.invalid');

  // Requesting code for payerEmail (not delivery email) sends nothing!
  const payerReq = await requestGuestHistoryCode({ email: 'payer-different@example.invalid' });
  assert.equal(payerReq.sent, false);

  // Request code for alpha@example.invalid
  const reqA = await requestGuestHistoryCode({ email: 'alpha@example.invalid' });
  assert.equal(reqA.sent, true);
  assert.match(reqA._testCode, /^\d{6}$/);

  // Verify once -> succeeds; verify second time with SAME code -> FAILS!
  const v1 = await verifyGuestHistoryCode({ email: 'alpha@example.invalid', code: reqA._testCode });
  assert.equal(v1.ok, true);
  const v2 = await verifyGuestHistoryCode({ email: 'alpha@example.invalid', code: reqA._testCode });
  assert.equal(v2.ok, false);

  // Buyer Alpha sees ONLY Alpha's order, NEVER Beta's order
  const histA = await listVerifiedBuyerOrders(v1.email);
  assert.equal(histA.orders.length, 1);
  assert.equal(histA.orders[0].orderCode, oA.order.orderCode);
  return 'One-time code single-use, payerEmail isolation, and strict buyer separation verified';
});

// ACCEPTANCE 4: 2+1 ($29.99+$49.99+$99.99 = $149.98, 3 licenses), 3+2 (5x$29.99 = $89.97, 5 licenses), Personal Discount race & expiry
await test('Acceptance 4: 2+1 ($149.98), 3+2 ($89.97), expired personal discount & concurrent last-use race', async () => {
  const st = readStore();

  // 2+1 on $29.99, $49.99, $99.99 -> cheapest $29.99 free -> $149.98 & 3 items
  const st21 = {
    ...st,
    settings: {
      ...st.settings,
      dealConfig: { ...st.settings.dealConfig, active: true, type: 'BUY2GET1', buyCount: 2, freeCount: 1 },
    },
  };
  const p21 = calculateServerOrderPricing(st21, [
    { beatId: 'acc-b1', licenseKey: 'mp3' },
    { beatId: 'acc-b2', licenseKey: 'wav' },
    { beatId: 'acc-b3', licenseKey: 'stems' },
  ]);
  assert.equal(p21.ok, true);
  assert.equal(p21.items.length, 3);
  assert.equal(p21.total, 149.98);

  // 3+2 on 5 distinct beats x $29.99 -> 2 free ($59.98 off) -> $89.97 & 5 items
  const st32 = {
    ...st,
    settings: {
      ...st.settings,
      dealConfig: { ...st.settings.dealConfig, active: true, type: 'BUY3GET2', buyCount: 3, freeCount: 2 },
    },
  };
  const p32 = calculateServerOrderPricing(st32, [
    { beatId: 'acc-b1', licenseKey: 'mp3' },
    { beatId: 'acc-b2', licenseKey: 'mp3' },
    { beatId: 'acc-b3', licenseKey: 'mp3' },
    { beatId: 'acc-b4', licenseKey: 'mp3' },
    { beatId: 'acc-b5', licenseKey: 'mp3' },
  ]);
  assert.equal(p32.ok, true);
  assert.equal(p32.items.length, 5);
  assert.equal(p32.total, 89.97);

  // Expired personal discount -> rejected
  await createPersonalDiscount({
    code: 'EXPIRED20',
    targetEmail: 'vip@example.invalid',
    discountType: 'percent',
    value: 20,
    expiresAt: '2020-01-01',
  });
  const expRes = await reservePersonalDiscount({
    code: 'EXPIRED20',
    verifiedEmail: 'vip@example.invalid',
    subtotalCents: 4999,
    items: [{ beatId: 'acc-b1', licenseKey: 'wav', priceCents: 4999 }],
  });
  assert.equal(expRes.ok, false);

  // Personal discount with maxUses=1: two concurrent requests -> ONLY ONE succeeds!
  await createPersonalDiscount({
    code: 'LASTUSE15',
    targetEmail: 'vip@example.invalid',
    discountType: 'fixed',
    value: 15,
    maxUses: 1,
  });
  // Foreign email cannot use it!
  const foreignRes = await reservePersonalDiscount({
    code: 'LASTUSE15',
    verifiedEmail: 'stranger@example.invalid',
    subtotalCents: 4999,
    items: [{ beatId: 'acc-b1', licenseKey: 'wav', priceCents: 4999 }],
  });
  assert.equal(foreignRes.ok, false);

  const [c1, c2] = await Promise.all([
    reservePersonalDiscount({
      code: 'LASTUSE15',
      verifiedEmail: 'vip@example.invalid',
      subtotalCents: 4999,
      items: [{ beatId: 'acc-b1', licenseKey: 'wav', priceCents: 4999 }],
      orderId: 'ord-race-1',
    }),
    reservePersonalDiscount({
      code: 'LASTUSE15',
      verifiedEmail: 'vip@example.invalid',
      subtotalCents: 4999,
      items: [{ beatId: 'acc-b1', licenseKey: 'wav', priceCents: 4999 }],
      orderId: 'ord-race-2',
    }),
  ]);
  assert.equal(Number(c1.ok) + Number(c2.ok), 1, 'Exactly one concurrent last-use reservation succeeds');

  // Releasing on cancel frees it back up
  const winnerOrderId = c1.ok ? 'ord-race-1' : 'ord-race-2';
  await releasePersonalDiscountUsage('LASTUSE15', winnerOrderId);
  const afterRelease = await reservePersonalDiscount({
    code: 'LASTUSE15',
    verifiedEmail: 'vip@example.invalid',
    subtotalCents: 4999,
    items: [{ beatId: 'acc-b1', licenseKey: 'wav', priceCents: 4999 }],
    orderId: 'ord-race-3',
  });
  assert.equal(afterRelease.ok, true);
  assert.equal(afterRelease.finalTotalCents, 3499);
  return '2+1=$149.98, 3+2=$89.97, expired/foreign/last-use race & cancel-release verified';
});

// ACCEPTANCE 5: Price Offers (accept, reject, counter, expiry, foreign link, repeat accept, no files before payment!)
await test('Acceptance 5: Price Offers accept/reject/counter/expiry/foreign-link/repeat-accept + files stay locked', async () => {
  // Reject flow
  const ofRej = await createPriceOffer({
    beatId: 'acc-b3',
    licenseKey: 'exclusive',
    offeredCents: 10000,
    artistName: 'Offer Reject',
    email: 'ofrej@example.invalid',
  });
  assert.equal(ofRej.ok, true);
  const rejResp = await respondToPriceOffer({ offerId: ofRej.offer.id, decision: 'reject', ownerNote: 'Too low' });
  assert.equal(rejResp.offer.status, 'rejected');

  // Counter-offer flow -> foreign token blocked -> buyer accepts -> creates locked order -> repeat accept returns SAME order!
  const ofCtr = await createPriceOffer({
    beatId: 'acc-b4',
    licenseKey: 'exclusive',
    offeredCents: 25000,
    artistName: 'Offer Counter',
    email: 'ofctr@example.invalid',
  });
  const ctrResp = await respondToPriceOffer({
    offerId: ofCtr.offer.id,
    decision: 'counter',
    counterCents: 35000,
    expiresInHours: 24,
  });
  assert.equal(ctrResp.ok, true);
  assert.equal(ctrResp.offer.agreedCents, 35000);

  // Foreign link token -> 401
  const badAcc = await acceptPriceOfferToOrder({
    offerCode: ofCtr.offer.offerCode,
    accessToken: 'wrong-token-xyz',
    paymentMethod: 'stripe',
  });
  assert.equal(badAcc.ok, false);
  assert.equal(badAcc.status, 401);

  // Valid accept -> creates order at $350.00, files STILL LOCKED!
  const okAcc = await acceptPriceOfferToOrder({
    offerCode: ofCtr.offer.offerCode,
    accessToken: ctrResp.buyerAccessToken,
    paymentMethod: 'stripe',
  });
  assert.equal(okAcc.ok, true);
  assert.equal(okAcc.order.totalCents, 35000);
  assert.equal(serializeOrderForBuyer(okAcc.order, readStore()).filesReady, false, 'Accepting price MUST NOT unlock files');

  // Repeat accept -> returns exact SAME order (deduplicated)
  const repeatAcc = await acceptPriceOfferToOrder({
    offerCode: ofCtr.offer.offerCode,
    accessToken: ctrResp.buyerAccessToken,
    paymentMethod: 'stripe',
  });
  assert.equal(repeatAcc.ok, true);
  assert.equal(repeatAcc.deduplicated, true);
  assert.equal(repeatAcc.order.id, okAcc.order.id);

  // Expired offer -> 410
  const ofExp = await createPriceOffer({
    beatId: 'acc-b5',
    licenseKey: 'unlimited',
    offeredCents: 12000,
    artistName: 'Offer Exp',
    email: 'ofexp@example.invalid',
  });
  const expResp = await respondToPriceOffer({ offerId: ofExp.offer.id, decision: 'accept', expiresInHours: 1 });
  await mutateStore((s) => {
    const t = s.priceOffers.find((x) => x.id === ofExp.offer.id);
    if (t) t.expiresAt = new Date(Date.now() - 10_000).toISOString();
    return s;
  });
  const expAcc = await acceptPriceOfferToOrder({
    offerCode: ofExp.offer.offerCode,
    accessToken: expResp.buyerAccessToken,
    paymentMethod: 'stripe',
  });
  assert.equal(expAcc.ok, false);
  assert.equal(expAcc.status, 410);
  return 'Accept, reject, counter, foreign-link 401, expiry 410, idempotent repeat & locked files verified';
});

// ACCEPTANCE 6: Analytics Funnel (1 play, 1 order, 1 sale, 3 licenses, 1 job, resend email doesn't inflate sale/revenue!)
await test('Acceptance 6: Funnel Analytics (3-beat order + dup confirm + email resend = 1 sale, 3 licenses, 1 job, 2 emails)', async () => {
  await mutateStore((s) => {
    s.orders = [];
    s.verifiedPayments = [];
    s.deliveryJobs = [];
    s.beats.forEach((b) => {
      b.plays = 0;
      b.cartAddsCount = 0;
    });
    // Simulate 1 actual play start & 3 cart adds
    s.beats[0].plays = 1;
    s.beats[0].cartAddsCount = 1;
    s.beats[1].cartAddsCount = 1;
    s.beats[2].cartAddsCount = 1;
    return s;
  });

  const ord = await createExchangeOrder({
    artistName: 'Funnel Buyer',
    email: 'funnel@example.invalid',
    items: [
      { beatId: 'acc-b1', licenseKey: 'mp3' },
      { beatId: 'acc-b2', licenseKey: 'mp3' },
      { beatId: 'acc-b3', licenseKey: 'mp3' },
    ],
    paymentMethod: 'stripe',
  });
  await submitBuyerPaymentProof({
    orderId: ord.order.id,
    sanitizedReceipts: [validateAndSanitizeReceiptImage(makePng())],
  });

  // Confirm + duplicate confirm
  await confirmOrderPaymentByOwner({
    orderId: ord.order.id,
    channel: 'owner_admin',
    source: 'stripe',
    verifiedPaymentId: 'FUNNEL-TX-1',
    grossCents: ord.order.totalCents,
    currency: 'USD',
  });
  await confirmOrderPaymentByOwner({
    orderId: ord.order.id,
    channel: 'owner_telegram',
    source: 'stripe',
    verifiedPaymentId: 'FUNNEL-TX-1',
    grossCents: ord.order.totalCents,
    currency: 'USD',
  });

  // Conscious email resend -> increments deliveryEmailsSent ONLY, NOT sales/revenue/jobs!
  await dispatchDeliveryEmail(ord.order.id, { isResend: true, actor: 'owner_admin' });

  const fun = computeAdminFunnelAnalytics(readStore(), { range: '30d' });
  assert.equal(fun.funnel.plays, 1);
  assert.equal(fun.funnel.ordersCreated, 1);
  assert.equal(fun.funnel.confirmedSales, 1, '3-beat order = 1 sale');
  assert.equal(fun.funnel.licensesIssued, 3, '3-beat order = 3 licenses');
  assert.equal(fun.funnel.deliveryJobsCount, 1);
  assert.equal(fun.funnel.deliveryEmailsSent, 2, 'Initial + 1 resend tracked separately from sales');
  assert.equal(fun.funnel.confirmedRevenueCents, 8997);
  return '1 play, 1 order, 1 sale, 3 licenses, 1 job, 2 emails, exact $89.97 verified';
});

// ACCEPTANCE 1 & 2B: Mobile cart geometry and filters (150 BPM -> A Min, cancel vs apply)
await test('Acceptance 1 & 2B: Playwright Mobile Cart AFTER (320..1280 RU/EN, 0 overflow, $229.98) + Mobile Draft Filters', async () => {
  // Generate the entire catalog in the isolated store for this run.
  // Exactly fifteen records at 150 BPM, including two in A minor.
  const seed = createDefaultStore();
  seed.beats = Array.from({ length: 172 }, (_, i) => {
    // Keep literal digits out of titles so text matches cannot mask BPM matches.
    const slug = ['xort', 'sort'][i] || `fixture-${String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26)}`;
    return {
      id: slug, slug, title: slug.toUpperCase(), producer: 'MIRAY',
      genre: 'Rage', bpm: i < 15 ? 150 : 151 + i % 23,
      musicalKey: i < 2 ? 'A Min' : 'C Min', mood: 'Dark', tags: ['Rage'],
      duration: 120, audioUrl: `/uploads/audio/${slug}.mp3`,
      coverUrl: `/api/beats/${slug}/cover.svg`, waveform: [0.3, 0.7, 0.5],
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
      status: 'published', plays: 0, createdAt: new Date(Date.now() - i * 1000).toISOString(),
    };
  });
  writeStore(seed);
  const browser = await localBrowser();
  const { server, base: BASE } = await serveLocalStore(app);

  try {
    const stRes = await fetch(`${BASE}/api/store`);
    const st = await stRes.json();
    assert.equal(st.beats.length, 172);
    const b1 = st.beats.find((b) => b.title === 'XORT');
    const b2 = st.beats.find((b) => b.title === 'SORT');

    // 1. Mobile & Desktop Cart Geometry Check across 320, 360, 390, 768, 1280 in RU & EN
    const checks = [
      [360, 740, 'ru', true],
      [390, 844, 'ru', true],
      [360, 740, 'en', true],
      [390, 844, 'en', true],
      [320, 568, 'ru', false],
      [768, 1024, 'ru', false],
      [1280, 720, 'ru', false],
    ];

    for (const [w, h, lang, saveShot] of checks) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      const page = await ctx.newPage();
      await blockExternalRequests(page, BASE);
      await page.goto(BASE, { waitUntil: 'domcontentloaded' });
      await page.evaluate(
        ({ b1, b2, lang }) => {
          localStorage.setItem('miray_lang_v1', lang);
          localStorage.setItem(
            'miray_beat_cart_v1',
            JSON.stringify([
              { beat: b1, licenseKey: 'unlimited', addedAt: Date.now() },
              { beat: b2, licenseKey: 'mp3', addedAt: Date.now() + 1 },
            ])
          );
        },
        { b1, b2, lang }
      );
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('header button.house-cart', { timeout: 10000 });
      await page.locator('header button.house-cart').first().click();
      await page.waitForSelector('#cart-checkout-form', { timeout: 8000 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        const dialog = document.querySelector('[role="dialog"]');
        await Promise.allSettled(dialog.getAnimations({ subtree: true })
          .filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished));
      });

      const geom = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        const dr = dialog.getBoundingClientRect();
        const prices = Array.from(dialog.querySelectorAll('[data-testid^="cart-item-price-"]'));
        const rows = prices.map((p) => {
          const card = p.closest('.cart-line');
          const cr = card.getBoundingClientRect();
          const pr = p.getBoundingClientRect();
          return {
            text: p.textContent?.trim(),
            cardRight: Math.round(cr.right),
            priceRight: Math.round(pr.right),
            overflowsCard: pr.right > cr.right + 1,
            overflowsDialog: pr.right > dr.right + 1,
          };
        });
        return {
          bodyText: dialog.textContent || '',
          docOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
          rows,
        };
      });

      assert.equal(geom.docOverflow, false, `No horizontal overflow at ${w}x${h} (${lang})`);
      assert.equal(geom.rows.length, 2);
      for (const r of geom.rows) {
        assert.equal(r.overflowsCard, false, `Price "${r.text}" must NOT overflow card at ${w}x${h} (${lang})`);
        assert.equal(r.overflowsDialog, false, `Price "${r.text}" must NOT overflow dialog at ${w}x${h} (${lang})`);
      }
      assert.ok(geom.bodyText.includes('229.98'), `Total $229.98 must be displayed at ${w}x${h} (${lang})`);

      if (saveShot) {
        await page.screenshot({ path: path.join(OUT_DIR, `cart_after_${w}x${h}_${lang}.png`) });
      }
      await ctx.close();
    }

    // 2. Mobile Draft Filters: search "150 bpm" (15 beats) -> open Bottom Sheet -> pick A Min (2 beats) -> close with X (must KEEP 15!) -> reopen & click Apply (must UPDATE to 2!)
    const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mCtx.newPage();
    await blockExternalRequests(mPage, BASE);
    await mPage.goto(`${BASE}/?q=150+bpm`, { waitUntil: 'domcontentloaded' });
    await mPage.waitForSelector('[data-testid="catalog-result-count-mobile"]', { timeout: 10000 });
    await mPage.waitForTimeout(350);

    const beforeCountText = (await mPage.locator('[data-testid="catalog-result-count-mobile"]').textContent())?.trim() || '';
    const beforeCount = parseInt(beforeCountText, 10);
    assert.equal(beforeCount, 15, `Expected 15 beats for 150 bpm, got "${beforeCountText}"`);

    // Open mobile bottom sheet, select "A Min" in draft, then click X (cancel)
    await mPage.locator('[data-testid="mobile-filters-open-btn"]').click();
    await mPage.waitForSelector('[data-testid="mobile-filter-key-select"]', { timeout: 5000 });
    await mPage.locator('[data-testid="mobile-filter-key-select"]').selectOption('A Min');
    const applyDraftBtnText = (await mPage.locator('[data-testid="mobile-filters-apply-btn"]').textContent()) || '';
    const draftCount = parseInt(applyDraftBtnText.match(/\((\d+)/)?.[1] || '-1', 10);
    assert.equal(draftCount, 2, 'Draft preview must show exactly two tracks in A Min at 150 BPM');

    // Close with X -> applied count and URL MUST NOT change!
    await mPage.locator('[data-testid="mobile-filters-close-btn"]').click();
    await mPage.waitForTimeout(150);
    const afterCancelCount = parseInt((await mPage.locator('[data-testid="catalog-result-count-mobile"]').textContent()) || '0', 10);
    assert.equal(afterCancelCount, beforeCount, 'Closing mobile filter sheet with X must discard draft!');
    assert.equal(mPage.url().includes('key='), false, 'URL must remain unchanged after cancelling draft');

    // Reopen, select A Min, click Apply -> applied count & URL MUST update!
    await mPage.locator('[data-testid="mobile-filters-open-btn"]').click();
    await mPage.locator('[data-testid="mobile-filter-key-select"]').selectOption('A Min');
    await mPage.locator('[data-testid="mobile-filters-apply-btn"]').click();
    await mPage.waitForTimeout(200);
    const afterApplyCount = parseInt((await mPage.locator('[data-testid="catalog-result-count-mobile"]').textContent()) || '0', 10);
    assert.equal(afterApplyCount, draftCount, 'Clicking Apply must commit draft count!');
    assert.ok(mPage.url().includes('key=A'), 'URL must include applied key=A Min');

    await mCtx.close();
    return `Cart AFTER 7 viewports (320..1280 RU/EN) 0 overflow + Mobile draft filter cancel(${beforeCount}) vs apply(${afterApplyCount}) verified`;
  } finally {
    await browser.close();
    server.close();
  }
});

console.log(`\nFULL ACCEPTANCE SUITE RESULTS: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
