/**
 * Read-only MIRAY STORE catalog readiness, audio separation, cover duplication & tag audit.
 * - NEVER mutates production DB, NEVER writes or deletes storage objects, NEVER prints secrets/private URLs/tokens/PII.
 * - Usage:
 *   node scripts/audit-catalog-readiness.mjs [--live=https://miray-store.onrender.com] [--local] [--json]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { extractBeatTypeBeatArtists } from '../server/commerce.js';

const args = process.argv.slice(2);
const useLocal = args.includes('--local');
const asJson = args.includes('--json');
const liveArg = args.find((a) => a.startsWith('--live='));
const liveBase = liveArg ? liveArg.slice('--live='.length).replace(/\/+$/, '') : 'https://miray-store.onrender.com';

function sha256Short(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
}

/**
 * Parses MPEG-1 Layer III frame header bitrate (kbps) from a raw MP3 buffer, if present.
 */
function detectMp3BitrateKbps(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  let offset = 0;
  if (buf.subarray(0, 3).toString('ascii') === 'ID3' && buf.length > 10) {
    const tagSize =
      ((buf[6] & 0x7f) << 21) |
      ((buf[7] & 0x7f) << 14) |
      ((buf[8] & 0x7f) << 7) |
      (buf[9] & 0x7f);
    offset = 10 + tagSize;
  }
  const bitratesV1L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
  const limit = Math.min(buf.length - 4, offset + 4096);
  for (let i = offset; i < limit; i++) {
    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) {
      const versionBits = (buf[i + 1] >> 3) & 0x03;
      const layerBits = (buf[i + 1] >> 1) & 0x03;
      const bitrateIdx = (buf[i + 2] >> 4) & 0x0f;
      if (versionBits === 3 && layerBits === 1 && bitrateIdx > 0 && bitrateIdx < 15) {
        return bitratesV1L3[bitrateIdx];
      }
    }
  }
  return null;
}

function classifyPublicSource(url) {
  const s = String(url || '');
  if (!s) return 'missing';
  if (s.includes('/storage/v1/object/public/')) return 'supabase_public_bucket';
  if (s.startsWith('/uploads/')) return 'local_uploads';
  if (/^https?:\/\//i.test(s)) return 'external_public_url';
  return 'other';
}

function redactCoverKey(rawUrl) {
  const clean = String(rawUrl || '').split('?')[0].trim();
  if (!clean) return '(none)';
  const base = clean.split('/').pop() || 'cover';
  const hash = crypto.createHash('sha256').update(clean).digest('hex').slice(0, 8);
  return `${base.slice(0, 40)}#${hash}`;
}

function buildReport({ mode, hasPrivateAccess, beats, settings }) {
  const coverMap = new Map();
  const untaggedBeats = [];
  const missingDescriptionSlugs = [];
  const typeBeatCollectionCounts = new Map();
  const rows = [];
  const genreCounts = {};
  const draftSuggestions = [];
  const masterAuditCounts = { verified: 0, problematic: 0, unverified: 0 };

  for (const beat of beats) {
    if (beat.status === 'draft' || beat.status === 'archived') continue;
    const genre = beat.genre || '(none)';
    genreCounts[genre] = (genreCounts[genre] || 0) + 1;

    const coverKey = String(beat.coverUrl || '').split('?')[0] || '(none)';
    if (!coverMap.has(coverKey)) coverMap.set(coverKey, []);
    coverMap.get(coverKey).push({ title: beat.title, slug: beat.slug });

    const tags = Array.isArray(beat.tags) ? beat.tags.filter(Boolean) : [];
    if (tags.length === 0) {
      untaggedBeats.push({
        title: beat.title,
        slug: beat.slug,
        genre: beat.genre || '',
        bpm: beat.bpm || null,
        musicalKey: beat.musicalKey || '',
        mood: beat.mood || '',
      });
    }

    if (!String(beat.description || '').trim()) {
      missingDescriptionSlugs.push(beat.slug);
    }

    const derivedArtists = extractBeatTypeBeatArtists(beat);
    for (const a of derivedArtists) {
      typeBeatCollectionCounts.set(a.slug, {
        artistName: a.artistName,
        count: (typeBeatCollectionCounts.get(a.slug)?.count || 0) + 1,
      });
    }

    if (!String(beat.typeBeat || '').trim() && derivedArtists.length > 0) {
      draftSuggestions.push({
        slug: beat.slug,
        title: beat.title,
        suggestedTypeBeat: derivedArtists.map((a) => a.artistName).join(', '),
        basis: 'Existing owner-assigned artist tag (no invented artist)',
      });
    }

    let auditBucket = 'unverified';
    if (hasPrivateAccess) {
      const st = beat._audit?.verificationStatus || 'unverified';
      const cmp = beat._audit?.checksumComparison || '';
      if (st === 'private_master_verified' && !cmp.startsWith('identical_sha256')) {
        auditBucket = 'verified';
      } else if (
        cmp.startsWith('identical_sha256') ||
        cmp === 'private_master_missing_object' ||
        (beat.audioIsTaggedPreview && !beat._audit?.hasPrivateMasterMp3)
      ) {
        auditBucket = 'problematic';
      } else {
        auditBucket = 'unverified';
      }
    }
    masterAuditCounts[auditBucket] += 1;

    const row = {
      title: beat.title,
      slug: beat.slug,
      genre: beat.genre || '',
      bpm: beat.bpm || null,
      musicalKey: beat.musicalKey || '',
      hasAssignedDemo: Boolean(beat.hasFreeDemo || beat.demoAudioUrl || beat.audioIsTaggedPreview),
      demoFlaggedTagged: Boolean(beat.audioIsTaggedPreview),
      separateCleanMaster: hasPrivateAccess ? Boolean(beat._audit?.hasPrivateMasterMp3) : 'unverified_no_private_access',
      deliverySource: hasPrivateAccess
        ? beat._audit?.mp3Source || 'missing'
        : 'unverified_no_private_access',
      publicAudioSource: classifyPublicSource(beat.audioUrl),
      checksumComparison: hasPrivateAccess
        ? beat._audit?.checksumComparison || 'not_comparable'
        : 'unverified_no_private_access',
      bitrateKbps: hasPrivateAccess
        ? beat._audit?.bitrateKbps ?? (beat.audioBitrate || null)
        : beat.audioBitrate || null,
      availableLicenses: Array.isArray(beat.availableLicenses) ? beat.availableLicenses : [],
      tierFulfillment: beat.tierFulfillment || {},
      auditBucket,
      verificationStatus: hasPrivateAccess ? beat._audit?.verificationStatus || 'checked' : 'unverified_no_private_access',
    };
    rows.push(row);
  }

  const duplicateCovers = [];
  for (const [coverPath, list] of coverMap.entries()) {
    if (list.length > 1) {
      duplicateCovers.push({
        coverRef: redactCoverKey(coverPath),
        count: list.length,
        beats: list,
      });
    }
  }
  duplicateCovers.sort((a, b) => b.count - a.count);

  const typeBeatCollections = [...typeBeatCollectionCounts.entries()]
    .map(([slug, info]) => ({ slug, artistName: info.artistName, beatCount: info.count }))
    .sort((a, b) => b.beatCount - a.beatCount);

  return {
    generatedAt: new Date().toISOString(),
    mode,
    hasPrivateAccess,
    notice: hasPrivateAccess
      ? 'Private storage inspected read-only. Note: distinct checksums between demo and master do NOT by themselves prove an audible voice tag; URL type alone is never used to infer audio equality.'
      : 'Read-only public API audit only (no Supabase service-role key or private bucket access in this environment). Private masters, checksums, and paid file contents remain UNVERIFIED; URL type alone is never used to infer whether preview matches paid audio.',
    summary: {
      publishedBeats: rows.length,
      genres: genreCounts,
      masterAuditCounts,
      uniqueCovers: coverMap.size,
      duplicateCoverGroups: duplicateCovers.length,
      untaggedCount: untaggedBeats.length,
      withDescription: rows.length - missingDescriptionSlugs.length,
      withoutDescription: missingDescriptionSlugs.length,
      withTypeBeat: beats.filter((b) => b.status !== 'draft' && b.status !== 'archived' && String(b.typeBeat || '').trim()).length,
      withFeaturedFlag: beats.filter((b) => b.status !== 'draft' && b.status !== 'archived' && Boolean(b.featured)).length,
      featuredBeatId: settings?.featuredBeatId || null,
      typeBeatCollections,
      draftTypeBeatFromExistingTagsCount: draftSuggestions.length,
    },
    untaggedBeats,
    duplicateCovers,
    draftSuggestionsSample: draftSuggestions.slice(0, 10),
    beats: rows,
  };
}

async function run() {
  let mode = 'live_public_readonly';
  let hasPrivateAccess = false;
  let beats = [];
  let settings = {};

  if (useLocal) {
    mode = 'local_store_readonly';
    const { initStorage, readStore, readPrivateObject, UPLOADS_DIR } = await import('../server/storage.js');
    const { snapshotItemFileVersions } = await import('../server/assetReadiness.js');
    await initStorage();
    const store = readStore();
    hasPrivateAccess = true;
    settings = store.settings || {};
    beats = [];
    for (const beat of store.beats || []) {
      const snap = snapshotItemFileVersions(beat, 'mp3');
      const pmKey = beat.privateMasters?.mp3 || '';
      let masterBuf = null;
      let demoBuf = null;
      if (pmKey) {
        masterBuf = await readPrivateObject(pmKey).catch(() => null);
      }
      const demoRef = beat.demoAudioUrl || beat.audioUrl || '';
      if (demoRef.startsWith('/uploads/')) {
        const full = path.resolve(UPLOADS_DIR, demoRef.replace('/uploads/', ''));
        if (fs.existsSync(full)) demoBuf = fs.readFileSync(full);
      }
      let checksumComparison = 'not_comparable';
      if (masterBuf && demoBuf) {
        const mHash = sha256Short(masterBuf);
        const dHash = sha256Short(demoBuf);
        checksumComparison =
          mHash === dHash
            ? `identical_sha256(${mHash})`
            : `distinct_sha256(demo=${dHash},master=${mHash})_voice_tag_unverified`;
      } else if (pmKey && !masterBuf) {
        checksumComparison = 'private_master_missing_object';
      } else if (!pmKey) {
        checksumComparison = 'no_private_master_linked';
      }
      beats.push({
        ...beat,
        _audit: {
          hasPrivateMasterMp3: Boolean(pmKey && masterBuf),
          mp3Source: snap.mp3Source,
          checksumComparison,
          bitrateKbps: detectMp3BitrateKbps(masterBuf || demoBuf),
          verificationStatus: pmKey && masterBuf ? 'private_master_verified' : 'missing_private_master',
        },
      });
    }
  } else {
    const res = await fetch(`${liveBase}/api/store`);
    if (!res.ok) {
      throw new Error(`Failed to fetch ${liveBase}/api/store (${res.status})`);
    }
    const payload = await res.json();
    beats = Array.isArray(payload.beats) ? payload.beats : [];
    settings = payload.settings || {};
  }

  const report = buildReport({ mode, hasPrivateAccess, beats, settings });

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`\n=== MIRAY CATALOG READ-ONLY AUDIT (${report.mode}) ===`);
  console.log(`Notice: ${report.notice}`);
  console.log('Summary:', JSON.stringify(report.summary, null, 2));
  console.log(`\nUntagged beats (${report.untaggedBeats.length}):`);
  for (const b of report.untaggedBeats) {
    console.log(`  - ${b.title} (/beats/${b.slug}) | ${b.genre} | ${b.bpm} BPM | ${b.musicalKey || '—'} | mood=${b.mood || '—'}`);
  }
  console.log(`\nDuplicate cover groups (${report.duplicateCovers.length} groups sharing art across ${report.summary.publishedBeats} beats):`);
  for (const g of report.duplicateCovers.slice(0, 15)) {
    console.log(`  - ${g.coverRef} (${g.count} beats): ${g.beats.map((x) => x.title).join(', ')}`);
  }
  if (report.duplicateCovers.length > 15) {
    console.log(`  ... and ${report.duplicateCovers.length - 15} more shared cover groups`);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
