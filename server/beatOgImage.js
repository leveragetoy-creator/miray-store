import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { escapeHtml } from './security.js';
import { ROOT_DIR, UPLOADS_DIR } from './storage.js';
import { resolveBeatCoverPresentation } from './afterHoursCovers.js';

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const FALLBACK_OG_JPG = path.join(PUBLIC_DIR, 'brand', 'og-cover.jpg');

const OG_CACHE = new Map();
const OG_CACHE_MAX = 64;

function wrapTitleLines(title, maxCharsPerLine = 16, maxLines = 2) {
  const clean = String(title || 'MIRAY BEAT').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxCharsPerLine) return [clean];
  const words = clean.split(' ');
  const lines = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w.slice(0, maxCharsPerLine + 4);
    } else if ((current + ' ' + w).length <= maxCharsPerLine) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w.slice(0, maxCharsPerLine + 4);
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines) {
    const joined = lines.join(' ');
    if (joined.length < clean.length) {
      lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, '').slice(0, maxCharsPerLine - 1) + '…';
    }
  }
  return lines;
}

function resolveLocalCoverFile(coverUrl) {
  const cleanPath = String(coverUrl || '').split('?')[0].trim();
  if (!cleanPath || cleanPath.endsWith('.svg')) return null;
  if (cleanPath.startsWith('/uploads/')) {
    const rel = cleanPath.replace('/uploads/', '');
    if (!rel || rel.includes('..')) return null;
    const full = path.resolve(UPLOADS_DIR, rel);
    if (full.startsWith(path.resolve(UPLOADS_DIR)) && fs.existsSync(full)) return full;
    return null;
  }
  if (cleanPath.startsWith('/')) {
    const rel = cleanPath.replace(/^\/+/, '');
    if (!rel || rel.includes('..')) return null;
    const full = path.resolve(PUBLIC_DIR, rel);
    if (full.startsWith(path.resolve(PUBLIC_DIR)) && fs.existsSync(full)) return full;
  }
  return null;
}

export function getFallbackOgBuffer() {
  if (fs.existsSync(FALLBACK_OG_JPG)) {
    return fs.readFileSync(FALLBACK_OG_JPG);
  }
  return null;
}

/**
 * Renders a crisp 1200x630 JPEG OpenGraph preview card for an individual beat
 * with its artwork, title, BPM, musical key, and genre. Falls back to /brand/og-cover.jpg on any error.
 */
export async function renderBeatOgJpeg(beat) {
  if (!beat) return getFallbackOgBuffer();

  const cover = resolveBeatCoverPresentation(beat);
  const coverUrl = cover.coverUrl || beat.coverUrl || '';
  const cacheKey = `${beat.id}|${beat.title}|${beat.bpm}|${beat.musicalKey}|${beat.genre}|${coverUrl}`;
  if (OG_CACHE.has(cacheKey)) {
    return OG_CACHE.get(cacheKey);
  }

  try {
    const coverFile = resolveLocalCoverFile(coverUrl);
    const titleLines = wrapTitleLines(String(beat.title || 'MIRAY').toUpperCase(), 17, 2);
    const titleFontSize = titleLines.length > 1 || titleLines[0].length > 13 ? 52 : 64;
    const bpmText = beat.bpm ? `${beat.bpm} BPM` : '';
    const keyText = beat.musicalKey ? String(beat.musicalKey) : '';
    const genreText = beat.genre ? String(beat.genre).toUpperCase() : 'BEAT';
    const metaParts = [bpmText, keyText, genreText].filter(Boolean);

    const titleSvg = titleLines
      .map(
        (line, idx) =>
          `<text x="580" y="${238 + idx * (titleFontSize + 12)}" fill="#f4e8d6" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-weight="800" font-size="${titleFontSize}" letter-spacing="1">${escapeHtml(line)}</text>`
      )
      .join('');

    const pillsY = titleLines.length > 1 ? 378 : 326;
    let pillX = 580;
    const pillsSvg = metaParts
      .map((part, idx) => {
        const w = Math.max(108, part.length * 14 + 34);
        const fill = idx === 0 ? '#bc2b20' : '#1b1311';
        const stroke = idx === 0 ? '#df4236' : '#805b3c';
        const color = idx === 0 ? '#fff7e9' : '#e9bd7a';
        const svg = `<g>
          <rect x="${pillX}" y="${pillsY}" width="${w}" height="46" rx="5" fill="${fill}" stroke="${stroke}" stroke-width="1.5" />
          <text x="${pillX + w / 2}" y="${pillsY + 30}" text-anchor="middle" fill="${color}" font-family="DejaVu Sans Mono, Courier New, monospace" font-weight="700" font-size="21">${escapeHtml(part)}</text>
        </g>`;
        pillX += w + 14;
        return svg;
      })
      .join('');

    const overlaySvg = Buffer.from(
      `<svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="bgGlow" cx="28%" cy="46%" r="72%">
            <stop offset="0%" stop-color="#3a1410" />
            <stop offset="52%" stop-color="#140b0a" />
            <stop offset="100%" stop-color="#090606" />
          </radialGradient>
          <linearGradient id="topBar" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#bc2b20" />
            <stop offset="48%" stop-color="#e9bd7a" />
            <stop offset="100%" stop-color="#3b261d" />
          </linearGradient>
        </defs>
        <rect width="1200" height="630" fill="url(#bgGlow)" />
        <rect x="28" y="28" width="1144" height="574" fill="none" stroke="#d9b786" stroke-opacity="0.34" stroke-width="1.5" />
        <rect x="28" y="28" width="1144" height="4" fill="url(#topBar)" />

        <!-- Artwork frame border -->
        <rect x="74" y="84" width="462" height="462" rx="4" fill="#120c0b" stroke="#d9b786" stroke-opacity="0.55" stroke-width="2" />

        <!-- Brand eyebrow -->
        <circle cx="590" cy="136" r="6" fill="#e44337" />
        <text x="610" y="143" fill="#e9bd7a" font-family="DejaVu Sans Mono, Courier New, monospace" font-weight="700" font-size="20" letter-spacing="3">MIRAY STORE · BEAT</text>

        <!-- Beat Title -->
        ${titleSvg}

        <!-- BPM / Key / Genre pills -->
        ${pillsSvg}

        <!-- License strip -->
        <line x1="580" y1="480" x2="1120" y2="480" stroke="#634735" stroke-dasharray="6 6" stroke-width="1.5" />
        <text x="580" y="518" fill="#d3c7b9" font-family="DejaVu Sans Mono, Courier New, monospace" font-size="18" letter-spacing="1.5">MP3 · WAV · TRACKOUT STEMS · UNLIMITED</text>
        <text x="580" y="548" fill="#9d8d7f" font-family="DejaVu Sans Mono, Courier New, monospace" font-size="16" letter-spacing="1">PRODUCED BY MIRAY · INSTANT LICENSE</text>
      </svg>`
    );

    const composites = [];
    if (coverFile) {
      const artBuf = await sharp(coverFile)
        .resize(456, 456, { fit: 'cover', position: 'centre' })
        .png()
        .toBuffer();
      composites.push({ input: artBuf, left: 77, top: 87 });
    }

    const outBuf = await sharp(overlaySvg)
      .composite(composites)
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer();

    if (OG_CACHE.size >= OG_CACHE_MAX) {
      const oldestKey = OG_CACHE.keys().next().value;
      OG_CACHE.delete(oldestKey);
    }
    OG_CACHE.set(cacheKey, outBuf);
    return outBuf;
  } catch {
    return getFallbackOgBuffer();
  }
}
