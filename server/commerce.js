import crypto from 'node:crypto';
import { escapeHtml } from './security.js';

export function toCents(n) {
  return Math.round((Number(n) || 0) * 100);
}

export function fromCents(cents) {
  return Math.round(Number(cents) || 0) / 100;
}

function round2(n) {
  return fromCents(toCents(n));
}

export function getTodayDateKey() {
  return new Date().toISOString().slice(0, 10);
}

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

// ==================== TAXONOMY & STRUCTURED MUSICAL SEARCH (SERVER MIRROR) ====================

const FLAT_TO_SHARP = { db: 'c#', eb: 'd#', gb: 'f#', ab: 'g#', bb: 'a#' };

const KNOWN_GENRES = [
  'dark trap',
  'experimental',
  'underground',
  'hyperpop',
  'pluggnb',
  'opium',
  'drill',
  'rage',
  'trap',
];

const KNOWN_MOODS = [
  'atmospheric',
  'experimental',
  'aggressive',
  'futuristic',
  'energetic',
  'emotional',
  'hypnotic',
  'melodic',
  'ambient',
  'dark',
  'hard',
  'evil',
  'sad',
];

const KNOWN_TYPE_BEATS = [
  { alias: 'destroy lonely', artist: 'Destroy Lonely', slug: 'destroy-lonely' },
  { alias: 'playboi carti', artist: 'Playboi Carti', slug: 'playboi-carti' },
  { alias: 'ken carson', artist: 'Ken Carson', slug: 'ken-carson' },
  { alias: 'kencarson', artist: 'Ken Carson', slug: 'ken-carson' },
  { alias: 'osama son', artist: 'OsamaSon', slug: 'osamason' },
  { alias: 'osamason', artist: 'OsamaSon', slug: 'osamason' },
  { alias: 'lonely', artist: 'Destroy Lonely', slug: 'destroy-lonely' },
  { alias: 'carti', artist: 'Playboi Carti', slug: 'playboi-carti' },
  { alias: 'yeat', artist: 'Yeat', slug: 'yeat' },
  { alias: 'che', artist: 'Che', slug: 'che' },
];

function slugifyTypeBeatTerm(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Extracts canonical Type Beat artist entries for a beat strictly from:
 * 1) explicit beat.typeBeat field
 * 2) explicit matching artist alias tags in beat.tags (never generic genres/moods).
 * Mirrors src/utils/taxonomy.ts getBeatTypeBeatArtists so SSR, sitemap, and SPA agree 100%.
 */
export function extractBeatTypeBeatArtists(beat) {
  const out = [];
  const seen = new Set();

  const add = (rawName) => {
    const clean = String(rawName || '')
      .replace(/^#+/, '')
      .replace(/\s+type\s+beats?$/i, '')
      .trim();
    if (!clean) return;
    const low = clean.toLowerCase();
    const preset = KNOWN_TYPE_BEATS.find((p) => p.alias === low || p.artist.toLowerCase() === low);
    const artistName = preset ? preset.artist : clean;
    const slug = preset ? preset.slug : slugifyTypeBeatTerm(artistName);
    if (!slug || seen.has(slug)) return;
    seen.add(slug);
    out.push({ slug, artistName });
  };

  if (beat?.typeBeat && String(beat.typeBeat).trim()) {
    for (const part of String(beat.typeBeat).split(',')) {
      add(part);
    }
  }

  for (const tag of Array.isArray(beat?.tags) ? beat.tags : []) {
    const low = String(tag || '').replace(/^#+/, '').trim().toLowerCase();
    if (!low) continue;
    const preset = KNOWN_TYPE_BEATS.find((p) => p.alias === low || p.artist.toLowerCase() === low);
    if (preset) {
      add(preset.artist);
    }
  }

  return out;
}

const LEGACY_GENERIC_BIOS = new Set([
  'instrumentals, trackouts, and exclusive rights.',
  'instrumentals, trackouts, and exclusive rights',
]);

export function getCatalogRealGenres(beats = []) {
  const counts = new Map();
  for (const b of Array.isArray(beats) ? beats : []) {
    if (!b || b.status === 'draft' || b.status === 'archived') continue;
    const g = String(b.genre || '').trim();
    if (!g) continue;
    counts.set(g, (counts.get(g) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([genre]) => genre);
}

export function buildHomepageSeoDescription(store) {
  const rawBio = String(store?.settings?.bio || '').trim();
  if (rawBio && !LEGACY_GENERIC_BIOS.has(rawBio.toLowerCase())) {
    return rawBio;
  }
  const brand = store?.settings?.producerLegalName || 'MIRAY';
  const genres = getCatalogRealGenres(store?.beats || []).slice(0, 3);
  const genrePhrase =
    genres.length >= 2
      ? `${genres.slice(0, -1).join(', ')} & ${genres[genres.length - 1]}`
      : genres[0] || 'Original';
  const prefix = genres.length > 0 ? `Original ${genrePhrase} beats by ${brand}.` : `Original beats by ${brand}.`;
  return `${prefix} License MP3, WAV, Trackout Stems & Unlimited rights — clean MP3 and personalized PDF unlock after owner payment confirmation; Master WAV and Stems ZIP are emailed separately.`;
}

export function normalizeMusicalKeyServer(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  const m = s.match(/^([a-g])([#b♯♭]?)\s*(minor|major|min|maj|m)?$/i);
  if (!m || (!m[2] && !m[3])) return null;
  let root = m[1].toLowerCase();
  const acc = m[2] === '♯' ? '#' : m[2] === '♭' ? 'b' : (m[2] || '').toLowerCase();
  if (acc === 'b') root = FLAT_TO_SHARP[`${root}b`] || root;
  else if (acc === '#') {
    if (root === 'e') root = 'f';
    else if (root === 'b') root = 'c';
    else root = `${root}#`;
  }
  const qual = (m[3] || '').toLowerCase();
  const scale = qual === 'm' || qual.startsWith('min') ? 'min' : qual.startsWith('maj') ? 'maj' : '';
  return scale ? `${root} ${scale}` : null;
}

export function expandKeyForSeo(musicalKey) {
  const s = String(musicalKey || '').trim();
  if (!s) return '';
  return s.replace(/\bmin\b/i, 'Minor').replace(/\bmaj\b/i, 'Major');
}

export function getEffectiveBeatTagsServer(beat) {
  const seen = new Set();
  const out = [];
  const raw = [
    ...(Array.isArray(beat.tags) ? beat.tags : []),
    beat.genre || '',
    ...(Array.isArray(beat.secondaryGenres) ? beat.secondaryGenres : []),
    beat.typeBeat || '',
    beat.mood || '',
    beat.primaryInstrument || '',
    ...(Array.isArray(beat.secondaryInstruments) ? beat.secondaryInstruments : []),
  ];
  for (const item of raw) {
    const clean = String(item || '').replace(/^#+/, '').trim().replace(/\s+/g, ' ');
    if (!clean) continue;
    const low = clean.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(low);
  }
  return out;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseMusicalQueryServer(rawQuery) {
  const raw = String(rawQuery || '').trim();
  let q = raw.toLowerCase().replace(/\s+/g, ' ');
  if (!q) {
    return {
      raw: '',
      bpmExact: null,
      bpmRange: null,
      musicalKey: null,
      genres: [],
      moods: [],
      typeBeats: [],
      tags: [],
      textTokens: [],
      hasStructuredParams: false,
    };
  }
  let bpmExact = null;
  let bpmRange = null;
  let musicalKey = null;
  const genres = [];
  const moods = [];
  const typeBeats = [];
  const tags = [];

  q = q.replace(/(^|\s)#([a-z0-9_-]+)/gi, (_m, lead, word) => {
    tags.push(String(word).toLowerCase());
    return lead || ' ';
  });

  const rangeMatch = q.match(/(?:^|\s)(\d{2,3})\s*(?:-|\.\.|to)\s*(\d{2,3})\s*(?:bpm)?(?=$|\s)/i);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (a >= 45 && a <= 235 && b >= 45 && b <= 235) {
      bpmRange = { min: Math.min(a, b), max: Math.max(a, b) };
      q = q.replace(rangeMatch[0], ' ');
    }
  }

  if (!bpmRange) {
    const explicitBpm = q.match(/(?:^|\s)(\d{2,3})\s*bpm(?=$|\s)/i);
    if (explicitBpm) {
      const val = Number(explicitBpm[1]);
      if (val >= 45 && val <= 235) {
        bpmExact = val;
        q = q.replace(explicitBpm[0], ' ');
      }
    } else {
      const bareBpm = q.match(/(?:^|\s)(\d{2,3})(?=$|\s)/);
      if (bareBpm) {
        const val = Number(bareBpm[1]);
        if (val >= 55 && val <= 230) {
          bpmExact = val;
          q = q.replace(bareBpm[0], ' ');
        }
      }
    }
  }

  const keyMatch = q.match(
    /(?:^|\s)([a-g][#b♯♭]?\s*(?:minor|major|min|maj)|[a-g][#b♯♭]?m)(?=$|\s)/i
  );
  if (keyMatch) {
    const norm = normalizeMusicalKeyServer(keyMatch[1]);
    if (norm) {
      musicalKey = norm;
      q = q.replace(keyMatch[0], ' ');
    }
  }

  const explicitTB = q.match(/(?:^|\s)([a-z0-9]+(?:\s+[a-z0-9]+)?)\s+type\s+beats?(?=$|\s)/i);
  if (explicitTB) {
    const cand = explicitTB[1].trim().toLowerCase();
    const preset = KNOWN_TYPE_BEATS.find((p) => p.alias === cand);
    typeBeats.push((preset ? preset.artist : cand).toLowerCase());
    q = q.replace(explicitTB[0], ' ');
  }

  q = q.replace(/\btype\s+beats?\b/gi, ' ').replace(/\binstrumentals?\b/gi, ' ');

  for (const g of KNOWN_GENRES) {
    const re = new RegExp(`(?:^|\\s)${escapeRe(g)}(?=$|\\s)`, 'i');
    if (re.test(q)) {
      if (!genres.includes(g)) genres.push(g);
      q = q.replace(re, ' ');
    }
  }
  for (const tb of KNOWN_TYPE_BEATS) {
    const re = new RegExp(`(?:^|\\s)${escapeRe(tb.alias)}(?=$|\\s)`, 'i');
    if (re.test(q)) {
      const low = tb.artist.toLowerCase();
      if (!typeBeats.includes(low)) typeBeats.push(low);
      q = q.replace(re, ' ');
    }
  }
  for (const m of KNOWN_MOODS) {
    const re = new RegExp(`(?:^|\\s)${escapeRe(m)}(?=$|\\s)`, 'i');
    if (re.test(q)) {
      if (!moods.includes(m)) moods.push(m);
      q = q.replace(re, ' ');
    }
  }

  const textTokens = q
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#/, '').trim())
    .filter((t) => t.length > 0 && t !== 'bpm' && t !== 'key' && t !== 'beat' && t !== 'beats');

  return {
    raw,
    bpmExact,
    bpmRange,
    musicalKey,
    genres,
    moods,
    typeBeats,
    tags,
    textTokens,
    hasStructuredParams: Boolean(
      bpmExact !== null ||
        bpmRange !== null ||
        musicalKey !== null ||
        genres.length > 0 ||
        moods.length > 0 ||
        typeBeats.length > 0 ||
        tags.length > 0
    ),
  };
}

function levenshteinServer(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export function filterBeatsServer(allBeats, params = {}) {
  const visible = allBeats.filter((b) => b.status !== 'draft' && b.status !== 'archived');
  const genre = String(params.genre || 'All').trim();
  const key = String(params.key || 'All').trim();
  const mood = String(params.mood || 'All').trim();
  const tag = String(params.tag || '').trim().toLowerCase();
  const typeBeat = String(params.typeBeat || '').trim().toLowerCase();
  const maxPrice = Number(params.maxPrice) || 0;
  const minBpm = params.minBpm !== undefined && params.minBpm !== '' ? Number(params.minBpm) : null;
  const maxBpm = params.maxBpm !== undefined && params.maxBpm !== '' ? Number(params.maxBpm) : null;
  const favoriteIds = Array.isArray(params.favoriteIds) ? new Set(params.favoriteIds) : null;
  const sort = String(params.sort || 'newest');
  const q = String(params.q || '').trim();

  const baseFiltered = visible.filter((beat) => {
    if (genre && genre !== 'All') {
      const gLow = genre.toLowerCase();
      const matchPrimary = String(beat.genre || '').toLowerCase() === gLow;
      const matchSecondary = (beat.secondaryGenres || []).some((g) => String(g).toLowerCase() === gLow);
      if (!matchPrimary && !matchSecondary) return false;
    }
    if (key && key !== 'All') {
      const normA = normalizeMusicalKeyServer(beat.musicalKey) || String(beat.musicalKey || '').toLowerCase();
      const normB = normalizeMusicalKeyServer(key) || key.toLowerCase();
      if (normA !== normB) return false;
    }
    if (mood && mood !== 'All' && String(beat.mood || '').toLowerCase() !== mood.toLowerCase()) {
      return false;
    }
    if (maxPrice > 0 && Number(beat.prices?.mp3 || 0) > maxPrice) return false;
    if (minBpm !== null && Number.isFinite(minBpm) && Number(beat.bpm) < minBpm) return false;
    if (maxBpm !== null && Number.isFinite(maxBpm) && Number(beat.bpm) > maxBpm) return false;
    if (favoriteIds && !favoriteIds.has(beat.id)) return false;

    const effTags = getEffectiveBeatTagsServer(beat);
    if (tag && !effTags.includes(tag)) return false;
    if (typeBeat && !effTags.includes(typeBeat) && !String(beat.typeBeat || '').toLowerCase().includes(typeBeat)) {
      return false;
    }
    return true;
  });

  const parsed = parseMusicalQueryServer(q);

  const matchExact = (beat) => {
    const beatKeyNorm = normalizeMusicalKeyServer(beat.musicalKey) || String(beat.musicalKey || '').toLowerCase();
    const effTags = getEffectiveBeatTagsServer(beat);
    const haystack = [
      beat.title,
      beat.producer,
      beat.genre,
      ...(beat.secondaryGenres || []),
      beat.mood,
      beat.typeBeat || '',
      beat.primaryInstrument || '',
      ...(beat.secondaryInstruments || []),
      beat.musicalKey,
      beatKeyNorm,
      beat.description || '',
      String(beat.bpm),
      `${beat.bpm}bpm`,
      ...effTags,
    ]
      .join(' ')
      .toLowerCase();

    if (parsed.bpmExact !== null) {
      const numStr = String(parsed.bpmExact);
      const tLow = String(beat.title || '').toLowerCase();
      const titleNum = tLow === numStr || new RegExp(`(?:^|[^0-9])${numStr}(?:$|[^0-9])`).test(tLow);
      if (Number(beat.bpm) !== parsed.bpmExact && !titleNum) return false;
    }
    if (parsed.bpmRange !== null) {
      if (Number(beat.bpm) < parsed.bpmRange.min || Number(beat.bpm) > parsed.bpmRange.max) return false;
    }
    if (parsed.musicalKey !== null && beatKeyNorm !== parsed.musicalKey) return false;
    for (const g of parsed.genres) {
      const ok =
        String(beat.genre || '').toLowerCase() === g ||
        (beat.secondaryGenres || []).some((x) => String(x).toLowerCase() === g) ||
        effTags.includes(g);
      if (!ok) return false;
    }
    for (const m of parsed.moods) {
      if (String(beat.mood || '').toLowerCase() !== m && !effTags.includes(m) && !haystack.includes(m)) return false;
    }
    for (const tb of parsed.typeBeats) {
      if (!effTags.includes(tb) && !haystack.includes(tb)) return false;
    }
    for (const tg of parsed.tags) {
      if (!effTags.includes(tg) && !haystack.includes(tg)) return false;
    }
    for (const tok of parsed.textTokens) {
      if (!haystack.includes(tok)) return false;
    }
    return true;
  };

  let exactItems = parsed.raw ? baseFiltered.filter(matchExact) : baseFiltered;
  let similarItems = [];

  if (parsed.raw && exactItems.length === 0) {
    similarItems = baseFiltered
      .map((beat) => {
        const effTags = getEffectiveBeatTagsServer(beat);
        const haystack = [beat.title, beat.genre, beat.mood, beat.typeBeat || '', ...effTags].join(' ').toLowerCase();
        const words = haystack.split(/[^a-z0-9#]+/).filter((w) => w.length >= 2);
        let score = 0;
        let matchedText = false;
        for (const tok of parsed.textTokens) {
          if (haystack.includes(tok)) {
            score += 40;
            matchedText = true;
          } else if (tok.length >= 4 && !/^\d+$/.test(tok)) {
            const maxDist = tok.length >= 7 ? 2 : 1;
            for (const w of words) {
              if (Math.abs(w.length - tok.length) <= maxDist && levenshteinServer(tok, w) <= maxDist) {
                score += 25;
                matchedText = true;
                break;
              }
            }
          }
        }
        for (const g of parsed.genres) if (effTags.includes(g)) score += 25;
        for (const tb of parsed.typeBeats) if (effTags.includes(tb)) score += 25;
        if (parsed.bpmExact !== null && Math.abs(Number(beat.bpm) - parsed.bpmExact) <= 6) score += 18;
        if (!parsed.hasStructuredParams && parsed.textTokens.length > 0 && !matchedText) return { beat, score: 0 };
        return { beat, score };
      })
      .filter((x) => x.score >= 20)
      .sort((a, b) => b.score - a.score || (b.beat.plays || 0) - (a.beat.plays || 0))
      .slice(0, 8)
      .map((x) => x.beat);
  }

  const sorter = (a, b) => {
    if (sort === 'popular') return (b.plays || 0) - (a.plays || 0);
    if (sort === 'bpm_asc') return (a.bpm || 0) - (b.bpm || 0);
    if (sort === 'price_asc') return (a.prices?.mp3 || 0) - (b.prices?.mp3 || 0);
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  };

  exactItems = [...exactItems].sort(sorter);
  return { exactItems, similarItems, parsed };
}

/**
 * Deterministic waveform energy-jump drop detector.
 * Inspects real normalized waveform peaks (skipping first 8% & last 35% of track)
 * to locate the sharpest sustained energy surge (intro -> drop transition).
 * Returns null if no clear energy contrast exists (never guesses a random constant!).
 */
export function suggestDropTimeFromWaveform(waveform, durationSeconds) {
  if (!Array.isArray(waveform) || waveform.length < 24 || !Number.isFinite(durationSeconds) || durationSeconds < 30) {
    return null;
  }
  const n = waveform.length;
  const startIdx = Math.max(4, Math.floor(n * 0.08));
  const endIdx = Math.min(n - 6, Math.floor(n * 0.55));
  const win = Math.max(3, Math.floor(n * 0.05));

  let bestIdx = -1;
  let bestDelta = 0;

  for (let i = startIdx; i < endIdx; i++) {
    let beforeSum = 0;
    let beforeCnt = 0;
    for (let j = Math.max(0, i - win); j < i; j++) {
      beforeSum += Number(waveform[j]) || 0;
      beforeCnt++;
    }
    let afterSum = 0;
    let afterCnt = 0;
    for (let j = i; j < Math.min(n, i + win); j++) {
      afterSum += Number(waveform[j]) || 0;
      afterCnt++;
    }
    const beforeAvg = beforeSum / Math.max(1, beforeCnt);
    const afterAvg = afterSum / Math.max(1, afterCnt);
    const delta = afterAvg - beforeAvg;
    if (afterAvg >= 0.55 && delta > bestDelta) {
      bestDelta = delta;
      bestIdx = i;
    }
  }

  // Require a genuine energy jump (>= 0.14 normalized RMS jump) so flat/unstructured audio returns null
  if (bestIdx === -1 || bestDelta < 0.14) {
    return null;
  }

  const seconds = Math.round((bestIdx / n) * durationSeconds);
  return seconds > 3 && seconds < durationSeconds - 10 ? seconds : null;
}

// ==================== EXACT INTEGER-CENT PROMOS, DEALS & PACK PRICING ====================

export function evaluatePromoCodeV2(store, rawCode, pricedItems, subtotal, { buyerEmail = '' } = {}) {
  const cleanCode = String(rawCode || '').trim().toUpperCase();
  if (!cleanCode) {
    return { ok: false, error: 'Please enter a promo code.' };
  }
  let promo = (store.promoCodes || []).find(
    (p) => String(p.code || '').toUpperCase() === cleanCode
  );
  let isPersonalDiscount = false;
  if (!promo) {
    const cleanEmail = String(buyerEmail || '').trim().toLowerCase();
    const pd = (store.personalDiscounts || []).find(
      (d) => String(d.code || '').toUpperCase() === cleanCode
    );
    if (pd && pd.active && !pd.revokedAt && cleanEmail && String(pd.targetEmail || '').toLowerCase() === cleanEmail) {
      promo = pd;
      isPersonalDiscount = true;
    }
  }
  if (!promo || !promo.active || promo.revokedAt) {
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

  const subtotalCents = toCents(subtotal);
  const eligibleSubtotalCents =
    Array.isArray(pricedItems) && pricedItems.length > 0 && allowedLicenses
      ? pricedItems
          .filter((it) => allowedLicenses.includes(it.licenseKey))
          .reduce((sum, it) => sum + toCents(it.price), 0)
      : Math.max(0, subtotalCents);

  if (allowedLicenses && Array.isArray(pricedItems) && pricedItems.length > 0 && eligibleSubtotalCents <= 0) {
    return {
      ok: false,
      error: `Code ${promo.code} applies only to: ${allowedLicenses.map((k) => k.toUpperCase()).join(', ')}.`,
    };
  }

  const minSubCents = Math.max(0, toCents(promo.minSubtotal || 0));
  if (minSubCents > 0 && subtotalCents < minSubCents) {
    return {
      ok: false,
      error: `Minimum cart total of $${fromCents(minSubCents).toFixed(2)} required for ${promo.code}.`,
    };
  }

  let discountCents = 0;
  if (promo.discountType === 'fixed') {
    discountCents = Math.min(eligibleSubtotalCents, Math.max(0, toCents(promo.value || 0)));
  } else {
    const pct = Math.min(95, Math.max(1, Number(promo.value) || 0));
    discountCents = Math.round((eligibleSubtotalCents * pct) / 100);
  }

  const finalTotalCents = isPersonalDiscount
    ? Math.max(100, subtotalCents - discountCents)
    : Math.max(0, subtotalCents - discountCents);
  const effectiveDiscountCents = Math.max(0, subtotalCents - finalTotalCents);

  return {
    ok: true,
    promo,
    isPersonalDiscount,
    discountAmount: fromCents(effectiveDiscountCents),
    finalTotal: fromCents(finalTotalCents),
  };
}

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

  // Exclude exclusive licenses AND already-bundled pack items from stackable bundle deals
  const eligible = pricedItems
    .map((item, idx) => ({ item, idx, cents: toCents(item.price) }))
    .filter(({ item }) => !item.packId && item.licenseKey !== 'exclusive' && allowed.includes(item.licenseKey));

  const eligibleSubtotalCents = eligible.reduce((s, e) => s + e.cents, 0);
  const minSubCents = Math.max(0, toCents(cfg.minSubtotal || 0));
  if (minSubCents > 0 && eligibleSubtotalCents < minSubCents) {
    return { active: false, freeIndices: new Set(), discountAmount: 0, label: '', stackWithPromo: false };
  }

  const repeatable = cfg.repeatable !== false;
  const stackWithPromo = Boolean(cfg.stackWithPromo);

  if (dealType === 'PERCENT') {
    const pct = Math.min(95, Math.max(1, Number(cfg.value) || 0));
    const discountCents = Math.round((eligibleSubtotalCents * pct) / 100);
    if (discountCents <= 0) {
      return { active: false, freeIndices: new Set(), discountAmount: 0, label: '', stackWithPromo };
    }
    return {
      active: true,
      freeIndices: new Set(),
      discountAmount: fromCents(discountCents),
      label: cfg.title || `${pct}% Off Store Deal`,
      stackWithPromo,
    };
  }

  if (dealType === 'FIXED') {
    const valCents = Math.max(0, toCents(cfg.value || 0));
    const discountCents = Math.min(eligibleSubtotalCents, valCents);
    if (discountCents <= 0) {
      return { active: false, freeIndices: new Set(), discountAmount: 0, label: '', stackWithPromo };
    }
    return {
      active: true,
      freeIndices: new Set(),
      discountAmount: fromCents(discountCents),
      label: cfg.title || `$${fromCents(valCents).toFixed(2)} Off Deal`,
      stackWithPromo,
    };
  }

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

  const sortedAsc = [...eligible].sort((a, b) => a.cents - b.cents);
  const freeSlice = sortedAsc.slice(0, totalFree);
  const freeIndices = new Set(freeSlice.map((e) => e.idx));
  const discountCents = freeSlice.reduce((s, e) => s + e.cents, 0);

  return {
    active: true,
    freeIndices,
    discountAmount: fromCents(discountCents),
    label: cfg.title || defaultLabel,
    stackWithPromo,
  };
}

/**
 * Authoritative server-side order pricer (supports individual beats + Beat Packs, cent-exact arithmetic).
 */
export function calculateServerOrderPricing(
  store,
  rawItems,
  rawPromoCode = '',
  { buyerEmail = '', rawPacks = [] } = {}
) {
  const pricedItems = [];
  const includedBeatIds = new Set();

  for (const raw of rawItems || []) {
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
    if (Array.isArray(beat.availableLicenses) && beat.availableLicenses.length > 0 && !beat.availableLicenses.includes(licenseKey)) {
      return {
        ok: false,
        error: `License ${licenseKey.toUpperCase()} is not enabled for "${beat.title}".`,
      };
    }
    const tier = store.licenses.find((l) => l.key === licenseKey);
    const unitPriceCents = toCents(beat.prices?.[licenseKey] ?? tier?.price ?? 29.99);
    includedBeatIds.add(beat.id);
    pricedItems.push({
      beatId: beat.id,
      beatTitle: beat.title,
      licenseKey,
      licenseName: tier?.name || licenseKey.toUpperCase(),
      price: fromCents(unitPriceCents),
      isFreeBogo: false,
    });
  }

  // Validate & expand Beat Packs
  const validatedPackIds = [];
  for (const rp of rawPacks || []) {
    const packId = String(rp.packId || '').trim();
    const licenseKey = ['mp3', 'wav', 'stems', 'unlimited'].includes(rp.licenseKey)
      ? rp.licenseKey
      : 'mp3';
    const pack = (store.packs || []).find((p) => p.id === packId && p.published);
    if (!pack) {
      return { ok: false, error: `Beat pack "${packId}" is not available.` };
    }
    if (Array.isArray(pack.allowedLicenses) && pack.allowedLicenses.length > 0 && !pack.allowedLicenses.includes(licenseKey)) {
      return { ok: false, error: `License ${licenseKey.toUpperCase()} is not enabled for pack "${pack.title}".` };
    }
    const packBeats = [];
    for (const bid of pack.beatIds || []) {
      const b = store.beats.find((x) => x.id === bid);
      if (!b || b.status !== 'active') {
        return {
          ok: false,
          error: `Beat "${b?.title || bid}" in pack "${pack.title}" is no longer available.`,
        };
      }
      packBeats.push(b);
    }
    if (packBeats.length === 0) {
      return { ok: false, error: `Pack "${pack.title}" has no active beats.` };
    }

    const tier = store.licenses.find((l) => l.key === licenseKey);
    const packPriceCents = toCents(
      pack.prices?.[licenseKey] ??
        packBeats.reduce((sum, b) => sum + Number(b.prices?.[licenseKey] ?? tier?.price ?? 29.99), 0) * 0.75
    );
    const perBeatBaseCents = Math.floor(packPriceCents / packBeats.length);
    const remainderCents = packPriceCents - perBeatBaseCents * packBeats.length;

    validatedPackIds.push(pack.id);
    packBeats.forEach((b, idx) => {
      const shareCents = perBeatBaseCents + (idx === 0 ? remainderCents : 0);
      pricedItems.push({
        beatId: b.id,
        beatTitle: `${b.title} (${pack.title})`,
        packId: pack.id,
        licenseKey,
        licenseName: tier?.name || licenseKey.toUpperCase(),
        price: fromCents(shareCents),
        isFreeBogo: false,
      });
    });
  }

  const subtotalCents = pricedItems.reduce((sum, it) => sum + toCents(it.price), 0);
  const subtotal = fromCents(subtotalCents);
  const bundle = evaluateBundleDeal(store, pricedItems, { buyerEmail });

  let promoEval = null;
  if (String(rawPromoCode || '').trim()) {
    const baseForPromoCents =
      bundle.active && bundle.stackWithPromo
        ? Math.max(0, subtotalCents - toCents(bundle.discountAmount))
        : subtotalCents;
    promoEval = evaluatePromoCodeV2(store, rawPromoCode, pricedItems, fromCents(baseForPromoCents), {
      buyerEmail,
    });
    if (!promoEval.ok) {
      return { ok: false, error: promoEval.error };
    }
  }

  let discountCents = 0;
  let appliedPromoCode = '';
  let appliedDealLabel = '';

  const bundleSaveCents = bundle.active ? toCents(bundle.discountAmount) : 0;
  const promoSaveCents = promoEval?.ok ? toCents(promoEval.discountAmount) : 0;

  if (bundle.active && bundle.stackWithPromo && promoSaveCents > 0) {
    discountCents = Math.min(subtotalCents, bundleSaveCents + promoSaveCents);
    appliedPromoCode = promoEval.promo.code;
    appliedDealLabel = bundle.label;
    for (const idx of bundle.freeIndices) {
      if (pricedItems[idx]) pricedItems[idx].isFreeBogo = true;
    }
  } else if (promoSaveCents > 0 && promoSaveCents >= bundleSaveCents) {
    discountCents = promoSaveCents;
    appliedPromoCode = promoEval.promo.code;
  } else if (bundleSaveCents > 0) {
    discountCents = bundleSaveCents;
    appliedDealLabel = bundle.label;
    for (const idx of bundle.freeIndices) {
      if (pricedItems[idx]) pricedItems[idx].isFreeBogo = true;
    }
  }

  const totalCents = Math.max(0, subtotalCents - discountCents);
  return {
    ok: true,
    items: pricedItems,
    packIds: validatedPackIds,
    subtotal,
    discount: fromCents(discountCents),
    total: fromCents(totalCents),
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
  const targetTags = new Set(getEffectiveBeatTagsServer(targetBeat));
  const targetGenre = String(targetBeat.genre || '').toLowerCase();
  const targetMood = String(targetBeat.mood || '').toLowerCase();
  const targetKey = normalizeMusicalKeyServer(targetBeat.musicalKey) || String(targetBeat.musicalKey || '').toLowerCase();
  const targetBpm = Number(targetBeat.bpm) || 140;
  const targetEnergy = typeof targetBeat.energy === 'number' ? targetBeat.energy : null;

  return allBeats
    .filter((b) => b.id !== targetBeat.id && b.status === 'active')
    .map((b) => {
      let score = 0;
      if (String(b.genre || '').toLowerCase() === targetGenre) score += 30;
      if (String(b.mood || '').toLowerCase() === targetMood) score += 16;
      const bKey = normalizeMusicalKeyServer(b.musicalKey) || String(b.musicalKey || '').toLowerCase();
      if (bKey === targetKey) score += 16;
      const bpmDiff = Math.abs((Number(b.bpm) || 140) - targetBpm);
      if (bpmDiff === 0) score += 22;
      else if (bpmDiff <= 5) score += 16;
      else if (bpmDiff <= 12) score += 10;
      else if (bpmDiff <= 20) score += 4;
      if (targetEnergy !== null && typeof b.energy === 'number' && Math.abs(b.energy - targetEnergy) <= 1) {
        score += 12;
      }
      for (const tag of getEffectiveBeatTagsServer(b)) {
        if (targetTags.has(tag)) score += 8;
      }
      score += Math.min(8, (Number(b.plays) || 0) * 0.2);
      return { beat: b, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.beat);
}

// ==================== DAILY STATS & RANGED ANALYTICS ====================

export function recordDailyMetric(
  store,
  {
    play = false,
    listenerHash = '',
    visitorHash = '',
    cartAdd = false,
    checkoutStart = false,
    demoDownload = false,
    orderRevenue = 0,
    newOrder = false,
  }
) {
  const day = getTodayDateKey();
  if (!store.dailyStats || typeof store.dailyStats !== 'object') {
    store.dailyStats = {};
  }
  const bucket = store.dailyStats[day] || {
    plays: 0,
    orders: 0,
    cartAdds: 0,
    checkoutStarts: 0,
    demoDownloads: 0,
    revenue: 0,
    uniqueHashes: [],
    visitorHashes: [],
  };
  if (play) bucket.plays = (Number(bucket.plays) || 0) + 1;
  if (newOrder) bucket.orders = (Number(bucket.orders) || 0) + 1;
  if (cartAdd) bucket.cartAdds = (Number(bucket.cartAdds) || 0) + 1;
  if (checkoutStart) bucket.checkoutStarts = (Number(bucket.checkoutStarts) || 0) + 1;
  if (demoDownload) bucket.demoDownloads = (Number(bucket.demoDownloads) || 0) + 1;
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

  // Keep last 120 days max to keep store.json compact
  const keys = Object.keys(store.dailyStats).sort();
  if (keys.length > 120) {
    for (const oldKey of keys.slice(0, keys.length - 120)) {
      delete store.dailyStats[oldKey];
    }
  }
}

export function buildDailySeries(store, range = '30d') {
  const days =
    range === 'today'
      ? 1
      : range === '7d'
      ? 7
      : range === '30d'
      ? 30
      : range === '90d'
      ? 90
      : 90;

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
      cartAdds: Number(raw?.cartAdds) || 0,
      checkoutStarts: Number(raw?.checkoutStarts) || 0,
      demoDownloads: Number(raw?.demoDownloads) || 0,
      orders: Number(raw?.orders) || 0,
      revenue: round2(Number(raw?.revenue) || 0),
      uniqueListeners: Array.isArray(raw?.uniqueHashes) ? raw.uniqueHashes.length : 0,
      visitors: Array.isArray(raw?.visitorHashes) ? raw.visitorHashes.length : 0,
    });
  }
  return series;
}

export function buildAnalyticsCsv(store, topBeats) {
  const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    'Beat Title,Slug,Genre,Type Beat,Mood,BPM,Key,Status,Plays,Likes,Cart Adds,Free Demo Downloads,Orders,Paid Revenue (USD)',
  ];
  for (const b of topBeats) {
    const full = store.beats.find((x) => x.id === b.id);
    lines.push(
      [
        b.title,
        full?.slug || '',
        b.genre,
        full?.typeBeat || '',
        full?.mood || '',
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

export function resolveSiteUrl(reqOrUrl) {
  if (typeof reqOrUrl === 'string') {
    const clean = reqOrUrl.trim().replace(/\/+$/, '');
    if (clean && /^https?:\/\//i.test(clean)) {
      return clean;
    }
  }
  const configured = String(
    process.env.APP_BASE_URL || process.env.SITE_URL || process.env.RENDER_EXTERNAL_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  if (reqOrUrl && typeof reqOrUrl === 'object' && reqOrUrl.headers) {
    const forwardedProto = reqOrUrl.headers['x-forwarded-proto'];
    const proto =
      typeof forwardedProto === 'string'
        ? forwardedProto.split(',')[0].trim()
        : reqOrUrl.protocol || 'http';
    const host =
      reqOrUrl.headers['x-forwarded-host'] ||
      (typeof reqOrUrl.get === 'function' ? reqOrUrl.get('host') : reqOrUrl.headers.host) ||
      'localhost:3040';
    return `${proto}://${host}`;
  }
  return 'http://localhost:3040';
}

export function injectSeoIntoHtml(
  htmlTemplate,
  { store, req, beat = null, pack = null, collection = null, pageKind = 'home' }
) {
  const siteUrl = resolveSiteUrl(req);
  const storeName = store.settings?.storeName || 'MIRAY STORE';
  const brandShort = store.settings?.producerLegalName || 'MIRAY';

  const realGenres = getCatalogRealGenres(store.beats || []);
  let title = `${storeName} — Beat Store`;
  let description = buildHomepageSeoDescription(store);
  let canonicalUrl = `${siteUrl}/`;
  let ogImage = `${siteUrl}/brand/og-cover.jpg`;
  let ogImageWidth = 1200;
  let ogImageHeight = 630;
  let ogType = 'website';
  let noindex = false;
  let jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'MusicGroup',
    name: storeName,
    url: canonicalUrl,
    description,
    genre: realGenres.length > 0 ? realGenres : ['Hip-Hop'],
  };

  if (beat) {
    const keyExpanded = expandKeyForSeo(beat.musicalKey);
    const typeLabel = beat.typeBeat
      ? `${beat.typeBeat} Type Beat`
      : `${beat.genre} Type Beat`;
    title = `${beat.title} — ${beat.bpm} BPM ${keyExpanded} ${typeLabel} | ${brandShort}`;
    description =
      beat.description ||
      `Listen and license "${beat.title}" — ${beat.bpm} BPM ${keyExpanded} ${typeLabel} produced by ${beat.producer || brandShort}. Untagged MP3, WAV, Trackout Stems & Unlimited licenses.`;
    canonicalUrl = `${siteUrl}/beats/${encodeURIComponent(beat.slug)}`;
    ogImage = `${siteUrl}/api/beats/${encodeURIComponent(beat.slug)}/og.jpg`;
    ogImageWidth = 1200;
    ogImageHeight = 630;
    ogType = 'music.song';
    jsonLd = {
      '@context': 'https://schema.org',
      '@type': ['Product', 'MusicRecording'],
      name: `${beat.title} — ${beat.bpm} BPM ${keyExpanded} ${typeLabel}`,
      description,
      image: ogImage,
      url: canonicalUrl,
      genre: beat.genre,
      byArtist: { '@type': 'MusicGroup', name: beat.producer || brandShort },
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
  } else if (pack) {
    const cleanCover = pack.coverUrl?.startsWith('http')
      ? pack.coverUrl
      : pack.coverUrl && !pack.coverUrl.endsWith('.svg')
      ? `${siteUrl}${pack.coverUrl}`
      : `${siteUrl}/brand/og-cover.jpg`;
    title = `${pack.title} — Beat Pack (${(pack.beatIds || []).length} Beats) | ${brandShort}`;
    description =
      pack.description ||
      `Curated beat pack "${pack.title}" with ${(pack.beatIds || []).length} original MIRAY instrumentals at bundle savings.`;
    canonicalUrl = `${siteUrl}/packs/${encodeURIComponent(pack.slug)}`;
    ogImage = cleanCover;
    if (cleanCover !== `${siteUrl}/brand/og-cover.jpg`) {
      ogImageWidth = 0;
      ogImageHeight = 0;
    }
    ogType = 'product';
    const minPackPrice = Math.min(
      ...Object.values(pack.prices || {}).filter((v) => typeof v === 'number' && v > 0),
      99.99
    );
    jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: pack.title,
      description,
      image: ogImage,
      url: canonicalUrl,
      brand: { '@type': 'Brand', name: storeName },
      offers: {
        '@type': 'Offer',
        priceCurrency: 'USD',
        price: Number(minPackPrice).toFixed(2),
        availability: 'https://schema.org/InStock',
      },
    };
  } else if (collection) {
    title = `${collection.title} (${collection.beatCount} Beats) | ${brandShort}`;
    description =
      collection.description ||
      `Browse ${collection.beatCount} original ${collection.title} produced by ${brandShort}. License MP3, WAV, Trackout Stems & Unlimited rights with verified delivery.`;
    canonicalUrl = `${siteUrl}/type-beats/${encodeURIComponent(collection.slug)}`;
    ogType = 'website';
    jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: collection.title,
      description,
      url: canonicalUrl,
    };
  } else if (pageKind === 'packs') {
    title = `Beat Packs & Bundles | ${brandShort}`;
    description = `Curated multi-beat packs and bundle deals from ${storeName}.`;
    canonicalUrl = `${siteUrl}/packs`;
  } else if (pageKind === 'discover') {
    title = `Discover Beats | ${brandShort}`;
    description = `Swipe through original beats by ${brandShort}.`;
    canonicalUrl = `${siteUrl}/discover`;
  } else if (pageKind === 'admin') {
    title = `Producer Studio | ${storeName}`;
    description = `Protected studio administration panel for ${storeName}.`;
    canonicalUrl = `${siteUrl}/admin`;
    noindex = true;
    jsonLd = null;
  } else if (pageKind === 'my-orders') {
    title = `My Orders | ${storeName}`;
    description = `Restore access to your purchases, audio files, and PDF licenses on ${storeName}.`;
    canonicalUrl = `${siteUrl}/my-orders`;
    noindex = true;
    jsonLd = null;
  } else if (pageKind === 'order') {
    title = `Order Status | ${storeName}`;
    description = `Protected order page for payment confirmation, audio downloads, and PDF license.`;
    canonicalUrl = `${siteUrl}/my-orders`;
    noindex = true;
    jsonLd = null;
  } else if (pageKind === 'offer') {
    title = `Exclusive Offer | ${storeName}`;
    description = `Protected private price offer page on ${storeName}.`;
    canonicalUrl = `${siteUrl}/`;
    noindex = true;
    jsonLd = null;
  } else if (pageKind === 'checkout') {
    title = `Checkout | ${storeName}`;
    description = `Protected checkout confirmation page on ${storeName}.`;
    canonicalUrl = `${siteUrl}/`;
    noindex = true;
    jsonLd = null;
  }

  const headParts = [
    noindex
      ? `<meta name="robots" content="noindex, nofollow" />`
      : `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
    `<meta property="og:site_name" content="${escapeHtml(storeName)}" />`,
    ogImageWidth && ogImageHeight
      ? `<meta property="og:image:type" content="image/jpeg" />`
      : '',
    jsonLd
      ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`
      : '',
  ].filter(Boolean);
  const headInject = `\n    ${headParts.join('\n    ')}\n  `;

  let out = htmlTemplate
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
    .replace(
      /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/>/i,
      `<meta name="twitter:image" content="${escapeHtml(ogImage)}" />`
    );

  if (!ogImageWidth || !ogImageHeight) {
    out = out
      .replace(/<meta\s+property="og:image:width"\s+content="[^"]*"\s*\/>\s*/i, '')
      .replace(/<meta\s+property="og:image:height"\s+content="[^"]*"\s*\/>\s*/i, '');
  }

  return out.replace('</head>', `${headInject}</head>`);
}
