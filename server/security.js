import crypto from 'node:crypto';

/**
 * Extracts real client IP behind Cloudflare + Render reverse proxy.
 */
export function getClientIp(req) {
  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) {
    return cfIp.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

/**
 * Constant-time string equality check (prevents timing side-channels on admin password).
 */
export function safeEqualStrings(a, b) {
  const strA = String(a ?? '');
  const strB = String(b ?? '');
  const hashA = crypto.createHash('sha256').update(strA, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(strB, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB) && strA.length === strB.length;
}

/**
 * Escapes HTML special characters to prevent HTML/XSS injection in transactional emails.
 */
export function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Trims and clamps untrusted text inputs to a strict maximum character length.
 */
export function clampText(raw, maxLen = 200) {
  return String(raw ?? '').trim().slice(0, maxLen);
}

/**
 * Security HTTP headers middleware (compatible with Telegram Login popup & Supabase media CDN).
 */
export function securityHeadersMiddleware(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  // Must be same-origin-allow-popups (NOT same-origin) so Telegram OAuth popup can post back to opener
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  next();
}

/**
 * Origin-restricted CORS validator (allows same-origin, Render domain, custom ALLOWED_ORIGINS, and local dev).
 */
export function buildCorsOptions() {
  const extraAllowed = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  return {
    origin(origin, callback) {
      // Same-origin browser requests, curl, UptimeRobot, and server-to-server requests omit Origin
      if (!origin) return callback(null, true);
      const lower = origin.toLowerCase();
      if (
        lower.startsWith('http://localhost:') ||
        lower.startsWith('http://127.0.0.1:') ||
        lower.endsWith('.onrender.com') ||
        extraAllowed.includes(lower)
      ) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    maxAge: 86400,
  };
}

/**
 * Bounded in-memory IP rate limiter with automatic TTL cleanup and hard Map cap (prevents RAM exhaustion).
 */
export function createRateLimiter({
  windowMs = 60_000,
  max = 60,
  maxTrackedKeys = 10_000,
  message = 'Too many requests. Please slow down and try again shortly.',
  keyGenerator = (req) => getClientIp(req),
  skip = null,
} = {}) {
  const hits = new Map();

  const sweep = () => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (now >= entry.resetAt) {
        hits.delete(key);
      }
    }
  };

  const timer = setInterval(sweep, Math.min(windowMs, 60_000));
  if (typeof timer.unref === 'function') timer.unref();

  return function rateLimitMiddleware(req, res, next) {
    if (typeof skip === 'function' && skip(req)) {
      return next();
    }

    const now = Date.now();
    const key = String(keyGenerator(req) || 'unknown');
    let entry = hits.get(key);

    if (!entry || now >= entry.resetAt) {
      if (!entry && hits.size >= maxTrackedKeys) {
        sweep();
        // If still full under spoofed-key flood, drop oldest key (FIFO) so RAM stays strictly bounded
        if (hits.size >= maxTrackedKeys) {
          const oldestKey = hits.keys().next().value;
          if (oldestKey !== undefined) hits.delete(oldestKey);
        }
      }
      entry = { count: 1, resetAt: now + windowMs };
      hits.set(key, entry);
    } else {
      entry.count += 1;
    }

    const remaining = Math.max(0, max - entry.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: message, retryAfterSeconds: retryAfterSec });
    }

    return next();
  };
}

/**
 * Deduplicates public engagement counters (plays, cart-adds) per IP + beatId within a cooldown window
 * so bots cannot inflate analytics or hammer disk/Supabase writes.
 */
export function createEngagementGuard({ cooldownMs = 45_000, maxEntries = 15_000 } = {}) {
  const seen = new Map();

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, exp] of seen) {
      if (now >= exp) seen.delete(k);
    }
  }, 60_000);
  if (typeof timer.unref === 'function') timer.unref();

  return function shouldCount(req, action, targetId) {
    const ip = getClientIp(req);
    const key = `${action}:${ip}:${targetId}`;
    const now = Date.now();
    const expiresAt = seen.get(key);
    if (expiresAt && now < expiresAt) {
      return false;
    }
    if (seen.size >= maxEntries) {
      const oldest = seen.keys().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
    seen.set(key, now + cooldownMs);
    return true;
  };
}
