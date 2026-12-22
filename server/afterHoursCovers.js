import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const COVER_ART_VERSION = 'ah1';
export const COVER_FALLBACK_URL = `/covers-ah/v1/fallback.webp?v=${COVER_ART_VERSION}`;
export const MOTIF_COUNT = 24;

// Immutable-ID binding for the 4 flagship After Hours artworks from MIRAY-Playhead-Kit
export const FLAGSHIP_COVERS_BY_ID = Object.freeze({
  'ca6aecb4-f33f-4cd4-b850-6ee051454285': {
    expectedTitle: 'XORT',
    motifId: 'flagship-xort',
    coverUrl: `/covers-ah/v1/flagship-xort.webp?v=${COVER_ART_VERSION}`,
    coverThumbUrl: `/covers-ah/v1/thumbs/flagship-xort.webp?v=${COVER_ART_VERSION}`,
    coverBakedTypography: true,
    coverCatalogNo: '01',
    coverGrade: 0,
  },
  'bc3792f9-e7a2-4f26-bb17-2e86bf79e0ee': {
    expectedTitle: 'XG',
    motifId: 'flagship-xg',
    coverUrl: `/covers-ah/v1/flagship-xg.webp?v=${COVER_ART_VERSION}`,
    coverThumbUrl: `/covers-ah/v1/thumbs/flagship-xg.webp?v=${COVER_ART_VERSION}`,
    coverBakedTypography: true,
    coverCatalogNo: '02',
    coverGrade: 0,
  },
  '6361d01a-1c1a-43c1-8572-011e1b75d83b': {
    expectedTitle: 'XAM',
    motifId: 'flagship-xam',
    coverUrl: `/covers-ah/v1/flagship-xam.webp?v=${COVER_ART_VERSION}`,
    coverThumbUrl: `/covers-ah/v1/thumbs/flagship-xam.webp?v=${COVER_ART_VERSION}`,
    coverBakedTypography: true,
    coverCatalogNo: '03',
    coverGrade: 0,
  },
  '5655cc5d-3ee1-44a2-903c-ffe9ddbe59ad': {
    expectedTitle: 'WORLDWIDE',
    motifId: 'flagship-worldwide',
    coverUrl: `/covers-ah/v1/flagship-worldwide.webp?v=${COVER_ART_VERSION}`,
    coverThumbUrl: `/covers-ah/v1/thumbs/flagship-worldwide.webp?v=${COVER_ART_VERSION}`,
    coverBakedTypography: true,
    coverCatalogNo: '04',
    coverGrade: 0,
  },
});

let CATALOG_MAP = {};
try {
  const mapPath = path.join(__dirname, 'afterHoursCatalogMap.json');
  if (fs.existsSync(mapPath)) {
    CATALOG_MAP = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  }
} catch {
  CATALOG_MAP = {};
}

function fnv1a(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const RASTER_EXT_RE = /\.(webp|png|jpe?g|avif|gif)(\?.*)?$/i;
const LEGACY_AUTO_SVG_URL_RE = /\/covers\/\d{13}-[0-9a-f]{8}\.svg(\?.*)?$/i;
const LEGACY_PREFIX_SVG_RE = /\/cover-[^/]+\.svg(\?.*)?$/i;
const LEGACY_API_SVG_RE = /\/api\/beats\/[^/]+\/cover\.svg(\?.*)?$/i;

/**
 * Classifies a beat's stored cover by inspecting metadata, URL pattern, and (optionally)
 * actual SVG content. Never marks manual raster covers or unrecognized URLs as replaceable.
 */
export function classifyBeatCover(beat, svgContent = null) {
  if (!beat || typeof beat !== 'object') {
    return { kind: 'uncertain', replaceable: false, reason: 'invalid_beat' };
  }

  if (beat.coverMigration?.rolledBack === true) {
    return { kind: 'rolled_back', replaceable: false, reason: 'migration_rolled_back' };
  }

  const rawUrl = String(beat.coverUrl || '').trim();
  const cleanUrl = rawUrl.split('#')[0];

  // #1 Priority: explicit manual cover uploaded/assigned by admin
  if (beat.coverSource === 'manual') {
    return { kind: 'manual', replaceable: false, reason: 'explicit_manual_source' };
  }

  // Already managed by After Hours cover layer
  if (beat.coverSource === 'after_hours_auto' || cleanUrl.startsWith('/covers-ah/')) {
    return { kind: 'after_hours_auto', replaceable: true, reason: 'after_hours_managed' };
  }

  // Missing cover -> safe to supply After Hours artwork
  if (!cleanUrl) {
    return { kind: 'empty', replaceable: true, reason: 'empty_cover_url' };
  }

  // Any non-/covers-ah/ raster artwork is a manual upload -> NEVER replace
  if (RASTER_EXT_RE.test(cleanUrl)) {
    return { kind: 'manual', replaceable: false, reason: 'manual_raster_image' };
  }

  // Explicit SVG content fingerprint check when available (used by migration/inventory audit)
  if (typeof svgContent === 'string' && svgContent.length > 0) {
    if (svgContent.includes('MIRAY // MRY-') && svgContent.includes('id="bottomFade"')) {
      return { kind: 'legacy_auto_v2_green', replaceable: true, reason: 'svg_fingerprint_v2_green' };
    }
    if (svgContent.includes('id="orb"') && svgContent.includes('#0A0A0B') && svgContent.includes('viewBox="0 0 600 600"')) {
      return { kind: 'legacy_auto_v1_grey_orb', replaceable: true, reason: 'svg_fingerprint_v1_grey_orb' };
    }
    if (svgContent.includes('MIRAY //') && svgContent.includes('#B9FF38')) {
      return { kind: 'legacy_auto_v2_green', replaceable: true, reason: 'svg_fingerprint_legacy_green' };
    }
    return { kind: 'uncertain', replaceable: false, reason: 'svg_unrecognized_content' };
  }

  // Confirmed legacy auto-generated URL formats from server/index.js & server/covers.js
  if (LEGACY_API_SVG_RE.test(cleanUrl) || LEGACY_PREFIX_SVG_RE.test(cleanUrl)) {
    return { kind: 'legacy_auto_url', replaceable: true, reason: 'legacy_auto_endpoint' };
  }

  if (LEGACY_AUTO_SVG_URL_RE.test(cleanUrl)) {
    return { kind: 'legacy_auto_svg', replaceable: true, reason: 'legacy_auto_timestamp_svg' };
  }

  // Unrecognized external or custom SVG URL -> never touch automatically
  return { kind: 'uncertain', replaceable: false, reason: 'unrecognized_cover_url' };
}

/**
 * Computes the deterministic After Hours artwork assignment for a replaceable beat.
 */
export function getAfterHoursAssignment(beat) {
  const id = String(beat?.id || '');
  const flagship = FLAGSHIP_COVERS_BY_ID[id];
  if (flagship) {
    return { ...flagship, isFlagship: true };
  }

  const mapped = CATALOG_MAP[id];
  if (Array.isArray(mapped) && mapped.length >= 3) {
    const [motifNum, catalogNo, grade] = mapped;
    const code = `m${String(motifNum).padStart(2, '0')}`;
    return {
      motifId: code,
      coverUrl: `/covers-ah/v1/motifs/${code}.webp?v=${COVER_ART_VERSION}`,
      coverThumbUrl: `/covers-ah/v1/thumbs/${code}.webp?v=${COVER_ART_VERSION}`,
      coverBakedTypography: false,
      coverCatalogNo: String(catalogNo),
      coverGrade: Number(grade) || 0,
      isFlagship: false,
    };
  }

  // Deterministic assignment for newly uploaded beats without manual covers
  const seed = fnv1a(id || beat?.slug || beat?.title || 'miray');
  const motifNum = (seed % MOTIF_COUNT) + 1;
  const code = `m${String(motifNum).padStart(2, '0')}`;
  const grade = (seed >>> 5) % 6;
  const serial = String(((seed >>> 9) % 800) + 173).padStart(2, '0');
  return {
    motifId: code,
    coverUrl: `/covers-ah/v1/motifs/${code}.webp?v=${COVER_ART_VERSION}`,
    coverThumbUrl: `/covers-ah/v1/thumbs/${code}.webp?v=${COVER_ART_VERSION}`,
    coverBakedTypography: false,
    coverCatalogNo: serial,
    coverGrade: grade,
    isFlagship: false,
  };
}

/**
 * Resolves the public presentation cover metadata for any beat.
 * - Manual covers ALWAYS win (#1 priority).
 * - Rolled-back beats display their preserved original cover URL.
 * - Confirmed legacy auto-covers & After Hours auto-covers receive versioned WebP URLs.
 * - Never mutates or deletes original stored cover URLs.
 */
export function resolveBeatCoverPresentation(beat) {
  const originalUrl = String(beat?.coverOriginalUrl || beat?.coverUrl || '').trim();
  const classification = classifyBeatCover(beat);

  if (classification.kind === 'rolled_back') {
    const restored = originalUrl || COVER_FALLBACK_URL;
    return {
      coverUrl: restored,
      coverThumbUrl: restored,
      coverBakedTypography: true,
      coverCatalogNo: '',
      coverGrade: 0,
      coverVersion: 'orig',
      coverSource: 'rolled_back',
      coverMotifId: '',
    };
  }

  if (!classification.replaceable) {
    // Manual raster upload or unrecognized custom image — preserve untouched
    const manualUrl = String(beat?.coverUrl || '').trim() || COVER_FALLBACK_URL;
    const manualVersion = beat?.coverVersion || 'manual';
    return {
      coverUrl: manualUrl,
      coverThumbUrl: manualUrl,
      coverBakedTypography: true,
      coverCatalogNo: '',
      coverGrade: 0,
      coverVersion: manualVersion,
      coverSource: classification.kind,
      coverMotifId: '',
    };
  }

  const assigned = getAfterHoursAssignment(beat);
  return {
    coverUrl: assigned.coverUrl,
    coverThumbUrl: assigned.coverThumbUrl,
    coverBakedTypography: assigned.coverBakedTypography,
    coverCatalogNo: assigned.coverCatalogNo,
    coverGrade: assigned.coverGrade,
    coverVersion: COVER_ART_VERSION,
    coverSource: assigned.isFlagship ? 'after_hours_flagship' : 'after_hours_auto',
    coverMotifId: assigned.motifId,
  };
}

/**
 * Generates initial stored cover metadata for newly uploaded beats that do not include a manual cover.
 */
export function buildNewBeatAutoCoverFields(beatId, title = '') {
  const assigned = getAfterHoursAssignment({ id: beatId, title });
  return {
    coverUrl: assigned.coverUrl,
    coverThumbUrl: assigned.coverThumbUrl,
    coverSource: 'after_hours_auto',
    coverVersion: COVER_ART_VERSION,
    coverBakedTypography: assigned.coverBakedTypography,
    coverCatalogNo: assigned.coverCatalogNo,
    coverGrade: assigned.coverGrade,
  };
}
