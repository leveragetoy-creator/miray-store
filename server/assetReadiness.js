import fs from 'node:fs';
import path from 'node:path';
import { expectedFilesForLicenseKey } from './migrations/exchangePaymentsMigration.js';
import {
  DATA_DIR,
  UPLOADS_DIR,
  getPrivateStorageRevision,
  inspectPrivateObject,
  readPrivateObject,
} from './storage.js';
import { MEDIA_BUCKET, getSupabaseCredentials } from './supabase.js';

const ALL_TIER_KEYS = ['mp3', 'wav', 'stems', 'unlimited', 'exclusive'];
const LEASE_TIER_KEYS = ['mp3', 'wav', 'stems', 'unlimited'];
// WAV Lease, Trackout Stems & Unlimited License allow manual producer delivery of unattached WAV / Stems ZIP
// as long as a valid clean MP3 master is ready on the server (Exclusive stays strictly full-kit with MIDI).
export const MANUAL_EXTRA_SUPPORTED_TIERS = new Set(['wav', 'stems', 'unlimited']);
const EXTERNAL_CHECK_CACHE_TTL_MS = 60_000;
const PRIVATE_CHECK_CACHE_TTL_MS = 15_000;
const externalUrlCheckCache = new Map();
const privateObjectCheckCache = new Map();

let externalUrlCheckerOverride = null;

export function setExternalUrlChecker(fn) {
  externalUrlCheckerOverride = typeof fn === 'function' ? fn : null;
  externalUrlCheckCache.clear();
}

export function clearAssetReadinessCache() {
  externalUrlCheckCache.clear();
  privateObjectCheckCache.clear();
}

export function isTemporaryCheckStatus(status) {
  return status === 'temporary_error' || status === 'access_error' || status === 'access_denied';
}

export function normalizeCheckStatus(status) {
  if (status === 'access_error') return 'temporary_error';
  return status || 'missing_object';
}

export function fileKindLabelRu(kind) {
  const map = {
    mp3: 'MP3',
    wav: 'WAV',
    stems: 'Trackout Stems (ZIP)',
    midi: 'Original MIDI',
  };
  return map[kind] || String(kind || '').toUpperCase();
}

export function fileKindLabelEn(kind) {
  const map = {
    mp3: 'MP3',
    wav: 'WAV',
    stems: 'Trackout Stems (ZIP)',
    midi: 'Original MIDI',
  };
  return map[kind] || String(kind || '').toUpperCase();
}

export function statusLabelRu(status) {
  const map = {
    ready: 'Готов',
    missing_link: 'Нет привязки файла',
    missing_object: 'Объект отсутствует в хранилище',
    access_denied: 'Отказ в доступе к хранилищу',
    temporary_error: 'Временная ошибка проверки',
    access_error: 'Временная ошибка проверки',
    missing_version: 'Нет нужной версии файла',
    unsupported_external: 'Неподдерживаемая внешняя ссылка',
  };
  return map[status] || status;
}

export function statusLabelEn(status) {
  const map = {
    ready: 'Ready',
    missing_link: 'No file linked',
    missing_object: 'Missing object in storage',
    access_denied: 'Storage access denied',
    temporary_error: 'Temporary check error',
    access_error: 'Temporary check error',
    missing_version: 'Missing required version',
    unsupported_external: 'Unsupported external URL',
  };
  return map[status] || status;
}

/**
 * Pure-Node PKZIP Central Directory entry name reader (no external dependencies).
 * Safely inspects a ZIP buffer to verify whether MIDI files (.mid / .midi) are present.
 */
export function inspectZipEntryNames(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) return [];
  const maxBack = Math.min(buffer.length, 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= buffer.length - maxBack; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return [];
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > buffer.length) return [];

  const names = [];
  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries && cursor + 46 <= buffer.length; idx++) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) break;
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    if (cursor + 46 + nameLen > buffer.length) break;
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    names.push(name);
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

export function zipEntriesContainMidi(names) {
  return (names || []).some((entry) => {
    const clean = String(entry || '').trim();
    if (!clean || clean.endsWith('/') || clean.startsWith('__MACOSX/')) return false;
    return /\.midi?$/i.test(clean);
  });
}

export async function readLocalOrPrivateFileBuffer(fileVer) {
  if (!fileVer || !fileVer.ref) return null;
  const ref = String(fileVer.ref);
  if (fileVer.isPrivateKey) {
    return readPrivateObject(ref);
  }
  if (ref.startsWith('/uploads/')) {
    const rel = ref.replace('/uploads/', '');
    const full = path.join(UPLOADS_DIR, rel);
    if (full.startsWith(UPLOADS_DIR) && fs.existsSync(full)) {
      return fs.readFileSync(full);
    }
  }
  return null;
}

/**
 * Resolves immutable private/clean deliverable file references for a beat + license tier.
 * Never returns a public tagged demoAudioUrl as a paid master!
 */
export function snapshotItemFileVersions(beat, licenseKey, { strictPrivateMp3 = process.env.MIRAY_STRICT_PRIVATE_MP3 === '1' } = {}) {
  const baseExpected = expectedFilesForLicenseKey(licenseKey);
  const expectedFiles = [...baseExpected];
  const versions = {};
  if (!beat) return { expectedFiles, fileVersions: versions, missingFiles: expectedFiles, mp3Source: 'missing' };

  const dl = beat.deliveryLinks || {};
  const pm = beat.privateMasters || {};
  const mv = beat.masterVersions || {};
  const assetVer = beat.assetVersion || 'v1';

  // Clean MP3 resolution:
  // 1) privateMasters.mp3 (preferred private storage master)
  // 2) explicit deliveryLinks.mp3Url (only if distinct from tagged demoAudioUrl & not a tagged audioUrl)
  // 3) legacy beat.audioUrl fallback ONLY when not strictPrivateMp3, not marked audioIsTaggedPreview, and distinct from demoAudioUrl
  const deliveryMp3Distinct =
    dl.mp3Url &&
    dl.mp3Url !== beat.demoAudioUrl &&
    !(beat.audioIsTaggedPreview && dl.mp3Url === beat.audioUrl)
      ? dl.mp3Url
      : '';
  const legacyAudioAllowed =
    !strictPrivateMp3 &&
    beat.audioUrl &&
    beat.audioUrl !== beat.demoAudioUrl &&
    !beat.audioIsTaggedPreview;

  let cleanMp3 = '';
  let mp3Source = 'missing';
  if (pm.mp3) {
    cleanMp3 = pm.mp3;
    mp3Source = 'private_master';
  } else if (deliveryMp3Distinct) {
    cleanMp3 = deliveryMp3Distinct;
    mp3Source = 'delivery_link';
  } else if (legacyAudioAllowed) {
    cleanMp3 = beat.audioUrl;
    mp3Source = 'legacy_public_audio';
  }
  const cleanWav = pm.wav || dl.wavUrl || '';
  const cleanStems = pm.stems || dl.stemsUrl || '';
  const cleanMidi = pm.midi || dl.midiUrl || '';

  if (expectedFiles.includes('mp3') && cleanMp3) {
    versions.mp3 = {
      beatId: beat.id,
      ref: cleanMp3,
      source: mp3Source,
      version: `${beat.id}-mp3-${mv.mp3 || assetVer}`,
      expectedAssetVersion: assetVer,
      attachedVersion: mv.mp3 || null,
      isPrivateKey: Boolean(pm.mp3),
    };
  }
  if (expectedFiles.includes('wav') && cleanWav) {
    versions.wav = {
      beatId: beat.id,
      ref: cleanWav,
      version: `${beat.id}-wav-${mv.wav || assetVer}`,
      expectedAssetVersion: assetVer,
      attachedVersion: mv.wav || null,
      isPrivateKey: Boolean(pm.wav),
    };
  }
  if (expectedFiles.includes('stems') && cleanStems) {
    versions.stems = {
      beatId: beat.id,
      ref: cleanStems,
      version: `${beat.id}-stems-${mv.stems || assetVer}`,
      expectedAssetVersion: assetVer,
      attachedVersion: mv.stems || null,
      isPrivateKey: Boolean(pm.stems),
    };
  }
  if (licenseKey === 'exclusive' && cleanMidi) {
    if (!expectedFiles.includes('midi')) expectedFiles.push('midi');
    versions.midi = {
      beatId: beat.id,
      ref: cleanMidi,
      version: `${beat.id}-midi-${mv.midi || assetVer}`,
      expectedAssetVersion: assetVer,
      attachedVersion: mv.midi || null,
      isPrivateKey: Boolean(pm.midi),
    };
  }

  const missingFiles = expectedFiles.filter((f) => !versions[f]?.ref);
  return { expectedFiles, fileVersions: versions, missingFiles, mp3Source };
}

function isPrivateOrLocalHostname(hostname) {
  const h = String(hostname || '').trim().toLowerCase();
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^127\.|^10\.|^192\.168\.|^169\.254\.|^0\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === '::1' || h.startsWith('[')) return true;
  return false;
}

/**
 * Checks whether an external HTTPS URL belongs to a supported storage host
 * (configured Supabase media bucket or explicit ALLOWED_EXTERNAL_ASSET_HOSTS).
 * Never blindly accepts arbitrary user-supplied URLs or SSRF targets!
 */
export function isSupportedExternalAssetUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, reason: 'Некорректный URL файла' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Внешние файлы допускаются только по HTTPS' };
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return { ok: false, reason: 'Локальные и внутренние адреса запрещены' };
  }

  const allowedHosts = new Set();
  const { url: sbUrl } = getSupabaseCredentials(DATA_DIR);
  if (sbUrl) {
    try {
      const sbHost = new URL(sbUrl).hostname.toLowerCase();
      if (sbHost) allowedHosts.add(sbHost);
    } catch {
      // ignore
    }
  }
  const extraHosts = String(process.env.ALLOWED_EXTERNAL_ASSET_HOSTS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const h of extraHosts) allowedHosts.add(h);

  const host = parsed.hostname.toLowerCase();
  if (!allowedHosts.has(host)) {
    return {
      ok: false,
      reason: 'Внешний источник не входит в список поддерживаемых хранилищ (импортируйте файл в приватное хранилище)',
    };
  }
  if (sbUrl && host === new URL(sbUrl).hostname.toLowerCase()) {
    const expectedPrefix = `/storage/v1/object/public/${MEDIA_BUCKET}/`;
    if (!parsed.pathname.includes(expectedPrefix)) {
      return { ok: false, reason: 'Неподдерживаемый путь в Supabase Storage' };
    }
  }
  return { ok: true, normalizedUrl: parsed.toString() };
}

async function checkSupportedExternalUrl(url, { fresh = false } = {}) {
  const now = Date.now();
  if (!fresh) {
    const cached = externalUrlCheckCache.get(url);
    if (cached && now - cached.at < EXTERNAL_CHECK_CACHE_TTL_MS) {
      return cached.result;
    }
  }

  let result;
  if (externalUrlCheckerOverride) {
    result = await externalUrlCheckerOverride(url, { fresh });
  } else {
    try {
      let res = await fetch(url, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      if (res.status === 405 || res.status === 501) {
        res = await fetch(url, {
          method: 'GET',
          headers: { Range: 'bytes=0-0' },
          redirect: 'manual',
          signal: AbortSignal.timeout(5000),
        });
      }
      if (res.status === 200 || res.status === 206) {
        const lenHeader = res.headers.get('content-length');
        const len = lenHeader !== null ? Number(lenHeader) : null;
        if (len !== null && Number.isFinite(len) && len <= 0) {
          result = { ok: false, status: 'missing_object', reason: 'Внешний файл пустой (0 байт)' };
        } else {
          result = { ok: true, status: 'ready', reason: '' };
        }
      } else if (res.status === 404 || res.status === 410) {
        result = { ok: false, status: 'missing_object', reason: `Внешний файл не найден (HTTP ${res.status})` };
      } else if (res.status === 401 || res.status === 403) {
        result = { ok: false, status: 'access_denied', reason: `Отказ в доступе к внешнему хранилищу (HTTP ${res.status})` };
      } else {
        result = { ok: false, status: 'temporary_error', reason: `Внешнее хранилище временно недоступно (HTTP ${res.status})` };
      }
    } catch (err) {
      result = {
        ok: false,
        status: 'temporary_error',
        reason: err instanceof Error ? `Ошибка проверки внешнего файла: ${err.message}` : 'Внешнее хранилище недоступно',
      };
    }
  }

  if (!isTemporaryCheckStatus(result.status)) {
    externalUrlCheckCache.set(url, { at: now, result });
  }
  return result;
}

/**
 * Inspects a single deliverable file version (private object, local upload, or supported external URL).
 * Never trusts a non-empty URL string without verifying actual object presence/accessibility.
 */
export async function inspectFileVersion(fileVer, { beatId = null, fresh = false } = {}) {
  if (!fileVer || !fileVer.ref) {
    return { ok: false, status: 'missing_link', reason: 'Файл не привязан к биту' };
  }
  if (fileVer.beatId && beatId && String(fileVer.beatId) !== String(beatId)) {
    return { ok: false, status: 'access_denied', reason: 'Нарушена принадлежность файла к биту' };
  }
  if (
    fileVer.attachedVersion &&
    fileVer.expectedAssetVersion &&
    String(fileVer.attachedVersion) !== String(fileVer.expectedAssetVersion)
  ) {
    return {
      ok: false,
      status: 'missing_version',
      reason: `Привязана версия ${fileVer.attachedVersion}, требуется ${fileVer.expectedAssetVersion}`,
    };
  }
  const ref = String(fileVer.ref).trim();
  if (!ref) {
    return { ok: false, status: 'missing_link', reason: 'Пустая ссылка на файл' };
  }

  if (fileVer.isPrivateKey) {
    const rev = getPrivateStorageRevision();
    const cacheKey = `${rev}:${ref}`;
    const now = Date.now();
    if (!fresh) {
      const cached = privateObjectCheckCache.get(cacheKey);
      if (cached && now - cached.at < PRIVATE_CHECK_CACHE_TTL_MS) {
        return cached.result;
      }
    }
    const check = await inspectPrivateObject(ref);
    const normalizedStatus = normalizeCheckStatus(check?.status || (check?.ok ? 'ready' : 'missing_object'));
    const out = {
      ok: Boolean(check?.ok),
      status: normalizedStatus,
      reason: check?.error || '',
    };
    if (!isTemporaryCheckStatus(out.status)) {
      privateObjectCheckCache.set(cacheKey, { at: now, result: out });
    }
    return out;
  }

  if (ref.startsWith('/uploads/')) {
    const rel = ref.replace('/uploads/', '');
    if (!rel || rel.includes('..')) {
      return { ok: false, status: 'access_denied', reason: 'Некорректный локальный путь файла' };
    }
    const full = path.resolve(UPLOADS_DIR, rel);
    if (!full.startsWith(path.resolve(UPLOADS_DIR))) {
      return { ok: false, status: 'access_denied', reason: 'Доступ вне каталога загрузок запрещён' };
    }
    try {
      const st = fs.statSync(full);
      if (st.isFile() && st.size > 0) {
        return { ok: true, status: 'ready', reason: '' };
      }
      return { ok: false, status: 'missing_object', reason: 'Локальный файл пустой' };
    } catch (err) {
      if (err && err.code && err.code !== 'ENOENT') {
        const denied = err.code === 'EACCES' || err.code === 'EPERM';
        return {
          ok: false,
          status: denied ? 'access_denied' : 'temporary_error',
          reason: `Ошибка чтения диска (${err.code})`,
        };
      }
      return { ok: false, status: 'missing_object', reason: 'Файл отсутствует на диске' };
    }
  }

  if (/^https?:\/\//i.test(ref)) {
    const supported = isSupportedExternalAssetUrl(ref);
    if (!supported.ok) {
      return { ok: false, status: 'unsupported_external', reason: supported.reason };
    }
    return checkSupportedExternalUrl(supported.normalizedUrl, { fresh });
  }

  return { ok: false, status: 'missing_link', reason: 'Неподдерживаемый формат ссылки на файл' };
}

/**
 * Inspects whether a beat satisfies ALL deliverables promised in the Exclusive Rights contract
 * (24-bit WAV, Trackout Stems ZIP, MP3, and Original MIDI Files).
 */
export async function inspectExclusiveKitReadiness(beat, { fresh = false } = {}) {
  if (!beat) {
    return {
      beatId: null,
      beatTitle: '',
      ready: false,
      temporaryError: false,
      hasMidi: false,
      midiSource: null,
      missingFiles: ['mp3', 'wav', 'stems', 'midi'],
      issues: [],
      ownerWarning: 'Бит не найден.',
    };
  }

  const snap = snapshotItemFileVersions(beat, 'exclusive');
  const missingFiles = [];
  const issues = [];
  let temporaryError = false;

  for (const kind of ['mp3', 'wav', 'stems']) {
    const ver = snap.fileVersions[kind];
    const check = await inspectFileVersion(ver, { beatId: beat.id, fresh });
    if (!check.ok) {
      missingFiles.push(kind);
      issues.push({ fileKind: kind, status: check.status, reason: check.reason });
      if (isTemporaryCheckStatus(check.status)) temporaryError = true;
    }
  }

  let hasMidi = false;
  let midiSource = null;

  if (snap.fileVersions.midi) {
    const midiCheck = await inspectFileVersion(snap.fileVersions.midi, { beatId: beat.id, fresh });
    if (midiCheck.ok) {
      hasMidi = true;
      midiSource = 'separate';
    } else if (isTemporaryCheckStatus(midiCheck.status)) {
      temporaryError = true;
      issues.push({ fileKind: 'midi', status: midiCheck.status, reason: midiCheck.reason });
    } else if (midiCheck.status === 'missing_object' || midiCheck.status === 'missing_version') {
      issues.push({ fileKind: 'midi', status: midiCheck.status, reason: midiCheck.reason });
    }
  }

  if (!hasMidi && snap.fileVersions.stems && !missingFiles.includes('stems')) {
    const zipBuf = await readLocalOrPrivateFileBuffer(snap.fileVersions.stems);
    if (zipBuf) {
      const entries = inspectZipEntryNames(zipBuf);
      if (zipEntriesContainMidi(entries)) {
        hasMidi = true;
        midiSource = 'stems_zip';
      }
    }
  }

  if (!hasMidi && beat.stemsMetadata?.hasMidi === true && snap.fileVersions.stems && !missingFiles.includes('stems')) {
    hasMidi = true;
    midiSource = 'verified_metadata';
  }

  if (!hasMidi) {
    missingFiles.push('midi');
    if (!issues.some((x) => x.fileKind === 'midi')) {
      issues.push({ fileKind: 'midi', status: 'missing_link', reason: 'MIDI-файл отсутствует (отдельно или в ZIP Stems)' });
    }
  }

  const ready = missingFiles.length === 0;
  const ownerWarning = ready
    ? null
    : `Эксклюзивный договор обещает Original MIDI Files + MP3/WAV/Stems, но у «${beat.title}» не хватает: ${missingFiles.join(', ')}. Загрузите отдельный MIDI-файл или добавьте .mid в архив Stems.`;

  return {
    beatId: beat.id,
    beatTitle: beat.title,
    ready,
    temporaryError,
    hasMidi,
    midiSource,
    missingFiles,
    issues,
    ownerWarning,
  };
}

/**
 * Single authoritative server-side readiness check for a (beat, licenseKey) pair.
 */
export async function inspectBeatTierReadiness(beat, licenseKey, { fresh = false } = {}) {
  const cleanKey = String(licenseKey || 'mp3').toLowerCase();
  if (!beat) {
    const expected = expectedFilesForLicenseKey(cleanKey);
    return {
      beatId: null,
      beatTitle: '',
      licenseKey: cleanKey,
      ready: false,
      temporaryError: false,
      expectedFiles: expected,
      readyFiles: [],
      missingFiles: expected,
      issues: expected.map((k) => ({ fileKind: k, status: 'missing_link', reason: 'Бит не найден' })),
      fileVersions: {},
    };
  }

  // Respect explicit admin tier restriction if configured on the beat
  if (Array.isArray(beat.availableLicenses) && beat.availableLicenses.length > 0 && !beat.availableLicenses.includes(cleanKey)) {
    const expected = expectedFilesForLicenseKey(cleanKey);
    return {
      beatId: beat.id,
      beatTitle: beat.title,
      licenseKey: cleanKey,
      ready: false,
      temporaryError: false,
      disabledByOwner: true,
      expectedFiles: expected,
      readyFiles: [],
      missingFiles: expected,
      issues: [{ fileKind: cleanKey, status: 'missing_link', reason: 'Тариф отключён для этого бита' }],
      fileVersions: {},
    };
  }

  if (
    LEASE_TIER_KEYS.includes(cleanKey) &&
    beat.prices &&
    Object.prototype.hasOwnProperty.call(beat.prices, cleanKey) &&
    (beat.prices[cleanKey] === null || beat.prices[cleanKey] === '' || Number(beat.prices[cleanKey]) <= 0)
  ) {
    const expected = expectedFilesForLicenseKey(cleanKey);
    return {
      beatId: beat.id,
      beatTitle: beat.title,
      licenseKey: cleanKey,
      ready: false,
      temporaryError: false,
      disabledByPrice: true,
      expectedFiles: expected,
      autoFiles: [],
      manualFiles: [],
      fulfillmentMode: 'auto',
      readyFiles: [],
      missingFiles: expected,
      issues: [{ fileKind: cleanKey, status: 'missing_link', reason: 'Тариф отключён ценой для этого бита' }],
      fileVersions: {},
    };
  }

  if (cleanKey === 'exclusive') {
    const kit = await inspectExclusiveKitReadiness(beat, { fresh });
    const snap = snapshotItemFileVersions(beat, 'exclusive');
    return {
      beatId: beat.id,
      beatTitle: beat.title,
      licenseKey: 'exclusive',
      ready: kit.ready,
      temporaryError: kit.temporaryError,
      expectedFiles: snap.expectedFiles,
      autoFiles: kit.ready ? snap.expectedFiles : [],
      manualFiles: [],
      fulfillmentMode: 'auto',
      readyFiles: snap.expectedFiles.filter((f) => !kit.missingFiles.includes(f)),
      missingFiles: kit.missingFiles,
      issues: kit.issues,
      ownerWarning: kit.ownerWarning,
      fileVersions: snap.fileVersions,
    };
  }

  const snap = snapshotItemFileVersions(beat, cleanKey);
  const readyFiles = [];
  const manualFiles = [];
  const missingFiles = [];
  const issues = [];
  let temporaryError = false;
  const allowManualExtra = MANUAL_EXTRA_SUPPORTED_TIERS.has(cleanKey);

  for (const kind of snap.expectedFiles) {
    const ver = snap.fileVersions[kind];
    const check = await inspectFileVersion(ver, { beatId: beat.id, fresh });
    if (check.ok) {
      readyFiles.push(kind);
    } else if (allowManualExtra && kind !== 'mp3' && check.status === 'missing_link') {
      // Unlinked WAV / Stems ZIP on WAV Lease or Trackout Stems is fulfilled manually by the producer
      manualFiles.push(kind);
    } else {
      missingFiles.push(kind);
      issues.push({ fileKind: kind, status: check.status, reason: check.reason });
      if (isTemporaryCheckStatus(check.status)) temporaryError = true;
    }
  }

  return {
    beatId: beat.id,
    beatTitle: beat.title,
    licenseKey: cleanKey,
    ready: missingFiles.length === 0,
    temporaryError,
    expectedFiles: snap.expectedFiles,
    autoFiles: readyFiles,
    manualFiles,
    fulfillmentMode: manualFiles.length > 0 ? 'manual_extra' : 'auto',
    readyFiles,
    missingFiles,
    issues,
    fileVersions: snap.fileVersions,
  };
}

/**
 * Evaluates all tiers for a beat in one pass (reusing individual file checks).
 */
export async function inspectBeatCatalogReadiness(beat, { fresh = false } = {}) {
  const snapAll = snapshotItemFileVersions(beat, 'exclusive');
  const fileChecks = {};
  for (const kind of ['mp3', 'wav', 'stems', 'midi']) {
    fileChecks[kind] = await inspectFileVersion(snapAll.fileVersions[kind], { beatId: beat.id, fresh });
  }

  let hasMidi = fileChecks.midi.ok;
  if (!hasMidi && fileChecks.stems.ok && snapAll.fileVersions.stems) {
    const zipBuf = await readLocalOrPrivateFileBuffer(snapAll.fileVersions.stems);
    if (zipBuf && zipEntriesContainMidi(inspectZipEntryNames(zipBuf))) {
      hasMidi = true;
    } else if (beat.stemsMetadata?.hasMidi === true) {
      hasMidi = true;
    }
  }

  const explicitAllowed =
    Array.isArray(beat.availableLicenses) && beat.availableLicenses.length > 0
      ? new Set(beat.availableLicenses)
      : null;

  const tiers = {};
  const availableLicenses = [];
  const tierAvailability = {};
  const tierFulfillment = {};

  for (const key of ALL_TIER_KEYS) {
    const required = key === 'exclusive' ? ['mp3', 'wav', 'stems', 'midi'] : expectedFilesForLicenseKey(key);
    const autoFiles = [];
    const manualFiles = [];
    const missing = [];
    const issues = [];
    let temporaryError = false;
    const allowManualExtra = MANUAL_EXTRA_SUPPORTED_TIERS.has(key);

    if (explicitAllowed && !explicitAllowed.has(key)) {
      tiers[key] = {
        ready: false,
        temporaryError: false,
        disabledByOwner: true,
        autoFiles: [],
        manualFiles: [],
        fulfillmentMode: 'auto',
        missingFiles: required,
        issues: [],
      };
      tierAvailability[key] = 'unavailable';
      tierFulfillment[key] = 'auto';
      continue;
    }

    if (
      LEASE_TIER_KEYS.includes(key) &&
      beat.prices &&
      Object.prototype.hasOwnProperty.call(beat.prices, key) &&
      (beat.prices[key] === null || beat.prices[key] === '' || Number(beat.prices[key]) <= 0)
    ) {
      tiers[key] = {
        ready: false,
        temporaryError: false,
        disabledByPrice: true,
        autoFiles: [],
        manualFiles: [],
        fulfillmentMode: 'auto',
        missingFiles: [],
        issues: [],
      };
      tierAvailability[key] = 'unavailable';
      tierFulfillment[key] = 'auto';
      continue;
    }

    for (const kind of required) {
      if (kind === 'midi') {
        if (!hasMidi) {
          missing.push('midi');
          const st = isTemporaryCheckStatus(fileChecks.midi.status)
            ? fileChecks.midi.status
            : fileChecks.midi.status === 'missing_object' || fileChecks.midi.status === 'missing_version'
            ? fileChecks.midi.status
            : 'missing_link';
          if (isTemporaryCheckStatus(st)) temporaryError = true;
          issues.push({ fileKind: 'midi', status: st, reason: fileChecks.midi.reason || 'MIDI отсутствует' });
        } else {
          autoFiles.push('midi');
        }
        continue;
      }
      const fc = fileChecks[kind];
      if (fc.ok) {
        autoFiles.push(kind);
      } else if (allowManualExtra && kind !== 'mp3' && fc.status === 'missing_link') {
        manualFiles.push(kind);
      } else {
        missing.push(kind);
        issues.push({ fileKind: kind, status: fc.status, reason: fc.reason });
        if (isTemporaryCheckStatus(fc.status)) temporaryError = true;
      }
    }

    const ready = missing.length === 0;
    const fulfillmentMode = manualFiles.length > 0 ? 'manual_extra' : 'auto';
    tiers[key] = { ready, temporaryError, autoFiles, manualFiles, fulfillmentMode, missingFiles: missing, issues };
    tierFulfillment[key] = fulfillmentMode;
    if (ready) {
      availableLicenses.push(key);
      tierAvailability[key] = 'ready';
    } else {
      tierAvailability[key] = temporaryError ? 'temp_unavailable' : 'unavailable';
    }
  }

  const hasMissingFiles = ['mp3', 'wav', 'stems'].some((k) => !fileChecks[k].ok);
  const unsellableCore = !fileChecks.mp3.ok || beat.status !== 'active';
  const problemReasons = Array.from(
    new Set(
      ['mp3', 'wav', 'stems', 'midi']
        .map((k) => (k === 'midi' && hasMidi ? 'ready' : fileChecks[k].status))
        .filter((st) => st && st !== 'ready')
    )
  );

  return {
    beatId: beat.id,
    beatTitle: beat.title,
    slug: beat.slug,
    status: beat.status,
    assetVersion: beat.assetVersion || 'v1',
    files: {
      mp3: fileChecks.mp3,
      wav: fileChecks.wav,
      stems: fileChecks.stems,
      midi: hasMidi ? { ok: true, status: 'ready', reason: '' } : fileChecks.midi,
    },
    tiers,
    availableLicenses,
    tierAvailability,
    tierFulfillment,
    hasMissingFiles,
    unsellableCore,
    problemReasons,
  };
}

/**
 * Computes catalog-wide license availability counts across ALL published (active) beats,
 * completely independent of client pagination. Never exposes internal paths or keys.
 */
export function buildCatalogTierSummary(beats, readinessList) {
  const tiers = {};
  for (const key of ALL_TIER_KEYS) {
    tiers[key] = {
      eligibleCount: 0,
      manualExtraCount: 0,
      unavailableCount: 0,
      temporaryErrorCount: 0,
      status: 'empty', // 'ready' | 'empty' | 'error'
    };
  }

  let totalPublished = 0;
  let hasTemporaryError = false;

  for (let i = 0; i < (beats || []).length; i++) {
    const beat = beats[i];
    const rep = readinessList?.[i];
    if (!beat || beat.status !== 'active') continue;
    totalPublished += 1;
    for (const key of ALL_TIER_KEYS) {
      const state = rep?.tierAvailability?.[key] || 'unavailable';
      const fulfill = rep?.tierFulfillment?.[key] || 'auto';
      if (state === 'ready') {
        tiers[key].eligibleCount += 1;
        if (fulfill === 'manual_extra') tiers[key].manualExtraCount += 1;
      } else if (state === 'temp_unavailable') {
        tiers[key].temporaryErrorCount += 1;
        hasTemporaryError = true;
      } else {
        tiers[key].unavailableCount += 1;
      }
    }
  }

  for (const key of ALL_TIER_KEYS) {
    if (tiers[key].eligibleCount > 0) {
      tiers[key].status = 'ready';
    } else if (tiers[key].temporaryErrorCount > 0) {
      tiers[key].status = 'error';
    } else {
      tiers[key].status = 'empty';
    }
  }

  return {
    totalPublished,
    checkedAt: new Date().toISOString(),
    hasTemporaryError,
    tiers,
  };
}

/**
 * Builds rich Admin diagnostic summary by tier AND by failure reason (without leaking keys/paths).
 */
export function buildAdminCatalogReadinessReport(
  beats,
  readinessList,
  { filter = 'all', tier = 'all', storageMode = 'local' } = {}
) {
  const tierSummary = {};
  for (const k of ALL_TIER_KEYS) {
    tierSummary[k] = { readyCount: 0, manualExtraCount: 0, unavailableCount: 0, tempErrorCount: 0 };
  }
  const reasonSummary = {
    missing_link: 0,
    missing_object: 0,
    access_denied: 0,
    temporary_error: 0,
    missing_version: 0,
    unsupported_external: 0,
  };

  let publishedBeats = 0;
  let missingFilesCount = 0;
  let unsellableCount = 0;

  for (let i = 0; i < (readinessList || []).length; i++) {
    const rep = readinessList[i];
    const beat = beats[i];
    if (!rep || !beat) continue;
    if (rep.hasMissingFiles) missingFilesCount += 1;
    if (rep.unsellableCore) unsellableCount += 1;
    const isPublished = beat.status === 'active';
    if (isPublished) {
      publishedBeats += 1;
      for (const k of ALL_TIER_KEYS) {
        const st = rep.tierAvailability?.[k] || 'unavailable';
        if (st === 'ready') {
          tierSummary[k].readyCount += 1;
          if (rep.tierFulfillment?.[k] === 'manual_extra') {
            tierSummary[k].manualExtraCount += 1;
          }
        } else if (st === 'temp_unavailable') tierSummary[k].tempErrorCount += 1;
        else tierSummary[k].unavailableCount += 1;
      }
    }
    for (const reason of rep.problemReasons || []) {
      if (Object.prototype.hasOwnProperty.call(reasonSummary, reason)) {
        reasonSummary[reason] += 1;
      }
    }
  }

  const filtered = (readinessList || []).filter((rep) => {
    if (!rep) return false;
    if (tier !== 'all' && ALL_TIER_KEYS.includes(tier)) {
      const st = rep.tierAvailability?.[tier];
      if (st === 'ready') return false;
    }
    if (filter === 'all') return true;
    if (filter === 'unsellable') return Boolean(rep.unsellableCore);
    if (filter === 'missing') return rep.hasMissingFiles;
    if (filter === 'ready') return !rep.hasMissingFiles;
    return Array.isArray(rep.problemReasons) && rep.problemReasons.includes(filter);
  });

  return {
    totalBeats: (beats || []).length,
    publishedBeats,
    readyFullCount: (readinessList || []).length - missingFilesCount,
    missingFilesCount,
    unsellableCount,
    storageMode,
    checkedAt: new Date().toISOString(),
    tierSummary,
    reasonSummary,
    items: filtered,
  };
}

/**
 * Inspects EVERY item in a cart/order in one pass (never stops at first failure).
 * Returns ALL unavailable items with exact missing formats and temporary error distinction.
 */
export async function inspectOrderItemsReadiness(items, store, { fresh = true } = {}) {
  const unavailableItems = [];
  let hasTemporaryError = false;
  const perItem = [];

  for (const item of items || []) {
    const beat = (store.beats || []).find((b) => b.id === item.beatId);
    const lic = (store.licenses || []).find((l) => l.key === item.licenseKey);
    const licName = item.licenseName || lic?.name || String(item.licenseKey || 'mp3').toUpperCase();
    const check = await inspectBeatTierReadiness(beat, item.licenseKey, { fresh });
    perItem.push({ item, check });
    if (!check.ready) {
      if (check.temporaryError) hasTemporaryError = true;
      unavailableItems.push({
        beatId: item.beatId,
        beatTitle: item.beatTitle || beat?.title || item.beatId,
        licenseKey: item.licenseKey,
        licenseName: licName,
        missingFiles: check.missingFiles,
        temporaryError: check.temporaryError,
        issues: check.issues,
      });
    }
  }

  if (unavailableItems.length === 0) {
    return { ok: true, hasTemporaryError: false, unavailableItems: [], summaryRu: '', summaryEn: '', perItem };
  }

  const partsRu = unavailableItems.map((u) => {
    if (u.temporaryError) {
      return `${u.beatTitle} (${u.licenseName}: временная ошибка проверки хранилища — ${u.missingFiles.map(fileKindLabelRu).join(', ')})`;
    }
    return `${u.beatTitle} (${u.licenseName}: нет ${u.missingFiles.map(fileKindLabelRu).join(', ')})`;
  });
  const partsEn = unavailableItems.map((u) => {
    if (u.temporaryError) {
      return `${u.beatTitle} (${u.licenseName}: temporary storage check error — ${u.missingFiles.map(fileKindLabelEn).join(', ')})`;
    }
    return `${u.beatTitle} (${u.licenseName}: missing ${u.missingFiles.map(fileKindLabelEn).join(', ')})`;
  });

  const summaryRu = hasTemporaryError
    ? `Не удалось проверить файлы в хранилище — заказ не создан: ${partsRu.join('; ')}. Попробуйте чуть позже или измените тариф.`
    : `Нельзя оформить заказ — для выбранных тарифов не готовы файлы: ${partsRu.join('; ')}. Измените тариф или удалите недоступные позиции из корзины.`;
  const summaryEn = hasTemporaryError
    ? `Could not verify master files in storage — order was not created: ${partsEn.join('; ')}. Please try again shortly or change tier.`
    : `Cannot place order — master files are not ready for selected tiers: ${partsEn.join('; ')}. Change license tier or remove unavailable items from cart.`;

  return {
    ok: false,
    hasTemporaryError,
    unavailableItems,
    summaryRu,
    summaryEn,
    perItem,
  };
}

export async function inspectBeatsReadinessBatched(beats, { fresh = false, concurrency = 16 } = {}) {
  const list = Array.isArray(beats) ? beats : [];
  const results = new Array(list.length);
  let cursor = 0;

  async function worker() {
    while (cursor < list.length) {
      const idx = cursor++;
      results[idx] = await inspectBeatCatalogReadiness(list[idx], { fresh });
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, list.length)) }, () => worker());
  await Promise.all(workers);
  return results;
}
