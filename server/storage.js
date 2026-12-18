import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLegacyAutoCoverUrl, slugifyBeatTitle } from './covers.js';
import {
  ensureSupabaseBuckets,
  getSupabaseClient,
  loadRemoteStoreJson,
  saveRemoteStoreJson,
  uploadFileToSupabase,
} from './supabase.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const SERVER_DIR = __dirname;
export const ROOT_DIR = path.resolve(__dirname, '..');
const STORAGE_ROOT = process.env.DATA_ROOT ? path.resolve(process.env.DATA_ROOT) : __dirname;
export const DATA_DIR = path.join(STORAGE_ROOT, 'data');
export const STORE_FILE = path.join(DATA_DIR, 'store.json');
export const UPLOADS_DIR = path.join(STORAGE_ROOT, 'uploads');
export const AUDIO_DIR = path.join(UPLOADS_DIR, 'audio');
export const COVERS_DIR = path.join(UPLOADS_DIR, 'covers');

export function ensureDirectories() {
  for (const dir of [DATA_DIR, UPLOADS_DIR, AUDIO_DIR, COVERS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function createDefaultStore() {
  return {
    settings: {
      storeName: 'MIRAY STORE',
      producerLegalName: 'MIRAY',
      tagline: 'BEAT CATALOG',
      bio: 'Instrumentals, trackouts, and exclusive rights.',
      location: 'Los Angeles / Worldwide',
      instagramHandle: 'miraystore',
      telegramHandle: 'miraystore',
      whatsappNumber: '',
      youtubeUrl: '',
      soundcloudUrl: '',
      contactEmail: 'contact@miraystore.com',
      paypalMeUrl: '',
      paymentInstructions:
        'Message me on Telegram, Instagram DM, or Email with your Order ID to receive current PayPal / Cash App / Apple Pay / Crypto payment details. Files & signed PDF license are delivered right after payment.',
      stripeEnabled: false,
      bulkDeal: 'NONE',
      dealConfig: {
        type: 'NONE',
        active: false,
        title: 'Buy 2 Get 1 Free',
        bannerTextEn: 'BUY 2 GET 1 FREE — Add 3 beats to your cart.',
        bannerTextRu: 'КУПИ 2 БИТА — ПОЛУЧИ 1 БЕСПЛАТНО — Добавь 3 бита в корзину.',
        showBanner: true,
        buyCount: 2,
        freeCount: 1,
        value: 0,
        repeatable: true,
        stackWithPromo: false,
        newBuyersOnly: false,
        startDate: null,
        endDate: null,
        minSubtotal: 0,
        allowedLicenses: ['mp3', 'wav', 'stems', 'unlimited'],
      },
      showPublicPlays: false,
      showSpotlight: true,
      heroAnimationEnabled: true,
      paymentSandboxEnabled: false,
      featuredBeatId: '',
      spotlightBeatIds: [],
      aboutProducer:
        'Independent producer crafting dark trap, rage, and underground instrumentals engineered for modern artists worldwide.',
      placements: [],
      heroAnnouncement: '',
      adminPassword: 'admin123',
    },
    licenses: [
      {
        key: 'mp3',
        name: 'MP3 Lease',
        badge: 'Starter',
        price: 29.99,
        popular: false,
        format: 'Untagged MP3 (320kbps)',
        streamsCap: '50,000 Audio Streams',
        distributionCap: '2,500 Copies',
        musicVideos: '1 Music Video',
        radioRights: 'Non-Profit Live / Radio',
        features: [
          'Untagged High-Quality MP3 (320kbps)',
          'Up to 50,000 Monetized Streams',
          '1 Commercial Music Video',
          'Instant Lease Contract PDF',
        ],
      },
      {
        key: 'wav',
        name: 'WAV Lease',
        badge: 'Studio Standard',
        price: 49.99,
        popular: false,
        format: 'Untagged 24-bit WAV + MP3',
        streamsCap: '250,000 Audio Streams',
        distributionCap: '10,000 Copies',
        musicVideos: '2 Music Videos',
        radioRights: '2 Radio Stations',
        features: [
          'Untagged 24-Bit WAV + 320kbps MP3',
          'Up to 250,000 Monetized Streams',
          '2 Commercial Music Videos',
          'For-Profit Live Performances',
        ],
      },
      {
        key: 'stems',
        name: 'Trackout Stems',
        badge: 'MOST POPULAR',
        price: 99.99,
        popular: true,
        format: 'Full Trackouts (WAV Stems) + WAV + MP3',
        streamsCap: '750,000 Audio Streams',
        distributionCap: '25,000 Copies',
        musicVideos: 'Unlimited Music Videos',
        radioRights: 'Unlimited Radio Broadcasting',
        features: [
          'Separated Individual WAV Stems (Mix-Ready)',
          'Untagged 24-Bit Master WAV + MP3',
          'Up to 750,000 Monetized Streams',
          'Unlimited Music Videos & Radio',
        ],
      },
      {
        key: 'unlimited',
        name: 'Unlimited License',
        badge: 'Pro Rollout',
        price: 199.99,
        popular: false,
        format: 'Full Trackouts (WAV Stems) + WAV + MP3',
        streamsCap: 'Unlimited Audio Streams',
        distributionCap: 'Unlimited Distribution',
        musicVideos: 'Unlimited Music Videos',
        radioRights: 'Unlimited Commercial Rights',
        features: [
          'Full Separated Stems + Master WAV + MP3',
          'Unlimited Monetized Streams & Sales',
          'Unlimited Music Videos & Sync Prep',
          'Non-Exclusive Commercial Clearance',
        ],
      },
      {
        key: 'exclusive',
        name: 'Exclusive Rights',
        badge: '1 of 1 Ownership',
        price: null,
        popular: false,
        format: 'All Master Files + Stems + Beat Removal',
        streamsCap: 'Unlimited Ownership',
        distributionCap: 'Unlimited',
        musicVideos: 'Unlimited',
        radioRights: 'Full Commercial Rights',
        features: [
          'Full Ownership & Beat Removed from Store',
          'All Trackout Stems, WAV & Project Reference',
          'Custom Beat Modifications Included',
          'Direct Split & Contract Negotiation',
        ],
      },
    ],
    beats: [],
    orders: [],
    users: [],
    promoCodes: [],
    demoLeads: [],
    dailyStats: {},
    authConfig: {
      smtpHost: '',
      smtpPort: 465,
      smtpSecure: true,
      smtpUser: '',
      smtpPass: '',
      smtpFrom: '',
      emailWebhookUrl: '',
      brevoApiKey: '',
      telegramBotUsername: '',
      telegramBotToken: '',
      telegramAdminChatId: '',
      instagramClientId: '',
      instagramClientSecret: '',
      instagramRedirectUri: '',
    },
    authSecret: crypto.randomBytes(32).toString('hex'),
  };
}

let writeQueue = Promise.resolve();
let memoryStore = null;
let flushTimer = null;

function normalizeStoreShape(parsed) {
  const defaults = createDefaultStore();
  const authSecret = process.env.AUTH_SECRET || parsed?.authSecret || defaults.authSecret;

  // Ensure every beat has a unique URL-friendly slug
  const rawBeats = Array.isArray(parsed?.beats) ? parsed.beats : [];
  const usedSlugs = new Set();
  const normalizedBeats = rawBeats.map((beat) => {
    const baseSlug = beat.slug ? slugifyBeatTitle(beat.slug, beat.id) : slugifyBeatTitle(beat.title, beat.id);
    let slug = baseSlug;
    let suffix = 2;
    while (usedSlugs.has(slug)) {
      slug = `${baseSlug}-${suffix++}`;
    }
    usedSlugs.add(slug);
    return {
      ...beat,
      slug,
      description: String(beat.description || ''),
      demoAudioUrl: String(beat.demoAudioUrl || ''),
      freeDownloadsCount: Number(beat.freeDownloadsCount) || 0,
      likesCount: Number(beat.likesCount) || 0,
      cartAddsCount: Number(beat.cartAddsCount) || 0,
    };
  });

  const mergedSettings = {
    ...defaults.settings,
    ...(parsed?.settings || {}),
    dealConfig: {
      ...defaults.settings.dealConfig,
      ...(parsed?.settings?.dealConfig || {}),
    },
    spotlightBeatIds: Array.isArray(parsed?.settings?.spotlightBeatIds)
      ? parsed.settings.spotlightBeatIds
      : [],
    placements: Array.isArray(parsed?.settings?.placements) ? parsed.settings.placements : [],
  };

  return {
    settings: mergedSettings,
    licenses:
      Array.isArray(parsed?.licenses) && parsed.licenses.length > 0
        ? parsed.licenses
        : defaults.licenses,
    beats: normalizedBeats,
    orders: Array.isArray(parsed?.orders) ? parsed.orders : [],
    users: Array.isArray(parsed?.users) ? parsed.users : [],
    promoCodes: Array.isArray(parsed?.promoCodes) ? parsed.promoCodes : [],
    demoLeads: Array.isArray(parsed?.demoLeads) ? parsed.demoLeads : [],
    dailyStats:
      parsed?.dailyStats && typeof parsed.dailyStats === 'object' ? parsed.dailyStats : {},
    searchStats:
      parsed?.searchStats && typeof parsed.searchStats === 'object' ? parsed.searchStats : {},
    processedPaymentEvents: Array.isArray(parsed?.processedPaymentEvents)
      ? parsed.processedPaymentEvents.slice(-500)
      : [],
    authConfig: { ...defaults.authConfig, ...(parsed?.authConfig || {}) },
    authSecret,
  };
}

function writeLocalStoreFile(storeObj) {
  ensureDirectories();
  const payload = JSON.stringify(storeObj, null, 2);
  const tmpFile = `${STORE_FILE}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, payload, 'utf8');
  fs.renameSync(tmpFile, STORE_FILE);
}

export function isSupabaseEnabled() {
  return Boolean(getSupabaseClient(DATA_DIR));
}

export async function initStorage() {
  ensureDirectories();

  if (!isSupabaseEnabled()) {
    memoryStore = readStoreFromDisk();
    return { mode: 'local', beatsCount: memoryStore.beats.length };
  }

  await ensureSupabaseBuckets(DATA_DIR);
  const remote = await loadRemoteStoreJson(DATA_DIR);

  if (remote && Array.isArray(remote.beats) && remote.beats.length > 0) {
    memoryStore = normalizeStoreShape(remote);
    writeLocalStoreFile(memoryStore);
    console.log(
      `[MIRAY STORAGE] Hydrated ${memoryStore.beats.length} beats, ${memoryStore.users.length} users, ${memoryStore.orders.length} orders from Supabase.`
    );
    return { mode: 'supabase', beatsCount: memoryStore.beats.length };
  }

  // First-time migration from local store.json -> Supabase
  const local = readStoreFromDisk();
  if (local.beats.length > 0) {
    for (const beat of local.beats) {
      if (beat.audioUrl && beat.audioUrl.startsWith('/uploads/')) {
        const rel = beat.audioUrl.replace('/uploads/', '');
        const diskPath = path.join(UPLOADS_DIR, rel);
        if (fs.existsSync(diskPath)) {
          const publicUrl = await uploadFileToSupabase(diskPath, rel, undefined, DATA_DIR);
          if (publicUrl) beat.audioUrl = publicUrl;
        }
      }
      if (beat.coverUrl && beat.coverUrl.startsWith('/uploads/')) {
        const rel = beat.coverUrl.replace('/uploads/', '');
        const diskPath = path.join(UPLOADS_DIR, rel);
        if (fs.existsSync(diskPath)) {
          const publicUrl = await uploadFileToSupabase(diskPath, rel, undefined, DATA_DIR);
          if (publicUrl) beat.coverUrl = publicUrl;
        }
      }
    }
  }

  memoryStore = normalizeStoreShape(local);
  writeLocalStoreFile(memoryStore);
  await saveRemoteStoreJson(memoryStore, DATA_DIR);
  console.log(
    `[MIRAY STORAGE] Synced initial store (${memoryStore.beats.length} beats) to Supabase.`
  );
  return { mode: 'supabase', beatsCount: memoryStore.beats.length };
}

function readStoreFromDisk() {
  ensureDirectories();
  if (!fs.existsSync(STORE_FILE)) {
    const initial = createDefaultStore();
    writeLocalStoreFile(initial);
    return initial;
  }
  const raw = fs.readFileSync(STORE_FILE, 'utf8');
  const parsed = JSON.parse(raw);
  const normalized = normalizeStoreShape(parsed);
  if (!parsed.authSecret) {
    try {
      writeLocalStoreFile(normalized);
    } catch {
      // ignore backfill failure
    }
  }
  return normalized;
}

export function readStore() {
  if (memoryStore) {
    return memoryStore;
  }
  memoryStore = readStoreFromDisk();
  return memoryStore;
}

export function writeStore(nextStore) {
  memoryStore = normalizeStoreShape(nextStore);
  writeLocalStoreFile(memoryStore);
  return memoryStore;
}

function scheduleRemoteFlush() {
  if (!isSupabaseEnabled()) return;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    if (memoryStore) {
      saveRemoteStoreJson(memoryStore, DATA_DIR).catch((err) => {
        console.error('[MIRAY STORAGE] Deferred Supabase sync failed:', err.message);
      });
    }
  }, 5000);
}

export function mutateStore(mutator, options = {}) {
  const { syncRemote = true } = options;
  const run = writeQueue.then(async () => {
    const current = readStore();
    const updated = mutator(current) || current;
    const saved = writeStore(updated);

    if (isSupabaseEnabled()) {
      if (syncRemote) {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        await saveRemoteStoreJson(saved, DATA_DIR);
      } else {
        scheduleRemoteFlush();
      }
    }
    return saved;
  });
  writeQueue = run.catch(() => {});
  return run;
}

export function resolveAuthConfig(store, requestOrigin = '') {
  const cfg = store.authConfig || {};
  const fallbackRedirect = requestOrigin
    ? `${requestOrigin.replace(/\/$/, '')}/api/auth/instagram/callback`
    : 'http://localhost:5173/api/auth/instagram/callback';
  return {
    smtpHost: process.env.SMTP_HOST || cfg.smtpHost || '',
    smtpPort: Number(process.env.SMTP_PORT || cfg.smtpPort || 465),
    smtpSecure:
      process.env.SMTP_SECURE !== undefined
        ? process.env.SMTP_SECURE === 'true'
        : cfg.smtpSecure !== false,
    smtpUser: process.env.SMTP_USER || cfg.smtpUser || '',
    smtpPass: process.env.SMTP_PASS || cfg.smtpPass || '',
    smtpFrom: process.env.SMTP_FROM || cfg.smtpFrom || '',
    emailWebhookUrl: process.env.EMAIL_WEBHOOK_URL || cfg.emailWebhookUrl || '',
    brevoApiKey: process.env.BREVO_API_KEY || cfg.brevoApiKey || '',
    telegramBotUsername: (process.env.TELEGRAM_BOT_USERNAME || cfg.telegramBotUsername || '').replace(
      /^@/,
      ''
    ),
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || cfg.telegramBotToken || '',
    telegramAdminChatId: String(
      process.env.TELEGRAM_ADMIN_CHAT_ID || cfg.telegramAdminChatId || ''
    ).trim(),
    instagramClientId: process.env.INSTAGRAM_CLIENT_ID || cfg.instagramClientId || '',
    instagramClientSecret: process.env.INSTAGRAM_CLIENT_SECRET || cfg.instagramClientSecret || '',
    instagramRedirectUri:
      process.env.INSTAGRAM_REDIRECT_URI ||
      cfg.instagramRedirectUri ||
      fallbackRedirect,
  };
}

export function sanitizePublicAuthProviders(store) {
  const cfg = resolveAuthConfig(store);
  const rawBotId = String(cfg.telegramBotToken || '').split(':')[0].trim();
  const telegramBotId = /^\d+$/.test(rawBotId) ? rawBotId : '';
  return {
    smtpConfigured: Boolean(
      cfg.emailWebhookUrl || cfg.brevoApiKey || (cfg.smtpHost && cfg.smtpUser && cfg.smtpPass)
    ),
    telegramOAuthReady: Boolean(telegramBotId && cfg.telegramBotToken),
    telegramBotUsername: cfg.telegramBotUsername || '',
    telegramBotId,
    instagramOAuthReady: Boolean(cfg.instagramClientId && cfg.instagramClientSecret),
  };
}

export function sanitizeAdminAuthConfig(store) {
  const cfg = store.authConfig || {};
  return {
    smtpHost: cfg.smtpHost || '',
    smtpPort: Number(cfg.smtpPort || 465),
    smtpSecure: cfg.smtpSecure !== false,
    smtpUser: cfg.smtpUser || '',
    smtpFrom: cfg.smtpFrom || '',
    smtpPassSet: Boolean(cfg.smtpPass || process.env.SMTP_PASS),
    emailWebhookUrl: cfg.emailWebhookUrl || process.env.EMAIL_WEBHOOK_URL || '',
    brevoApiKeySet: Boolean(cfg.brevoApiKey || process.env.BREVO_API_KEY),
    telegramBotUsername: cfg.telegramBotUsername || '',
    telegramBotTokenSet: Boolean(cfg.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN),
    telegramAdminChatId: String(
      cfg.telegramAdminChatId || process.env.TELEGRAM_ADMIN_CHAT_ID || ''
    ).trim(),
    instagramClientId: cfg.instagramClientId || '',
    instagramClientSecretSet: Boolean(
      cfg.instagramClientSecret || process.env.INSTAGRAM_CLIENT_SECRET
    ),
    instagramRedirectUri:
      cfg.instagramRedirectUri || 'http://localhost:5173/api/auth/instagram/callback',
  };
}

export function sanitizePublicSettings(settings) {
  const { adminPassword: _omit, ...publicSettings } = settings;
  return publicSettings;
}

export function sanitizeGuestSettings(settings) {
  const pub = sanitizePublicSettings(settings);
  return {
    ...pub,
    instagramHandle: '',
    telegramHandle: '',
    whatsappNumber: '',
    contactEmail: '',
    paypalMeUrl: '',
  };
}

export function sanitizeUser(user) {
  if (!user) return null;
  const { passwordHash: _omit, ...safe } = user;
  return {
    ...safe,
    favoriteBeatIds: Array.isArray(safe.favoriteBeatIds) ? safe.favoriteBeatIds : [],
  };
}

export function sanitizePublicBeat(beat) {
  if (!beat) return null;
  const { deliveryLinks: _private, ...pub } = beat;
  // Upgrade legacy uniform SVG covers dynamically without mutating or deleting original files
  const displayCoverUrl = isLegacyAutoCoverUrl(pub.coverUrl)
    ? `/api/beats/${encodeURIComponent(pub.slug || pub.id)}/cover.svg`
    : pub.coverUrl;

  return {
    ...pub,
    coverUrl: displayCoverUrl,
    hasFreeDemo: Boolean(pub.freeDownload && pub.demoAudioUrl),
    demoAudioUrl: undefined,
    likesCount: Number(pub.likesCount) || 0,
  };
}
