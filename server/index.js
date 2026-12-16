import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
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
  readStore,
  resolveAuthConfig,
  sanitizeAdminAuthConfig,
  sanitizeGuestSettings,
  sanitizePublicAuthProviders,
  sanitizePublicBeat,
  sanitizePublicSettings,
  sanitizeUser,
} from './storage.js';
import { buildContractData, generateLicensePdfBuffer } from './contracts.js';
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

function isValidAdminToken(token) {
  if (!token) return false;
  const expiresAt = activeTokens.get(token);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    activeTokens.delete(token);
    return false;
  }
  // Slide session TTL on active use
  activeTokens.set(token, Date.now() + ADMIN_SESSION_TTL_MS);
  return true;
}

function hasValidAdminBearer(req) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return Boolean(token && activeTokens.has(token) && Date.now() <= activeTokens.get(token));
}

app.use(securityHeadersMiddleware);
app.use(cors(buildCorsOptions()));
app.use(express.json({ limit: '100kb' }));

// ==================== MULTI-TIER RATE LIMITERS & ANTI-ABUSE ====================

const apiGeneralLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 240,
  message: 'Too many API requests from your IP. Please wait a minute.',
  skip: (req) => req.path === '/health' || hasValidAdminBearer(req),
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

const uploadStorage = multer.diskStorage({
  destination: (_req, file, cb) => {
    if (file.fieldname === 'audio') {
      cb(null, AUDIO_DIR);
    } else {
      cb(null, COVERS_DIR);
    }
  },
  filename: (_req, file, cb) => {
    const fallback = file.fieldname === 'audio' ? '.mp3' : '.png';
    cb(null, generateSafeFilename(file.originalname, fallback));
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: {
    fileSize: 100 * 1024 * 1024, // 100MB max
  },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname === 'audio') {
      const ok =
        file.mimetype.startsWith('audio/') ||
        /\.(mp3|wav|ogg|flac|m4a|aac)$/i.test(file.originalname);
      return ok ? cb(null, true) : cb(new Error('Invalid audio file format'));
    }
    if (file.fieldname === 'cover') {
      const ok =
        file.mimetype.startsWith('image/') ||
        /\.(png|jpg|jpeg|webp|svg)$/i.test(file.originalname);
      return ok ? cb(null, true) : cb(new Error('Invalid image file format'));
    }
    return cb(null, true);
  },
});

function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!isValidAdminToken(token)) {
    return res.status(401).json({ error: 'Unauthorized. Please log in to Admin Panel.' });
  }
  return next();
}

async function generateAutoCoverSvg(title, genre, bpm, musicalKey) {
  const palettePairs = [
    ['#E4E4E7', '#71717A'],
    ['#D4D4D8', '#52525B'],
    ['#F4F4F5', '#A1A1AA'],
    ['#A1A1AA', '#3F3F46'],
  ];
  const hash = [...title].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const [c1, c2] = palettePairs[hash % palettePairs.length];
  const safeTitle = title.replace(/[<>&"']/g, '').slice(0, 22).toUpperCase();
  const safeMeta = `${bpm} BPM • ${musicalKey} • ${genre}`.replace(/[<>&"']/g, '').toUpperCase();

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0A0A0B"/>
      <stop offset="55%" stop-color="#141417"/>
      <stop offset="100%" stop-color="#09090B"/>
    </linearGradient>
    <radialGradient id="orb" cx="50%" cy="42%" r="48%">
      <stop offset="0%" stop-color="${c1}" stop-opacity="0.18"/>
      <stop offset="55%" stop-color="${c2}" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#0A0A0B" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="600" height="600" fill="url(#bg)"/>
  <rect width="600" height="600" fill="url(#orb)"/>
  <g stroke="rgba(255,255,255,0.05)" stroke-width="1">
    <line x1="0" y1="150" x2="600" y2="150"/>
    <line x1="0" y1="300" x2="600" y2="300"/>
    <line x1="0" y1="450" x2="600" y2="450"/>
    <line x1="150" y1="0" x2="150" y2="600"/>
    <line x1="300" y1="0" x2="300" y2="600"/>
    <line x1="450" y1="0" x2="450" y2="600"/>
  </g>
  <circle cx="300" cy="255" r="128" fill="none" stroke="${c1}" stroke-opacity="0.32" stroke-width="1.5"/>
  <circle cx="300" cy="255" r="94" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
  <circle cx="300" cy="255" r="46" fill="none" stroke="${c2}" stroke-opacity="0.45" stroke-width="1.5"/>
  <text x="44" y="505" fill="#FFFFFF" font-family="system-ui, -apple-system, sans-serif" font-size="36" font-weight="700" letter-spacing="2">${safeTitle}</text>
  <text x="44" y="542" fill="#A1A1AA" font-family="monospace" font-size="16" letter-spacing="2">${safeMeta}</text>
</svg>`;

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

function verifyUserToken(token, secret) {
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
    return decoded?.uid || null;
  } catch {
    return null;
  }
}

function extractAuthenticatedUser(req, store) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return null;
  const uid = verifyUserToken(token, store.authSecret);
  if (!uid) return null;
  return store.users.find((u) => u.id === uid) || null;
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
  return out;
}

function enrichOrderWithDownloads(order, beats) {
  const unlocked = order.status === 'paid' || order.status === 'delivered';
  return {
    ...order,
    items: (order.items || []).map((item, idx) => ({
      ...item,
      itemIndex: idx,
      downloads: unlocked ? getUnlockedDownloadsForOrderItem(item, beats) : undefined,
    })),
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
    user: sanitizeUser(createdUser),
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
    user: sanitizeUser(user),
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
  return res.json({ token, user: sanitizeUser(targetUser) });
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
  return res.json({ user: sanitizeUser(req.user) });
});

app.get('/api/auth/orders', requireUser, (req, res) => {
  const store = readStore();
  const userOrders = store.orders
    .filter(
      (o) =>
        o.userId === req.user.id ||
        (req.user.email && o.email && o.email.toLowerCase() === req.user.email.toLowerCase())
    )
    .map((o) => enrichOrderWithDownloads(o, store.beats));
  return res.json({ orders: userOrders });
});

// ==================== LICENSE CONTRACTS (PREVIEW & PDF) ====================

app.get('/api/contracts/preview', (req, res) => {
  const store = readStore();
  const licenseKey = String(req.query.licenseKey || 'mp3');
  const beatId = String(req.query.beatId || '');
  const license = store.licenses.find((l) => l.key === licenseKey) || store.licenses[0];
  const beat = beatId ? store.beats.find((b) => b.id === beatId) : null;
  const priceOverride =
    beat && license.key !== 'exclusive' ? beat.prices?.[license.key] : license.price;

  const contract = buildContractData({
    settings: sanitizePublicSettings(store.settings),
    license,
    beat,
    priceOverride,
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

  try {
    const pdfBuffer = await generateLicensePdfBuffer({
      settings: sanitizePublicSettings(store.settings),
      license,
      beat,
      priceOverride,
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
  const authedUser = !isAdmin && bearerToken
    ? (() => {
        const uid = verifyUserToken(bearerToken, store.authSecret);
        return uid ? store.users.find((u) => u.id === uid) || null : null;
      })()
    : null;

  if (!isAdmin && !authedUser) {
    return res.status(401).json({ error: 'Unauthorized to download contract PDF.' });
  }

  const order = store.orders.find((o) => o.id === req.params.orderId);
  if (!order) {
    return res.status(404).json({ error: 'Order not found.' });
  }

  if (
    !isAdmin &&
    order.userId !== authedUser.id &&
    (!authedUser.email || order.email.toLowerCase() !== authedUser.email.toLowerCase())
  ) {
    return res.status(403).json({ error: 'Forbidden.' });
  }

  const idx = Number(req.params.itemIndex);
  const item = Number.isInteger(idx) ? order.items?.[idx] : null;
  if (!item) {
    return res.status(404).json({ error: 'Order item not found.' });
  }

  const license = store.licenses.find((l) => l.key === item.licenseKey) || store.licenses[0];
  const beat = store.beats.find((b) => b.id === item.beatId) || {
    title: item.beatTitle,
    bpm: 140,
    musicalKey: 'N/A',
    genre: 'Instrumental',
  };

  try {
    const pdfBuffer = await generateLicensePdfBuffer({
      settings: sanitizePublicSettings(store.settings),
      license,
      beat,
      order,
      priceOverride: item.price,
      isSample: false,
    });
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
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/store', (req, res) => {
  const store = readStore();
  const authedUser = extractAuthenticatedUser(req, store);
  const publicBeats = store.beats
    .filter((b) => b.status !== 'draft')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(sanitizePublicBeat);

  res.json({
    settings: authedUser
      ? sanitizePublicSettings(store.settings)
      : sanitizeGuestSettings(store.settings),
    contactsUnlocked: Boolean(authedUser),
    authProviders: sanitizePublicAuthProviders(store),
    licenses: store.licenses,
    beats: publicBeats,
  });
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

  let updatedBeat = null;
  await mutateStore(
    (s) => {
      const beat = s.beats.find((b) => b.id === id);
      if (beat) {
        beat.plays = (Number(beat.plays) || 0) + 1;
        updatedBeat = beat;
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
  const { code, subtotal } = req.body || {};
  const store = readStore();
  const result = evaluatePromoCode(store, clampText(code, 32), subtotal);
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

app.post('/api/orders', requireUser, orderLimiter, async (req, res) => {
  const {
    type = 'order',
    artistName,
    email,
    socialHandle = '',
    contactChannel = 'telegram',
    notes = '',
    items = [],
    subtotal = 0,
    discount = 0,
    total = 0,
    promoCode = '',
    customBrief = null,
  } = req.body || {};

  const finalArtistName = clampText(artistName || req.user.artistName, 80);
  const finalEmail = clampText(email || req.user.email, 160);
  const finalSocial = clampText(socialHandle || req.user.socialHandle, 80);
  const normalizedType =
    type === 'exclusive_offer'
      ? 'exclusive_offer'
      : type === 'custom_beat'
      ? 'custom_beat'
      : 'order';

  if (!finalArtistName) {
    return res.status(400).json({ error: 'Artist / Stage Name is required.' });
  }
  if (!finalEmail) {
    return res.status(400).json({ error: 'Email is required for file delivery.' });
  }

  let normalizedItems = [];
  let sanitizedBrief = null;

  if (normalizedType === 'custom_beat') {
    const style = clampText(customBrief?.style, 160);
    const bpmMood = clampText(customBrief?.bpmMood, 100);
    const references = clampText(customBrief?.references, 500);
    const budget = clampText(customBrief?.budget, 100);
    const deadline = clampText(customBrief?.deadline, 100);
    if (!style) {
      return res.status(400).json({ error: 'Please describe the desired beat style / vibe.' });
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
  } else {
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Order must contain at least one beat.' });
    }
    if (items.length > 30) {
      return res.status(400).json({ error: 'Order cannot exceed 30 items at once.' });
    }
    normalizedItems = items.slice(0, 30).map((item) => ({
      beatId: clampText(item.beatId, 80),
      beatTitle: clampText(item.beatTitle || 'Untitled Beat', 120),
      licenseKey: clampText(item.licenseKey || 'mp3', 24),
      licenseName: clampText(item.licenseName || 'MP3 Lease', 60),
      price: Math.max(0, Math.min(100_000, Number(item.price) || 0)),
      isFreeBogo: Boolean(item.isFreeBogo),
    }));
  }

  const computedSubtotal =
    normalizedType === 'custom_beat'
      ? normalizedItems[0]?.price || 0
      : Math.round(
          (Number(subtotal) || normalizedItems.reduce((sum, it) => sum + (Number(it.price) || 0), 0)) *
            100
        ) / 100;

  let appliedPromoCode = '';
  let finalDiscount = Math.max(0, Number(discount) || 0);
  let finalTotal =
    normalizedType === 'custom_beat'
      ? computedSubtotal
      : Math.max(0, Math.round((Number(total) || computedSubtotal - finalDiscount) * 100) / 100);

  if (normalizedType === 'order' && String(promoCode || '').trim()) {
    const currentStore = readStore();
    const check = evaluatePromoCode(currentStore, promoCode, computedSubtotal);
    if (!check.ok) {
      return res.status(400).json({ error: check.error });
    }
    appliedPromoCode = check.promo.code;
    finalDiscount = check.discountAmount;
    finalTotal = check.finalTotal;
  }

  const orderCode = `MRY-${crypto.randomBytes(2).toString('hex').toUpperCase()}${Math.floor(
    10 + Math.random() * 89
  )}`;

  const newOrder = {
    id: crypto.randomUUID(),
    userId: req.user.id,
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
    customBrief: sanitizedBrief || undefined,
    status: 'new',
    createdAt: new Date().toISOString(),
  };

  let latestStore = null;
  await mutateStore((store) => {
    store.orders.unshift(newOrder);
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

  return res.status(201).json({ order: newOrder });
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

app.get('/api/admin/overview', requireAdmin, (_req, res) => {
  const store = readStore();
  const totalPlays = store.beats.reduce((sum, b) => sum + (Number(b.plays) || 0), 0);
  const totalLikes = store.beats.reduce((sum, b) => sum + (Number(b.likesCount) || 0), 0);
  const totalCartAdds = store.beats.reduce((sum, b) => sum + (Number(b.cartAddsCount) || 0), 0);
  const newOrdersCount = store.orders.filter((o) => o.status === 'new').length;
  const exclusiveOffersCount = store.orders.filter((o) => o.type === 'exclusive_offer').length;
  const customInquiriesCount = store.orders.filter((o) => o.type === 'custom_beat').length;
  const paidOrders = store.orders.filter((o) => o.status === 'paid' || o.status === 'delivered');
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
      return {
        id: b.id,
        title: b.title,
        coverUrl: b.coverUrl,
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

  res.json({
    settings: sanitizePublicSettings(store.settings),
    authConfig: sanitizeAdminAuthConfig(store),
    licenses: store.licenses,
    promoCodes: store.promoCodes || [],
    beats: [...store.beats].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    ),
    orders: store.orders,
    users: store.users.map(sanitizeUser),
    stats: {
      totalBeats: store.beats.length,
      activeBeats: store.beats.filter((b) => b.status === 'active').length,
      totalPlays,
      totalLikes,
      totalCartAdds,
      newOrdersCount,
      exclusiveOffersCount,
      customInquiriesCount,
      paidOrdersCount: paidOrders.length,
      totalRevenue,
      totalUsers: store.users.length,
    },
    analytics: {
      totalPlays,
      totalLikes,
      totalCartAdds,
      totalOrders: store.orders.length,
      paidOrdersCount: paidOrders.length,
      customInquiriesCount,
      topBeats,
    },
  });
});

// ==================== ADMIN PROMO CODES ====================

app.post('/api/admin/promos', requireAdmin, async (req, res) => {
  const {
    code,
    discountType = 'percent',
    value,
    minSubtotal = 0,
    maxUses = null,
    expiresAt = null,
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

  const cleanExpires =
    expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(String(expiresAt).trim())
      ? String(expiresAt).trim()
      : null;

  const promo = {
    id: crypto.randomUUID(),
    code: cleanCode,
    discountType: normalizedType,
    value: Math.round(numValue * 100) / 100,
    minSubtotal: Math.max(0, Math.round((Number(minSubtotal) || 0) * 100) / 100),
    maxUses: parsedMaxUses,
    usedCount: 0,
    expiresAt: cleanExpires,
    active: true,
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
  ]),
  async (req, res) => {
    const files = req.files || {};
    const audioFile = files.audio?.[0];
    const coverFile = files.cover?.[0];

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
    };

    const uploadedAudioUrl = await persistUploadedFile(audioFile, 'audio');
    const existingCoverUrl = String(body.existingCoverUrl || '').trim();
    const isValidExistingCover =
      existingCoverUrl.startsWith('/uploads/') ||
      existingCoverUrl.startsWith('https://') ||
      existingCoverUrl.startsWith('http://');
    const coverUrl = coverFile
      ? await persistUploadedFile(coverFile, 'covers')
      : isValidExistingCover
      ? existingCoverUrl
      : await generateAutoCoverSvg(title, genre, bpm, musicalKey);

    const newBeat = {
      id: crypto.randomUUID(),
      title,
      producer: String(body.producer || store.settings.storeName).trim(),
      bpm,
      musicalKey,
      genre,
      mood,
      tags,
      duration: Math.max(1, Number(body.duration) || 120),
      audioUrl: uploadedAudioUrl,
      coverUrl,
      waveform: normalizeWaveform(body.waveform),
      prices,
      deliveryLinks,
      featured: body.featured === 'true' || body.featured === true,
      freeDownload: body.freeDownload === 'true' || body.freeDownload === true,
      status: ['active', 'sold', 'draft'].includes(body.status) ? body.status : 'active',
      plays: 0,
      createdAt: new Date().toISOString(),
    };

    await mutateStore((s) => {
      s.beats.unshift(newBeat);
      return s;
    });

    return res.status(201).json({ beat: newBeat });
  }
);

app.put(
  '/api/beats/:id',
  requireAdmin,
  upload.fields([
    { name: 'audio', maxCount: 1 },
    { name: 'cover', maxCount: 1 },
  ]),
  async (req, res) => {
    const { id } = req.params;
    const files = req.files || {};
    const audioFile = files.audio?.[0];
    const coverFile = files.cover?.[0];
    const body = req.body || {};

    const uploadedAudioUrl = audioFile ? await persistUploadedFile(audioFile, 'audio') : null;
    const uploadedCoverUrl = coverFile ? await persistUploadedFile(coverFile, 'covers') : null;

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
          }
        : existing.deliveryLinks || { mp3Url: '', wavUrl: '', stemsUrl: '' };

      updatedBeat = {
        ...existing,
        title: body.title ? String(body.title).trim() : existing.title,
        producer: body.producer ? String(body.producer).trim() : existing.producer,
        bpm: body.bpm ? Math.max(40, Math.min(240, Number(body.bpm))) : existing.bpm,
        musicalKey: body.musicalKey ? String(body.musicalKey).trim() : existing.musicalKey,
        genre: body.genre ? String(body.genre).trim() : existing.genre,
        mood: body.mood ? String(body.mood).trim() : existing.mood,
        tags,
        duration: body.duration ? Math.max(1, Number(body.duration)) : existing.duration,
        audioUrl: uploadedAudioUrl || existing.audioUrl,
        coverUrl: uploadedCoverUrl || existing.coverUrl,
        waveform: body.waveform ? normalizeWaveform(body.waveform) : existing.waveform,
        prices,
        deliveryLinks,
        featured:
          body.featured !== undefined
            ? body.featured === 'true' || body.featured === true
            : existing.featured,
        freeDownload:
          body.freeDownload !== undefined
            ? body.freeDownload === 'true' || body.freeDownload === true
            : existing.freeDownload,
        status: ['active', 'sold', 'draft'].includes(body.status) ? body.status : existing.status,
      };

      store.beats[idx] = updatedBeat;
      if (audioFile && oldAudioUrl !== updatedBeat.audioUrl) {
        cleanupUploadIfUnused(oldAudioUrl, store.beats);
      }
      if (coverFile && oldCoverUrl !== updatedBeat.coverUrl) {
        cleanupUploadIfUnused(oldCoverUrl, store.beats);
      }
      return store;
    });

    if (!updatedBeat) {
      return res.status(404).json({ error: 'Beat not found.' });
    }
    return res.json({ beat: updatedBeat });
  }
);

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
      target.status = 'delivered';
      target.deliveredAt = new Date().toISOString();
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
  if (!['new', 'negotiating', 'paid', 'delivered'].includes(status)) {
    return res.status(400).json({ error: 'Invalid order status.' });
  }

  let updatedOrder = null;
  await mutateStore((store) => {
    const order = store.orders.find((o) => o.id === id);
    if (order) {
      order.status = status;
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

// Serve built production SPA when dist exists
const distDir = path.join(ROOT_DIR, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) {
      return next();
    }
    return res.sendFile(path.join(distDir, 'index.html'));
  });
}

initStorage()
  .then((info) => {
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
