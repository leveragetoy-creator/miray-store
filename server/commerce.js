import crypto from 'node:crypto';
import { escapeHtml } from './security.js';

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function getTodayDateKey() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Checks whether an optional YYYY-MM-DD date window is active right now.
 */
function isWithinDateWindow(startDate, endDate) {
  const now = Date.now();
  if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(String(startDate))) {
    const startMs = new Date(`${startDate}T00:00:00.000Z`).getTime();
    if (Number.isFinite(startMs) && now < startMs) return { ok: false, reason: 'not_started' };
  }
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(String(endDate))) {
    const endMs = new Date(`${endDate}T23:59:59.999Z`).getTime();
    if (Number.isFinite(endMs) && now > endMs) return { ok: false, reason: 'expired' };
  }
  return { ok: true };
}

/**
 * Authoritative server-side promo evaluator (supports percent/fixed, date range, maxUses, minSubtotal, license restrictions).
 */
export function evaluatePromoCodeV2(store, rawCode, pricedItems, subtotal) {
  const cleanCode = String(rawCode || '').trim().toUpperCase();
  if (!cleanCode) {
    return { ok: false, error: 'Please enter a promo code.' };
  }
  const promo = (store.promoCodes || []).find(
    (p) => String(p.code || '').toUpperCase() === cleanCode
  );
  if (!promo || !promo.active) {
    return { ok: false, error: 'Invalid or inactive promo code.' };
  }
  const dateCheck = isWithinDateWindow(promo.startDate, promo.expiresAt);
  if (!dateCheck.ok) {
    return {
      ok: false,
      error:
        dateCheck.reason === 'not_started'
          ? 'This promo code is not active yet.'
          : 'This promo code has expired.',
    };
  }
  if (promo.maxUses !== null && promo.maxUses !== undefined && promo.maxUses > 0) {
    if ((Number(promo.usedCount) || 0) >= Number(promo.maxUses)) {
      return { ok: false, error: 'This promo code has reached its usage limit.' };
    }
  }

  const allowedLicenses =
    Array.isArray(promo.allowedLicenses) && promo.allowedLicenses.length > 0
      ? promo.allowedLicenses
      : null;

  const eligibleSubtotal =
    Array.isArray(pricedItems) && pricedItems.length > 0 && allowedLicenses
      ? round2(
          pricedItems
            .filter((it) => allowedLicenses.includes(it.licenseKey))
            .reduce((sum, it) => sum + (Number(it.price) || 0), 0)
        )
      : round2(Math.max(0, Number(subtotal) || 0));

  if (allowedLicenses && Array.isArray(pricedItems) && pricedItems.length > 0 && eligibleSubtotal <= 0) {
    return {
      ok: false,
      error: `Code ${promo.code} applies only to: ${allowedLicenses.map((k) => k.toUpperCase()).join(', ')}.`,
    };
  }

  const minSub = Math.max(0, Number(promo.minSubtotal) || 0);
  if (minSub > 0 && subtotal < minSub) {
    return {
      ok: false,
      error: `Minimum cart total of $${minSub.toFixed(2)} required for ${promo.code}.`,
    };
  }

  let discountAmount = 0;
  if (promo.discountType === 'fixed') {
    discountAmount = Math.min(eligibleSubtotal, Math.max(0, Number(promo.value) || 0));
  } else {
    const pct = Math.min(95, Math.max(1, Number(promo.value) || 0));
    discountAmount = (eligibleSubtotal * pct) / 100;
  }
  discountAmount = round2(discountAmount);
  const finalTotal = Math.max(0, round2(subtotal - discountAmount));

  return {
    ok: true,
    promo,
    discountAmount,
    finalTotal,
  };
}

/**
 * Authoritative server-side bundle & storewide deal calculator.
 * Supports BUY2GET1, BUY3GET2, BOGO, CUSTOM_BUNDLE (buyCount + freeCount), PERCENT, FIXED,
 * plus repeatable, stackWithPromo, newBuyersOnly, date window, minSubtotal, and allowedLicenses.
 */
export function evaluateBundleDeal(store, pricedItems, { buyerEmail = '' } = {}) {
  const cfg = store.settings?.dealConfig || {};
  const dealType = cfg.active ? cfg.type : 'NONE';
  if (!dealType || dealType === 'NONE') {
    return { active: false, freeIndices: new Set(), discountAmount: 0, label: '', stackWithPromo: false };
  }

  const dateCheck = isWithinDateWindow(cfg.startDate, cfg.endDate);
  if (!dateCheck.ok) {
    return { active: false, freeIndices: new Set(), discountAmount: 0, label: '', stackWithPromo: false };
  }

  if (cfg.newBuyersOnly && buyerEmail) {
    const cleanEmail = String(buyerEmail).trim().toLowerCase();
    const hasPriorPaid = (store.orders || []).some(
      (o) =>
        String(o.email || '').toLowerCase() === cleanEmail &&
        (o.status === 'paid' || o.status === 'delivered')
    );
    if (hasPriorPaid) {
      return { active: false, freeIndices: new Set(), discountAmount: 0, label: '', stackWithPromo: false };
    }
  }

  const allowed =
    Array.isArray(cfg.allowedLicenses) && cfg.allowedLicenses.length > 0
      ? cfg.allowedLicenses
      : ['mp3', 'wav', 'stems', 'unlimited'];

  const eligible = pricedItems
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => item.licenseKey !== 'exclusive' && allowed.includes(item.licenseKey));

  const eligibleSubtotal = round2(eligible.reduce((s, e) => s + (Number(e.item.price) || 0), 0));
  const minSub = Math.max(0, Number(cfg.minSubtotal) || 0);
  if (minSub > 0 && eligibleSubtotal < minSub) {
    return { active: false, freeIndices: new Set(), discountAmount: 0, label: '', stackWithPromo: false };
  }

  const repeatable = cfg.repeatable !== false;
  const stackWithPromo = Boolean(cfg.stackWithPromo);

  // Percentage or Fixed storewide deals
  if (dealType === 'PERCENT') {
    const pct = Math.min(95, Math.max(1, Number(cfg.value) || 0));
    const discountAmount = round2((eligibleSubtotal * pct) / 100);
    if (discountAmount <= 0) {
      return { active: false, freeIndices: new Set(), discountAmount: 0, label: '', stackWithPromo };
    }
    return {
      active: true,
      freeIndices: new Set(),
      discountAmount,
      label: cfg.title || `${pct}% Off Store Deal`,
      stackWithPromo,
    };
  }

  if (dealType === 'FIXED') {
    const val = Math.max(0, Number(cfg.value) || 0);
    const discountAmount = round2(Math.min(eligibleSubtotal, val));
    if (discountAmount <= 0) {
      return { active: false, freeIndices: new Set(), discountAmount: 0, label: '', stackWithPromo };
    }
    return {
      active: true,
      freeIndices: new Set(),
      discountAmount,
      label: cfg.title || `$${val.toFixed(2)} Off Deal`,
      stackWithPromo,
    };
  }

  // Bundle deals (Buy X Get Y Free)
  let buyReq = 2;
  let freeGive = 1;
  let defaultLabel = 'Buy 2 Get 1 Free';

  if (dealType === 'BUY2GET1') {
    buyReq = 2;
    freeGive = 1;
    defaultLabel = 'Buy 2 Get 1 Free';
  } else if (dealType === 'BUY3GET2') {
    buyReq = 3;
    freeGive = 2;
    defaultLabel = 'Buy 3 Get 2 Free';
  } else if (dealType === 'BOGO') {
    buyReq = 1;
    freeGive = 1;
    defaultLabel = 'Buy 1 Get 1 Free';
  } else if (dealType === 'CUSTOM_BUNDLE') {
    buyReq = Math.max(1, Math.round(Number(cfg.buyCount) || 2));
    freeGive = Math.max(1, Math.round(Number(cfg.freeCount) || 1));
    defaultLabel = `Buy ${buyReq} Get ${freeGive} Free`;
  } else {
    return { active: false, freeIndices: new Set(), discountAmount: 0, label: '', stackWithPromo };
  }

  const groupSize = buyReq + freeGive;
  if (eligible.length < groupSize) {
    return { active: false, freeIndices: new Set(), discountAmount: 0, label: '', stackWithPromo };
  }

  const cycles = repeatable ? Math.floor(eligible.length / groupSize) : 1;
  const totalFree = Math.min(eligible.length - 1, cycles * freeGive);
  if (totalFree <= 0) {
    return { active: false, freeIndices: new Set(), discountAmount: 0, label: '', stackWithPromo };
  }

  // Cheapest eligible items become free
  const sortedAsc = [...eligible].sort((a, b) => a.item.price - b.item.price);
  const freeSlice = sortedAsc.slice(0, totalFree);
  const freeIndices = new Set(freeSlice.map((e) => e.idx));
  const discountAmount = round2(freeSlice.reduce((s, e) => s + (Number(e.item.price) || 0), 0));

  return {
    active: true,
    freeIndices,
    discountAmount,
    label: cfg.title || defaultLabel,
    stackWithPromo,
  };
}

/**
 * Re-prices every cart item directly from authoritative store DB records and applies
 * eligible bundle/promo discounts (preventing invalid stacking unless explicitly enabled).
 */
export function calculateServerOrderPricing(store, rawItems, rawPromoCode = '', { buyerEmail = '' } = {}) {
  const pricedItems = [];
  for (const raw of rawItems) {
    const beatId = String(raw.beatId || '').trim();
    const licenseKey = ['mp3', 'wav', 'stems', 'unlimited'].includes(raw.licenseKey)
      ? raw.licenseKey
      : 'mp3';
    const beat = store.beats.find((b) => b.id === beatId);
    if (!beat || beat.status === 'sold' || beat.status === 'draft' || beat.status === 'archived') {
      return {
        ok: false,
        error: `Beat "${raw.beatTitle || beatId}" is no longer available for lease.`,
      };
    }
    const tier = store.licenses.find((l) => l.key === licenseKey);
    const unitPrice = round2(Number(beat.prices?.[licenseKey] ?? tier?.price ?? 29.99));
    pricedItems.push({
      beatId: beat.id,
      beatTitle: beat.title,
      licenseKey,
      licenseName: tier?.name || licenseKey.toUpperCase(),
      price: unitPrice,
      isFreeBogo: false,
    });
  }

  const subtotal = round2(pricedItems.reduce((sum, it) => sum + it.price, 0));
  const bundle = evaluateBundleDeal(store, pricedItems, { buyerEmail });

  let promoEval = null;
  if (String(rawPromoCode || '').trim()) {
    const baseForPromo = bundle.active && bundle.stackWithPromo
      ? Math.max(0, round2(subtotal - bundle.discountAmount))
      : subtotal;
    promoEval = evaluatePromoCodeV2(store, rawPromoCode, pricedItems, baseForPromo);
    if (!promoEval.ok) {
      return { ok: false, error: promoEval.error };
    }
  }

  let discount = 0;
  let appliedPromoCode = '';
  let appliedDealLabel = '';

  const bundleSave = bundle.active ? bundle.discountAmount : 0;
  const promoSave = promoEval?.ok ? promoEval.discountAmount : 0;

  if (bundle.active && bundle.stackWithPromo && promoSave > 0) {
    discount = Math.min(subtotal, round2(bundleSave + promoSave));
    appliedPromoCode = promoEval.promo.code;
    appliedDealLabel = bundle.label;
    for (const idx of bundle.freeIndices) {
      if (pricedItems[idx]) pricedItems[idx].isFreeBogo = true;
    }
  } else if (promoSave > 0 && promoSave >= bundleSave) {
    discount = promoSave;
    appliedPromoCode = promoEval.promo.code;
  } else if (bundleSave > 0) {
    discount = bundleSave;
    appliedDealLabel = bundle.label;
    for (const idx of bundle.freeIndices) {
      if (pricedItems[idx]) pricedItems[idx].isFreeBogo = true;
    }
  }

  const total = Math.max(0, round2(subtotal - discount));
  return {
    ok: true,
    items: pricedItems,
    subtotal,
    discount,
    total,
    appliedPromoCode,
    appliedDealLabel,
  };
}

// ==================== SIGNED DOWNLOADS & GUEST ORDER TOKENS ====================

export function signDownloadToken(payloadStr, secret) {
  return crypto.createHmac('sha256', secret).update(payloadStr).digest('base64url');
}

export function verifySignedToken(payloadStr, sig, secret) {
  if (!sig || !secret) return false;
  const expected = signDownloadToken(payloadStr, secret);
  const a = Buffer.from(String(sig), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createSignedOrderDownloadUrl({ orderId, itemIndex, fileType, secret, ttlMs = 24 * 60 * 60 * 1000 }) {
  const exp = Date.now() + ttlMs;
  const payload = `order:${orderId}:${itemIndex}:${fileType}:${exp}`;
  const sig = signDownloadToken(payload, secret);
  return `/api/downloads/signed?orderId=${encodeURIComponent(orderId)}&itemIndex=${itemIndex}&file=${encodeURIComponent(fileType)}&exp=${exp}&sig=${encodeURIComponent(sig)}`;
}

export function createSignedDemoDownloadUrl({ beatId, secret, ttlMs = 15 * 60 * 1000 }) {
  const exp = Date.now() + ttlMs;
  const payload = `demo:${beatId}:${exp}`;
  const sig = signDownloadToken(payload, secret);
  return `/api/downloads/demo?beatId=${encodeURIComponent(beatId)}&exp=${exp}&sig=${encodeURIComponent(sig)}`;
}

export function signGuestOrderAccessToken(orderId, email, secret) {
  const payload = `guest-order:${orderId}:${String(email || '').toLowerCase()}`;
  return signDownloadToken(payload, secret);
}

export function verifyGuestOrderAccessToken(orderId, email, token, secret) {
  const payload = `guest-order:${orderId}:${String(email || '').toLowerCase()}`;
  return verifySignedToken(payload, token, secret);
}

// ==================== SIMILAR BEATS RECOMMENDATIONS ====================

export function findSimilarBeats(targetBeat, allBeats, limit = 4) {
  if (!targetBeat) return [];
  const targetTags = new Set((targetBeat.tags || []).map((t) => String(t).toLowerCase()));
  const targetGenre = String(targetBeat.genre || '').toLowerCase();
  const targetMood = String(targetBeat.mood || '').toLowerCase();
  const targetKey = String(targetBeat.musicalKey || '').toLowerCase();
  const targetBpm = Number(targetBeat.bpm) || 140;

  return allBeats
    .filter((b) => b.id !== targetBeat.id && b.status === 'active')
    .map((b) => {
      let score = 0;
      if (String(b.genre || '').toLowerCase() === targetGenre) score += 35;
      if (String(b.mood || '').toLowerCase() === targetMood) score += 15;
      if (String(b.musicalKey || '').toLowerCase() === targetKey) score += 14;
      const bpmDiff = Math.abs((Number(b.bpm) || 140) - targetBpm);
      if (bpmDiff <= 5) score += 20;
      else if (bpmDiff <= 12) score += 12;
      else if (bpmDiff <= 20) score += 5;

      for (const tag of b.tags || []) {
        if (targetTags.has(String(tag).toLowerCase())) score += 12;
      }
      score += Math.min(10, (Number(b.plays) || 0) * 0.25);
      return { beat: b, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.beat);
}

// ==================== DAILY STATS & CSV EXPORT ====================

export function recordDailyMetric(
  store,
  { play = false, listenerHash = '', visitorHash = '', checkoutStart = false, orderRevenue = 0, newOrder = false }
) {
  const day = getTodayDateKey();
  if (!store.dailyStats || typeof store.dailyStats !== 'object') {
    store.dailyStats = {};
  }
  const bucket = store.dailyStats[day] || {
    plays: 0,
    orders: 0,
    checkoutStarts: 0,
    revenue: 0,
    uniqueHashes: [],
    visitorHashes: [],
  };
  if (play) bucket.plays = (Number(bucket.plays) || 0) + 1;
  if (newOrder) bucket.orders = (Number(bucket.orders) || 0) + 1;
  if (checkoutStart) bucket.checkoutStarts = (Number(bucket.checkoutStarts) || 0) + 1;
  if (orderRevenue > 0) bucket.revenue = round2((Number(bucket.revenue) || 0) + orderRevenue);
  if (listenerHash) {
    const set = new Set(Array.isArray(bucket.uniqueHashes) ? bucket.uniqueHashes : []);
    if (set.size < 5000) set.add(listenerHash);
    bucket.uniqueHashes = [...set];
  }
  if (visitorHash) {
    const vset = new Set(Array.isArray(bucket.visitorHashes) ? bucket.visitorHashes : []);
    if (vset.size < 10000) vset.add(visitorHash);
    bucket.visitorHashes = [...vset];
  }
  store.dailyStats[day] = bucket;

  // Keep last 90 days max to keep store.json compact
  const keys = Object.keys(store.dailyStats).sort();
  if (keys.length > 90) {
    for (const oldKey of keys.slice(0, keys.length - 90)) {
      delete store.dailyStats[oldKey];
    }
  }
}

export function buildDailySeries(store, days = 14) {
  const series = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setUTCDate(now.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    const raw = store.dailyStats?.[key];
    series.push({
      date: key,
      plays: Number(raw?.plays) || 0,
      orders: Number(raw?.orders) || 0,
      revenue: round2(Number(raw?.revenue) || 0),
      uniqueListeners: Array.isArray(raw?.uniqueHashes) ? raw.uniqueHashes.length : 0,
    });
  }
  return series;
}

export function buildAnalyticsCsv(store, topBeats) {
  const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    'Beat Title,Slug,Genre,BPM,Key,Status,Plays,Likes,Cart Adds,Free Demo Downloads,Orders,Paid Revenue (USD)',
  ];
  for (const b of topBeats) {
    const full = store.beats.find((x) => x.id === b.id);
    lines.push(
      [
        b.title,
        full?.slug || '',
        b.genre,
        b.bpm,
        b.musicalKey,
        full?.status || 'active',
        b.plays,
        b.likesCount,
        b.cartAddsCount,
        full?.freeDownloadsCount || 0,
        b.ordersCount,
        b.revenue.toFixed(2),
      ]
        .map(csvEsc)
        .join(',')
    );
  }
  return lines.join('\n');
}

// ==================== SERVER-SIDE SEO / OPENGRAPH / SCHEMA.ORG ====================

export function resolveSiteUrl(req) {
  const configured = String(process.env.SITE_URL || '').trim().replace(/\/$/, '');
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto =
    typeof forwardedProto === 'string' ? forwardedProto.split(',')[0].trim() : req.protocol;
  const host = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3040';
  return `${proto}://${host}`;
}

export function injectSeoIntoHtml(htmlTemplate, { store, req, beat = null }) {
  const siteUrl = resolveSiteUrl(req);
  const storeName = store.settings?.storeName || 'MIRAY STORE';

  let title = `${storeName} — Dark Trap & Rage Beats`;
  let description =
    store.settings?.bio ||
    'MIRAY STORE — Dark Trap & Rage Beats. Find your sound. Own your next hit.';
  let canonicalUrl = `${siteUrl}/`;
  let ogImage = `${siteUrl}/og-cover.svg`;
  let ogType = 'website';
  let jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'MusicGroup',
    name: storeName,
    url: canonicalUrl,
    description,
    genre: ['Dark Trap', 'Rage', 'Hip-Hop'],
  };

  if (beat) {
    const cleanCover = beat.coverUrl?.startsWith('http')
      ? beat.coverUrl
      : `${siteUrl}${beat.coverUrl || `/api/beats/${encodeURIComponent(beat.slug)}/cover.svg`}`;
    title = `${beat.title} (${beat.bpm} BPM, ${beat.musicalKey}) — ${storeName}`;
    description =
      beat.description ||
      `Listen and license "${beat.title}" (${beat.genre} • ${beat.bpm} BPM • ${beat.musicalKey}) produced by ${beat.producer}. Instant MP3, WAV, Trackout Stems & Exclusive Rights.`;
    canonicalUrl = `${siteUrl}/beats/${encodeURIComponent(beat.slug)}`;
    ogImage = cleanCover;
    ogType = 'music.song';
    jsonLd = {
      '@context': 'https://schema.org',
      '@type': ['Product', 'MusicRecording'],
      name: `${beat.title} — Instrumental Beat`,
      description,
      image: ogImage,
      url: canonicalUrl,
      genre: beat.genre,
      byArtist: { '@type': 'MusicGroup', name: beat.producer || storeName },
      brand: { '@type': 'Brand', name: storeName },
      offers: {
        '@type': 'AggregateOffer',
        priceCurrency: 'USD',
        lowPrice: Number(beat.prices?.mp3 || 29.99).toFixed(2),
        highPrice: Number(beat.prices?.unlimited || 199.99).toFixed(2),
        availability:
          beat.status === 'sold'
            ? 'https://schema.org/OutOfStock'
            : 'https://schema.org/InStock',
      },
    };
  }

  const headInject = `
    <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
    <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
    <meta property="og:site_name" content="${escapeHtml(storeName)}" />
    <script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
  `;

  return htmlTemplate
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/>/i,
      `<meta name="description" content="${escapeHtml(description)}" />`
    )
    .replace(
      /<meta\s+property="og:type"\s+content="[^"]*"\s*\/>/i,
      `<meta property="og:type" content="${escapeHtml(ogType)}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/>/i,
      `<meta property="og:title" content="${escapeHtml(title)}" />`
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/>/i,
      `<meta property="og:description" content="${escapeHtml(description)}" />`
    )
    .replace(
      /<meta\s+property="og:image"\s+content="[^"]*"\s*\/>/i,
      `<meta property="og:image" content="${escapeHtml(ogImage)}" />`
    )
    .replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/>/i,
      `<meta name="twitter:title" content="${escapeHtml(title)}" />`
    )
    .replace(
      /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/>/i,
      `<meta name="twitter:description" content="${escapeHtml(description)}" />`
    )
    .replace('</head>', `${headInject}\n  </head>`);
}
