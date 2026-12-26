import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import cors from 'cors';
import express from 'express';
import multer from 'multer';
import nodemailer from 'nodemailer';
import {
  buildCorsOptions,
  clampText,
  createEngagementGuard,
  createRateLimiter,
  escapeHtml,
  getClientIp,
  safeEqualStrings,
  securityHeadersMiddleware,
} from './security.js';
import {
  AUDIO_DIR,
  COVERS_DIR,
  DATA_DIR,
  ROOT_DIR,
  UPLOADS_DIR,
  ensureDirectories,
  initStorage,
  isSupabaseEnabled,
  mutateStore,
  readPrivateObject,
  readStore,
  resolveAuthConfig,
  savePrivateObject,
  deletePrivateObject,
  sanitizeAdminAuthConfig,
  sanitizeGuestSettings,
  sanitizePublicAuthProviders,
  sanitizePublicBeat,
  sanitizePublicSettings,
  sanitizeUser,
} from './storage.js';
import { sanitizePublicExchangeMethods } from './exchange.js';
import {
  buildCatalogTierSummary,
  clearAssetReadinessCache,
  inspectBeatCatalogReadiness,
  inspectBeatTierReadiness,
  inspectBeatsReadinessBatched,
  inspectZipEntryNames,
  zipEntriesContainMidi,
} from './assetReadiness.js';
import { createExchangeRouter } from './exchangeRoutes.js';
import { setGrowthAdapters } from './growthEngine.js';
import {
  cleanupExpiredExclusiveReserves,
  resumePendingDeliveryJobs,
  setOrderEngineAdapters,
} from './orderEngine.js';
import { flushTelegramOutbox, notifyOwnerTelegram } from './telegramBot.js';
import {
  CURRENT_LICENSE_REVISION,
  buildContractData,
  generateLicensePdfBuffer,
} from './contracts.js';
import { buildBespokeCoverSvg, slugifyBeatTitle } from './covers.js';
import { buildNewBeatAutoCoverFields, resolveBeatCoverPresentation } from './afterHoursCovers.js';
import { getFallbackOgBuffer, renderBeatOgJpeg } from './beatOgImage.js';
import {
  createProviderCheckoutSession,
  getConfiguredPaymentProviders,
  signSandboxWebhook,
  verifySandboxWebhook,
  verifyStripeWebhookSignature,
} from './payments.js';
import {
  buildAnalyticsCsv,
  buildDailySeries,
  calculateServerOrderPricing,
  createSignedDemoDownloadUrl,
  createSignedOrderDownloadUrl,
  evaluatePromoCodeV2,
  extractBeatTypeBeatArtists,
  filterBeatsServer,
  findSimilarBeats,
  injectSeoIntoHtml,
  recordDailyMetric,
  resolveSiteUrl,
  signGuestOrderAccessToken,
  suggestDropTimeFromWaveform,
  verifyGuestOrderAccessToken,
  verifySignedToken,
} from './commerce.js';
import {
  deleteMediaFromSupabase,
  uploadBufferToSupabase,
  uploadFileToSupabase,
} from './supabase.js';

ensureDirectories();

const scryptAsync = promisify(crypto.scrypt);

const app = express();
const PORT = Number(process.env.PORT) || 3040;
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Active admin tokens in memory (token -> expiresAt timestamp, 12h sliding TTL)
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_ADMIN_SESSIONS = 100;
const activeTokens = new Map();

function getConfiguredOwnerUserId() {
  return String(process.env.MIRAY_OWNER_USER_ID || '').trim();
}

function isVerifiedOwnerUser(user) {
  const ownerId = getConfiguredOwnerUserId();
  if (!ownerId || !user || !user.id) return false;
  return safeEqualStrings(String(user.id), ownerId);
}

function sanitizeUserWithAccess(user) {
  const base = sanitizeUser(user);
  if (!base) return null;
  return {
    ...base,
    isOwner: isVerifiedOwnerUser(user),
  };
}

function isValidAdminToken(token) {
  if (!token) return false;
  const expiresAt = activeTokens.get(token);
  if (expiresAt) {
    if (Date.now() > expiresAt) {
      activeTokens.delete(token);
      return false;
    }
    // Slide session TTL on active use
    activeTokens.set(token, Date.now() + ADMIN_SESSION_TTL_MS);
    return true;
  }
  // Also allow a verified server user session ONLY if user.id strictly matches MIRAY_OWNER_USER_ID
  // and the session has not been revoked on logout. Checked LIVE on every request for instant revocation!
  const store = readStore();
  const decoded = verifyUserTokenPayload(token, store.authSecret);
  if (!decoded?.uid) return false;
  const user = (store.users || []).find((u) => u.id === decoded.uid);
  if (!user) return false;
  if (user.tokenRevokedBefore && Number(decoded.iat || 0) < Number(user.tokenRevokedBefore)) {
    return false;
  }
  return isVerifiedOwnerUser(user);
}

function hasValidAdminBearer(req) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return isValidAdminToken(token);
}

function verifyAdminCsrfOrigin(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(String(req.method || 'GET').toUpperCase())) {
    return true;
  }
  const rawOrigin = String(req.headers.origin || '').trim();
  const rawReferer = String(req.headers.referer || '').trim();
  const candidateRaw = rawOrigin || rawReferer;
  if (!candidateRaw) {
    // Non-browser API clients omit Origin/Referer; Bearer Authorization header is not sent ambiently by browsers
    return true;
  }
  let candidateOrigin = '';
  try {
    candidateOrigin = new URL(candidateRaw).origin.toLowerCase();
  } catch {
    return false;
  }
  const expectedOrigin = getRequestOrigin(req).toLowerCase();
  if (candidateOrigin === expectedOrigin) return true;
  const extraAllowed = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/\/+$/, ''))
    .filter(Boolean);
  if (extraAllowed.includes(candidateOrigin)) return true;
  return false;
}

app.use(securityHeadersMiddleware);
app.use(cors(buildCorsOptions()));
app.use(express.json({ limit: '100kb' }));

// ==================== MULTI-TIER RATE LIMITERS & ANTI-ABUSE ====================

const apiGeneralLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 240,
  message: 'Too many API requests from your IP. Please wait a minute.',
  skip: (req) =>
    req.path === '/health' ||
    req.path === '/telegram/miray-webhook' ||
    req.path.endsWith('/cover.svg') ||
    hasValidAdminBearer(req),
});

const adminLoginLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 8,
  message: 'Too many admin login attempts. Locked for 15 minutes.',
});

const userAuthLimiter = createRateLimiter({
  windowMs: 10 * 60_000,
  max: 15,
  message: 'Too many sign-in or verification attempts. Please wait 10 minutes.',
});

const emailCodeIpLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 5,
  message: 'Too many verification code requests from your network. Please wait 15 minutes.',
});

const pdfLimiter = createRateLimiter({
  windowMs: 5 * 60_000,
  max: 25,
  message: 'Too many PDF contract downloads. Please wait a few minutes.',
  skip: (req) => hasValidAdminBearer(req),
});

const promoLimiter = createRateLimiter({
  windowMs: 5 * 60_000,
  max: 15,
  message: 'Too many promo code checks. Please wait 5 minutes.',
});

const orderLimiter = createRateLimiter({
  windowMs: 10 * 60_000,
  max: 8,
  message: 'Order rate limit reached. Please wait a few minutes before placing another order.',
  keyGenerator: (req) => `${getClientIp(req)}:${req.user?.id || 'anon'}`,
});

const shouldCountEngagement = createEngagementGuard({ cooldownMs: 45_000 });

app.use('/api', apiGeneralLimiter);

// Static serving for uploaded audio & covers (supports HTTP Range 206 seeking)
app.use(
  '/uploads',
  express.static(UPLOADS_DIR, {
    acceptRanges: true,
    maxAge: '1h',
  })
);

function generateSafeFilename(originalName, fallbackExt) {
  const ext = path.extname(originalName || '').toLowerCase() || fallbackExt;
  const safeExt = ext.replace(/[^a-z0-9.]/g, '') || fallbackExt;
  const rand = crypto.randomBytes(6).toString('hex');
  return `${Date.now()}-${rand}${safeExt}`;
}

const MASTER_FIELD_KIND = {
  masterMp3: 'mp3',
  masterWav: 'wav',
  masterStems: 'stems',
  masterMidi: 'midi',
};

const uploadStorage = multer.diskStorage({
  destination: (_req, file, cb) => {
    if (MASTER_FIELD_KIND[file.fieldname]) {
      // Private masters NEVER land in public UPLOADS_DIR
      cb(null, os.tmpdir());
    } else if (file.fieldname === 'audio' || file.fieldname === 'demoAudio') {
      cb(null, AUDIO_DIR);
    } else {
      cb(null, COVERS_DIR);
    }
  },
  filename: (_req, file, cb) => {
    const fallback =
      file.fieldname === 'masterWav'
        ? '.wav'
        : file.fieldname === 'masterStems'
        ? '.zip'
        : file.fieldname === 'masterMidi'
        ? '.mid'
        : file.fieldname === 'audio' || file.fieldname === 'demoAudio' || file.fieldname === 'masterMp3'
        ? '.mp3'
        : '.webp';
    cb(null, generateSafeFilename(file.originalname, fallback));
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: {
    fileSize: 250 * 1024 * 1024, // 250MB max (supports WAV + Stems ZIP)
  },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname === 'audio' || file.fieldname === 'demoAudio' || file.fieldname === 'masterMp3') {
      const ok =
        file.mimetype.startsWith('audio/') ||
        /\.(mp3|wav|ogg|flac|m4a|aac)$/i.test(file.originalname);
      return ok ? cb(null, true) : cb(new Error('Invalid audio file format'));
    }
    if (file.fieldname === 'masterWav') {
      const ok =
        file.mimetype.includes('wav') ||
        file.mimetype === 'application/octet-stream' ||
        /\.wav$/i.test(file.originalname);
      return ok ? cb(null, true) : cb(new Error('Invalid WAV master file format'));
    }
    if (file.fieldname === 'masterStems') {
      const ok =
        file.mimetype.includes('zip') ||
        file.mimetype === 'application/octet-stream' ||
        /\.zip$/i.test(file.originalname);
      return ok ? cb(null, true) : cb(new Error('Invalid Stems ZIP file format'));
    }
    if (file.fieldname === 'masterMidi') {
      const ok =
        file.mimetype.includes('midi') ||
        file.mimetype === 'application/octet-stream' ||
        /\.midi?$/i.test(file.originalname);
      return ok ? cb(null, true) : cb(new Error('Invalid MIDI file format'));
    }
    if (file.fieldname === 'cover') {
      const ok =
        file.mimetype.startsWith('image/') ||
        /\.(png|jpg|jpeg|webp|avif|svg)$/i.test(file.originalname);
      return ok ? cb(null, true) : cb(new Error('Invalid image file format'));
    }
    return cb(null, true);
  },
});

async function persistPrivateMasterFile(beatId, kind, file, assetVersion) {
  if (!file || !file.path) return null;
  try {
    const buf = fs.readFileSync(file.path);
    const extMap = { mp3: '.mp3', wav: '.wav', stems: '.zip', midi: '.mid' };
    const mimeMap = {
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
      stems: 'application/zip',
      midi: 'audio/midi',
    };
    const ext = extMap[kind] || path.extname(file.originalname || '').toLowerCase() || '.bin';
    const key = `masters/${beatId}-${kind}-${assetVersion}${ext}`;
    await savePrivateObject(key, buf, mimeMap[kind] || 'application/octet-stream');
    let stemsMetadata = null;
    if (kind === 'stems') {
      const entries = inspectZipEntryNames(buf);
      stemsMetadata = {
        hasMidi: zipEntriesContainMidi(entries),
        entriesCount: entries.length,
        checkedAt: new Date().toISOString(),
      };
    }
    return { key, stemsMetadata };
  } finally {
    try {
      if (file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
    } catch {
      // ignore temp cleanup failure
    }
  }
}

function requireAdmin(req, res, next) {
  if (!verifyAdminCsrfOrigin(req)) {
    return res.status(403).json({ error: 'CSRF origin check failed.' });
  }
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!isValidAdminToken(token)) {
    return res.status(401).json({ error: 'Unauthorized. Please log in to Admin Panel.' });
  }
  req.adminAuth = activeTokens.has(token)
    ? { mode: 'password', userId: null }
    : { mode: 'owner_profile', userId: verifyUserToken(token, readStore().authSecret) };
  return next();
}

async function generateAutoCoverSvg(title, genre, bpm, musicalKey) {
  const svg = buildBespokeCoverSvg({ title, genre, bpm, musicalKey });
  const filename = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.svg`;
  if (isSupabaseEnabled()) {
    const publicUrl = await uploadBufferToSupabase(
      Buffer.from(svg, 'utf8'),
      `covers/${filename}`,
      'image/svg+xml',
      DATA_DIR
    );
    if (publicUrl) return publicUrl;
  }
  fs.writeFileSync(path.join(COVERS_DIR, filename), svg, 'utf8');
  return `/uploads/covers/${filename}`;
}

async function persistUploadedFile(multerFile, folder) {
  if (!multerFile) return null;
  if (isSupabaseEnabled()) {
    const destPath = `${folder}/${multerFile.filename}`;
    const publicUrl = await uploadFileToSupabase(
      multerFile.path,
      destPath,
      multerFile.mimetype,
      DATA_DIR
    );
    try {
      fs.unlinkSync(multerFile.path);
    } catch {
      // ignore temp file cleanup
    }
    return publicUrl;
  }
  return `/uploads/${folder}/${multerFile.filename}`;
}

function parseJsonSafe(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function normalizeWaveform(raw) {
  const arr = parseJsonSafe(raw, null);
  if (Array.isArray(arr) && arr.length > 0) {
    return arr.slice(0, 120).map((v) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return 0.25;
      return Math.max(0.08, Math.min(1, Number(n.toFixed(3))));
    });
  }
  return Array.from({ length: 100 }, (_, i) =>
    Number((0.25 + 0.55 * Math.abs(Math.sin(i * 0.27) * Math.cos(i * 0.11))).toFixed(3))
  );
}

function cleanupUploadIfUnused(url, beats) {
  if (!url) return;
  const stillUsed = beats.some((b) => b.audioUrl === url || b.coverUrl === url);
  if (stillUsed) return;

  if (url.startsWith('/uploads/')) {
    const rel = url.replace('/uploads/', '');
    const fullPath = path.join(UPLOADS_DIR, rel);
    if (fullPath.startsWith(UPLOADS_DIR) && fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
      } catch {
        // ignore cleanup failures
      }
    }
    return;
  }

  if (isSupabaseEnabled() && url.includes('/storage/v1/object/public/')) {
    deleteMediaFromSupabase(url, DATA_DIR).catch(() => {});
  }
}

async function hashPassword(password) {
  const safePw = String(password ?? '').slice(0, 128);
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedBuf = await scryptAsync(safePw, salt, 64);
  return `${salt}:${Buffer.from(derivedBuf).toString('hex')}`;
}

async function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const safePw = String(password ?? '').slice(0, 128);
  const [salt, keyHex] = storedHash.split(':');
  const derivedBuf = Buffer.from(await scryptAsync(safePw, salt, 64));
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derivedBuf.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, keyBuf);
}

function signUserToken(userId, secret) {
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, iat: Date.now() }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyUserTokenPayload(token, secret) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!decoded?.uid) return null;
    return { uid: String(decoded.uid), iat: Number(decoded.iat) || 0 };
  } catch {
    return null;
  }
}

function verifyUserToken(token, secret) {
  return verifyUserTokenPayload(token, secret)?.uid || null;
}

function extractAuthenticatedUser(req, store) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return null;
  const decoded = verifyUserTokenPayload(token, store.authSecret);
  if (!decoded?.uid) return null;
  const user = (store.users || []).find((u) => u.id === decoded.uid) || null;
  if (!user) return null;
  if (user.tokenRevokedBefore && decoded.iat < Number(user.tokenRevokedBefore)) {
    return null;
  }
  return user;
}

function requireUser(req, res, next) {
  const store = readStore();
  const user = extractAuthenticatedUser(req, store);
  if (!user) {
    return res
      .status(401)
      .json({ error: 'Please register or sign in to add to cart or contact the producer.' });
  }
  req.user = user;
  return next();
}

// ==================== EMAIL MX & 5-DIGIT OTP HELPERS ====================

const BLOCKED_EMAIL_DOMAINS = new Set([
  'test.com',
  'test.org',
  'test.net',
  'example.com',
  'example.org',
  'example.net',
  'fake.com',
  'fake.org',
  'localhost',
  'invalid',
  'mailinator.com',
  'guerrillamail.com',
  'guerrillamail.net',
  'sharklasers.com',
  '10minutemail.com',
  '10minutemail.net',
  'tempmail.com',
  'temp-mail.org',
  'temp-mail.io',
  'yopmail.com',
  'yopmail.fr',
  'trashmail.com',
  'dispostable.com',
  'getnada.com',
  'maildrop.cc',
  'throwawaymail.com',
  'mohmal.com',
]);

// Pending OTPs & OAuth states in memory (key -> record) with bounded cleanup
const MAX_PENDING_MAP_SIZE = 1000;
const pendingEmailOtps = new Map();
const pendingOAuthStates = new Map();

const memoryGcTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, rec] of pendingEmailOtps) {
    if (now > rec.expiresAt) pendingEmailOtps.delete(k);
  }
  for (const [k, exp] of pendingOAuthStates) {
    if (now > exp) pendingOAuthStates.delete(k);
  }
  for (const [tok, exp] of activeTokens) {
    if (now > exp) activeTokens.delete(tok);
  }
}, 60_000);
if (typeof memoryGcTimer.unref === 'function') memoryGcTimer.unref();

function generateFiveDigitCode() {
  return String(crypto.randomInt(10000, 100000));
}

function safeCodeEquals(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function validateRealEmail(rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  const basicRegex = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
  if (!basicRegex.test(email)) {
    return { ok: false, error: 'Please enter a valid email address (e.g. name@gmail.com).' };
  }

  const domain = email.split('@')[1];
  if (!domain || domain.length < 4 || BLOCKED_EMAIL_DOMAINS.has(domain)) {
    return {
      ok: false,
      error: 'Disposable or fake email domains are not allowed. Use a real email (e.g. gmail.com, icloud.com).',
    };
  }

  try {
    const mxRecords = await Promise.race([
      dns.resolveMx(domain),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('DNS_TIMEOUT')), 4000)
      ),
    ]);
    const hasValidMx =
      Array.isArray(mxRecords) &&
      mxRecords.some((rec) => rec && rec.exchange && rec.exchange !== '.');
    if (!hasValidMx) {
      return {
        ok: false,
        error: `Domain "${domain}" has no active mail servers. Please use a real email address.`,
      };
    }
    return { ok: true, email, domain };
  } catch (err) {
    if (err && err.message === 'DNS_TIMEOUT') {
      return {
        ok: false,
        error: `Could not verify mail servers for "${domain}" in time. Please check your email spelling.`,
      };
    }
    return {
      ok: false,
      error: `Email domain "${domain}" does not exist or cannot receive mail. Please use a real email (e.g. gmail.com).`,
    };
  }
}

async function sendStoreEmail(store, { to, recipientName = '', subject, text, html }) {
  const cfg = resolveAuthConfig(store);

  // 1. HTTPS Webhook Relay (Google Apps Script over HTTPS 443 — works on Render Free!)
  if (cfg.emailWebhookUrl) {
    const res = await fetch(cfg.emailWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to,
        subject,
        text,
        html,
        storeName: store.settings.storeName,
      }),
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      throw new Error(`HTTPS Email Webhook returned HTTP ${res.status}`);
    }
    return { deliveryMode: 'email' };
  }

  // 2. Brevo HTTPS API over port 443
  if (cfg.brevoApiKey) {
    const senderEmail = cfg.smtpUser || store.settings.contactEmail || 'noreply@miraystore.com';
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': cfg.brevoApiKey,
      },
      body: JSON.stringify({
        sender: { name: store.settings.storeName, email: senderEmail },
        to: [{ email: to, name: recipientName || to }],
        subject,
        textContent: text,
        htmlContent: html,
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Brevo HTTPS API error (${res.status}): ${errBody.slice(0, 120)}`);
    }
    return { deliveryMode: 'email' };
  }

  // 3. Direct SMTP
  const smtpReady = Boolean(cfg.smtpHost && cfg.smtpUser && cfg.smtpPass);
  if (!smtpReady) {
    return { deliveryMode: 'local_preview' };
  }

  const transporter = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure,
    connectionTimeout: 7000,
    greetingTimeout: 7000,
    socketTimeout: 10000,
    auth: {
      user: cfg.smtpUser,
      pass: cfg.smtpPass,
    },
  });

  const fromAddress = cfg.smtpFrom || `"${store.settings.storeName}" <${cfg.smtpUser}>`;
  try {
    await transporter.sendMail({
      from: fromAddress,
      to,
      subject,
      text,
      html,
    });
    return { deliveryMode: 'email' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/timeout|ETIMEDOUT|ECONNREFUSED|ESOCKET/i.test(msg)) {
      throw new Error(
        'SMTP port 465/587 is blocked by Render Free firewall. Add EMAIL_WEBHOOK_URL in Render Environment.'
      );
    }
    throw err;
  }
}

async function sendVerificationEmail(store, toEmail, artistName, code) {
  const safeStore = escapeHtml(store.settings.storeName);
  const safeArtist = escapeHtml(artistName);
  const subject = `${code} — Your ${store.settings.storeName} verification code`;
  const text = `Hi ${artistName},\n\nYour 5-digit verification code for ${store.settings.storeName} is: ${code}\n\nThis code expires in 10 minutes.\n`;
  const html = `
      <div style="background:#0A0A0B;color:#F4F4F5;padding:32px;font-family:Inter,system-ui,sans-serif;border-radius:16px;">
        <p style="font-size:12px;letter-spacing:2px;color:#A1A1AA;text-transform:uppercase;margin:0 0 12px;">${safeStore}</p>
        <h2 style="margin:0 0 12px;font-size:22px;color:#FFFFFF;">Verify your email</h2>
        <p style="margin:0 0 20px;font-size:14px;color:#D4D4D8;">Hi ${safeArtist}, enter this 5-digit code on the site to finish creating your account:</p>
        <div style="display:inline-block;padding:14px 28px;border:1px solid #27272A;border-radius:12px;background:#141417;font-family:monospace;font-size:28px;font-weight:700;letter-spacing:8px;color:#FFFFFF;">
          ${escapeHtml(code)}
        </div>
        <p style="margin:20px 0 0;font-size:12px;color:#71717A;">This code expires in 10 minutes.</p>
      </div>
    `;

  const result = await sendStoreEmail(store, {
    to: toEmail,
    recipientName: artistName,
    subject,
    text,
    html,
  });

  if (result.deliveryMode === 'local_preview') {
    console.log(
      `[MIRAY STORE AUTH] Local dev 5-digit verification code for ${toEmail}: ${code}`
    );
    return { deliveryMode: 'local_preview', devCode: code };
  }
  return result;
}

async function sendTelegramMessage(botToken, chatId, text) {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.description || `Telegram API error (${res.status})`);
  }
  return data;
}

function evaluatePromoCode(store, rawCode, subtotal) {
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
  if (promo.expiresAt) {
    const expTime = new Date(`${promo.expiresAt}T23:59:59.999Z`).getTime();
    if (Number.isFinite(expTime) && Date.now() > expTime) {
      return { ok: false, error: 'This promo code has expired.' };
    }
  }
  if (promo.maxUses !== null && promo.maxUses !== undefined && promo.maxUses > 0) {
    if ((Number(promo.usedCount) || 0) >= Number(promo.maxUses)) {
      return { ok: false, error: 'This promo code has reached its usage limit.' };
    }
  }
  const sub = Math.max(0, Number(subtotal) || 0);
  const minSub = Math.max(0, Number(promo.minSubtotal) || 0);
  if (minSub > 0 && sub < minSub) {
    return {
      ok: false,
      error: `Minimum cart total of $${minSub.toFixed(2)} required for ${promo.code}.`,
    };
  }

  let discountAmount = 0;
  if (promo.discountType === 'fixed') {
    discountAmount = Math.min(sub, Math.max(0, Number(promo.value) || 0));
  } else {
    const pct = Math.min(95, Math.max(1, Number(promo.value) || 0));
    discountAmount = (sub * pct) / 100;
  }
  discountAmount = Math.round(discountAmount * 100) / 100;
  const finalTotal = Math.max(0, Math.round((sub - discountAmount) * 100) / 100);

  return {
    ok: true,
    promo,
    discountAmount,
    finalTotal,
  };
}

async function sendTelegramOrderAlert(store, order, origin) {
  const cfg = resolveAuthConfig(store);
  if (!cfg.telegramBotToken || !cfg.telegramAdminChatId) return;

  const header =
    order.type === 'custom_beat'
      ? `🎛️ NEW CUSTOM BEAT INQUIRY #${order.orderCode}`
      : order.type === 'exclusive_offer'
      ? `👑 NEW EXCLUSIVE OFFER #${order.orderCode}`
      : `🔥 NEW BEAT ORDER #${order.orderCode}`;

  const lines = [
    header,
    `Store: ${store.settings.storeName}`,
    '',
    `Artist: ${order.artistName}`,
    `Email: ${order.email}`,
  ];
  if (order.socialHandle) lines.push(`Handle: ${order.socialHandle}`);
  lines.push(`Preferred Channel: ${order.contactChannel}`);

  if (order.type === 'custom_beat' && order.customBrief) {
    const b = order.customBrief;
    lines.push('', 'Custom Beat Brief:');
    if (b.style) lines.push(`• Style / Vibe: ${b.style}`);
    if (b.bpmMood) lines.push(`• BPM / Mood: ${b.bpmMood}`);
    if (b.budget) lines.push(`• Budget: ${b.budget}`);
    if (b.deadline) lines.push(`• Deadline: ${b.deadline}`);
    if (b.references) lines.push(`• References: ${b.references}`);
  } else {
    lines.push('', 'Tracks:');
    for (const item of order.items || []) {
      lines.push(`• ${item.beatTitle} [${item.licenseName}] — $${Number(item.price || 0).toFixed(2)}`);
    }
    if (order.promoCode && Number(order.discount) > 0) {
      lines.push('', `Promo Code: ${order.promoCode} (-$${Number(order.discount).toFixed(2)})`);
    }
    lines.push('', `Total: $${Number(order.total || 0).toFixed(2)}`);
  }

  if (order.notes) lines.push(`Notes: ${order.notes}`);
  if (origin) lines.push('', `Open Admin: ${origin}`);

  await sendTelegramMessage(cfg.telegramBotToken, cfg.telegramAdminChatId, lines.join('\n'));
}

function getUnlockedDownloadsForOrderItem(item, beats) {
  const beat = beats.find((b) => b.id === item.beatId);
  const links = beat?.deliveryLinks || {};
  const key = item.licenseKey;
  const out = {};
  if (links.mp3Url) out.mp3Url = links.mp3Url;
  if (key !== 'mp3' && links.wavUrl) out.wavUrl = links.wavUrl;
  if ((key === 'stems' || key === 'unlimited' || key === 'exclusive') && links.stemsUrl) {
    out.stemsUrl = links.stemsUrl;
  }
  if (key === 'exclusive' && links.midiUrl) {
    out.midiUrl = links.midiUrl;
  }
  return out;
}

function enrichOrderWithDownloads(order, beats, authSecret = '') {
  const unlocked = order.status === 'paid' || order.status === 'delivered';
  return {
    ...order,
    items: (order.items || []).map((item, idx) => {
      if (!unlocked) {
        return { ...item, itemIndex: idx, downloads: undefined };
      }
      const raw = getUnlockedDownloadsForOrderItem(item, beats);
      if (!authSecret) {
        return { ...item, itemIndex: idx, downloads: raw };
      }
      // Return temporary HMAC-signed expiring download links instead of exposing raw storage URLs
      const signed = {};
      if (raw.mp3Url) {
        signed.mp3Url = createSignedOrderDownloadUrl({
          orderId: order.id,
          itemIndex: idx,
          fileType: 'mp3',
          secret: authSecret,
        });
      }
      if (raw.wavUrl) {
        signed.wavUrl = createSignedOrderDownloadUrl({
          orderId: order.id,
          itemIndex: idx,
          fileType: 'wav',
          secret: authSecret,
        });
      }
      if (raw.stemsUrl) {
        signed.stemsUrl = createSignedOrderDownloadUrl({
          orderId: order.id,
          itemIndex: idx,
          fileType: 'stems',
          secret: authSecret,
        });
      }
      return { ...item, itemIndex: idx, downloads: signed };
    }),
  };
}

function verifyTelegramWidgetHash(data, botToken) {
  if (!data || !data.hash || !botToken) return false;
  const authDate = Number(data.auth_date || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authDate || Math.abs(nowSec - authDate) > 86400) {
    return false;
  }

  const checkEntries = Object.keys(data)
    .filter((k) => k !== 'hash' && data[k] !== undefined && data[k] !== null && data[k] !== '')
    .sort()
    .map((k) => `${k}=${data[k]}`)
    .join('\n');

  const secretKey = crypto.createHash('sha256').update(botToken).digest();
  const computedHex = crypto.createHmac('sha256', secretKey).update(checkEntries).digest('hex');

  const a = Buffer.from(computedHex, 'hex');
  const b = Buffer.from(String(data.hash), 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ==================== USER AUTH ROUTES ====================

app.post('/api/auth/register', (_req, res) => {
  return res.status(400).json({
    error: 'Email verification is required. Request a 5-digit code first.',
  });
});

app.post('/api/auth/register/request-code', emailCodeIpLimiter, async (req, res) => {
  const { artistName, email, password, socialHandle = '' } = req.body || {};

  const cleanName = clampText(artistName, 80);
  const cleanSocial = clampText(socialHandle, 80);
  const rawPassword = String(password || '').slice(0, 128);

  if (cleanName.length < 2) {
    return res.status(400).json({ error: 'Artist / Stage Name must be at least 2 characters.' });
  }
  if (rawPassword.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  const emailCheck = await validateRealEmail(email);
  if (!emailCheck.ok) {
    return res.status(400).json({ error: emailCheck.error });
  }
  const cleanEmail = emailCheck.email;

  const store = readStore();
  if (store.users.some((u) => u.email && u.email.toLowerCase() === cleanEmail)) {
    return res
      .status(409)
      .json({ error: 'An account with this email already exists. Please sign in.' });
  }

  const existingPending = pendingEmailOtps.get(cleanEmail);
  if (existingPending && Date.now() - existingPending.lastSentAt < 25000) {
    const waitSec = Math.ceil((25000 - (Date.now() - existingPending.lastSentAt)) / 1000);
    return res
      .status(429)
      .json({ error: `Please wait ${waitSec}s before requesting a new code.` });
  }

  const code = generateFiveDigitCode();
  const passwordHash = await hashPassword(rawPassword);

  try {
    const delivery = await sendVerificationEmail(store, cleanEmail, cleanName, code);
    if (pendingEmailOtps.size >= MAX_PENDING_MAP_SIZE && !pendingEmailOtps.has(cleanEmail)) {
      const oldestKey = pendingEmailOtps.keys().next().value;
      if (oldestKey !== undefined) pendingEmailOtps.delete(oldestKey);
    }
    pendingEmailOtps.set(cleanEmail, {
      artistName: cleanName,
      email: cleanEmail,
      socialHandle: cleanSocial,
      passwordHash,
      code,
      attempts: 0,
      lastSentAt: Date.now(),
      expiresAt: Date.now() + 10 * 60 * 1000,
    });

    return res.json({
      ok: true,
      email: cleanEmail,
      deliveryMode: delivery.deliveryMode,
      ...(delivery.devCode ? { devCode: delivery.devCode } : {}),
      expiresInSeconds: 600,
    });
  } catch (err) {
    return res.status(502).json({
      error: `Failed to send verification email via SMTP: ${err instanceof Error ? err.message : 'SMTP error'}`,
    });
  }
});

app.post('/api/auth/register/verify-code', userAuthLimiter, async (req, res) => {
  const { email, code } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanCode = String(code || '').replace(/\s+/g, '');

  if (!/^\d{5}$/.test(cleanCode)) {
    return res.status(400).json({ error: 'Please enter the 5-digit verification code.' });
  }

  const pending = pendingEmailOtps.get(cleanEmail);
  if (!pending) {
    return res.status(400).json({ error: 'No pending verification found. Please request a new code.' });
  }

  if (Date.now() > pending.expiresAt) {
    pendingEmailOtps.delete(cleanEmail);
    return res.status(400).json({ error: 'Verification code expired. Please request a new code.' });
  }

  if (pending.attempts >= 5) {
    pendingEmailOtps.delete(cleanEmail);
    return res.status(429).json({ error: 'Too many invalid attempts. Please request a new code.' });
  }

  if (!safeCodeEquals(cleanCode, pending.code)) {
    pending.attempts += 1;
    return res.status(400).json({
      error: `Invalid 5-digit code. ${Math.max(0, 5 - pending.attempts)} attempts remaining.`,
    });
  }

  pendingEmailOtps.delete(cleanEmail);

  let createdUser = null;
  let duplicate = false;
  let authSecret = '';

  await mutateStore((store) => {
    authSecret = store.authSecret;
    if (store.users.some((u) => u.email && u.email.toLowerCase() === cleanEmail)) {
      duplicate = true;
      return store;
    }
    createdUser = {
      id: crypto.randomUUID(),
      artistName: pending.artistName,
      email: pending.email,
      socialHandle: pending.socialHandle,
      provider: 'email',
      emailVerified: true,
      passwordHash: pending.passwordHash,
      createdAt: new Date().toISOString(),
    };
    store.users.unshift(createdUser);
    return store;
  });

  if (duplicate) {
    return res.status(409).json({ error: 'This email is already registered. Please sign in.' });
  }

  const token = signUserToken(createdUser.id, authSecret);
  return res.status(201).json({
    token,
    user: sanitizeUserWithAccess(createdUser),
  });
});

app.post('/api/auth/login', userAuthLimiter, async (req, res) => {
  const { email, password } = req.body || {};
  const cleanEmail = clampText(email, 160).toLowerCase();
  const rawPassword = String(password || '').slice(0, 128);

  const store = readStore();
  const user = store.users.find((u) => u.email && u.email.toLowerCase() === cleanEmail);
  if (!user || !user.passwordHash || !(await verifyPassword(rawPassword, user.passwordHash))) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const token = signUserToken(user.id, store.authSecret);
  return res.json({
    token,
    user: sanitizeUserWithAccess(user),
  });
});

// Official Telegram OAuth Redirect (https://oauth.telegram.org/auth)
app.get('/api/auth/telegram/start', (req, res) => {
  const store = readStore();
  const cfg = resolveAuthConfig(store);
  const botId = String(cfg.telegramBotToken || '').split(':')[0].trim();

  if (!cfg.telegramBotToken || !/^\d+$/.test(botId)) {
    return res.redirect('/?auth_error=telegram_not_configured');
  }

  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto = typeof forwardedProto === 'string' ? forwardedProto.split(',')[0].trim() : req.protocol;
  const host = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:5173';
  const fallbackOrigin = `${proto}://${host}`;
  const queryOrigin = typeof req.query.origin === 'string' ? req.query.origin.trim() : '';
  const origin = /^https?:\/\/[^/\s]+$/i.test(queryOrigin) ? queryOrigin : fallbackOrigin;

  const authUrl = new URL('https://oauth.telegram.org/auth');
  authUrl.searchParams.set('bot_id', botId);
  authUrl.searchParams.set('origin', origin);
  authUrl.searchParams.set('embed', '0');
  authUrl.searchParams.set('return_to', `${origin}/`);

  return res.redirect(authUrl.toString());
});

// Official Telegram OAuth verification (HMAC-SHA256)
app.post('/api/auth/telegram', userAuthLimiter, async (req, res) => {
  const store = readStore();
  const cfg = resolveAuthConfig(store);
  if (!cfg.telegramBotToken) {
    return res
      .status(503)
      .json({ error: 'Telegram Bot Token is not configured in Admin Settings.' });
  }

  const tgData = req.body || {};
  if (!verifyTelegramWidgetHash(tgData, cfg.telegramBotToken)) {
    return res.status(401).json({ error: 'Invalid or expired Telegram login signature.' });
  }

  const tgId = String(tgData.id);
  const username = tgData.username ? `@${String(tgData.username).replace(/^@/, '')}` : '';
  const displayName =
    [tgData.first_name, tgData.last_name].filter(Boolean).join(' ').trim() ||
    tgData.username ||
    `Telegram User ${tgId}`;

  let targetUser = null;
  let authSecret = '';

  await mutateStore((s) => {
    authSecret = s.authSecret;
    targetUser = s.users.find((u) => u.telegramId === tgId);
    if (!targetUser) {
      targetUser = {
        id: crypto.randomUUID(),
        artistName: displayName,
        email: '',
        socialHandle: username,
        provider: 'telegram',
        telegramId: tgId,
        emailVerified: false,
        createdAt: new Date().toISOString(),
      };
      s.users.unshift(targetUser);
    } else if (username && !targetUser.socialHandle) {
      targetUser.socialHandle = username;
    }
    return s;
  });

  const token = signUserToken(targetUser.id, authSecret);
  return res.json({ token, user: sanitizeUserWithAccess(targetUser) });
});

function getRequestOrigin(req) {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto =
    typeof forwardedProto === 'string' ? forwardedProto.split(',')[0].trim() : req.protocol;
  const host = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:5173';
  return `${proto}://${host}`;
}

// Official Instagram OAuth 2.0 Start & Callback
app.get('/api/auth/instagram/start', (req, res) => {
  const store = readStore();
  const cfg = resolveAuthConfig(store, getRequestOrigin(req));
  if (!cfg.instagramClientId || !cfg.instagramClientSecret) {
    return res.redirect('/?auth_error=instagram_not_configured');
  }

  const state = crypto.randomBytes(16).toString('hex');
  if (pendingOAuthStates.size >= MAX_PENDING_MAP_SIZE) {
    const oldestKey = pendingOAuthStates.keys().next().value;
    if (oldestKey !== undefined) pendingOAuthStates.delete(oldestKey);
  }
  pendingOAuthStates.set(state, Date.now() + 10 * 60 * 1000);

  const authUrl = new URL('https://www.instagram.com/oauth/authorize');
  authUrl.searchParams.set('client_id', cfg.instagramClientId);
  authUrl.searchParams.set('redirect_uri', cfg.instagramRedirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'instagram_business_basic');
  authUrl.searchParams.set('state', state);

  return res.redirect(authUrl.toString());
});

app.get('/api/auth/instagram/callback', async (req, res) => {
  const { code, state } = req.query || {};
  const expiresAt = pendingOAuthStates.get(String(state || ''));
  if (!code || !expiresAt || Date.now() > expiresAt) {
    return res.redirect('/?auth_error=instagram_invalid_state');
  }
  pendingOAuthStates.delete(String(state));

  const store = readStore();
  const cfg = resolveAuthConfig(store, getRequestOrigin(req));
  try {
    const tokenBody = new URLSearchParams({
      client_id: cfg.instagramClientId,
      client_secret: cfg.instagramClientSecret,
      grant_type: 'authorization_code',
      redirect_uri: cfg.instagramRedirectUri,
      code: String(code),
    });

    const tokenRes = await fetch('https://api.instagram.com/oauth/access_token', {
      method: 'POST',
      body: tokenBody,
    });
    const tokenJson = await tokenRes.json();
    if (!tokenRes.ok || !tokenJson.access_token) {
      return res.redirect('/?auth_error=instagram_token_failed');
    }

    const profileRes = await fetch(
      `https://graph.instagram.com/me?fields=id,username&access_token=${encodeURIComponent(
        tokenJson.access_token
      )}`
    );
    const profile = await profileRes.json();
    if (!profileRes.ok || !profile.id) {
      return res.redirect('/?auth_error=instagram_profile_failed');
    }

    const igId = String(profile.id);
    const username = profile.username ? `@${String(profile.username).replace(/^@/, '')}` : '';
    const displayName = profile.username || `Instagram Artist ${igId}`;

    let targetUser = null;
    let authSecret = '';

    await mutateStore((s) => {
      authSecret = s.authSecret;
      targetUser = s.users.find((u) => u.instagramId === igId);
      if (!targetUser) {
        targetUser = {
          id: crypto.randomUUID(),
          artistName: displayName,
          email: '',
          socialHandle: username,
          provider: 'instagram',
          instagramId: igId,
          emailVerified: false,
          createdAt: new Date().toISOString(),
        };
        s.users.unshift(targetUser);
      }
      return s;
    });

    const userToken = signUserToken(targetUser.id, authSecret);
    return res.redirect(`/?auth_token=${encodeURIComponent(userToken)}`);
  } catch {
    return res.redirect('/?auth_error=instagram_callback_error');
  }
});

app.get('/api/auth/me', requireUser, (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  return res.json({ user: sanitizeUserWithAccess(req.user) });
});

app.post('/api/auth/logout', requireUser, async (req, res) => {
  const revokedAt = Date.now() + 1;
  await mutateStore((store) => {
    const u = store.users.find((x) => x.id === req.user.id);
    if (u) {
      u.tokenRevokedBefore = revokedAt;
    }
    return store;
  });
  return res.json({ ok: true });
});

app.patch('/api/auth/profile', requireUser, async (req, res) => {
  const { artistName, socialHandle, newPassword } = req.body || {};
  const cleanName = artistName !== undefined ? clampText(artistName, 80) : null;
  const cleanSocial = socialHandle !== undefined ? clampText(socialHandle, 80) : null;
  const cleanPw = newPassword !== undefined ? String(newPassword || '').slice(0, 128) : '';

  if (cleanName !== null && cleanName.length < 2) {
    return res.status(400).json({ error: 'Artist / Stage Name must be at least 2 characters.' });
  }
  if (cleanPw && cleanPw.length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters.' });
  }

  const nextHash = cleanPw ? await hashPassword(cleanPw) : null;
  let updatedUser = null;

  await mutateStore((store) => {
    const u = store.users.find((x) => x.id === req.user.id);
    if (!u) return store;
    if (cleanName !== null) u.artistName = cleanName;
    if (cleanSocial !== null) u.socialHandle = cleanSocial;
    if (nextHash) u.passwordHash = nextHash;
    updatedUser = u;
    return store;
  });

  if (!updatedUser) {
    return res.status(404).json({ error: 'User not found.' });
  }
  return res.json({ user: sanitizeUserWithAccess(updatedUser) });
});

app.post('/api/auth/favorites/merge', requireUser, async (req, res) => {
  const incoming = Array.isArray(req.body?.beatIds) ? req.body.beatIds : [];
  let favoriteBeatIds = [];

  await mutateStore((store) => {
    const user = store.users.find((u) => u.id === req.user.id);
    if (!user) return store;
    const validIds = new Set(store.beats.map((b) => b.id));
    const merged = new Set(Array.isArray(user.favoriteBeatIds) ? user.favoriteBeatIds : []);
    for (const id of incoming.slice(0, 200)) {
      const cleanId = String(id || '').trim();
      if (validIds.has(cleanId)) merged.add(cleanId);
    }
    user.favoriteBeatIds = [...merged];
    favoriteBeatIds = user.favoriteBeatIds;

    // Recompute likesCount cleanly
    for (const beat of store.beats) {
      beat.likesCount = store.users.reduce(
        (acc, u) =>
          acc + (Array.isArray(u.favoriteBeatIds) && u.favoriteBeatIds.includes(beat.id) ? 1 : 0),
        0
      );
    }
    return store;
  });

  return res.json({ favoriteBeatIds });
});

app.get('/api/auth/orders', requireUser, (req, res) => {
  const store = readStore();
  const userOrders = store.orders
    .filter(
      (o) =>
        o.userId === req.user.id ||
        (req.user.email && o.email && o.email.toLowerCase() === req.user.email.toLowerCase())
    )
    .map((o) => enrichOrderWithDownloads(o, store.beats, store.authSecret));
  return res.json({ orders: userOrders });
});

// ==================== TEMPORARY SIGNED DOWNLOAD GATES ====================

app.get('/api/downloads/signed', async (req, res) => {
  const { orderId, itemIndex, file, exp, sig } = req.query || {};
  const expMs = Number(exp);
  if (!orderId || !file || !sig || !Number.isFinite(expMs) || Date.now() > expMs) {
    return res.status(403).json({ error: 'Download link expired or invalid. Restore access or refresh your order page for a fresh link.' });
  }
  const store = readStore();
  const idx = Number(itemIndex);
  const payload = `order:${orderId}:${idx}:${file}:${expMs}`;
  if (!verifySignedToken(payload, String(sig), store.authSecret)) {
    return res.status(403).json({ error: 'Invalid download signature.' });
  }
  const order = store.orders.find((o) => o.id === String(orderId));
  const isPaid =
    order &&
    (order.paymentState === 'paid' || order.status === 'paid' || order.status === 'delivered');
  if (!isPaid) {
    return res.status(403).json({ error: 'Order is not unlocked for downloads yet.' });
  }
  const item = Number.isInteger(idx) ? order.items?.[idx] : null;
  if (!item) {
    return res.status(404).json({ error: 'Order item not found.' });
  }

  // Serve persisted personal PDF artifact from private storage (no second license generated!)
  if (file === 'pdf') {
    const job = (store.deliveryJobs || []).find((j) => j.orderId === order.id);
    const jobItem = job?.items?.find((ji) => ji.lineId === item.lineId) || job?.items?.[idx];
    const artifactKey = item.pdfArtifactKey || jobItem?.pdfArtifactKey;
    const safeTitle = String(item.beatTitle || 'beat').replace(/[^a-z0-9]+/gi, '_');
    const filename = `MIRAY_${order.orderCode}_${safeTitle}_${item.licenseKey}.pdf`;

    if (artifactKey) {
      const buf = await readPrivateObject(artifactKey);
      if (buf) {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        return res.send(buf);
      }
    }

    // Fallback for legacy pre-V3 orders without persisted PDF artifact
    const license = item.termsSnapshot
      ? { key: item.licenseKey, ...item.termsSnapshot, price: item.price }
      : store.licenses.find((l) => l.key === item.licenseKey) || store.licenses[0];
    const beat = store.beats.find((b) => b.id === item.beatId) || {
      title: item.beatTitle,
      bpm: 140,
      musicalKey: 'N/A',
      genre: 'Instrumental',
    };
    const pdfBuffer = await generateLicensePdfBuffer({
      settings: sanitizePublicSettings(store.settings),
      license,
      beat,
      order,
      priceOverride: item.price,
      licenseRevision: item.licenseRevision || 'v1',
      deliveryPlan: item.deliveryPlan || null,
      isSample: false,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(pdfBuffer);
  }

  // Strictly enforce item's purchased expectedFiles (never allow files outside purchased tier!)
  const expectedFiles = Array.isArray(item.expectedFiles) ? item.expectedFiles : null;
  if (expectedFiles && !expectedFiles.includes(String(file))) {
    return res.status(403).json({ error: 'Requested file is not included in your purchased license tier.' });
  }

  // Prefer immutable snapshot fileVersion (preserves buyer's exact version even if catalog updates!)
  const snapVer = item.fileVersions?.[String(file)];
  if (snapVer?.ref) {
    if (snapVer.isPrivateKey) {
      const buf = await readPrivateObject(snapVer.ref);
      if (!buf) {
        return res.status(404).json({ error: 'Private master file unavailable. Contact support.' });
      }
      const ext =
        path.extname(snapVer.ref) ||
        (file === 'mp3' ? '.mp3' : file === 'wav' ? '.wav' : file === 'midi' ? '.mid' : '.zip');
      const safeTitle = String(item.beatTitle || 'beat').replace(/[^a-z0-9]+/gi, '_');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}_${file}${ext}"`);
      return res.send(buf);
    }
    res.setHeader('Cache-Control', 'private, no-store');
    return res.redirect(snapVer.ref);
  }

  const dl = getUnlockedDownloadsForOrderItem(item, store.beats);
  const targetUrl =
    file === 'mp3'
      ? dl.mp3Url
      : file === 'wav'
      ? dl.wavUrl
      : file === 'stems'
      ? dl.stemsUrl
      : file === 'midi'
      ? dl.midiUrl
      : '';
  if (!targetUrl) {
    return res.status(404).json({ error: 'Requested file is not attached to this license tier.' });
  }
  return res.redirect(targetUrl);
});

app.get('/api/downloads/demo', (req, res) => {
  const { beatId, exp, sig } = req.query || {};
  const expMs = Number(exp);
  if (!beatId || !sig || !Number.isFinite(expMs) || Date.now() > expMs) {
    return res.status(403).json({ error: 'Demo download link expired. Request a fresh link on the beat page.' });
  }
  const store = readStore();
  const payload = `demo:${beatId}:${expMs}`;
  if (!verifySignedToken(payload, String(sig), store.authSecret)) {
    return res.status(403).json({ error: 'Invalid demo signature.' });
  }
  const beat = store.beats.find((b) => b.id === String(beatId));
  if (!beat || !beat.freeDownload || !beat.demoAudioUrl) {
    return res.status(404).json({ error: 'Free tagged demo is not available for this beat.' });
  }
  return res.redirect(beat.demoAudioUrl);
});

// ==================== LICENSE CONTRACTS (PREVIEW & PDF) ====================

async function resolvePreviewDeliveryPlan(store, beat, licenseKey) {
  const key = String(licenseKey || 'mp3').toLowerCase();
  if (!['wav', 'stems', 'unlimited'].includes(key)) return null;
  if (beat) {
    try {
      const check = await inspectBeatTierReadiness(beat, key);
      if (check && check.ready) {
        return {
          autoFiles: check.autoFiles || [],
          manualFiles: check.manualFiles || [],
          fulfillmentMode: check.fulfillmentMode || 'auto',
        };
      }
    } catch {
      return null;
    }
    return null;
  }
  try {
    const published = (store.beats || []).filter(
      (b) => b.status !== 'draft' && b.status !== 'archived' && b.status !== 'sold'
    );
    if (published.length === 0) return null;
    const readinessMap = await inspectBeatsReadinessBatched(published);
    const summary = buildCatalogTierSummary(published, readinessMap);
    const stat = summary.tiers?.[key];
    if (!stat || stat.eligibleCount <= 0) return null;
    const extras = key === 'wav' ? ['wav'] : ['wav', 'stems'];
    if (stat.manualExtraCount === stat.eligibleCount) {
      return { autoFiles: ['mp3'], manualFiles: extras, fulfillmentMode: 'manual_extra' };
    }
    if (stat.manualExtraCount === 0) {
      return { autoFiles: ['mp3', ...extras], manualFiles: [], fulfillmentMode: 'auto' };
    }
  } catch {
    return null;
  }
  return null;
}

app.get('/api/contracts/preview', async (req, res) => {
  const store = readStore();
  const licenseKey = String(req.query.licenseKey || 'mp3');
  const beatId = String(req.query.beatId || '');
  const license = store.licenses.find((l) => l.key === licenseKey) || store.licenses[0];
  const beat = beatId ? store.beats.find((b) => b.id === beatId) : null;
  const priceOverride =
    beat && license.key !== 'exclusive' ? beat.prices?.[license.key] : license.price;

  const requestedRevision =
    String(req.query.revision || '').trim().toLowerCase() === 'v1'
      ? 'v1'
      : CURRENT_LICENSE_REVISION;
  const deliveryPlan =
    requestedRevision === 'v1'
      ? null
      : await resolvePreviewDeliveryPlan(store, beat, license.key);

  const contract = buildContractData({
    settings: sanitizePublicSettings(store.settings),
    license,
    beat,
    priceOverride,
    licenseRevision: requestedRevision,
    deliveryPlan,
    isSample: true,
  });
  return res.json({ contract });
});

app.get('/api/contracts/preview.pdf', pdfLimiter, async (req, res) => {
  const store = readStore();
  const licenseKey = String(req.query.licenseKey || 'mp3');
  const beatId = String(req.query.beatId || '');
  const license = store.licenses.find((l) => l.key === licenseKey) || store.licenses[0];
  const beat = beatId ? store.beats.find((b) => b.id === beatId) : null;
  const priceOverride =
    beat && license.key !== 'exclusive' ? beat.prices?.[license.key] : license.price;
  const requestedRevision =
    String(req.query.revision || '').trim().toLowerCase() === 'v1'
      ? 'v1'
      : CURRENT_LICENSE_REVISION;
  const deliveryPlan =
    requestedRevision === 'v1'
      ? null
      : await resolvePreviewDeliveryPlan(store, beat, license.key);

  try {
    const pdfBuffer = await generateLicensePdfBuffer({
      settings: sanitizePublicSettings(store.settings),
      license,
      beat,
      priceOverride,
      licenseRevision: requestedRevision,
      deliveryPlan,
      isSample: true,
    });
    const safeName = `${license.key}-sample-license.pdf`.replace(/[^a-z0-9._-]/gi, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    return res.send(pdfBuffer);
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : 'PDF error' });
  }
});

app.get('/api/orders/:orderId/contract/:itemIndex.pdf', pdfLimiter, async (req, res) => {
  const store = readStore();
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : String(req.query.token || '').trim();

  const isAdmin = isValidAdminToken(bearerToken);
  const guestToken = String(req.query.guestToken || '').trim();
  const authedUser = !isAdmin && bearerToken
    ? (() => {
        const dec = verifyUserTokenPayload(bearerToken, store.authSecret);
        if (!dec?.uid) return null;
        const u = store.users.find((x) => x.id === dec.uid) || null;
        if (!u) return null;
        if (u.tokenRevokedBefore && dec.iat < Number(u.tokenRevokedBefore)) return null;
        return u;
      })()
    : null;

  const order = store.orders.find((o) => o.id === req.params.orderId);
  if (!order) {
    return res.status(404).json({ error: 'Order not found.' });
  }

  const hasValidGuestAccess =
    Boolean(guestToken) &&
    verifyGuestOrderAccessToken(order.id, order.email, guestToken, store.authSecret);

  if (!isAdmin && !authedUser && !hasValidGuestAccess) {
    return res.status(401).json({ error: 'Unauthorized to download contract PDF.' });
  }

  if (
    !isAdmin &&
    !hasValidGuestAccess &&
    authedUser &&
    order.userId !== authedUser.id &&
    (!authedUser.email || order.email.toLowerCase() !== authedUser.email.toLowerCase())
  ) {
    return res.status(403).json({ error: 'Forbidden.' });
  }

  // SECURITY GATE: Personalized license PDF is strictly locked until payment is confirmed!
  const isOrderPaid =
    order.paymentState === 'paid' || order.status === 'paid' || order.status === 'delivered';
  if (!isAdmin && !isOrderPaid) {
    return res.status(403).json({
      error: 'Personalized license PDF is locked until payment is confirmed by the owner.',
    });
  }

  const idx = Number(req.params.itemIndex);
  const item = Number.isInteger(idx) ? order.items?.[idx] : null;
  if (!item) {
    return res.status(404).json({ error: 'Order item not found.' });
  }

  const license = item.termsSnapshot
    ? { key: item.licenseKey, ...item.termsSnapshot, price: item.price }
    : store.licenses.find((l) => l.key === item.licenseKey) || store.licenses[0];
  const beat = store.beats.find((b) => b.id === item.beatId) || {
    title: item.beatTitle,
    bpm: 140,
    musicalKey: 'N/A',
    genre: 'Instrumental',
  };

  try {
    // Prefer persisted immutable PDF artifact if already generated by delivery worker
    let pdfBuffer = null;
    if (item.pdfArtifactKey) {
      pdfBuffer = await readPrivateObject(item.pdfArtifactKey);
    }
    if (!pdfBuffer) {
      pdfBuffer = await generateLicensePdfBuffer({
        settings: sanitizePublicSettings(store.settings),
        license,
        beat,
        order,
        priceOverride: item.price,
        licenseRevision: item.licenseRevision || 'v1',
        deliveryPlan: item.deliveryPlan || null,
        isSample: false,
      });
    }
    const safeTitle = String(item.beatTitle || 'beat').replace(/[^a-z0-9]+/gi, '_');
    const filename = `MIRAY_${order.orderCode}_${safeTitle}_${license.key}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(pdfBuffer);
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : 'PDF generation failed' });
  }
});

// ==================== PUBLIC ROUTES ====================

app.head('/api/health', (_req, res) => {
  res.status(200).end();
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    storage: isSupabaseEnabled() ? 'supabase' : 'local',
    build: {
      commit: process.env.RENDER_GIT_COMMIT ? String(process.env.RENDER_GIT_COMMIT).slice(0, 7) : null,
      branch: process.env.RENDER_GIT_BRANCH || null,
      service: process.env.RENDER_SERVICE_NAME || null,
    },
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/store', async (req, res) => {
  const store = readStore();
  const fresh = req.query.fresh === '1' || req.query.fresh === 'true';
  const visible = store.beats
    .filter((b) => b.status !== 'draft' && b.status !== 'archived')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const readinessList = await inspectBeatsReadinessBatched(visible, { fresh });
  const publicBeats = visible.map((b, i) => sanitizePublicBeat(b, readinessList[i]));
  const tierCatalogSummary = buildCatalogTierSummary(visible, readinessList);
  const publicPacks = (store.packs || []).filter((p) => p.published);

  res.json({
    settings: sanitizePublicSettings(store.settings),
    contactsUnlocked: true,
    authProviders: sanitizePublicAuthProviders(store),
    paymentProviders: getConfiguredPaymentProviders(store),
    exchangePayments: sanitizePublicExchangeMethods(store),
    licenses: store.licenses,
    beats: publicBeats,
    tierCatalogSummary,
    packs: publicPacks,
  });
});

// Server-side paginated & filtered beat catalog (scales cleanly to 1,000+ beats)
app.get('/api/beats', async (req, res) => {
  const store = readStore();
  const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 20));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const compact = req.query.compact === '1' || req.query.compact === 'true';
  const fresh = req.query.fresh === '1' || req.query.fresh === 'true';
  const licenseFilter = String(req.query.licenseKey || '').trim().toLowerCase();
  const validLicenseFilter = ['mp3', 'wav', 'stems', 'unlimited', 'exclusive'].includes(licenseFilter)
    ? licenseFilter
    : '';

  const favRaw = typeof req.query.favorites === 'string' ? req.query.favorites.trim() : '';
  const favoriteIds = favRaw ? favRaw.split(',').map((s) => s.trim()).filter(Boolean) : null;

  const { exactItems, similarItems, parsed } = filterBeatsServer(store.beats, {
    q: req.query.q,
    genre: req.query.genre,
    key: req.query.key,
    mood: req.query.mood,
    tag: req.query.tag,
    typeBeat: req.query.typeBeat,
    minBpm: req.query.minBpm,
    maxBpm: req.query.maxBpm,
    maxPrice: req.query.maxPrice,
    sort: req.query.sort,
    favoriteIds,
  });

  let eligibleExact = exactItems;
  let exactReadinessMap = null;
  if (validLicenseFilter) {
    const allR = await inspectBeatsReadinessBatched(exactItems, { fresh });
    exactReadinessMap = new Map();
    eligibleExact = [];
    for (let i = 0; i < exactItems.length; i++) {
      const b = exactItems[i];
      const r = allR[i];
      if (b.status === 'active' && r?.tierAvailability?.[validLicenseFilter] === 'ready') {
        eligibleExact.push(b);
        exactReadinessMap.set(b.id, r);
      }
    }
  }

  const sliceRaw = eligibleExact.slice(offset, offset + limit);
  const simRaw = offset === 0 ? similarItems : [];
  const [sliceReadiness, simReadiness] = await Promise.all([
    exactReadinessMap
      ? Promise.resolve(sliceRaw.map((b) => exactReadinessMap.get(b.id)))
      : inspectBeatsReadinessBatched(sliceRaw, { fresh }),
    inspectBeatsReadinessBatched(simRaw, { fresh }),
  ]);

  const formatItem = (b, readiness) => {
    const pub = sanitizePublicBeat(b, readiness);
    if (compact) {
      return { ...pub, waveform: [] };
    }
    return pub;
  };

  const pageSlice = sliceRaw.map((b, i) => formatItem(b, sliceReadiness[i]));
  return res.json({
    items: pageSlice,
    similarItems: simRaw.map((b, i) => formatItem(b, simReadiness[i])),
    total: eligibleExact.length,
    offset,
    limit,
    hasMore: offset + limit < eligibleExact.length,
    parsedQuery: parsed,
  });
});

app.get('/api/packs', (_req, res) => {
  const store = readStore();
  const packs = (store.packs || []).filter((p) => p.published);
  return res.json({ packs });
});

app.get('/api/packs/:slugOrId', async (req, res) => {
  const store = readStore();
  const key = decodeURIComponent(req.params.slugOrId || '');
  const pack = (store.packs || []).find((p) => (p.slug === key || p.id === key) && p.published);
  if (!pack) return res.status(404).json({ error: 'Beat pack not found.' });
  const rawBeats = (pack.beatIds || [])
    .map((id) => store.beats.find((b) => b.id === id && b.status === 'active'))
    .filter(Boolean);
  const rList = await inspectBeatsReadinessBatched(rawBeats, { fresh: false });
  const beats = rawBeats.map((b, i) => sanitizePublicBeat(b, rList[i]));
  return res.json({ pack, beats });
});

app.get('/api/beats/:slugOrId/og.jpg', async (req, res) => {
  const { slugOrId } = req.params;
  const store = readStore();
  const beat = store.beats.find(
    (b) => (b.slug === slugOrId || b.id === slugOrId) && b.status !== 'draft' && b.status !== 'archived'
  );
  const jpgBuf = beat ? await renderBeatOgJpeg(beat) : getFallbackOgBuffer();
  if (!jpgBuf) {
    return res.status(404).end();
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.send(jpgBuf);
});

app.get('/api/beats/:slugOrId/cover.svg', (req, res) => {
  const { slugOrId } = req.params;
  const store = readStore();
  const beat = store.beats.find((b) => b.slug === slugOrId || b.id === slugOrId);
  const svg = buildBespokeCoverSvg(
    beat
      ? {
          title: beat.title,
          genre: beat.genre,
          bpm: beat.bpm,
          musicalKey: beat.musicalKey,
        }
      : { title: 'MIRAY STORE', genre: 'DARK TRAP', bpm: 150, musicalKey: 'C Min' }
  );
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.send(svg);
});

app.get('/api/beats/:slugOrId', async (req, res) => {
  const { slugOrId } = req.params;
  const store = readStore();
  const beat = store.beats.find(
    (b) => (b.slug === slugOrId || b.id === slugOrId) && b.status !== 'draft' && b.status !== 'archived'
  );
  if (!beat) {
    return res.status(404).json({ error: 'Beat not found.' });
  }
  const simRaw = findSimilarBeats(beat, store.beats, 4);
  const [beatReadiness, simReadiness] = await Promise.all([
    inspectBeatCatalogReadiness(beat, { fresh: false }),
    inspectBeatsReadinessBatched(simRaw, { fresh: false }),
  ]);
  const similar = simRaw.map((b, i) => sanitizePublicBeat(b, simReadiness[i]));
  return res.json({
    beat: sanitizePublicBeat(beat, beatReadiness),
    similarBeats: similar,
  });
});

app.post('/api/beats/:id/free-demo', emailCodeIpLimiter, async (req, res) => {
  const { id } = req.params;
  const { artistName = '', email, marketingOptIn = false, website = '' } = req.body || {};

  // Anti-spam honeypot check
  if (String(website || '').trim()) {
    return res.status(400).json({ error: 'Spam check failed.' });
  }

  const cleanArtist = clampText(artistName, 80) || 'Artist';
  const emailCheck = await validateRealEmail(email);
  if (!emailCheck.ok) {
    return res.status(400).json({ error: emailCheck.error });
  }

  const store = readStore();
  const beat = store.beats.find((b) => b.id === id || b.slug === id);
  if (!beat || !beat.freeDownload || !beat.demoAudioUrl) {
    return res.status(404).json({ error: 'Free tagged demo is not enabled for this beat.' });
  }

  const lead = {
    id: crypto.randomUUID(),
    artistName: cleanArtist,
    email: emailCheck.email,
    beatId: beat.id,
    beatTitle: beat.title,
    marketingOptIn: Boolean(marketingOptIn),
    createdAt: new Date().toISOString(),
  };

  let latestStore = null;
  await mutateStore((s) => {
    const target = s.beats.find((b) => b.id === beat.id);
    if (target) {
      target.freeDownloadsCount = (Number(target.freeDownloadsCount) || 0) + 1;
    }
    s.demoLeads = [lead, ...(s.demoLeads || [])].slice(0, 2000);
    latestStore = s;
    return s;
  });

  // Notify producer in Telegram about warm demo lead
  if (latestStore) {
    const cfg = resolveAuthConfig(latestStore);
    if (cfg.telegramBotToken && cfg.telegramAdminChatId) {
      const msg = [
        `🎧 FREE TAGGED DEMO DOWNLOAD`,
        `Artist: ${lead.artistName}`,
        `Beat: ${beat.title} (${beat.bpm} BPM • ${beat.musicalKey})`,
        `Email: ${lead.email}`,
        `Marketing Opt-in: ${lead.marketingOptIn ? 'Yes' : 'No'}`,
      ].join('\n');
      sendTelegramMessage(cfg.telegramBotToken, cfg.telegramAdminChatId, msg).catch(() => {});
    }
  }

  const downloadUrl = createSignedDemoDownloadUrl({
    beatId: beat.id,
    secret: latestStore?.authSecret || store.authSecret,
  });

  return res.json({
    ok: true,
    downloadUrl,
    filename: `${beat.slug || 'beat'}-tagged-demo.mp3`,
  });
});

// ==================== REAL ANALYTICS & POPULAR SEARCHES ====================

app.post('/api/analytics/visit', async (req, res) => {
  const visitorHash = crypto
    .createHash('sha256')
    .update(`${new Date().toISOString().slice(0, 10)}::${getClientIp(req)}`)
    .digest('hex')
    .slice(0, 16);
  await mutateStore(
    (s) => {
      recordDailyMetric(s, { visitorHash });
      return s;
    },
    { syncRemote: false }
  );
  return res.json({ ok: true });
});

app.post('/api/analytics/search', async (req, res) => {
  const raw = clampText(req.body?.query, 48).toLowerCase();
  const zeroResults = Boolean(req.body?.zeroResults);
  if (raw.length < 2) return res.json({ ok: true });
  await mutateStore(
    (s) => {
      if (!s.searchStats || typeof s.searchStats !== 'object') s.searchStats = {};
      s.searchStats[raw] = (Number(s.searchStats[raw]) || 0) + 1;
      const entries = Object.entries(s.searchStats)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 120);
      s.searchStats = Object.fromEntries(entries);

      if (zeroResults) {
        if (!s.zeroResultSearches || typeof s.zeroResultSearches !== 'object') {
          s.zeroResultSearches = {};
        }
        s.zeroResultSearches[raw] = (Number(s.zeroResultSearches[raw]) || 0) + 1;
        const zEntries = Object.entries(s.zeroResultSearches)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 80);
        s.zeroResultSearches = Object.fromEntries(zEntries);
      }
      return s;
    },
    { syncRemote: false }
  );
  return res.json({ ok: true });
});

app.post('/api/analytics/listen', async (req, res) => {
  const seconds = Math.max(0, Math.min(600, Math.round(Number(req.body?.seconds) || 0)));
  const completed = Boolean(req.body?.completed);
  if (seconds < 3) return res.json({ ok: true });
  await mutateStore(
    (s) => {
      if (!s.listenStats || typeof s.listenStats !== 'object') {
        s.listenStats = { totalSeconds: 0, sessions: 0, completedSessions: 0 };
      }
      s.listenStats.totalSeconds = (Number(s.listenStats.totalSeconds) || 0) + seconds;
      s.listenStats.sessions = (Number(s.listenStats.sessions) || 0) + 1;
      if (completed) {
        s.listenStats.completedSessions = (Number(s.listenStats.completedSessions) || 0) + 1;
      }
      return s;
    },
    { syncRemote: false }
  );
  return res.json({ ok: true });
});

app.get('/api/search/popular', (_req, res) => {
  const store = readStore();
  const terms = Object.entries(store.searchStats || {})
    .filter(([, count]) => Number(count) >= 1)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 6)
    .map(([term]) => term);
  return res.json({ terms });
});

// ==================== EXTENSIBLE ONLINE PAYMENT ENGINE ====================

async function applyVerifiedPaymentStatus({ orderId, targetStatus, eventId, provider, req }) {
  let updatedOrder = null;
  let alreadyProcessed = false;
  let shouldSendDeliveryEmail = false;
  let storeSnapshot = null;

  await mutateStore((store) => {
    if (!Array.isArray(store.processedPaymentEvents)) {
      store.processedPaymentEvents = [];
    }
    if (eventId && store.processedPaymentEvents.includes(eventId)) {
      alreadyProcessed = true;
      updatedOrder = store.orders.find((o) => o.id === orderId) || null;
      return store;
    }

    const order = store.orders.find((o) => o.id === orderId);
    if (!order) return store;

    const wasPaid = order.status === 'paid' || order.status === 'delivered';
    order.status = targetStatus;
    order.paymentProvider = provider;
    order.paymentUpdatedAt = new Date().toISOString();

    if (targetStatus === 'paid' && !wasPaid) {
      shouldSendDeliveryEmail = true;
      if (Number(order.total) > 0) {
        recordDailyMetric(store, { orderRevenue: Number(order.total) });
      }
      if (order.type === 'exclusive_offer') {
        for (const item of order.items || []) {
          const beat = store.beats.find((b) => b.id === item.beatId);
          if (beat && beat.status !== 'sold') {
            beat.status = 'sold';
          }
        }
      }
    }

    if (eventId) {
      store.processedPaymentEvents.push(eventId);
      if (store.processedPaymentEvents.length > 500) {
        store.processedPaymentEvents = store.processedPaymentEvents.slice(-500);
      }
    }

    updatedOrder = order;
    storeSnapshot = store;
    return store;
  });

  if (shouldSendDeliveryEmail && updatedOrder && storeSnapshot && updatedOrder.email) {
    try {
      const origin = resolveSiteUrl(req);
      const guestToken = signGuestOrderAccessToken(
        updatedOrder.id,
        updatedOrder.email,
        storeSnapshot.authSecret
      );
      const enriched = enrichOrderWithDownloads(
        updatedOrder,
        storeSnapshot.beats,
        storeSnapshot.authSecret
      );
      const linesText = (enriched.items || [])
        .map((it, idx) => {
          const pdfLink = `${origin}/api/orders/${updatedOrder.id}/contract/${idx}.pdf?guestToken=${encodeURIComponent(guestToken)}`;
          return `• ${it.beatTitle} [${it.licenseName}] — PDF: ${pdfLink}`;
        })
        .join('\n');
      await sendStoreEmail(storeSnapshot, {
        to: updatedOrder.email,
        recipientName: updatedOrder.artistName,
        subject: `Payment Confirmed & Files Ready — Order #${updatedOrder.orderCode} (${storeSnapshot.settings.storeName})`,
        text: `Hi ${updatedOrder.artistName},\n\nYour payment for Order #${updatedOrder.orderCode} is confirmed!\n\n${linesText}\n\nOpen your download page anytime: ${origin}/checkout/success?orderId=${updatedOrder.id}&guestToken=${encodeURIComponent(guestToken)}`,
        html: `<div style="background:#070709;color:#F4F4F5;padding:28px;font-family:Inter,sans-serif;border-radius:16px;"><h2 style="color:#B9FF38;margin:0 0 12px;">Payment Confirmed — #${escapeHtml(updatedOrder.orderCode)}</h2><p>Hi ${escapeHtml(updatedOrder.artistName)}, your clean files and official signed PDF license are unlocked.</p><p><a href="${escapeHtml(origin)}/checkout/success?orderId=${encodeURIComponent(updatedOrder.id)}&guestToken=${encodeURIComponent(guestToken)}" style="display:inline-block;padding:10px 18px;background:#B9FF38;color:#070709;font-weight:700;border-radius:10px;text-decoration:none;">Download Files &amp; License PDF</a></p></div>`,
      }).catch(() => {});
    } catch {
      // non-blocking delivery email
    }
  }

  return { updatedOrder, alreadyProcessed };
}

app.get('/api/payments/providers', (_req, res) => {
  const store = readStore();
  return res.json(getConfiguredPaymentProviders(store));
});

app.post('/api/payments/create-session', orderLimiter, async (req, res) => {
  const {
    provider = 'sandbox',
    artistName,
    email,
    socialHandle = '',
    contactChannel = 'telegram',
    notes = '',
    items = [],
    packs = [],
    promoCode = '',
    idempotencyKey = '',
    website = '',
  } = req.body || {};

  if (String(website || '').trim()) {
    return res.status(400).json({ error: 'Spam check failed.' });
  }
  const hasBeats = Array.isArray(items) && items.length > 0;
  const hasPacks = Array.isArray(packs) && packs.length > 0;
  if (!artistName || !email || (!hasBeats && !hasPacks)) {
    return res.status(400).json({ error: 'Artist name, email, and at least one beat or pack are required.' });
  }

  const store = readStore();
  const avail = getConfiguredPaymentProviders(store);
  const chosen = avail.providers.find((p) => p.id === provider && p.id !== 'manual');
  if (!chosen) {
    return res.status(400).json({ error: `Payment provider "${provider}" is not configured.` });
  }

  const cleanIdem = clampText(idempotencyKey, 80);
  if (cleanIdem) {
    const existing = store.orders.find((o) => o.idempotencyKey === cleanIdem);
    if (existing) {
      const guestAccessToken = signGuestOrderAccessToken(
        existing.id,
        existing.email,
        store.authSecret
      );
      return res.json({
        order: existing,
        guestAccessToken,
        provider: existing.paymentProvider || provider,
        sessionId: existing.paymentSessionId || '',
        checkoutUrl: existing.paymentCheckoutUrl || `/checkout/success?orderId=${existing.id}&guestToken=${encodeURIComponent(guestAccessToken)}`,
      });
    }
  }

  const pricing = calculateServerOrderPricing(store, items, promoCode, {
    buyerEmail: email,
    rawPacks: packs,
  });
  if (!pricing.ok) {
    return res.status(400).json({ error: pricing.error });
  }

  const authUser = extractAuthenticatedUser(req, store);
  const orderId = crypto.randomUUID();
  const orderCode = `MRY-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const newOrder = {
    id: orderId,
    userId: authUser ? authUser.id : undefined,
    isGuest: !authUser,
    idempotencyKey: cleanIdem || undefined,
    orderCode,
    type: 'order',
    artistName: clampText(artistName, 80),
    email: clampText(email, 120).toLowerCase(),
    socialHandle: clampText(socialHandle, 80),
    contactChannel: clampText(contactChannel, 30) || 'telegram',
    notes: clampText(notes, 600),
    items: pricing.items,
    subtotal: pricing.subtotal,
    discount: pricing.discount,
    total: pricing.total,
    promoCode: pricing.appliedPromoCode || undefined,
    dealLabel: pricing.appliedDealLabel || undefined,
    paymentProvider: provider,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  const guestAccessToken = signGuestOrderAccessToken(orderId, newOrder.email, store.authSecret);
  const siteUrl = resolveSiteUrl(req);
  const session = await createProviderCheckoutSession({
    provider,
    order: newOrder,
    siteUrl,
    guestAccessToken,
    storeSecret: store.authSecret,
  });
  if (!session.ok) {
    return res.status(502).json({ error: session.error });
  }

  newOrder.paymentSessionId = session.sessionId;
  newOrder.paymentCheckoutUrl = session.checkoutUrl;

  await mutateStore((s) => {
    s.orders.unshift(newOrder);
    if (pricing.appliedPromoCode) {
      const p = (s.promoCodes || []).find(
        (x) => String(x.code).toUpperCase() === pricing.appliedPromoCode
      );
      if (p) p.usedCount = (Number(p.usedCount) || 0) + 1;
    }
    recordDailyMetric(s, { newOrder: true, checkoutStart: true });
    return s;
  });

  return res.status(201).json({
    order: newOrder,
    guestAccessToken,
    provider: session.provider,
    sessionId: session.sessionId,
    checkoutUrl: session.checkoutUrl,
  });
});

app.post('/api/payments/webhook/:provider', async (req, res) => {
  const { provider } = req.params;
  const store = readStore();
  const rawBody = JSON.stringify(req.body || {});

  if (provider === 'sandbox') {
    const sig = String(req.headers['x-miray-sandbox-signature'] || '');
    if (!verifySandboxWebhook(rawBody, sig, store.authSecret)) {
      return res.status(401).json({ error: 'Invalid sandbox webhook signature.' });
    }
    const { eventId, orderId, status } = req.body || {};
    if (!orderId || !['paid', 'failed', 'cancelled', 'refunded'].includes(status)) {
      return res.status(400).json({ error: 'Invalid sandbox webhook payload.' });
    }
    const result = await applyVerifiedPaymentStatus({
      orderId,
      targetStatus: status,
      eventId: String(eventId || `sbx:${orderId}:${status}`),
      provider: 'sandbox',
      req,
    });
    if (!result.updatedOrder) return res.status(404).json({ error: 'Order not found.' });
    return res.json({
      received: true,
      alreadyProcessed: result.alreadyProcessed,
      orderStatus: result.updatedOrder.status,
    });
  }

  if (provider === 'stripe') {
    const secret = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
    const sig = String(req.headers['stripe-signature'] || '');
    if (!secret || !verifyStripeWebhookSignature(rawBody, sig, secret)) {
      return res.status(401).json({ error: 'Invalid Stripe webhook signature.' });
    }
    const event = req.body || {};
    const orderId = event?.data?.object?.metadata?.orderId || event?.data?.object?.client_reference_id;
    let targetStatus = null;
    if (event.type === 'checkout.session.completed' && event?.data?.object?.payment_status === 'paid') {
      targetStatus = 'paid';
    } else if (event.type === 'checkout.session.expired') {
      targetStatus = 'cancelled';
    } else if (event.type === 'charge.refunded') {
      targetStatus = 'refunded';
    } else if (event.type === 'payment_intent.payment_failed') {
      targetStatus = 'failed';
    }
    if (orderId && targetStatus) {
      await applyVerifiedPaymentStatus({
        orderId,
        targetStatus,
        eventId: String(event.id || `stripe:${orderId}:${targetStatus}`),
        provider: 'stripe',
        req,
      });
    }
    return res.json({ received: true });
  }

  if (provider === 'yookassa') {
    const event = req.body || {};
    const orderId = event?.object?.metadata?.orderId;
    const paymentId = event?.object?.id;
    if (!orderId || !paymentId || !process.env.YOOKASSA_SHOP_ID || !process.env.YOOKASSA_SECRET_KEY) {
      return res.status(400).json({ error: 'YooKassa webhook verification failed.' });
    }
    // Verify authoritative payment status directly against YooKassa API
    const auth = Buffer.from(`${process.env.YOOKASSA_SHOP_ID}:${process.env.YOOKASSA_SECRET_KEY}`).toString('base64');
    const verifyRes = await fetch(`https://api.yookassa.ru/v3/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(10000),
    });
    const verified = await verifyRes.json();
    let targetStatus = null;
    if (verified.status === 'succeeded') targetStatus = 'paid';
    else if (verified.status === 'canceled') targetStatus = 'cancelled';
    if (targetStatus) {
      await applyVerifiedPaymentStatus({
        orderId,
        targetStatus,
        eventId: `yookassa:${paymentId}:${targetStatus}`,
        provider: 'yookassa',
        req,
      });
    }
    return res.json({ received: true });
  }

  return res.status(404).json({ error: 'Unknown payment provider.' });
});

app.post('/api/payments/sandbox/complete', orderLimiter, async (req, res) => {
  const { orderId, sessionId, token, outcome = 'paid' } = req.body || {};
  const store = readStore();
  if (!getConfiguredPaymentProviders(store).sandboxReady) {
    return res.status(403).json({ error: 'Sandbox payment mode is disabled.' });
  }
  if (!['paid', 'failed', 'cancelled'].includes(outcome)) {
    return res.status(400).json({ error: 'Invalid sandbox outcome.' });
  }
  const order = store.orders.find((o) => o.id === orderId && o.paymentSessionId === sessionId);
  if (!order) {
    return res.status(404).json({ error: 'Sandbox session not found.' });
  }
  if (!verifySignedToken(`sandbox-session:${orderId}:${sessionId}`, String(token || ''), store.authSecret)) {
    return res.status(403).json({ error: 'Invalid sandbox session token.' });
  }

  const webhookPayload = {
    eventId: `sbx-evt:${orderId}:${sessionId}:${outcome}`,
    orderId,
    status: outcome,
  };
  const raw = JSON.stringify(webhookPayload);
  const sig = signSandboxWebhook(raw, store.authSecret);
  if (!verifySandboxWebhook(raw, sig, store.authSecret)) {
    return res.status(500).json({ error: 'Webhook signing error.' });
  }

  const result = await applyVerifiedPaymentStatus({
    orderId,
    targetStatus: outcome,
    eventId: webhookPayload.eventId,
    provider: 'sandbox',
    req,
  });

  return res.json({
    ok: true,
    status: result.updatedOrder?.status || outcome,
    alreadyProcessed: result.alreadyProcessed,
  });
});

app.get('/api/payments/order-status/:orderId', (req, res) => {
  const { orderId } = req.params;
  const guestToken = String(req.query.guestToken || '');
  const store = readStore();
  const order = store.orders.find((o) => o.id === orderId);
  if (!order) return res.status(404).json({ error: 'Order not found.' });

  const authUser = extractAuthenticatedUser(req, store);
  const isOwner =
    (authUser &&
      (order.userId === authUser.id ||
        (authUser.email && order.email && authUser.email.toLowerCase() === order.email.toLowerCase()))) ||
    verifyGuestOrderAccessToken(order.id, order.email, guestToken, store.authSecret);

  if (!isOwner) {
    return res.status(401).json({ error: 'Unauthorized to view this order status.' });
  }

  const enriched = enrichOrderWithDownloads(order, store.beats, store.authSecret);
  return res.json({ order: enriched });
});

app.post('/api/beats/:id/play', async (req, res) => {
  const { id } = req.params;
  const store = readStore();
  const existing = store.beats.find((b) => b.id === id);
  if (!existing) {
    return res.status(404).json({ error: 'Beat not found' });
  }
  if (!shouldCountEngagement(req, 'play', id)) {
    return res.json({ id: existing.id, plays: Number(existing.plays) || 0 });
  }

  const listenerHash = crypto
    .createHash('sha256')
    .update(`${new Date().toISOString().slice(0, 10)}::${getClientIp(req)}`)
    .digest('hex')
    .slice(0, 16);

  let updatedBeat = null;
  await mutateStore(
    (s) => {
      const beat = s.beats.find((b) => b.id === id);
      if (beat) {
        beat.plays = (Number(beat.plays) || 0) + 1;
        updatedBeat = beat;
        recordDailyMetric(s, { play: true, listenerHash });
      }
      return s;
    },
    { syncRemote: false }
  );
  if (!updatedBeat) {
    return res.status(404).json({ error: 'Beat not found' });
  }
  return res.json({ id: updatedBeat.id, plays: updatedBeat.plays });
});

app.post('/api/beats/:id/cart-add', async (req, res) => {
  const { id } = req.params;
  if (!shouldCountEngagement(req, 'cart', id)) {
    return res.json({ ok: true });
  }
  let found = false;
  await mutateStore(
    (store) => {
      const beat = store.beats.find((b) => b.id === id);
      if (beat) {
        beat.cartAddsCount = (Number(beat.cartAddsCount) || 0) + 1;
        recordDailyMetric(store, { cartAdd: true });
        found = true;
      }
      return store;
    },
    { syncRemote: false }
  );
  return res.json({ ok: found });
});

app.post('/api/auth/favorites/:beatId', requireUser, async (req, res) => {
  const { beatId } = req.params;
  let favorited = false;
  let likesCount = 0;
  let favoriteBeatIds = [];
  let beatExists = false;

  await mutateStore((store) => {
    const beat = store.beats.find((b) => b.id === beatId);
    if (!beat) return store;
    beatExists = true;

    const user = store.users.find((u) => u.id === req.user.id);
    if (!user) return store;

    const current = new Set(Array.isArray(user.favoriteBeatIds) ? user.favoriteBeatIds : []);
    if (current.has(beatId)) {
      current.delete(beatId);
      favorited = false;
    } else {
      current.add(beatId);
      favorited = true;
    }
    user.favoriteBeatIds = [...current];
    favoriteBeatIds = user.favoriteBeatIds;

    // Recalculate exact likesCount for this beat from users
    likesCount = store.users.reduce(
      (acc, u) =>
        acc + (Array.isArray(u.favoriteBeatIds) && u.favoriteBeatIds.includes(beatId) ? 1 : 0),
      0
    );
    beat.likesCount = likesCount;
    return store;
  });

  if (!beatExists) {
    return res.status(404).json({ error: 'Beat not found.' });
  }
  return res.json({ beatId, favorited, likesCount, favoriteBeatIds });
});

app.post('/api/promos/validate', promoLimiter, (req, res) => {
  const { code, subtotal, items = [] } = req.body || {};
  const store = readStore();
  const result = evaluatePromoCodeV2(store, clampText(code, 32), items, subtotal);
  if (!result.ok) {
    return res.status(400).json({ error: result.error });
  }
  return res.json({
    valid: true,
    code: result.promo.code,
    discountType: result.promo.discountType,
    value: result.promo.value,
    discountAmount: result.discountAmount,
    finalTotal: result.finalTotal,
  });
});

app.post('/api/orders', orderLimiter, async (req, res) => {
  const storeSnapshot = readStore();
  const authedUser = extractAuthenticatedUser(req, storeSnapshot);

  const {
    type = 'order',
    artistName,
    email,
    socialHandle = '',
    contactChannel = 'telegram',
    notes = '',
    items = [],
    packs = [],
    promoCode = '',
    customBrief = null,
    idempotencyKey = '',
    website = '', // anti-spam honeypot
  } = req.body || {};

  if (String(website || '').trim()) {
    return res.status(400).json({ error: 'Spam check failed.' });
  }

  // Idempotency protection: avoid duplicate orders from double clicks or retries
  const cleanIdempotency = clampText(idempotencyKey, 80);
  if (cleanIdempotency) {
    const existingOrder = storeSnapshot.orders.find(
      (o) => o.idempotencyKey && o.idempotencyKey === cleanIdempotency
    );
    if (existingOrder) {
      const guestAccessToken = signGuestOrderAccessToken(
        existingOrder.id,
        existingOrder.email,
        storeSnapshot.authSecret
      );
      return res.status(200).json({ order: existingOrder, guestAccessToken, deduplicated: true });
    }
  }

  const finalArtistName = clampText(artistName || authedUser?.artistName, 80);
  const finalEmail = clampText(email || authedUser?.email, 160);
  const finalSocial = clampText(socialHandle || authedUser?.socialHandle, 80);
  const normalizedType =
    type === 'exclusive_offer'
      ? 'exclusive_offer'
      : type === 'custom_beat'
      ? 'custom_beat'
      : 'order';

  if (!finalArtistName) {
    return res.status(400).json({ error: 'Artist / Stage Name is required.' });
  }
  if (
    !finalEmail ||
    (normalizedType !== 'custom_beat' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(finalEmail))
  ) {
    if (normalizedType === 'custom_beat' && !finalSocial) {
      return res.status(400).json({ error: 'Please provide an email or Telegram handle.' });
    }
    if (normalizedType !== 'custom_beat') {
      return res.status(400).json({ error: 'A valid email is required for file & license delivery.' });
    }
  }

  let normalizedItems = [];
  let sanitizedBrief = null;
  let computedSubtotal = 0;
  let finalDiscount = 0;
  let finalTotal = 0;
  let appliedPromoCode = '';
  let appliedDealLabel = '';

  if (normalizedType === 'custom_beat') {
    const style = clampText(customBrief?.style, 160);
    const bpmMood = clampText(customBrief?.bpmMood, 100);
    const references = clampText(customBrief?.references, 500);
    const budget = clampText(customBrief?.budget, 100);
    const deadline = clampText(customBrief?.deadline, 100);
    if (!style) {
      return res.status(400).json({ error: 'Please describe the desired beat style / genre.' });
    }
    sanitizedBrief = { style, bpmMood, references, budget, deadline };
    const numericBudget = Number(String(budget).replace(/[^0-9.]/g, '')) || 0;
    normalizedItems = [
      {
        beatId: 'custom',
        beatTitle: `Custom Beat — ${style.slice(0, 48)}`,
        licenseKey: 'exclusive',
        licenseName: 'Custom Production',
        price: numericBudget,
        isFreeBogo: false,
      },
    ];
    computedSubtotal = numericBudget;
    finalTotal = numericBudget;
  } else if (normalizedType === 'exclusive_offer') {
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Exclusive offer must reference a beat.' });
    }
    const first = items[0];
    const beat = storeSnapshot.beats.find((b) => b.id === String(first.beatId || ''));
    const offerPrice = Math.max(50, Math.min(100_000, Number(first.price) || 0));
    normalizedItems = [
      {
        beatId: beat ? beat.id : clampText(first.beatId, 80),
        beatTitle: beat ? beat.title : clampText(first.beatTitle || 'Exclusive Beat', 120),
        licenseKey: 'exclusive',
        licenseName: 'Exclusive Rights Offer',
        price: offerPrice,
        isFreeBogo: false,
      },
    ];
    computedSubtotal = offerPrice;
    finalTotal = offerPrice;
  } else {
    const hasBeats = Array.isArray(items) && items.length > 0;
    const hasPacks = Array.isArray(packs) && packs.length > 0;
    if (!hasBeats && !hasPacks) {
      return res.status(400).json({ error: 'Order must contain at least one beat or pack.' });
    }
    if ((items?.length || 0) + (packs?.length || 0) > 30) {
      return res.status(400).json({ error: 'Order cannot exceed 30 items at once.' });
    }

    // Authoritative server-side pricing, bundle deals & promo code validation (prevents price tampering & stacking)
    const pricing = calculateServerOrderPricing(storeSnapshot, items, promoCode, {
      buyerEmail: finalEmail,
      rawPacks: packs,
    });
    if (!pricing.ok) {
      return res.status(400).json({ error: pricing.error });
    }
    normalizedItems = pricing.items;
    computedSubtotal = pricing.subtotal;
    finalDiscount = pricing.discount;
    finalTotal = pricing.total;
    appliedPromoCode = pricing.appliedPromoCode;
    appliedDealLabel = pricing.appliedDealLabel;
  }

  const orderCode = `MRY-${crypto.randomBytes(2).toString('hex').toUpperCase()}${Math.floor(
    10 + Math.random() * 89
  )}`;

  const newOrder = {
    id: crypto.randomUUID(),
    userId: authedUser?.id || undefined,
    isGuest: !authedUser,
    idempotencyKey: cleanIdempotency || undefined,
    orderCode,
    type: normalizedType,
    artistName: finalArtistName,
    email: finalEmail,
    socialHandle: finalSocial,
    contactChannel: clampText(contactChannel, 32) || 'telegram',
    notes: clampText(notes, 1000),
    items: normalizedItems,
    subtotal: computedSubtotal,
    discount: finalDiscount,
    total: finalTotal,
    promoCode: appliedPromoCode || undefined,
    dealLabel: appliedDealLabel || undefined,
    customBrief: sanitizedBrief || undefined,
    status: 'new',
    createdAt: new Date().toISOString(),
  };

  let latestStore = null;
  await mutateStore((store) => {
    store.orders.unshift(newOrder);
    recordDailyMetric(store, { newOrder: true });
    if (appliedPromoCode) {
      const p = (store.promoCodes || []).find(
        (item) => String(item.code || '').toUpperCase() === appliedPromoCode
      );
      if (p) {
        p.usedCount = (Number(p.usedCount) || 0) + 1;
      }
    }
    latestStore = store;
    return store;
  });

  // Fire-and-forget instant Telegram alert to producer
  if (latestStore) {
    sendTelegramOrderAlert(latestStore, newOrder, getRequestOrigin(req)).catch((err) => {
      console.warn('[MIRAY STORE TG ALERT] Failed:', err.message);
    });
  }

  const guestAccessToken = signGuestOrderAccessToken(
    newOrder.id,
    newOrder.email,
    latestStore?.authSecret || storeSnapshot.authSecret
  );

  return res.status(201).json({ order: newOrder, guestAccessToken });
});

// ==================== ADMIN AUTH & ROUTES ====================

app.post('/api/admin/login', adminLoginLimiter, (req, res) => {
  const { password } = req.body || {};
  const candidate = String(password ?? '').slice(0, 128);
  const store = readStore();
  const expectedPassword = String(process.env.ADMIN_PASSWORD || store.settings.adminPassword || '');
  if (!candidate || !expectedPassword || !safeEqualStrings(candidate, expectedPassword)) {
    return res.status(401).json({ error: 'Invalid admin password.' });
  }
  if (activeTokens.size >= MAX_ADMIN_SESSIONS) {
    const oldest = activeTokens.keys().next().value;
    if (oldest !== undefined) activeTokens.delete(oldest);
  }
  const token = crypto.randomBytes(24).toString('hex');
  activeTokens.set(token, Date.now() + ADMIN_SESSION_TTL_MS);
  return res.json({ token });
});

app.post('/api/admin/logout', (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (token) activeTokens.delete(token);
  res.json({ ok: true });
});

app.post('/api/admin/reauth', adminLoginLimiter, requireAdmin, async (req, res) => {
  const { password = '' } = req.body || {};
  const candidate = String(password || '').slice(0, 128);
  if (!candidate) {
    return res.status(400).json({ error: 'Password is required for re-verification.' });
  }
  const store = readStore();
  const expectedAdminPw = String(process.env.ADMIN_PASSWORD || store.settings.adminPassword || '');
  let verified = Boolean(expectedAdminPw && safeEqualStrings(candidate, expectedAdminPw));

  if (!verified && req.adminAuth?.mode === 'owner_profile' && req.adminAuth.userId) {
    const ownerUser = (store.users || []).find((u) => u.id === req.adminAuth.userId);
    if (ownerUser?.passwordHash) {
      verified = await verifyPassword(candidate, ownerUser.passwordHash);
    }
  }

  if (!verified) {
    return res.status(401).json({ error: 'Re-verification failed. Invalid password.' });
  }
  return res.json({ ok: true, reverifiedAt: new Date().toISOString() });
});

app.get('/api/admin/overview', requireAdmin, (req, res) => {
  const store = readStore();
  const rawRange = String(req.query.range || '30d');
  const range = ['today', '7d', '30d', '90d', 'all'].includes(rawRange) ? rawRange : '30d';
  const totalPlays = store.beats.reduce((sum, b) => sum + (Number(b.plays) || 0), 0);
  const totalLikes = store.beats.reduce((sum, b) => sum + (Number(b.likesCount) || 0), 0);
  const totalCartAdds = store.beats.reduce((sum, b) => sum + (Number(b.cartAddsCount) || 0), 0);
  const newOrdersCount = store.orders.filter((o) => o.status === 'new').length;
  const exclusiveOffersCount = store.orders.filter((o) => o.type === 'exclusive_offer').length;
  const customInquiriesCount = store.orders.filter((o) => o.type === 'custom_beat').length;

  const rangeCutoffMs =
    range === 'today'
      ? new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z').getTime()
      : range === '7d'
      ? Date.now() - 7 * 86400_000
      : range === '30d'
      ? Date.now() - 30 * 86400_000
      : range === '90d'
      ? Date.now() - 90 * 86400_000
      : 0;

  const rangedOrders =
    rangeCutoffMs > 0
      ? store.orders.filter((o) => new Date(o.createdAt).getTime() >= rangeCutoffMs)
      : store.orders;
  const paidOrders = rangedOrders.filter((o) => o.status === 'paid' || o.status === 'delivered');
  const totalRevenue = paidOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);

  // Per-beat order count & revenue analytics
  const beatOrdersMap = new Map();
  const beatRevenueMap = new Map();
  for (const order of store.orders) {
    const isPaid = order.status === 'paid' || order.status === 'delivered';
    for (const item of order.items || []) {
      if (!item.beatId || item.beatId === 'custom') continue;
      beatOrdersMap.set(item.beatId, (beatOrdersMap.get(item.beatId) || 0) + 1);
      if (isPaid) {
        beatRevenueMap.set(
          item.beatId,
          (beatRevenueMap.get(item.beatId) || 0) + (Number(item.price) || 0)
        );
      }
    }
  }

  const topBeats = store.beats
    .map((b) => {
      const plays = Number(b.plays) || 0;
      const likesCount = Number(b.likesCount) || 0;
      const cartAddsCount = Number(b.cartAddsCount) || 0;
      const ordersCount = beatOrdersMap.get(b.id) || 0;
      const revenue = Math.round((beatRevenueMap.get(b.id) || 0) * 100) / 100;
      const resolvedCover = resolveBeatCoverPresentation(b);
      return {
        id: b.id,
        title: b.title,
        coverUrl: resolvedCover.coverThumbUrl || resolvedCover.coverUrl,
        displayCoverUrl: resolvedCover.coverUrl,
        coverThumbUrl: resolvedCover.coverThumbUrl,
        bpm: b.bpm,
        musicalKey: b.musicalKey,
        genre: b.genre,
        plays,
        likesCount,
        cartAddsCount,
        ordersCount,
        revenue,
      };
    })
    .sort((a, b) => {
      const scoreA = a.ordersCount * 20 + a.cartAddsCount * 5 + a.likesCount * 3 + a.plays;
      const scoreB = b.ordersCount * 20 + b.cartAddsCount * 5 + b.likesCount * 3 + b.plays;
      return scoreB - scoreA;
    });

  const dailySeries = buildDailySeries(store, range);
  const uniqueListenersTotal =
    range === 'all'
      ? Object.values(store.dailyStats || {}).reduce(
          (sum, d) => sum + (Array.isArray(d?.uniqueHashes) ? d.uniqueHashes.length : 0),
          0
        )
      : dailySeries.reduce((sum, d) => sum + d.uniqueListeners, 0);
  const visitorsTotal =
    range === 'all'
      ? Object.values(store.dailyStats || {}).reduce(
          (sum, d) => sum + (Array.isArray(d?.visitorHashes) ? d.visitorHashes.length : 0),
          0
        )
      : dailySeries.reduce((sum, d) => sum + d.visitors, 0);
  const checkoutStartsTotal =
    range === 'all'
      ? Object.values(store.dailyStats || {}).reduce(
          (sum, d) => sum + (Number(d?.checkoutStarts) || 0),
          0
        ) || store.orders.length
      : dailySeries.reduce((sum, d) => sum + d.checkoutStarts, 0) || rangedOrders.length;
  const freeDownloadsTotal = store.beats.reduce(
    (sum, b) => sum + (Number(b.freeDownloadsCount) || 0),
    0
  );
  const promoUsageTotal = (store.promoCodes || []).reduce(
    (sum, p) => sum + (Number(p.usedCount) || 0),
    0
  );
  const revenueByLicense = { mp3: 0, wav: 0, stems: 0, unlimited: 0, exclusive: 0 };
  for (const order of paidOrders) {
    for (const item of order.items || []) {
      const k = item.licenseKey;
      if (k && Object.prototype.hasOwnProperty.call(revenueByLicense, k)) {
        revenueByLicense[k] = Math.round((revenueByLicense[k] + (Number(item.price) || 0)) * 100) / 100;
      }
    }
  }

  // Real listen-time & completion stats
  const ls = store.listenStats || { totalSeconds: 0, sessions: 0, completedSessions: 0 };
  const avgListenSeconds = ls.sessions > 0 ? Math.round(ls.totalSeconds / ls.sessions) : 0;
  const completionRate =
    ls.sessions > 0 ? Math.round((ls.completedSessions / ls.sessions) * 100) : 0;

  // Real search insights
  const popularSearches = Object.entries(store.searchStats || {})
    .map(([term, count]) => ({ term, count: Number(count) || 0 }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);
  const zeroResultSearches = Object.entries(store.zeroResultSearches || {})
    .map(([term, count]) => ({ term, count: Number(count) || 0 }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  // Real genre & BPM breakdown
  const genreMap = new Map();
  const bpmMap = new Map();
  for (const b of store.beats) {
    if (b.status === 'draft' || b.status === 'archived') continue;
    const g = String(b.genre || 'Trap').trim();
    const gCur = genreMap.get(g) || { genre: g, count: 0, plays: 0 };
    gCur.count += 1;
    gCur.plays += Number(b.plays) || 0;
    genreMap.set(g, gCur);

    const bpmNum = Number(b.bpm) || 140;
    const bCur = bpmMap.get(bpmNum) || { bpm: bpmNum, count: 0, plays: 0 };
    bCur.count += 1;
    bCur.plays += Number(b.plays) || 0;
    bpmMap.set(bpmNum, bCur);
  }
  const popularGenres = [...genreMap.values()].sort((a, b) => b.plays - a.plays || b.count - a.count).slice(0, 10);
  const popularBpms = [...bpmMap.values()].sort((a, b) => b.plays - a.plays || b.count - a.count).slice(0, 10);

  res.json({
    settings: sanitizePublicSettings(store.settings),
    authConfig: sanitizeAdminAuthConfig(store),
    paymentProviders: getConfiguredPaymentProviders(store),
    licenses: store.licenses,
    promoCodes: store.promoCodes || [],
    demoLeads: (store.demoLeads || []).slice(0, 300),
    demoLeadsCount: (store.demoLeads || []).length,
    packs: store.packs || [],
    metadataHistory: (store.metadataHistory || []).slice(0, 40),
    range,
    beats: [...store.beats]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((b) => {
        const pub = sanitizePublicBeat(b);
        return {
          ...b,
          displayCoverUrl: pub.coverUrl,
          coverThumbUrl: pub.coverThumbUrl,
          coverBakedTypography: pub.coverBakedTypography,
          coverCatalogNo: pub.coverCatalogNo,
          coverGrade: pub.coverGrade,
          coverVersion: pub.coverVersion,
          coverSource: pub.coverSource,
        };
      }),
    orders: store.orders,
    users: store.users.map(sanitizeUser),
    stats: {
      totalBeats: store.beats.length,
      activeBeats: store.beats.filter((b) => b.status === 'active').length,
      totalPlays,
      totalLikes,
      totalCartAdds,
      uniqueListenersTotal,
      visitorsTotal,
      checkoutStartsTotal,
      freeDownloadsTotal,
      promoUsageTotal,
      newOrdersCount,
      exclusiveOffersCount,
      customInquiriesCount,
      paidOrdersCount: paidOrders.length,
      totalRevenue,
      totalUsers: store.users.length,
      avgListenSeconds,
      completionRate,
    },
    analytics: {
      range,
      totalPlays,
      totalLikes,
      totalCartAdds,
      uniqueListenersTotal,
      visitorsTotal,
      checkoutStartsTotal,
      freeDownloadsTotal,
      promoUsageTotal,
      revenueByLicense,
      avgListenSeconds,
      completionRate,
      popularSearches,
      zeroResultSearches,
      popularGenres,
      popularBpms,
      totalOrders: rangedOrders.length,
      paidOrdersCount: paidOrders.length,
      customInquiriesCount,
      dailySeries,
      topBeats,
    },
  });
});

app.get('/api/admin/analytics.csv', requireAdmin, (_req, res) => {
  const store = readStore();
  const beatOrdersMap = new Map();
  const beatRevenueMap = new Map();
  for (const order of store.orders) {
    const isPaid = order.status === 'paid' || order.status === 'delivered';
    for (const item of order.items || []) {
      if (!item.beatId || item.beatId === 'custom') continue;
      beatOrdersMap.set(item.beatId, (beatOrdersMap.get(item.beatId) || 0) + 1);
      if (isPaid) {
        beatRevenueMap.set(
          item.beatId,
          (beatRevenueMap.get(item.beatId) || 0) + (Number(item.price) || 0)
        );
      }
    }
  }
  const topBeats = store.beats.map((b) => ({
    id: b.id,
    title: b.title,
    genre: b.genre,
    bpm: b.bpm,
    musicalKey: b.musicalKey,
    plays: Number(b.plays) || 0,
    likesCount: Number(b.likesCount) || 0,
    cartAddsCount: Number(b.cartAddsCount) || 0,
    ordersCount: beatOrdersMap.get(b.id) || 0,
    revenue: Math.round((beatRevenueMap.get(b.id) || 0) * 100) / 100,
  }));
  const csv = buildAnalyticsCsv(store, topBeats);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="miray-store-analytics.csv"');
  return res.send(csv);
});

app.post('/api/admin/beats/:id/feature', requireAdmin, async (req, res) => {
  const { id } = req.params;
  let found = false;
  await mutateStore((store) => {
    const target = store.beats.find((b) => b.id === id);
    if (!target) return store;
    found = true;
    store.settings.featuredBeatId = target.id;
    target.featured = true;
    return store;
  });
  if (!found) return res.status(404).json({ error: 'Beat not found.' });
  return res.json({ ok: true, featuredBeatId: id });
});

// ==================== ADMIN PROMO CODES ====================

app.post('/api/admin/promos', requireAdmin, async (req, res) => {
  const {
    code,
    discountType = 'percent',
    value,
    minSubtotal = 0,
    maxUses = null,
    startDate = null,
    expiresAt = null,
    allowedLicenses = [],
    active = false,
  } = req.body || {};

  const cleanCode = String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');

  if (cleanCode.length < 2 || cleanCode.length > 24) {
    return res
      .status(400)
      .json({ error: 'Promo code must be 2–24 characters (letters, numbers, - or _).' });
  }

  const normalizedType = discountType === 'fixed' ? 'fixed' : 'percent';
  const numValue = Number(value);
  if (!Number.isFinite(numValue) || numValue <= 0) {
    return res.status(400).json({ error: 'Discount value must be greater than 0.' });
  }
  if (normalizedType === 'percent' && numValue > 95) {
    return res.status(400).json({ error: 'Percent discount cannot exceed 95%.' });
  }

  const store = readStore();
  if ((store.promoCodes || []).some((p) => String(p.code).toUpperCase() === cleanCode)) {
    return res.status(409).json({ error: `Promo code "${cleanCode}" already exists.` });
  }

  const parsedMaxUses =
    maxUses !== null && maxUses !== undefined && String(maxUses).trim() !== ''
      ? Math.max(1, Math.floor(Number(maxUses)))
      : null;

  const cleanStart =
    startDate && /^\d{4}-\d{2}-\d{2}$/.test(String(startDate).trim())
      ? String(startDate).trim()
      : null;

  const cleanExpires =
    expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(String(expiresAt).trim())
      ? String(expiresAt).trim()
      : null;

  const cleanLicenses = Array.isArray(allowedLicenses)
    ? allowedLicenses.filter((k) => ['mp3', 'wav', 'stems', 'unlimited'].includes(k))
    : [];

  const promo = {
    id: crypto.randomUUID(),
    code: cleanCode,
    discountType: normalizedType,
    value: Math.round(numValue * 100) / 100,
    minSubtotal: Math.max(0, Math.round((Number(minSubtotal) || 0) * 100) / 100),
    maxUses: parsedMaxUses,
    usedCount: 0,
    startDate: cleanStart,
    expiresAt: cleanExpires,
    allowedLicenses: cleanLicenses,
    active: Boolean(active),
    createdAt: new Date().toISOString(),
  };

  await mutateStore((s) => {
    s.promoCodes = [promo, ...(s.promoCodes || [])];
    return s;
  });

  return res.status(201).json({ promo });
});

app.patch('/api/admin/promos/:id', requireAdmin, async (req, res) => {
  const { id } = req.params;
  let updated = null;

  await mutateStore((s) => {
    const promo = (s.promoCodes || []).find((p) => p.id === id);
    if (!promo) return s;
    if (req.body?.active !== undefined) promo.active = Boolean(req.body.active);
    if (req.body?.value !== undefined) {
      const v = Number(req.body.value);
      if (Number.isFinite(v) && v > 0) promo.value = Math.round(v * 100) / 100;
    }
    if (req.body?.maxUses !== undefined) {
      promo.maxUses =
        req.body.maxUses === null || req.body.maxUses === ''
          ? null
          : Math.max(1, Math.floor(Number(req.body.maxUses)));
    }
    if (req.body?.expiresAt !== undefined) {
      promo.expiresAt =
        req.body.expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.expiresAt).trim())
          ? String(req.body.expiresAt).trim()
          : null;
    }
    updated = promo;
    return s;
  });

  if (!updated) {
    return res.status(404).json({ error: 'Promo code not found.' });
  }
  return res.json({ promo: updated });
});

app.delete('/api/admin/promos/:id', requireAdmin, async (req, res) => {
  const { id } = req.params;
  let removed = false;

  await mutateStore((s) => {
    const before = (s.promoCodes || []).length;
    s.promoCodes = (s.promoCodes || []).filter((p) => p.id !== id);
    removed = s.promoCodes.length !== before;
    return s;
  });

  if (!removed) {
    return res.status(404).json({ error: 'Promo code not found.' });
  }
  return res.json({ ok: true });
});

app.post(
  '/api/beats',
  requireAdmin,
  upload.fields([
    { name: 'audio', maxCount: 1 },
    { name: 'cover', maxCount: 1 },
    { name: 'demoAudio', maxCount: 1 },
    { name: 'masterMp3', maxCount: 1 },
    { name: 'masterWav', maxCount: 1 },
    { name: 'masterStems', maxCount: 1 },
    { name: 'masterMidi', maxCount: 1 },
  ]),
  async (req, res) => {
    const files = req.files || {};
    const audioFile = files.audio?.[0];
    const coverFile = files.cover?.[0];
    const demoAudioFile = files.demoAudio?.[0];

    if (!audioFile) {
      return res.status(400).json({ error: 'Audio file (MP3/WAV) is required.' });
    }

    const body = req.body || {};
    const title = String(body.title || '').trim();
    if (!title) {
      return res.status(400).json({ error: 'Beat title is required.' });
    }

    const bpm = Math.max(40, Math.min(240, Number(body.bpm) || 140));
    const musicalKey = String(body.musicalKey || 'C Min').trim();
    const genre = String(body.genre || 'Trap').trim();
    const mood = String(body.mood || 'Dark').trim();
    const tagsParsed = parseJsonSafe(body.tags, null);
    const tags = Array.isArray(tagsParsed)
      ? tagsParsed.map((t) => String(t).trim()).filter(Boolean)
      : String(body.tags || '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);

    const store = readStore();
    const defaultPrices = {
      mp3: store.licenses.find((l) => l.key === 'mp3')?.price ?? 29.99,
      wav: store.licenses.find((l) => l.key === 'wav')?.price ?? 49.99,
      stems: store.licenses.find((l) => l.key === 'stems')?.price ?? 99.99,
      unlimited: store.licenses.find((l) => l.key === 'unlimited')?.price ?? 199.99,
      exclusive: null,
    };

    const parsedPrices = parseJsonSafe(body.prices, {});
    const prices = {
      mp3: Number(parsedPrices.mp3) || defaultPrices.mp3,
      wav: Number(parsedPrices.wav) || defaultPrices.wav,
      stems: Number(parsedPrices.stems) || defaultPrices.stems,
      unlimited: Number(parsedPrices.unlimited) || defaultPrices.unlimited,
      exclusive:
        parsedPrices.exclusive !== null &&
        parsedPrices.exclusive !== undefined &&
        parsedPrices.exclusive !== ''
          ? Number(parsedPrices.exclusive)
          : null,
    };

    const parsedDelivery = parseJsonSafe(body.deliveryLinks, {});
    const deliveryLinks = {
      mp3Url: String(parsedDelivery?.mp3Url || '').trim(),
      wavUrl: String(parsedDelivery?.wavUrl || '').trim(),
      stemsUrl: String(parsedDelivery?.stemsUrl || '').trim(),
      midiUrl: String(parsedDelivery?.midiUrl || '').trim(),
    };

    const uploadedAudioUrl = await persistUploadedFile(audioFile, 'audio');
    const uploadedDemoUrl = demoAudioFile
      ? await persistUploadedFile(demoAudioFile, 'audio')
      : String(body.demoAudioUrl || '').trim();
    const newBeatId = crypto.randomUUID();
    const initialAssetVersion = 'v1';
    const privateMasters = {};
    const masterVersions = {};
    let stemsMetadata = null;
    for (const [field, kind] of Object.entries(MASTER_FIELD_KIND)) {
      const mFile = files[field]?.[0];
      if (!mFile) continue;
      const saved = await persistPrivateMasterFile(newBeatId, kind, mFile, initialAssetVersion);
      if (saved?.key) {
        privateMasters[kind] = saved.key;
        masterVersions[kind] = initialAssetVersion;
        if (saved.stemsMetadata) stemsMetadata = saved.stemsMetadata;
      }
    }
    const existingCoverUrl = String(body.existingCoverUrl || '').trim();
    const isValidExistingCover =
      existingCoverUrl.startsWith('/uploads/') ||
      existingCoverUrl.startsWith('/covers-ah/') ||
      existingCoverUrl.startsWith('https://') ||
      existingCoverUrl.startsWith('http://');
    const autoCoverFields = buildNewBeatAutoCoverFields(newBeatId, title);
    const coverFields = coverFile
      ? {
          coverUrl: await persistUploadedFile(coverFile, 'covers'),
          coverSource: 'manual',
          coverVersion: `m-${Date.now()}`,
          coverBakedTypography: true,
        }
      : isValidExistingCover
      ? {
          coverUrl: existingCoverUrl,
          coverSource: existingCoverUrl.startsWith('/covers-ah/') ? 'after_hours_auto' : 'manual',
          coverVersion: existingCoverUrl.startsWith('/covers-ah/') ? autoCoverFields.coverVersion : `m-${Date.now()}`,
          coverBakedTypography: !existingCoverUrl.startsWith('/covers-ah/v1/motifs/'),
        }
      : autoCoverFields;

    const parseListField = (rawVal) => {
      const parsed = parseJsonSafe(rawVal, null);
      if (Array.isArray(parsed)) return parsed.map((x) => String(x).trim()).filter(Boolean);
      if (typeof rawVal === 'string') {
        return rawVal
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
      }
      return [];
    };

    const parsedMarkers = parseJsonSafe(body.markers, []);
    const sanitizedMarkers = Array.isArray(parsedMarkers)
      ? parsedMarkers
          .filter((m) => m && Number.isFinite(Number(m.time)) && Number(m.time) >= 0)
          .slice(0, 24)
          .map((m) => ({
            id: String(m.id || crypto.randomUUID()),
            type: ['intro', 'drop', 'hook', 'verse', 'switch', 'outro'].includes(m.type)
              ? m.type
              : 'drop',
            label: clampText(m.label || m.type || 'Drop', 32),
            time: Math.round(Number(m.time) * 10) / 10,
          }))
      : [];

    const dropTimeVal =
      body.dropTime !== undefined && body.dropTime !== null && String(body.dropTime).trim() !== '' && Number(body.dropTime) > 0
        ? Math.round(Number(body.dropTime) * 10) / 10
        : null;
    const previewStartVal =
      body.previewStart !== undefined && body.previewStart !== null && String(body.previewStart).trim() !== '' && Number(body.previewStart) >= 0
        ? Math.round(Number(body.previewStart) * 10) / 10
        : null;
    const energyVal =
      body.energy !== undefined && body.energy !== null && String(body.energy).trim() !== '' && Number.isFinite(Number(body.energy))
        ? Math.max(1, Math.min(10, Math.round(Number(body.energy))))
        : null;

    const newBeat = {
      id: newBeatId,
      slug: slugifyBeatTitle(title, newBeatId),
      title,
      producer: String(body.producer || store.settings.storeName).trim(),
      description: clampText(body.description, 800),
      bpm,
      musicalKey,
      genre,
      secondaryGenres: parseListField(body.secondaryGenres),
      typeBeat: clampText(body.typeBeat, 80),
      mood,
      energy: energyVal,
      primaryInstrument: clampText(body.primaryInstrument, 60),
      secondaryInstruments: parseListField(body.secondaryInstruments),
      tags,
      duration: Math.max(1, Number(body.duration) || 120),
      dropTime: dropTimeVal,
      previewStart: previewStartVal,
      markers: sanitizedMarkers,
      audioFormat: clampText(body.audioFormat || path.extname(audioFile.originalname || '').replace('.', '').toUpperCase(), 16),
      audioBitrate: Number.isFinite(Number(body.audioBitrate)) ? Number(body.audioBitrate) : null,
      audioSampleRate: Number.isFinite(Number(body.audioSampleRate)) ? Number(body.audioSampleRate) : null,
      audioUrl: uploadedAudioUrl,
      demoAudioUrl: uploadedDemoUrl,
      ...coverFields,
      waveform: normalizeWaveform(body.waveform),
      prices,
      deliveryLinks,
      privateMasters,
      assetVersion: initialAssetVersion,
      masterVersions,
      ...(stemsMetadata ? { stemsMetadata } : {}),
      featured: body.featured === 'true' || body.featured === true,
      freeDownload: body.freeDownload === 'true' || body.freeDownload === true,
      status: ['active', 'sold', 'draft', 'archived'].includes(body.status) ? body.status : 'active',
      plays: 0,
      likesCount: 0,
      cartAddsCount: 0,
      freeDownloadsCount: 0,
      createdAt: new Date().toISOString(),
    };

    await mutateStore((s) => {
      s.beats.unshift(newBeat);
      return s;
    });
    clearAssetReadinessCache();

    return res.status(201).json({
      beat: {
        ...newBeat,
        displayCoverUrl: resolveBeatCoverPresentation(newBeat).coverUrl,
      },
    });
  }
);

app.put(
  '/api/beats/:id',
  requireAdmin,
  upload.fields([
    { name: 'audio', maxCount: 1 },
    { name: 'cover', maxCount: 1 },
    { name: 'demoAudio', maxCount: 1 },
    { name: 'masterMp3', maxCount: 1 },
    { name: 'masterWav', maxCount: 1 },
    { name: 'masterStems', maxCount: 1 },
    { name: 'masterMidi', maxCount: 1 },
  ]),
  async (req, res) => {
    const { id } = req.params;
    const files = req.files || {};
    const audioFile = files.audio?.[0];
    const coverFile = files.cover?.[0];
    const demoAudioFile = files.demoAudio?.[0];
    const body = req.body || {};

    const uploadedAudioUrl = audioFile ? await persistUploadedFile(audioFile, 'audio') : null;
    const uploadedCoverUrl = coverFile ? await persistUploadedFile(coverFile, 'covers') : null;
    const uploadedDemoUrl = demoAudioFile ? await persistUploadedFile(demoAudioFile, 'audio') : null;

    const prevStoreSnap = readStore();
    const prevBeat = prevStoreSnap.beats.find((b) => b.id === id);
    const hasAnyMasterUpload = Object.keys(MASTER_FIELD_KIND).some((f) => Boolean(files[f]?.[0]));
    const nextMasterVersion = hasAnyMasterUpload ? `v${Date.now()}` : prevBeat?.assetVersion || 'v1';
    const uploadedMasters = {};
    let uploadedStemsMeta = null;
    if (prevBeat && hasAnyMasterUpload) {
      for (const [field, kind] of Object.entries(MASTER_FIELD_KIND)) {
        const mFile = files[field]?.[0];
        if (!mFile) continue;
        const saved = await persistPrivateMasterFile(prevBeat.id, kind, mFile, nextMasterVersion);
        if (saved?.key) {
          uploadedMasters[kind] = saved.key;
          if (saved.stemsMetadata) uploadedStemsMeta = saved.stemsMetadata;
        }
      }
    }

    let updatedBeat = null;
    let oldAudioUrl = null;
    let oldCoverUrl = null;

    await mutateStore((store) => {
      const idx = store.beats.findIndex((b) => b.id === id);
      if (idx === -1) return store;

      const existing = store.beats[idx];
      oldAudioUrl = existing.audioUrl;
      oldCoverUrl = existing.coverUrl;

      const tagsParsed = parseJsonSafe(body.tags, null);
      const tags =
        tagsParsed !== null && Array.isArray(tagsParsed)
          ? tagsParsed.map((t) => String(t).trim()).filter(Boolean)
          : body.tags !== undefined
          ? String(body.tags)
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
          : existing.tags;

      const parsedPrices = parseJsonSafe(body.prices, null);
      const prices = parsedPrices
        ? {
            mp3: Number(parsedPrices.mp3) || existing.prices.mp3,
            wav: Number(parsedPrices.wav) || existing.prices.wav,
            stems: Number(parsedPrices.stems) || existing.prices.stems,
            unlimited: Number(parsedPrices.unlimited) || existing.prices.unlimited,
            exclusive:
              parsedPrices.exclusive !== null &&
              parsedPrices.exclusive !== undefined &&
              parsedPrices.exclusive !== ''
                ? Number(parsedPrices.exclusive)
                : null,
          }
        : existing.prices;

      const parsedDelivery = parseJsonSafe(body.deliveryLinks, null);
      const deliveryLinks = parsedDelivery
        ? {
            mp3Url: String(parsedDelivery.mp3Url || '').trim(),
            wavUrl: String(parsedDelivery.wavUrl || '').trim(),
            stemsUrl: String(parsedDelivery.stemsUrl || '').trim(),
            midiUrl: String(parsedDelivery.midiUrl ?? existing.deliveryLinks?.midiUrl ?? '').trim(),
          }
        : existing.deliveryLinks || { mp3Url: '', wavUrl: '', stemsUrl: '', midiUrl: '' };

      const nextPrivateMasters = { ...(existing.privateMasters || {}), ...uploadedMasters };
      const nextMasterVersions = { ...(existing.masterVersions || {}) };
      for (const kind of Object.keys(uploadedMasters)) {
        nextMasterVersions[kind] = existing.assetVersion || 'v1';
      }
      for (const kind of ['mp3', 'wav', 'stems', 'midi']) {
        const clearFlag = body[`clearMaster${kind[0].toUpperCase()}${kind.slice(1)}`];
        if (clearFlag === 'true' || clearFlag === true) {
          delete nextPrivateMasters[kind];
          delete nextMasterVersions[kind];
        }
      }

      const parseOptList = (rawVal, fallback) => {
        if (rawVal === undefined) return fallback;
        const parsed = parseJsonSafe(rawVal, null);
        if (Array.isArray(parsed)) return parsed.map((x) => String(x).trim()).filter(Boolean);
        return String(rawVal)
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
      };

      const parsedMarkers =
        body.markers !== undefined ? parseJsonSafe(body.markers, null) : null;
      const nextMarkers = Array.isArray(parsedMarkers)
        ? parsedMarkers
            .filter((m) => m && Number.isFinite(Number(m.time)) && Number(m.time) >= 0)
            .slice(0, 24)
            .map((m) => ({
              id: String(m.id || crypto.randomUUID()),
              type: ['intro', 'drop', 'hook', 'verse', 'switch', 'outro'].includes(m.type)
                ? m.type
                : 'drop',
              label: clampText(m.label || m.type || 'Drop', 32),
              time: Math.round(Number(m.time) * 10) / 10,
            }))
        : existing.markers || [];

      const nextDropTime =
        body.dropTime !== undefined
          ? body.dropTime === '' || body.dropTime === null || Number(body.dropTime) <= 0
            ? null
            : Math.round(Number(body.dropTime) * 10) / 10
          : existing.dropTime ?? null;

      const nextPreviewStart =
        body.previewStart !== undefined
          ? body.previewStart === '' || body.previewStart === null || Number(body.previewStart) < 0
            ? null
            : Math.round(Number(body.previewStart) * 10) / 10
          : existing.previewStart ?? null;

      const nextEnergy =
        body.energy !== undefined
          ? body.energy === '' || body.energy === null
            ? null
            : Math.max(1, Math.min(10, Math.round(Number(body.energy))))
          : existing.energy ?? null;

      updatedBeat = {
        ...existing,
        title: body.title ? String(body.title).trim() : existing.title,
        producer: body.producer ? String(body.producer).trim() : existing.producer,
        description:
          body.description !== undefined
            ? clampText(body.description, 800)
            : existing.description || '',
        bpm: body.bpm ? Math.max(40, Math.min(240, Number(body.bpm))) : existing.bpm,
        musicalKey: body.musicalKey ? String(body.musicalKey).trim() : existing.musicalKey,
        genre: body.genre ? String(body.genre).trim() : existing.genre,
        secondaryGenres: parseOptList(body.secondaryGenres, existing.secondaryGenres || []),
        typeBeat:
          body.typeBeat !== undefined ? clampText(body.typeBeat, 80) : existing.typeBeat || '',
        mood: body.mood ? String(body.mood).trim() : existing.mood,
        energy: nextEnergy,
        primaryInstrument:
          body.primaryInstrument !== undefined
            ? clampText(body.primaryInstrument, 60)
            : existing.primaryInstrument || '',
        secondaryInstruments: parseOptList(
          body.secondaryInstruments,
          existing.secondaryInstruments || []
        ),
        tags,
        duration: body.duration ? Math.max(1, Number(body.duration)) : existing.duration,
        dropTime: nextDropTime,
        previewStart: nextPreviewStart,
        markers: nextMarkers,
        availableLicenses:
          body.availableLicenses !== undefined
            ? parseOptList(body.availableLicenses, existing.availableLicenses || [])
            : existing.availableLicenses,
        audioUrl: uploadedAudioUrl || existing.audioUrl,
        demoAudioUrl:
          uploadedDemoUrl ||
          (body.demoAudioUrl !== undefined ? String(body.demoAudioUrl).trim() : existing.demoAudioUrl || ''),
        coverUrl: uploadedCoverUrl || existing.coverUrl,
        ...(uploadedCoverUrl
          ? {
              coverSource: 'manual',
              coverVersion: `m-${Date.now()}`,
              coverBakedTypography: true,
              coverThumbUrl: uploadedCoverUrl,
              coverOriginalUrl: existing.coverOriginalUrl || existing.coverUrl || '',
              coverMigration: undefined,
            }
          : {}),
        waveform: body.waveform ? normalizeWaveform(body.waveform) : existing.waveform,
        prices,
        deliveryLinks,
        privateMasters: nextPrivateMasters,
        masterVersions: nextMasterVersions,
        ...(uploadedStemsMeta ? { stemsMetadata: uploadedStemsMeta } : {}),
        featured:
          body.featured !== undefined
            ? body.featured === 'true' || body.featured === true
            : existing.featured,
        freeDownload:
          body.freeDownload !== undefined
            ? body.freeDownload === 'true' || body.freeDownload === true
            : existing.freeDownload,
        status: ['active', 'sold', 'draft', 'archived'].includes(body.status)
          ? body.status
          : existing.status,
      };

      store.beats[idx] = updatedBeat;
      if (audioFile && oldAudioUrl !== updatedBeat.audioUrl) {
        cleanupUploadIfUnused(oldAudioUrl, store.beats);
      }
      if (coverFile && oldCoverUrl !== updatedBeat.coverUrl && oldCoverUrl !== updatedBeat.coverOriginalUrl) {
        cleanupUploadIfUnused(oldCoverUrl, store.beats);
      }
      return store;
    });

    if (!updatedBeat) {
      return res.status(404).json({ error: 'Beat not found.' });
    }
    clearAssetReadinessCache();
    const freshReadiness = await inspectBeatCatalogReadiness(updatedBeat, { fresh: true });
    return res.json({
      beat: {
        ...updatedBeat,
        availableLicenses: freshReadiness.availableLicenses,
        tierAvailability: freshReadiness.tierAvailability,
        displayCoverUrl: resolveBeatCoverPresentation(updatedBeat).coverUrl,
      },
      readiness: freshReadiness,
    });
  }
);

app.post(
  '/api/admin/beats/:id/masters',
  requireAdmin,
  upload.fields([
    { name: 'masterMp3', maxCount: 1 },
    { name: 'masterWav', maxCount: 1 },
    { name: 'masterStems', maxCount: 1 },
    { name: 'masterMidi', maxCount: 1 },
  ]),
  async (req, res) => {
    const { id } = req.params;
    const files = req.files || {};
    const storeSnap = readStore();
    const beat = storeSnap.beats.find((b) => b.id === id);
    if (!beat) return res.status(404).json({ error: 'Beat not found.' });

    const verStamp = `v${Date.now()}`;
    const uploaded = {};
    let stemsMeta = null;
    for (const [field, kind] of Object.entries(MASTER_FIELD_KIND)) {
      const mFile = files[field]?.[0];
      if (!mFile) continue;
      const saved = await persistPrivateMasterFile(beat.id, kind, mFile, verStamp);
      if (saved?.key) {
        uploaded[kind] = saved.key;
        if (saved.stemsMetadata) stemsMeta = saved.stemsMetadata;
      }
    }
    if (Object.keys(uploaded).length === 0) {
      return res.status(400).json({ error: 'Attach at least one master file (MP3, WAV, Stems ZIP, or MIDI).' });
    }

    let updatedBeat = null;
    await mutateStore((s) => {
      const target = s.beats.find((b) => b.id === id);
      if (!target) return s;
      const currentVer = target.assetVersion || 'v1';
      target.privateMasters = { ...(target.privateMasters || {}), ...uploaded };
      target.masterVersions = { ...(target.masterVersions || {}) };
      for (const k of Object.keys(uploaded)) {
        target.masterVersions[k] = currentVer;
      }
      if (stemsMeta) target.stemsMetadata = stemsMeta;
      updatedBeat = target;
      return s;
    });
    clearAssetReadinessCache();
    const readiness = await inspectBeatCatalogReadiness(updatedBeat, { fresh: true });
    return res.json({ ok: true, readiness });
  }
);

app.delete('/api/admin/beats/:id/masters/:kind', requireAdmin, async (req, res) => {
  const { id, kind } = req.params;
  if (!['mp3', 'wav', 'stems', 'midi'].includes(kind)) {
    return res.status(400).json({ error: 'Invalid master kind.' });
  }
  let oldKey = null;
  let updatedBeat = null;
  await mutateStore((s) => {
    const target = s.beats.find((b) => b.id === id);
    if (!target) return s;
    if (target.privateMasters && target.privateMasters[kind]) {
      oldKey = target.privateMasters[kind];
      delete target.privateMasters[kind];
    }
    if (target.masterVersions && target.masterVersions[kind]) {
      delete target.masterVersions[kind];
    }
    if (kind === 'stems' && target.stemsMetadata) {
      delete target.stemsMetadata;
    }
    updatedBeat = target;
    return s;
  });
  if (!updatedBeat) return res.status(404).json({ error: 'Beat not found.' });
  if (oldKey) await deletePrivateObject(oldKey).catch(() => {});
  clearAssetReadinessCache();
  const readiness = await inspectBeatCatalogReadiness(updatedBeat, { fresh: true });
  return res.json({ ok: true, readiness });
});

app.delete('/api/beats/:id', requireAdmin, async (req, res) => {
  const { id } = req.params;
  let removed = null;

  await mutateStore((store) => {
    const idx = store.beats.findIndex((b) => b.id === id);
    if (idx === -1) return store;
    [removed] = store.beats.splice(idx, 1);
    cleanupUploadIfUnused(removed.audioUrl, store.beats);
    cleanupUploadIfUnused(removed.coverUrl, store.beats);
    return store;
  });

  if (!removed) {
    return res.status(404).json({ error: 'Beat not found.' });
  }
  clearAssetReadinessCache();
  return res.json({ ok: true, id });
});

app.post('/api/beats/bulk-delete', requireAdmin, async (req, res) => {
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const idSet = new Set(rawIds.map((id) => String(id).trim()).filter(Boolean));
  if (idSet.size === 0) {
    return res.status(400).json({ error: 'No beat IDs provided.' });
  }

  let removedCount = 0;
  await mutateStore((store) => {
    const keep = [];
    const removed = [];
    for (const beat of store.beats) {
      if (idSet.has(beat.id)) {
        removed.push(beat);
      } else {
        keep.push(beat);
      }
    }
    store.beats = keep;
    removedCount = removed.length;
    for (const b of removed) {
      cleanupUploadIfUnused(b.audioUrl, store.beats);
      cleanupUploadIfUnused(b.coverUrl, store.beats);
    }
    return store;
  });

  return res.json({ ok: true, removedCount });
});

// Admin Bulk Metadata Editor (supports dryRun preview + audit history)
app.post('/api/beats/bulk-update', requireAdmin, async (req, res) => {
  const { ids = [], changes = {}, dryRun = false } = req.body || {};
  const idSet = new Set(Array.isArray(ids) ? ids.map((x) => String(x).trim()).filter(Boolean) : []);
  if (idSet.size === 0) {
    return res.status(400).json({ error: 'Select at least one beat to update.' });
  }

  const applyChangesToBeat = (beat) => {
    const next = { ...beat };
    if (changes.genre) next.genre = clampText(changes.genre, 48);
    if (changes.mood) next.mood = clampText(changes.mood, 48);
    if (changes.typeBeat !== undefined && changes.typeBeat !== null) {
      next.typeBeat = clampText(changes.typeBeat, 80);
    }
    if (changes.primaryInstrument !== undefined && changes.primaryInstrument !== null) {
      next.primaryInstrument = clampText(changes.primaryInstrument, 60);
    }
    if (changes.energy !== undefined && changes.energy !== null && changes.energy !== '') {
      next.energy = Math.max(1, Math.min(10, Math.round(Number(changes.energy))));
    }
    if (Array.isArray(changes.addTags) && changes.addTags.length > 0) {
      const seen = new Set((next.tags || []).map((t) => String(t).toLowerCase()));
      const merged = [...(next.tags || [])];
      for (const rawTag of changes.addTags) {
        const clean = String(rawTag || '').replace(/^#+/, '').trim();
        if (clean && !seen.has(clean.toLowerCase())) {
          seen.add(clean.toLowerCase());
          merged.push(clean);
        }
      }
      next.tags = merged;
    }
    if (Array.isArray(changes.removeTags) && changes.removeTags.length > 0) {
      const rm = new Set(changes.removeTags.map((t) => String(t).replace(/^#+/, '').trim().toLowerCase()));
      next.tags = (next.tags || []).filter((t) => !rm.has(String(t).toLowerCase()));
    }
    if (Array.isArray(changes.availableLicenses)) {
      next.availableLicenses = changes.availableLicenses.filter((k) =>
        ['mp3', 'wav', 'stems', 'unlimited', 'exclusive'].includes(k)
      );
    }
    if (changes.prices && typeof changes.prices === 'object') {
      next.prices = { ...next.prices };
      for (const k of ['mp3', 'wav', 'stems', 'unlimited']) {
        const v = Number(changes.prices[k]);
        if (Number.isFinite(v) && v > 0) next.prices[k] = Math.round(v * 100) / 100;
      }
    }
    if (changes.status && ['active', 'sold', 'draft', 'archived'].includes(changes.status)) {
      next.status = changes.status;
    }
    return next;
  };

  if (dryRun) {
    const store = readStore();
    const preview = store.beats
      .filter((b) => idSet.has(b.id))
      .map((b) => {
        const updated = applyChangesToBeat(b);
        return {
          id: b.id,
          title: b.title,
          before: { genre: b.genre, mood: b.mood, typeBeat: b.typeBeat || '', tags: b.tags, status: b.status, mp3: b.prices.mp3 },
          after: { genre: updated.genre, mood: updated.mood, typeBeat: updated.typeBeat || '', tags: updated.tags, status: updated.status, mp3: updated.prices.mp3 },
        };
      });
    return res.json({ ok: true, dryRun: true, affectedCount: preview.length, preview: preview.slice(0, 50) });
  }

  let updatedCount = 0;
  let historyEntry = null;
  await mutateStore((store) => {
    store.beats = store.beats.map((b) => {
      if (!idSet.has(b.id)) return b;
      updatedCount++;
      return applyChangesToBeat(b);
    });
    const summaryParts = [];
    if (changes.genre) summaryParts.push(`Genre -> ${changes.genre}`);
    if (changes.mood) summaryParts.push(`Mood -> ${changes.mood}`);
    if (changes.typeBeat !== undefined && changes.typeBeat !== null) summaryParts.push(`Type Beat -> ${changes.typeBeat || '(cleared)'}`);
    if (Array.isArray(changes.addTags) && changes.addTags.length) summaryParts.push(`+Tags: ${changes.addTags.join(', ')}`);
    if (Array.isArray(changes.removeTags) && changes.removeTags.length) summaryParts.push(`-Tags: ${changes.removeTags.join(', ')}`);
    if (changes.status) summaryParts.push(`Status -> ${changes.status}`);
    if (changes.prices && Object.keys(changes.prices).length) summaryParts.push('Prices updated');

    historyEntry = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      beatCount: updatedCount,
      summary: summaryParts.join(' • ') || 'Bulk metadata update',
      changes,
    };
    if (!Array.isArray(store.metadataHistory)) store.metadataHistory = [];
    store.metadataHistory.unshift(historyEntry);
    store.metadataHistory = store.metadataHistory.slice(0, 100);
    return store;
  });

  return res.json({ ok: true, updatedCount, historyEntry });
});

// Admin Duplicate Beat Finder (normalized title & BPM+Key+Duration fingerprint)
app.get('/api/admin/duplicates', requireAdmin, (_req, res) => {
  const store = readStore();
  const byTitle = new Map();
  const bySignature = new Map();
  for (const b of store.beats) {
    const tKey = String(b.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (tKey) {
      const arr = byTitle.get(tKey) || [];
      arr.push(b);
      byTitle.set(tKey, arr);
    }
    const sig = `${b.bpm}|${String(b.musicalKey || '').toLowerCase()}|${Math.round((Number(b.duration) || 0) / 2)}`;
    const sArr = bySignature.get(sig) || [];
    sArr.push(b);
    bySignature.set(sig, sArr);
  }
  const groups = [];
  for (const [key, list] of byTitle.entries()) {
    if (list.length > 1) {
      groups.push({
        reason: 'Same title',
        key,
        beats: list.map((b) => ({ id: b.id, title: b.title, bpm: b.bpm, musicalKey: b.musicalKey, duration: b.duration, status: b.status })),
      });
    }
  }
  for (const [key, list] of bySignature.entries()) {
    if (list.length > 1) {
      const idsSig = list.map((b) => b.id).sort().join(',');
      if (!groups.some((g) => g.beats.map((b) => b.id).sort().join(',') === idsSig)) {
        groups.push({
          reason: 'Matching BPM, Key & Duration',
          key,
          beats: list.map((b) => ({ id: b.id, title: b.title, bpm: b.bpm, musicalKey: b.musicalKey, duration: b.duration, status: b.status })),
        });
      }
    }
  }
  return res.json({ groups });
});

// Admin Auto-Suggest Drop Time from real waveform peaks
app.post('/api/beats/:id/suggest-drop', requireAdmin, (req, res) => {
  const store = readStore();
  const beat = store.beats.find((b) => b.id === req.params.id);
  if (!beat) return res.status(404).json({ error: 'Beat not found.' });
  const suggestedDropTime = suggestDropTimeFromWaveform(beat.waveform, Number(beat.duration) || 120);
  return res.json({
    beatId: beat.id,
    suggestedDropTime,
    confidence: suggestedDropTime !== null ? 'detected' : 'none',
  });
});

// Admin Beat Packs CRUD
app.post('/api/admin/packs', requireAdmin, async (req, res) => {
  const { title, description = '', coverUrl = '', beatIds = [], allowedLicenses = ['mp3', 'wav', 'stems', 'unlimited'], prices = {}, published = false } = req.body || {};
  const cleanTitle = clampText(title, 100);
  if (!cleanTitle) return res.status(400).json({ error: 'Pack title is required.' });
  if (!Array.isArray(beatIds) || beatIds.length < 2) {
    return res.status(400).json({ error: 'Select at least 2 beats for a Beat Pack.' });
  }

  let createdPack = null;
  await mutateStore((store) => {
    const validBeatIds = beatIds.filter((id) => store.beats.some((b) => b.id === id));
    const id = crypto.randomUUID();
    const baseSlug = slugifyBeatTitle(cleanTitle, id);
    const cleanPrices = {};
    for (const k of ['mp3', 'wav', 'stems', 'unlimited']) {
      const v = Number(prices?.[k]);
      if (Number.isFinite(v) && v > 0) cleanPrices[k] = Math.round(v * 100) / 100;
    }
    createdPack = {
      id,
      slug: baseSlug,
      title: cleanTitle,
      description: clampText(description, 600),
      coverUrl: String(coverUrl || '').trim(),
      beatIds: validBeatIds,
      allowedLicenses: Array.isArray(allowedLicenses) && allowedLicenses.length
        ? allowedLicenses.filter((k) => ['mp3', 'wav', 'stems', 'unlimited'].includes(k))
        : ['mp3', 'wav'],
      prices: cleanPrices,
      published: Boolean(published),
      createdAt: new Date().toISOString(),
    };
    if (!Array.isArray(store.packs)) store.packs = [];
    store.packs.unshift(createdPack);
    return store;
  });

  return res.status(201).json({ pack: createdPack });
});

app.put('/api/admin/packs/:id', requireAdmin, async (req, res) => {
  const { id } = req.params;
  const body = req.body || {};
  let updated = null;
  await mutateStore((store) => {
    if (!Array.isArray(store.packs)) store.packs = [];
    const idx = store.packs.findIndex((p) => p.id === id);
    if (idx === -1) return store;
    const prev = store.packs[idx];
    const cleanPrices = body.prices ? {} : prev.prices;
    if (body.prices) {
      for (const k of ['mp3', 'wav', 'stems', 'unlimited']) {
        const v = Number(body.prices[k]);
        if (Number.isFinite(v) && v > 0) cleanPrices[k] = Math.round(v * 100) / 100;
      }
    }
    updated = {
      ...prev,
      title: body.title ? clampText(body.title, 100) : prev.title,
      description: body.description !== undefined ? clampText(body.description, 600) : prev.description,
      coverUrl: body.coverUrl !== undefined ? String(body.coverUrl).trim() : prev.coverUrl,
      beatIds: Array.isArray(body.beatIds)
        ? body.beatIds.filter((bid) => store.beats.some((b) => b.id === bid))
        : prev.beatIds,
      allowedLicenses: Array.isArray(body.allowedLicenses)
        ? body.allowedLicenses.filter((k) => ['mp3', 'wav', 'stems', 'unlimited'].includes(k))
        : prev.allowedLicenses,
      prices: cleanPrices,
      published: body.published !== undefined ? Boolean(body.published) : prev.published,
      updatedAt: new Date().toISOString(),
    };
    store.packs[idx] = updated;
    return store;
  });
  if (!updated) return res.status(404).json({ error: 'Beat pack not found.' });
  return res.json({ pack: updated });
});

app.delete('/api/admin/packs/:id', requireAdmin, async (req, res) => {
  const { id } = req.params;
  let removed = false;
  await mutateStore((store) => {
    const before = (store.packs || []).length;
    store.packs = (store.packs || []).filter((p) => p.id !== id);
    removed = store.packs.length < before;
    return store;
  });
  if (!removed) return res.status(404).json({ error: 'Beat pack not found.' });
  return res.json({ ok: true });
});

app.delete('/api/admin/demo-beats', requireAdmin, async (_req, res) => {
  let removedCount = 0;
  await mutateStore((store) => {
    const keep = [];
    const removed = [];
    for (const beat of store.beats) {
      const isDemo =
        String(beat.audioUrl || '').includes('/demo-') ||
        String(beat.coverUrl || '').includes('/demo-');
      if (isDemo) {
        removed.push(beat);
      } else {
        keep.push(beat);
      }
    }
    store.beats = keep;
    removedCount = removed.length;
    for (const b of removed) {
      cleanupUploadIfUnused(b.audioUrl, store.beats);
      cleanupUploadIfUnused(b.coverUrl, store.beats);
    }
    return store;
  });
  return res.json({ ok: true, removedCount });
});

app.post('/api/orders/:id/deliver', requireAdmin, async (req, res) => {
  const { id } = req.params;
  const customNote = String(req.body?.note || '').trim();
  const store = readStore();
  const order = store.orders.find((o) => o.id === id);
  if (!order) {
    return res.status(404).json({ error: 'Order not found.' });
  }

  const origin = getRequestOrigin(req);
  const itemLinesHtml = order.items
    .map((item) => {
      const dl = getUnlockedDownloadsForOrderItem(item, store.beats);
      const linksHtml = [
        dl.mp3Url
          ? `<a href="${dl.mp3Url}" style="display:inline-block;margin:4px 8px 4px 0;padding:8px 14px;background:#ffffff;color:#09090b;text-decoration:none;border-radius:8px;font-weight:700;font-size:12px;">Download Untagged MP3</a>`
          : '',
        dl.wavUrl
          ? `<a href="${dl.wavUrl}" style="display:inline-block;margin:4px 8px 4px 0;padding:8px 14px;background:#ffffff;color:#09090b;text-decoration:none;border-radius:8px;font-weight:700;font-size:12px;">Download 24-Bit WAV</a>`
          : '',
        dl.stemsUrl
          ? `<a href="${dl.stemsUrl}" style="display:inline-block;margin:4px 8px 4px 0;padding:8px 14px;background:#ffffff;color:#09090b;text-decoration:none;border-radius:8px;font-weight:700;font-size:12px;">Download Trackout Stems</a>`
          : '',
      ]
        .filter(Boolean)
        .join('');

      return `
        <div style="margin:14px 0;padding:16px;border:1px solid #27272A;border-radius:12px;background:#141417;">
          <div style="font-size:15px;font-weight:700;color:#FFFFFF;">${escapeHtml(item.beatTitle)}</div>
          <div style="font-size:12px;color:#A1A1AA;margin-top:4px;">License: ${escapeHtml(item.licenseName)}</div>
          <div style="margin-top:12px;">${linksHtml || '<span style="font-size:12px;color:#A1A1AA;">Files attached / sent directly by producer.</span>'}</div>
        </div>
      `;
    })
    .join('');

  const itemLinesText = order.items
    .map((item) => {
      const dl = getUnlockedDownloadsForOrderItem(item, store.beats);
      const urls = [
        dl.mp3Url ? `MP3: ${dl.mp3Url}` : '',
        dl.wavUrl ? `WAV: ${dl.wavUrl}` : '',
        dl.stemsUrl ? `Stems: ${dl.stemsUrl}` : '',
      ]
        .filter(Boolean)
        .join('\n  ');
      return `• ${item.beatTitle} [${item.licenseName}]\n  ${urls || 'Check your account or producer DM'}`;
    })
    .join('\n\n');

  const safeStoreName = escapeHtml(store.settings.storeName);
  const safeOrderCode = escapeHtml(order.orderCode);
  const safeArtistName = escapeHtml(order.artistName);
  const safeCustomNote = escapeHtml(customNote);
  const safeOrigin = escapeHtml(origin);

  const subject = `Your Beat Files & License PDF — Order #${order.orderCode} (${store.settings.storeName})`;
  const text = `Hi ${order.artistName},\n\nThank you for your order #${order.orderCode} at ${store.settings.storeName}!\n\n${itemLinesText}\n\nYou can also sign in at ${origin} and open your account to download your personalized License Agreement PDF and files anytime.\n${customNote ? `\nNote from producer: ${customNote}\n` : ''}`;
  const html = `
    <div style="background:#0A0A0B;color:#F4F4F5;padding:32px;font-family:Inter,system-ui,sans-serif;border-radius:16px;">
      <p style="font-size:11px;letter-spacing:2px;color:#A1A1AA;text-transform:uppercase;margin:0 0 8px;">${safeStoreName} // ORDER #${safeOrderCode}</p>
      <h2 style="margin:0 0 12px;font-size:22px;color:#FFFFFF;">Your Files &amp; License Are Ready</h2>
      <p style="margin:0 0 18px;font-size:14px;color:#D4D4D8;">Hi ${safeArtistName}, thank you for purchasing from ${safeStoreName}. Download your clean studio files below:</p>
      ${itemLinesHtml}
      ${safeCustomNote ? `<p style="margin:16px 0;padding:12px;border-left:2px solid #FFFFFF;background:#141417;font-size:13px;color:#E4E4E7;">${safeCustomNote}</p>` : ''}
      <p style="margin:20px 0 0;font-size:12px;color:#A1A1AA;">Sign in anytime at <a href="${safeOrigin}" style="color:#FFFFFF;">${safeOrigin}</a> and open your profile to download your signed License Agreement PDF.</p>
    </div>
  `;

  let emailSent = false;
  let emailNote = '';
  if (order.email) {
    try {
      const sendRes = await sendStoreEmail(store, {
        to: order.email,
        recipientName: order.artistName,
        subject,
        text,
        html,
      });
      emailSent = sendRes.deliveryMode === 'email';
      if (!emailSent) {
        emailNote = 'Order marked delivered (no email delivery configured).';
      }
    } catch (err) {
      emailNote = err instanceof Error ? err.message : 'Email send failed';
    }
  }

  let updatedOrder = null;
  await mutateStore((s) => {
    const target = s.orders.find((o) => o.id === id);
    if (target) {
      const wasPaid = target.status === 'paid' || target.status === 'delivered';
      target.status = 'delivered';
      target.deliveredAt = new Date().toISOString();
      if (!wasPaid && Number(target.total) > 0) {
        recordDailyMetric(s, { orderRevenue: Number(target.total) });
      }
      // Automatically retire exclusive beat from storefront once paid/delivered
      if (target.type === 'exclusive_offer') {
        for (const item of target.items || []) {
          const beat = s.beats.find((b) => b.id === item.beatId);
          if (beat && beat.status !== 'sold') {
            beat.status = 'sold';
          }
        }
      }
      updatedOrder = target;
    }
    return s;
  });

  return res.json({
    order: updatedOrder,
    emailSent,
    emailNote,
  });
});

app.patch('/api/orders/:id', requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { status } = req.body || {};
  if (!['new', 'pending', 'negotiating', 'paid', 'delivered', 'failed', 'cancelled', 'refunded'].includes(status)) {
    return res.status(400).json({ error: 'Invalid order status.' });
  }

  let updatedOrder = null;
  await mutateStore((store) => {
    const order = store.orders.find((o) => o.id === id);
    if (order) {
      const wasPaid = order.status === 'paid' || order.status === 'delivered';
      const nowPaid = status === 'paid' || status === 'delivered';
      order.status = status;
      if (!wasPaid && nowPaid && Number(order.total) > 0) {
        recordDailyMetric(store, { orderRevenue: Number(order.total) });
      }
      // Automatically retire exclusive beat from market upon confirmed exclusive sale
      if (nowPaid && order.type === 'exclusive_offer') {
        for (const item of order.items || []) {
          const beat = store.beats.find((b) => b.id === item.beatId);
          if (beat && beat.status !== 'sold') {
            beat.status = 'sold';
          }
        }
      }
      updatedOrder = order;
    }
    return store;
  });

  if (!updatedOrder) {
    return res.status(404).json({ error: 'Order not found.' });
  }
  return res.json({ order: updatedOrder });
});

app.delete('/api/orders/:id', requireAdmin, async (req, res) => {
  const { id } = req.params;
  let deleted = false;
  await mutateStore((store) => {
    const before = store.orders.length;
    store.orders = store.orders.filter((o) => o.id !== id);
    deleted = store.orders.length !== before;
    return store;
  });
  if (!deleted) {
    return res.status(404).json({ error: 'Order not found.' });
  }
  return res.json({ ok: true, id });
});

app.put('/api/settings', requireAdmin, async (req, res) => {
  const {
    settings: nextSettings,
    licenses: nextLicenses,
    newAdminPassword,
    authConfig: nextAuthConfig,
  } = req.body || {};

  let updatedStore = null;
  await mutateStore((store) => {
    if (nextSettings && typeof nextSettings === 'object') {
      const { adminPassword: _ignored, ...safeFields } = nextSettings;
      store.settings = {
        ...store.settings,
        ...safeFields,
      };
    }
    if (newAdminPassword && String(newAdminPassword).trim().length >= 4) {
      store.settings.adminPassword = String(newAdminPassword).trim();
    }
    if (Array.isArray(nextLicenses) && nextLicenses.length > 0) {
      store.licenses = nextLicenses;
    }
    if (nextAuthConfig && typeof nextAuthConfig === 'object') {
      const curr = store.authConfig || {};
      store.authConfig = {
        ...curr,
        smtpHost:
          nextAuthConfig.smtpHost !== undefined ? String(nextAuthConfig.smtpHost).trim() : curr.smtpHost,
        smtpPort:
          nextAuthConfig.smtpPort !== undefined ? Number(nextAuthConfig.smtpPort) || 465 : curr.smtpPort,
        smtpSecure:
          nextAuthConfig.smtpSecure !== undefined ? Boolean(nextAuthConfig.smtpSecure) : curr.smtpSecure,
        smtpUser:
          nextAuthConfig.smtpUser !== undefined ? String(nextAuthConfig.smtpUser).trim() : curr.smtpUser,
        smtpFrom:
          nextAuthConfig.smtpFrom !== undefined ? String(nextAuthConfig.smtpFrom).trim() : curr.smtpFrom,
        smtpPass:
          nextAuthConfig.smtpPass && String(nextAuthConfig.smtpPass).trim()
            ? String(nextAuthConfig.smtpPass).trim()
            : curr.smtpPass,
        emailWebhookUrl:
          nextAuthConfig.emailWebhookUrl !== undefined
            ? String(nextAuthConfig.emailWebhookUrl).trim()
            : curr.emailWebhookUrl,
        brevoApiKey:
          nextAuthConfig.brevoApiKey && String(nextAuthConfig.brevoApiKey).trim()
            ? String(nextAuthConfig.brevoApiKey).trim()
            : curr.brevoApiKey,
        telegramBotUsername:
          nextAuthConfig.telegramBotUsername !== undefined
            ? String(nextAuthConfig.telegramBotUsername).trim().replace(/^@/, '')
            : curr.telegramBotUsername,
        telegramBotToken:
          nextAuthConfig.telegramBotToken && String(nextAuthConfig.telegramBotToken).trim()
            ? String(nextAuthConfig.telegramBotToken).trim()
            : curr.telegramBotToken,
        telegramAdminChatId:
          nextAuthConfig.telegramAdminChatId !== undefined
            ? String(nextAuthConfig.telegramAdminChatId).trim()
            : curr.telegramAdminChatId,
        instagramClientId:
          nextAuthConfig.instagramClientId !== undefined
            ? String(nextAuthConfig.instagramClientId).trim()
            : curr.instagramClientId,
        instagramClientSecret:
          nextAuthConfig.instagramClientSecret && String(nextAuthConfig.instagramClientSecret).trim()
            ? String(nextAuthConfig.instagramClientSecret).trim()
            : curr.instagramClientSecret,
        instagramRedirectUri:
          nextAuthConfig.instagramRedirectUri !== undefined
            ? String(nextAuthConfig.instagramRedirectUri).trim()
            : curr.instagramRedirectUri,
      };
    }
    updatedStore = store;
    return store;
  });

  return res.json({
    settings: sanitizePublicSettings(updatedStore.settings),
    authConfig: sanitizeAdminAuthConfig(updatedStore),
    licenses: updatedStore.licenses,
  });
});

app.post('/api/admin/telegram/detect-chat', requireAdmin, async (_req, res) => {
  const store = readStore();
  const cfg = resolveAuthConfig(store);
  if (!cfg.telegramBotToken) {
    return res
      .status(400)
      .json({ error: 'Telegram Bot Token is not configured yet.' });
  }

  try {
    const tgRes = await fetch(
      `https://api.telegram.org/bot${cfg.telegramBotToken}/getUpdates?limit=20`,
      { signal: AbortSignal.timeout(10000) }
    );
    const data = await tgRes.json();
    if (!tgRes.ok || !data.ok) {
      return res.status(400).json({ error: data.description || 'Could not reach Telegram Bot API.' });
    }

    const updates = Array.isArray(data.result) ? [...data.result].reverse() : [];
    const latestChat = updates.find((u) => u.message?.chat?.id)?.message?.chat;
    if (!latestChat?.id) {
      return res.status(404).json({
        error: `No messages found yet. Open @${cfg.telegramBotUsername || 'your_bot'} in Telegram, press Start (/start), and click Detect again.`,
      });
    }

    const chatId = String(latestChat.id);
    await mutateStore((s) => {
      s.authConfig = { ...(s.authConfig || {}), telegramAdminChatId: chatId };
      return s;
    });

    await sendTelegramMessage(
      cfg.telegramBotToken,
      chatId,
      `✅ ${store.settings.storeName} order alerts connected!\n\nYou will receive instant Telegram messages here whenever an artist places an order or submits an Exclusive offer.`
    );

    return res.json({
      ok: true,
      chatId,
      username: latestChat.username ? `@${latestChat.username}` : latestChat.first_name || '',
    });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Telegram detection failed.' });
  }
});

app.post('/api/admin/telegram/test', requireAdmin, async (_req, res) => {
  const store = readStore();
  const cfg = resolveAuthConfig(store);
  if (!cfg.telegramBotToken || !cfg.telegramAdminChatId) {
    return res
      .status(400)
      .json({ error: 'Set Telegram Bot Token and Admin Chat ID first (or click Detect Chat ID).' });
  }
  try {
    await sendTelegramMessage(
      cfg.telegramBotToken,
      cfg.telegramAdminChatId,
      `🔔 Test notification from ${store.settings.storeName} — Telegram order alerts are working!`
    );
    return res.json({ ok: true });
  } catch (err) {
    return res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to send test alert.' });
  }
});

// Multer & global error handler
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: `Upload error: ${err.message}` });
  }
  if (err) {
    const status =
      typeof err.status === 'number' && err.status >= 400 && err.status < 600
        ? err.status
        : 400;
    return res.status(status).json({ error: err.message || 'Server request failed' });
  }
  return res.status(500).json({ error: 'Internal server error' });
});

// ==================== SEO: ROBOTS.TXT & SITEMAP.XML ====================

// ==================== EXCHANGERBOTALI PAYMENTS, TELEGRAM BOT & DELIVERY ====================

app.use(
  '/api',
  createExchangeRouter({
    requireAdmin,
    extractAuthenticatedUser,
    isValidAdminToken,
    getRequestOrigin,
    orderLimiter,
    recoveryLimiter: emailCodeIpLimiter,
  })
);

app.get('/robots.txt', (req, res) => {
  const siteUrl = resolveSiteUrl(req);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  return res.send(
    `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\n\nSitemap: ${siteUrl}/sitemap.xml\n`
  );
});

app.get('/sitemap.xml', (req, res) => {
  const siteUrl = resolveSiteUrl(req);
  const store = readStore();
  const activeBeats = store.beats.filter((b) => b.status === 'active' || b.status === 'sold');
  const publishedPacks = (store.packs || []).filter((p) => p.published);

  // Real non-empty Type Beat collection slugs (unified with SPA taxonomy)
  const typeBeatSlugs = new Set();
  for (const b of activeBeats) {
    for (const entry of extractBeatTypeBeatArtists(b)) {
      typeBeatSlugs.add(entry.slug);
    }
  }

  const urls = [
    `<url><loc>${escapeHtml(siteUrl)}/</loc><changefreq>daily</changefreq><priority>1.0</priority></url>`,
    `<url><loc>${escapeHtml(siteUrl)}/discover</loc><changefreq>daily</changefreq><priority>0.8</priority></url>`,
    ...(publishedPacks.length > 0
      ? [`<url><loc>${escapeHtml(siteUrl)}/packs</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>`]
      : []),
    ...publishedPacks.map(
      (p) =>
        `<url><loc>${escapeHtml(siteUrl)}/packs/${encodeURIComponent(p.slug || p.id)}</loc><changefreq>weekly</changefreq><priority>0.75</priority></url>`
    ),
    ...[...typeBeatSlugs].map(
      (slug) =>
        `<url><loc>${escapeHtml(siteUrl)}/type-beats/${encodeURIComponent(slug)}</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>`
    ),
    ...activeBeats.map((b) => {
      const lastmod = b.createdAt ? new Date(b.createdAt).toISOString().slice(0, 10) : '';
      return `<url><loc>${escapeHtml(siteUrl)}/beats/${encodeURIComponent(b.slug || b.id)}</loc>${
        lastmod ? `<lastmod>${lastmod}</lastmod>` : ''
      }<changefreq>weekly</changefreq><priority>0.8</priority></url>`;
    }),
  ];
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join(
      '\n'
    )}\n</urlset>`
  );
});

// Serve built production SPA with Server-Side SEO / OpenGraph / Schema.org injection
const distDir = path.join(ROOT_DIR, 'dist');
const publicCoversAhDir = path.join(ROOT_DIR, 'public', 'covers-ah');
if (fs.existsSync(publicCoversAhDir)) {
  app.use(
    '/covers-ah',
    express.static(publicCoversAhDir, {
      maxAge: '365d',
      immutable: true,
    })
  );
}
if (fs.existsSync(distDir)) {
  const indexHtmlPath = path.join(distDir, 'index.html');
  app.use(
    express.static(distDir, {
      index: false,
      maxAge: '7d',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (filePath.endsWith('.webmanifest')) {
          res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          res.setHeader('Cache-Control', 'public, max-age=86400');
        } else if (
          filePath.includes(`${path.sep}covers-ah${path.sep}`) ||
          filePath.includes(`${path.sep}fonts${path.sep}`)
        ) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );

  app.get('/{*splat}', (req, res, next) => {
    if (
      req.path.startsWith('/api/') ||
      req.path.startsWith('/uploads/') ||
      req.path.startsWith('/covers-ah/') ||
      req.path.startsWith('/fonts/') ||
      req.path.startsWith('/brand/') ||
      req.path === '/manifest.webmanifest'
    ) {
      return next();
    }
    if (!fs.existsSync(indexHtmlPath)) {
      return res.status(404).send('Not found');
    }

    const template = fs.readFileSync(indexHtmlPath, 'utf8');
    const store = readStore();

    if (
      req.path === '/' ||
      req.path === '/admin' ||
      req.path === '/my-orders' ||
      req.path === '/checkout/success' ||
      req.path === '/checkout/cancel' ||
      req.path === '/checkout/sandbox' ||
      /^\/order\/[A-Za-z0-9-]+\/?$/i.test(req.path) ||
      /^\/offer\/[A-Za-z0-9-]+\/?$/i.test(req.path)
    ) {
      const pageKind =
        req.path === '/admin'
          ? 'admin'
          : req.path === '/my-orders'
          ? 'my-orders'
          : /^\/order\//i.test(req.path)
          ? 'order'
          : /^\/offer\//i.test(req.path)
          ? 'offer'
          : req.path.startsWith('/checkout/')
          ? 'checkout'
          : null;
      const html = injectSeoIntoHtml(template, { store, req, beat: null, pageKind });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (pageKind) {
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        res.setHeader('Cache-Control', 'private, no-store');
      }
      return res.status(200).send(html);
    }

    if (req.path === '/discover' || req.path === '/discover/') {
      const html = injectSeoIntoHtml(template, { store, req, pageKind: 'discover' });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(html);
    }

    if (req.path === '/packs' || req.path === '/packs/') {
      const html = injectSeoIntoHtml(template, { store, req, pageKind: 'packs' });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(html);
    }

    const packMatch = req.path.match(/^\/packs\/([^/]+)\/?$/i);
    if (packMatch) {
      const slugOrId = decodeURIComponent(packMatch[1]);
      const foundPack = (store.packs || []).find(
        (p) => (p.slug === slugOrId || p.id === slugOrId) && p.published
      );
      if (!foundPack) {
        const html = injectSeoIntoHtml(template, { store, req, beat: null });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.status(404).send(html);
      }
      const html = injectSeoIntoHtml(template, { store, req, pack: foundPack });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(html);
    }

    const typeBeatMatch = req.path.match(/^\/type-beats\/([^/]+)\/?$/i);
    if (typeBeatMatch) {
      const slug = decodeURIComponent(typeBeatMatch[1]).toLowerCase();
      let resolvedArtistName = '';
      const matchingCount = store.beats.filter((b) => {
        if (b.status === 'draft' || b.status === 'archived') return false;
        const matched = extractBeatTypeBeatArtists(b).find((entry) => entry.slug === slug);
        if (matched && !resolvedArtistName) resolvedArtistName = matched.artistName;
        return Boolean(matched);
      }).length;
      if (matchingCount === 0) {
        const html = injectSeoIntoHtml(template, { store, req, beat: null });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.status(404).send(html);
      }
      const artistLabel =
        resolvedArtistName ||
        slug
          .split('-')
          .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
          .join(' ');
      const html = injectSeoIntoHtml(template, {
        store,
        req,
        collection: {
          slug,
          title: `${artistLabel} Type Beats`,
          beatCount: matchingCount,
          description: `Browse ${matchingCount} original ${artistLabel} Type Beats produced by MIRAY. License MP3, WAV, Trackout Stems & Unlimited rights with verified delivery.`,
        },
      });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(html);
    }

    const beatMatch = req.path.match(/^\/beats\/([^/]+)\/?$/i);
    if (beatMatch) {
      const slugOrId = decodeURIComponent(beatMatch[1]);
      const found = store.beats.find(
        (b) => (b.slug === slugOrId || b.id === slugOrId) && b.status !== 'draft' && b.status !== 'archived'
      );
      if (!found) {
        const html = injectSeoIntoHtml(template, { store, req, beat: null });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.status(404).send(html);
      }
      const html = injectSeoIntoHtml(template, {
        store,
        req,
        beat: sanitizePublicBeat(found),
      });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(html);
    }

    // Proper HTTP 404 status for unknown routes (still renders styled SPA 404 page)
    const html = injectSeoIntoHtml(template, { store, req, beat: null });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(404).send(html);
  });
}

// Wire production email & personal MIRAY Telegram adapters into orderEngine + growthEngine
setOrderEngineAdapters({
  emailSender: sendStoreEmail,
  telegramNotifier: (eventType, order, extra) => notifyOwnerTelegram(eventType, order, extra || {}, ''),
});
setGrowthAdapters({
  emailSender: sendStoreEmail,
  telegramNotifier: (eventType, offer, extra) => {
    const cfg = readStore();
    const tg = resolveAuthConfig(cfg);
    if (!tg.telegramBotToken || !tg.telegramAdminChatId) return Promise.resolve();
    return sendTelegramMessage(
      tg.telegramBotToken,
      tg.telegramAdminChatId,
      `💬 Новое предложение цены ${offer.offerCode}\nБит: ${offer.beatTitle} (${offer.licenseName})\nСумма: ${(offer.offeredCents / 100).toFixed(2)} ${offer.currency}\nАртист: ${offer.artistName} (${offer.email})\n${offer.comment ? `Комментарий: ${offer.comment}` : ''}`
    ).catch(() => {});
  },
});

// Background maintenance: resume pending deliveries, flush Telegram outbox, release expired Exclusive reserves
const exchangeMaintenanceTimer = setInterval(() => {
  try {
    const st = readStore();
    if (cleanupExpiredExclusiveReserves(st)) {
      mutateStore((s) => {
        cleanupExpiredExclusiveReserves(s);
        return s;
      }, { syncRemote: false }).catch(() => {});
    }
    flushTelegramOutbox().catch(() => {});
  } catch {
    // non-fatal maintenance tick
  }
}, 60_000);
if (typeof exchangeMaintenanceTimer.unref === 'function') exchangeMaintenanceTimer.unref();

export { app };

if (process.env.MIRAY_SKIP_AUTOLISTEN !== '1') {
  initStorage()
    .then((info) => {
      // Recover any interrupted delivery jobs across restarts without creating duplicates
      resumePendingDeliveryJobs().catch((err) => {
        console.warn('[MIRAY DELIVERY] Startup recovery warning:', err?.message || err);
      });
      app.listen(PORT, () => {
        console.log(
          `[MIRAY STORE API] Listening on http://localhost:${PORT} (storage: ${info.mode}, beats: ${info.beatsCount})`
        );
      });
    })
    .catch((err) => {
      console.error('[MIRAY STORE API] Storage initialization failed:', err);
      app.listen(PORT, () => {
        console.log(`[MIRAY STORE API] Listening on http://localhost:${PORT} (fallback local mode)`);
      });
    });
}
