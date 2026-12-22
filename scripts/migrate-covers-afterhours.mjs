#!/usr/bin/env node
/**
 * Reversible, idempotent After Hours cover migration CLI for MIRAY STORE.
 *
 * Usage:
 *   node scripts/migrate-covers-afterhours.mjs --dry-run [--store=/path/to/store.json]
 *   node scripts/migrate-covers-afterhours.mjs --apply   [--store=/path/to/store.json]
 *   node scripts/migrate-covers-afterhours.mjs --rollback [--store=/path/to/store.json]
 *
 * Safety guarantees:
 * - Never touches Supabase/production unless explicitly pointed at a local store file.
 * - Preserves `coverOriginalUrl` on every migrated beat and NEVER deletes old cover files.
 * - Manual covers and uncertain/unrecognized URLs are skipped and reported separately.
 * - Re-running `--apply` is 100% idempotent (0 mutations on second run).
 * - Running `--rollback` restores exact `coverOriginalUrl` and marks `coverMigration.rolledBack = true`
 *   so even presentation-layer upgrades revert cleanly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COVER_ART_VERSION,
  classifyBeatCover,
  getAfterHoursAssignment,
} from '../server/afterHoursCovers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const flags = {
    mode: 'dry-run',
    storePath: '',
    json: false,
  };
  for (const arg of argv) {
    if (arg === '--dry-run') flags.mode = 'dry-run';
    else if (arg === '--apply') flags.mode = 'apply';
    else if (arg === '--rollback') flags.mode = 'rollback';
    else if (arg === '--json') flags.json = true;
    else if (arg.startsWith('--store=')) flags.storePath = arg.slice('--store='.length);
  }
  if (!flags.storePath) {
    const baseRoot = process.env.DATA_ROOT
      ? path.resolve(process.env.DATA_ROOT)
      : path.join(ROOT_DIR, 'server');
    flags.storePath = path.join(baseRoot, 'data', 'store.json');
  } else {
    flags.storePath = path.resolve(flags.storePath);
  }
  return flags;
}

export function migrateStoreCovers(store, mode = 'dry-run') {
  const beats = Array.isArray(store?.beats) ? store.beats : [];
  const report = {
    mode,
    version: COVER_ART_VERSION,
    totalBeats: beats.length,
    updated: 0,
    alreadyUpToDate: 0,
    rolledBack: 0,
    skippedManual: 0,
    skippedUncertain: 0,
    uncertainItems: [],
    flagshipsApplied: [],
  };

  const nowIso = new Date().toISOString();

  for (const beat of beats) {
    if (mode === 'rollback') {
      if (beat.coverMigration?.version === COVER_ART_VERSION && beat.coverOriginalUrl !== undefined) {
        if (!beat.coverMigration.rolledBack || beat.coverUrl !== beat.coverOriginalUrl) {
          beat.coverUrl = beat.coverOriginalUrl;
          delete beat.coverThumbUrl;
          delete beat.coverBakedTypography;
          delete beat.coverCatalogNo;
          delete beat.coverGrade;
          if (beat.coverSource === 'after_hours_auto' || beat.coverSource === 'after_hours_flagship') {
            delete beat.coverSource;
          }
          beat.coverMigration = {
            ...beat.coverMigration,
            rolledBack: true,
            rolledBackAt: nowIso,
          };
          report.rolledBack++;
        } else {
          report.alreadyUpToDate++;
        }
      } else {
        report.alreadyUpToDate++;
      }
      continue;
    }

    // For apply / dry-run: allow re-applying a previously rolled-back beat if desired
    const candidateBeat = beat.coverMigration?.rolledBack
      ? { ...beat, coverMigration: undefined }
      : beat;
    const cls = classifyBeatCover(candidateBeat);

    if (cls.kind === 'manual') {
      report.skippedManual++;
      continue;
    }
    if (!cls.replaceable) {
      report.skippedUncertain++;
      report.uncertainItems.push({
        id: beat.id,
        title: beat.title,
        coverUrl: beat.coverUrl,
        reason: cls.reason,
      });
      continue;
    }

    const assigned = getAfterHoursAssignment(beat);
    const alreadyApplied =
      beat.coverMigration?.version === COVER_ART_VERSION &&
      !beat.coverMigration?.rolledBack &&
      beat.coverUrl === assigned.coverUrl &&
      beat.coverThumbUrl === assigned.coverThumbUrl &&
      beat.coverVersion === COVER_ART_VERSION;

    if (alreadyApplied) {
      report.alreadyUpToDate++;
      continue;
    }

    if (assigned.isFlagship) {
      report.flagshipsApplied.push({ id: beat.id, title: beat.title, coverUrl: assigned.coverUrl });
    }

    if (mode === 'apply') {
      const preservedOriginal =
        beat.coverOriginalUrl !== undefined
          ? beat.coverOriginalUrl
          : String(beat.coverUrl || '').startsWith('/covers-ah/')
          ? ''
          : String(beat.coverUrl || '');

      beat.coverOriginalUrl = preservedOriginal;
      beat.coverUrl = assigned.coverUrl;
      beat.coverThumbUrl = assigned.coverThumbUrl;
      beat.coverBakedTypography = assigned.coverBakedTypography;
      beat.coverCatalogNo = assigned.coverCatalogNo;
      beat.coverGrade = assigned.coverGrade;
      beat.coverVersion = COVER_ART_VERSION;
      beat.coverSource = assigned.isFlagship ? 'after_hours_flagship' : 'after_hours_auto';
      beat.coverMigration = {
        version: COVER_ART_VERSION,
        sourceKind: cls.kind,
        motifId: assigned.motifId,
        appliedAt: nowIso,
        rolledBack: false,
      };
    }

    report.updated++;
  }

  return report;
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isCli) {
  const flags = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(flags.storePath)) {
    console.error(`[migrate-covers] Store file not found: ${flags.storePath}`);
    process.exit(1);
  }
  const raw = fs.readFileSync(flags.storePath, 'utf8');
  const store = JSON.parse(raw);
  const report = migrateStoreCovers(store, flags.mode);

  if (flags.mode === 'apply' || flags.mode === 'rollback') {
    const tmpPath = `${flags.storePath}.tmp.${process.pid}`;
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmpPath, flags.storePath);
  }

  if (flags.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `[migrate-covers:${report.mode}] total=${report.totalBeats} updated=${report.updated} alreadyUpToDate=${report.alreadyUpToDate} rolledBack=${report.rolledBack} manual=${report.skippedManual} uncertain=${report.skippedUncertain}`
    );
    if (report.uncertainItems.length > 0) {
      console.log('Uncertain covers (not touched):', report.uncertainItems);
    }
  }
}
