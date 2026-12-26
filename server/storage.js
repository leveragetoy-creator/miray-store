import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { slugifyBeatTitle } from './covers.js';
import { resolveBeatCoverPresentation } from './afterHoursCovers.js';
import { applyExchangePaymentsMigration } from './migrations/exchangePaymentsMigration.js';
import {
  deletePrivateFromSupabase,
  downloadPrivateBufferFromSupabase,
  ensureSupabaseBuckets,
  getSupabaseClient,
  inspectPrivateObjectInSupabase,
  loadRemoteStoreJson,
  saveRemoteStoreJson,
  uploadFileToSupabase,
  uploadPrivateBufferToSupabase,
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
export const PRIVATE_DIR = path.join(STORAGE_ROOT, 'private');
export const RECEIPTS_DIR = path.join(PRIVATE_DIR, 'receipts');
export const ARTIFACTS_DIR = path.join(PRIVATE_DIR, 'pdfs');
export const MASTERS_DIR = path.join(PRIVATE_DIR, 'masters');

export function ensureDirectories() {
  for (const dir of [
    DATA_DIR,
    UPLOADS_DIR,
    AUDIO_DIR,
    COVERS_DIR,
    PRIVATE_DIR,
    RECEIPTS_DIR,
    ARTIFACTS_DIR,
    MASTERS_DIR,
  ]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export async function savePrivateObject(relKey, buffer, contentType = 'application/octet-stream') {
  ensureDirectories();
  const cleanKey = String(relKey || '').replace(/^\/+/, '').replace(/\\/g, '/');
  if (!cleanKey || cleanKey.includes('..')) {
    throw new Error('Invalid private storage key.');
  }
  const fullPath = path.resolve(PRIVATE_DIR, cleanKey);
  if (!fullPath.startsWith(path.resolve(PRIVATE_DIR))) {
    throw new Error('Private storage path traversal blocked.');
  }
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, buffer);

  if (isSupabaseEnabled()) {
    await uploadPrivateBufferToSupabase(buffer, `private/${cleanKey}`, contentType, DATA_DIR);
  }
  privateStorageRevision += 1;
  return cleanKey;
}

let privateStorageInspectorOverride = null;
let privateStorageRevision = 1;

export function getPrivateStorageRevision() {
  return privateStorageRevision;
}

export function setPrivateStorageInspector(fn) {
  privateStorageInspectorOverride = typeof fn === 'function' ? fn : null;
  privateStorageRevision += 1;
}

export async function inspectPrivateObject(relKey) {
  const cleanKey = String(relKey || '').replace(/^\/+/, '').replace(/\\/g, '/');
  if (!cleanKey || cleanKey.includes('..')) {
    return { ok: false, status: 'access_denied', error: 'Invalid private storage key' };
  }
  if (privateStorageInspectorOverride) {
    return privateStorageInspectorOverride(cleanKey);
  }
  const fullPath = path.resolve(PRIVATE_DIR, cleanKey);
  if (!fullPath.startsWith(path.resolve(PRIVATE_DIR))) {
    return { ok: false, status: 'access_denied', error: 'Path traversal blocked' };
  }
  try {
    const st = fs.statSync(fullPath);
    if (st.isFile() && st.size > 0) {
      return { ok: true, status: 'ready', size: st.size };
    }
    return { ok: false, status: 'missing_object', error: 'Private file is empty' };
  } catch (err) {
    if (err && err.code && err.code !== 'ENOENT') {
      const denied = err.code === 'EACCES' || err.code === 'EPERM';
      return {
        ok: false,
        status: denied ? 'access_denied' : 'temporary_error',
        error: `Disk read error (${err.code})`,
      };
    }
  }
  if (isSupabaseEnabled()) {
    return inspectPrivateObjectInSupabase(`private/${cleanKey}`, DATA_DIR);
  }
  return { ok: false, status: 'missing_object', error: 'Private object not found' };
}

export async function readPrivateObject(relKey) {
  const cleanKey = String(relKey || '').replace(/^\/+/, '').replace(/\\/g, '/');
  if (!cleanKey || cleanKey.includes('..')) return null;
  const fullPath = path.resolve(PRIVATE_DIR, cleanKey);
  if (!fullPath.startsWith(path.resolve(PRIVATE_DIR))) return null;
  if (fs.existsSync(fullPath)) {
    return fs.readFileSync(fullPath);
  }
  if (isSupabaseEnabled()) {
    const remoteBuf = await downloadPrivateBufferFromSupabase(`private/${cleanKey}`, DATA_DIR);
    if (remoteBuf) {
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, remoteBuf);
      return remoteBuf;
    }
  }
  return null;
}

export async function deletePrivateObject(relKey) {
  const cleanKey = String(relKey || '').replace(/^\/+/, '').replace(/\\/g, '/');
  if (!cleanKey || cleanKey.includes('..')) return;
  const fullPath = path.resolve(PRIVATE_DIR, cleanKey);
  if (fullPath.startsWith(path.resolve(PRIVATE_DIR)) && fs.existsSync(fullPath)) {
    try {
      fs.unlinkSync(fullPath);
    } catch {
      // ignore cleanup error
    }
  }
  if (isSupabaseEnabled()) {
    await deletePrivateFromSupabase(`private/${cleanKey}`, DATA_DIR);
  }
  privateStorageRevision += 1;
}

export function createDefaultStore() {
  return {
    settings: {
      storeName: 'MIRAY STORE',
      producerLegalName: 'MIRAY',
      tagline: 'BEAT CATALOG',
      bio: 'Instrumentals, trackouts, and exclusive rights.',
      location: 'Los Angeles / Worldwide',
      instagramHandle: 'prod_miray',
      telegramHandle: 'TroiNight',
      whatsappNumber: '',
      youtubeUrl: '',
      soundcloudUrl: '',
      contactEmail: 'leverage.toy@gmail.com',
      paypalMeUrl: '',
      paymentInstructions:
        'The owner verifies every payment manually before delivery. Once confirmed, clean untagged files and your personalized PDF license are automatically emailed to you and unlocked on your order page.',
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
        'Independent producer crafting original instrumentals engineered for modern artists worldwide.',
      placements: [],
      heroAnnouncement: '',
      adminPassword: 'admin123',
    },
    licenses: [
      {
        key: 'mp3',
        name: 'MP3 Lease',
        nameRu: 'MP3 Лицензия',
        badge: 'Starter',
        badgeRu: 'Базовый',
        price: 29.99,
        popular: false,
        format: 'Untagged MP3',
        formatRu: 'MP3 без тегов',
        streamsCap: '50,000 Audio Streams',
        streamsCapRu: 'До 50 000 аудиопрослушиваний',
        distributionCap: '2,500 Copies',
        distributionCapRu: 'До 2 500 копий',
        musicVideos: '1 Music Video',
        musicVideosRu: '1 музыкальный клип',
        radioRights: 'Non-Profit Live / Radio',
        radioRightsRu: 'Некоммерческие выступления / радио',
        features: [
          'Untagged High-Quality MP3',
          'Up to 50,000 Monetized Streams',
          '1 Commercial Music Video',
          'Once we verify your payment, we’ll automatically email your files and personalized PDF license.',
        ],
        featuresRu: [
          'MP3 высокого качества без тегов',
          'До 50 000 монетизируемых прослушиваний',
          '1 коммерческий музыкальный клип',
          'После проверки оплаты мы автоматически отправим файлы и именную PDF-лицензию на ваш email',
        ],
      },
      {
        key: 'wav',
        name: 'WAV Lease',
        nameRu: 'WAV Лицензия',
        badge: 'Studio Standard',
        badgeRu: 'Студийный стандарт',
        price: 49.99,
        popular: false,
        format: 'Untagged 24-bit WAV + MP3',
        formatRu: '24-бит WAV + MP3 без тегов',
        streamsCap: '250,000 Audio Streams',
        streamsCapRu: 'До 250 000 аудиопрослушиваний',
        distributionCap: '10,000 Copies',
        distributionCapRu: 'До 10 000 копий',
        musicVideos: '2 Music Videos',
        musicVideosRu: '2 музыкальных клипа',
        radioRights: '2 Radio Stations',
        radioRightsRu: 'До 2 радиостанций',
        features: [
          'Untagged 24-Bit WAV + MP3',
          'Up to 250,000 Monetized Streams',
          '2 Commercial Music Videos',
          'For-Profit Live Performances',
        ],
        featuresRu: [
          '24-битный WAV + MP3 без тегов',
          'До 250 000 монетизируемых прослушиваний',
          '2 коммерческих музыкальных клипа',
          'Коммерческие концерты и выступления',
        ],
      },
      {
        key: 'stems',
        name: 'Trackout Stems',
        nameRu: 'Trackout Стем-дорожки',
        badge: 'MOST POPULAR',
        badgeRu: 'САМЫЙ ПОПУЛЯРНЫЙ',
        price: 99.99,
        popular: true,
        format: 'Full Trackouts (WAV Stems) + WAV + MP3',
        formatRu: 'Полные стемы (WAV Trackouts) + WAV + MP3',
        streamsCap: '750,000 Audio Streams',
        streamsCapRu: 'До 750 000 аудиопрослушиваний',
        distributionCap: '25,000 Copies',
        distributionCapRu: 'До 25 000 копий',
        musicVideos: 'Unlimited Music Videos',
        musicVideosRu: 'Безлимитные музыкальные клипы',
        radioRights: 'Unlimited Radio Broadcasting',
        radioRightsRu: 'Безлимитная ротация на радио',
        features: [
          'Separated Individual WAV Stems (Mix-Ready)',
          'Untagged 24-Bit Master WAV + MP3',
          'Up to 750,000 Monetized Streams',
          'Unlimited Music Videos & Radio',
        ],
        featuresRu: [
          'Раздельные WAV-стемы (готовы к сведению)',
          '24-битный мастер WAV + MP3 без тегов',
          'До 750 000 монетизируемых прослушиваний',
          'Безлимитные клипы и ротация на радио',
        ],
      },
      {
        key: 'unlimited',
        name: 'Unlimited License',
        nameRu: 'Безлимитная лицензия',
        badge: 'Pro Rollout',
        badgeRu: 'Про-релиз',
        price: 199.99,
        popular: false,
        format: 'Full Trackouts (WAV Stems) + WAV + MP3',
        formatRu: 'Полные стемы (WAV Trackouts) + WAV + MP3',
        streamsCap: 'Unlimited Audio Streams',
        streamsCapRu: 'Безлимитные аудиопрослушивания',
        distributionCap: 'Unlimited Distribution',
        distributionCapRu: 'Безлимитная дистрибуция',
        musicVideos: 'Unlimited Music Videos',
        musicVideosRu: 'Безлимитные музыкальные клипы',
        radioRights: 'Unlimited Commercial Rights',
        radioRightsRu: 'Безлимитные коммерческие права',
        features: [
          'Full Separated Stems + Master WAV + MP3',
          'Unlimited Monetized Streams & Sales',
          'Unlimited Music Videos & Sync Prep',
          'Non-Exclusive Commercial Clearance',
        ],
        featuresRu: [
          'Полные раздельные стемы + мастер WAV + MP3',
          'Безлимитные монетизируемые стримы и продажи',
          'Безлимитные клипы и подготовка под sync',
          'Неэксклюзивная коммерческая очистка прав',
        ],
      },
      {
        key: 'exclusive',
        name: 'Exclusive Rights',
        nameRu: 'Эксклюзивные права',
        badge: '1 of 1 Ownership',
        badgeRu: 'Полный выкуп 1 из 1',
        price: null,
        popular: false,
        format: 'All Master Files + Stems + Beat Removal',
        formatRu: 'Все мастер-файлы + стемы + снятие с продажи',
        streamsCap: 'Unlimited Ownership',
        streamsCapRu: 'Безлимитное владение',
        distributionCap: 'Unlimited',
        distributionCapRu: 'Безлимитно',
        musicVideos: 'Unlimited',
        musicVideosRu: 'Безлимитно',
        radioRights: 'Full Commercial Rights',
        radioRightsRu: 'Полные коммерческие права',
        features: [
          'Full Ownership & Beat Removed from Store',
          'All Trackout Stems, WAV & Project Reference',
          'Custom Beat Modifications Included',
          'Direct Split & Contract Negotiation',
        ],
        featuresRu: [
          'Полный выкуп прав и снятие бита с продажи',
          'Все стемы, мастер WAV и проектные материалы',
          'Индивидуальные правки бита включены',
          'Прямое согласование договора и сплитов',
        ],
      },
    ],
    beats: [],
    packs: [],
    orders: [],
    users: [],
    promoCodes: [],
    demoLeads: [],
    dailyStats: {},
    searchStats: {},
    zeroResultSearches: {},
    listenStats: { totalSeconds: 0, sessions: 0, completedSessions: 0 },
    metadataHistory: [],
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
      secondaryGenres: Array.isArray(beat.secondaryGenres) ? beat.secondaryGenres : [],
      typeBeat: String(beat.typeBeat || ''),
      energy:
        beat.energy !== undefined && beat.energy !== null && Number.isFinite(Number(beat.energy))
          ? Math.max(1, Math.min(10, Math.round(Number(beat.energy))))
          : null,
      primaryInstrument: String(beat.primaryInstrument || ''),
      secondaryInstruments: Array.isArray(beat.secondaryInstruments) ? beat.secondaryInstruments : [],
      dropTime:
        beat.dropTime !== undefined && beat.dropTime !== null && Number.isFinite(Number(beat.dropTime)) && Number(beat.dropTime) > 0
          ? Number(beat.dropTime)
          : null,
      previewStart:
        beat.previewStart !== undefined && beat.previewStart !== null && Number.isFinite(Number(beat.previewStart)) && Number(beat.previewStart) >= 0
          ? Number(beat.previewStart)
          : null,
      markers: Array.isArray(beat.markers) ? beat.markers : [],
      audioFormat: String(beat.audioFormat || ''),
      audioBitrate: Number.isFinite(Number(beat.audioBitrate)) ? Number(beat.audioBitrate) : null,
      audioSampleRate: Number.isFinite(Number(beat.audioSampleRate)) ? Number(beat.audioSampleRate) : null,
      availableLicenses: Array.isArray(beat.availableLicenses) ? beat.availableLicenses : undefined,
      freeDownloadsCount: Number(beat.freeDownloadsCount) || 0,
      likesCount: Number(beat.likesCount) || 0,
      cartAddsCount: Number(beat.cartAddsCount) || 0,
    };
  });

  const mergedLicenses =
    Array.isArray(parsed?.licenses) && parsed.licenses.length > 0
      ? parsed.licenses.map((lic) => {
          const def = defaults.licenses.find((d) => d.key === lic.key);
          return def ? { ...def, ...lic } : lic;
        })
      : defaults.licenses;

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

  // Replace legacy generic placeholder contacts/copy with owner's real links (without overriding custom edits)
  if (!mergedSettings.telegramHandle || /^@?miraystore$/i.test(String(mergedSettings.telegramHandle).trim())) {
    mergedSettings.telegramHandle = 'TroiNight';
  }
  if (!mergedSettings.instagramHandle || /^@?miraystore$/i.test(String(mergedSettings.instagramHandle).trim())) {
    mergedSettings.instagramHandle = 'prod_miray';
  }
  if (!mergedSettings.contactEmail || /^contact@miraystore\.com$/i.test(String(mergedSettings.contactEmail).trim())) {
    mergedSettings.contactEmail = 'leverage.toy@gmail.com';
  }
  if (/dark trap, rage, and underground instrumentals/i.test(String(mergedSettings.aboutProducer || ''))) {
    mergedSettings.aboutProducer = defaults.settings.aboutProducer;
  }

  const base = {
    settings: mergedSettings,
    licenses: mergedLicenses,
    beats: normalizedBeats,
    packs: Array.isArray(parsed?.packs) ? parsed.packs : [],
    orders: Array.isArray(parsed?.orders) ? parsed.orders : [],
    users: Array.isArray(parsed?.users) ? parsed.users : [],
    promoCodes: Array.isArray(parsed?.promoCodes) ? parsed.promoCodes : [],
    demoLeads: Array.isArray(parsed?.demoLeads) ? parsed.demoLeads : [],
    dailyStats:
      parsed?.dailyStats && typeof parsed.dailyStats === 'object' ? parsed.dailyStats : {},
    searchStats:
      parsed?.searchStats && typeof parsed.searchStats === 'object' ? parsed.searchStats : {},
    zeroResultSearches:
      parsed?.zeroResultSearches && typeof parsed.zeroResultSearches === 'object'
        ? parsed.zeroResultSearches
        : {},
    listenStats: {
      totalSeconds: Number(parsed?.listenStats?.totalSeconds) || 0,
      sessions: Number(parsed?.listenStats?.sessions) || 0,
      completedSessions: Number(parsed?.listenStats?.completedSessions) || 0,
    },
    metadataHistory: Array.isArray(parsed?.metadataHistory)
      ? parsed.metadataHistory.slice(0, 100)
      : [],
    processedPaymentEvents: Array.isArray(parsed?.processedPaymentEvents)
      ? parsed.processedPaymentEvents.slice(-500)
      : [],
    exchangeSettings: parsed?.exchangeSettings,
    orderSequence: parsed?.orderSequence,
    verifiedPayments: parsed?.verifiedPayments,
    payoutBatches: parsed?.payoutBatches,
    exclusiveReserves: parsed?.exclusiveReserves,
    deliveryJobs: parsed?.deliveryJobs,
    telegramState: parsed?.telegramState,
    guestHistoryCodes: parsed?.guestHistoryCodes,
    personalDiscounts: parsed?.personalDiscounts,
    priceOffers: parsed?.priceOffers,
    offerSequence: parsed?.offerSequence,
    schemaVersion: parsed?.schemaVersion,
    authConfig: { ...defaults.authConfig, ...(parsed?.authConfig || {}) },
    authSecret,
  };
  const migrated = applyExchangePaymentsMigration(base);
  if (
    migrated.exchangeSettings &&
    (!migrated.exchangeSettings.supportContact ||
      /^@?miraystore$/i.test(String(migrated.exchangeSettings.supportContact).trim()))
  ) {
    migrated.exchangeSettings.supportContact = '@TroiNight';
  }
  return migrated;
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
    const initial = normalizeStoreShape(createDefaultStore());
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

export function resolveTelegramOrdersConfig(store) {
  const cfg = store?.authConfig || {};
  const botToken = String(
    process.env.TELEGRAM_ORDERS_BOT_TOKEN ||
      process.env.TELEGRAM_BOT_TOKEN ||
      cfg.telegramOrdersBotToken ||
      cfg.telegramBotToken ||
      ''
  ).trim();
  const rawOwnerId = String(
    process.env.TELEGRAM_OWNER_ID || cfg.telegramOwnerId || ''
  ).trim();
  const rawChatId = String(
    process.env.TELEGRAM_OWNER_CHAT_ID ||
      process.env.TELEGRAM_ADMIN_CHAT_ID ||
      cfg.telegramOwnerChatId ||
      cfg.telegramAdminChatId ||
      ''
  ).trim();
  const webhookSecret = String(
    process.env.TELEGRAM_WEBHOOK_SECRET || cfg.telegramWebhookSecret || ''
  ).trim();

  const ownerId = /^\d+$/.test(rawOwnerId) ? Number(rawOwnerId) : null;
  const ownerChatId = /^-?\d+$/.test(rawChatId) ? Number(rawChatId) : null;

  return {
    botToken,
    ownerId,
    ownerChatId,
    webhookSecret,
    enabled: Boolean(botToken && ownerId && ownerChatId),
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

export function sanitizePublicBeat(beat, readiness = null) {
  if (!beat) return null;
  const {
    deliveryLinks: _privateLinks,
    privateMasters: _privateMasters,
    masterVersions: _masterVersions,
    stemsMetadata: _stemsMetadata,
    assetVersion: _assetVersion,
    ...pub
  } = beat;
  // Resolve versioned After Hours presentation cover without mutating or deleting original stored files.
  // Manual uploaded covers always take #1 priority; rolled-back beats preserve their original coverUrl.
  const cover = resolveBeatCoverPresentation(pub);

  const safeAvailability = readiness
    ? {
        availableLicenses: readiness.availableLicenses,
        tierAvailability: readiness.tierAvailability,
        tierFulfillment: readiness.tierFulfillment,
      }
    : {};

  // Public player always prefers an explicitly assigned preview/demo audio when present.
  const previewAudioUrl = pub.demoAudioUrl || pub.audioUrl || '';

  return {
    ...pub,
    ...safeAvailability,
    audioUrl: previewAudioUrl,
    coverUrl: cover.coverUrl,
    coverThumbUrl: cover.coverThumbUrl,
    coverBakedTypography: cover.coverBakedTypography,
    coverCatalogNo: cover.coverCatalogNo,
    coverGrade: cover.coverGrade,
    coverVersion: cover.coverVersion,
    coverSource: cover.coverSource,
    hasFreeDemo: Boolean(pub.freeDownload && pub.demoAudioUrl),
    demoAudioUrl: undefined,
    likesCount: Number(pub.likesCount) || 0,
  };
}
