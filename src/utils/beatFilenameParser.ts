export const MUSICAL_KEYS = [
  'C Min', 'C Maj',
  'C# Min', 'C# Maj',
  'D Min', 'D Maj',
  'D# Min', 'D# Maj',
  'E Min', 'E Maj',
  'F Min', 'F Maj',
  'F# Min', 'F# Maj',
  'G Min', 'G Maj',
  'G# Min', 'G# Maj',
  'A Min', 'A Maj',
  'A# Min', 'A# Maj',
  'B Min', 'B Maj',
] as const;

export const GENRES = [
  'Dark Trap',
  'Rage',
  'Drill',
  'Melodic Trap',
  'Pluggnb',
  'Boom Bap',
  'R&B',
  'Afro',
] as const;

export interface ParsedBeatFilename {
  title: string;
  rawTitle: string;
  bpm: number | null;
  musicalKey: string | null;
}

const FLAT_TO_SHARP: Record<string, string> = {
  DB: 'C#',
  EB: 'D#',
  GB: 'F#',
  AB: 'G#',
  BB: 'A#',
};

function normalizeRoot(noteLetter: string, accidental: string): string {
  const letter = noteLetter.toUpperCase();
  const acc = accidental === '♯' ? '#' : accidental === '♭' ? 'b' : accidental;
  if (acc === 'b' || acc === 'B') {
    const key = `${letter}B`;
    if (FLAT_TO_SHARP[key]) return FLAT_TO_SHARP[key];
  }
  if (acc === '#') {
    if (letter === 'E') return 'F';
    if (letter === 'B') return 'C';
    return `${letter}#`;
  }
  return letter;
}

/**
 * Parses common beatmaker filenames such as:
 * - "POPPIN 165 BMAJ @MIRAY.mp3" -> { title: "POPPIN", bpm: 165, musicalKey: "B Maj" }
 * - "NIGHTFALL - 142 BPM - F#m (prod. Miray).wav" -> { title: "NIGHTFALL", bpm: 142, musicalKey: "F# Min" }
 * - "VAMPIRE_160_C#MIN.mp3" -> { title: "VAMPIRE", bpm: 160, musicalKey: "C# Min" }
 * - "SOUL 132 Bb Minor @MIRAY.mp3" -> { title: "SOUL", bpm: 132, musicalKey: "A# Min" }
 */
export function parseBeatFilename(filename: string): ParsedBeatFilename {
  const withoutExt = filename.replace(/\.[^.]+$/, '').trim();
  const rawTitle = withoutExt.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();

  let working = rawTitle;

  // 1. Remove producer tags like "@MIRAY", "(prod. Miray)", "[prod by miray]"
  working = working
    .replace(/[\(\[\{]\s*prod\.?(?:\s+by)?\s+[^)\]}]+[\)\]\}]/gi, ' ')
    .replace(/\bprod\.?(?:\s+by)?\s+@?[\w.-]+/gi, ' ')
    .replace(/(?:^|\s)@[\w.-]+/g, ' ');

  // 2. Extract Musical Key (check explicit major/minor words first, then compact forms like BMAJ, F#m, Cm)
  let musicalKey: string | null = null;

  // Pattern A: Note + optional accidental + space/dash + minor/min/major/maj
  const spacedKeyRe =
    /(?:^|[\s\-_(\[{|,])([A-Ga-g])([#b♯♭]?)\s*(minor|major|min|maj)(?=$|[\s\-_)\]}|,])/i;
  // Pattern B: Compact note + accidental + m/min/maj (e.g. "BMAJ", "C#MIN", "F#m", "Am", "Dbm", "EbMaj")
  // Avoid matching normal words like "AM" (ambiguous unless near BPM? Actually "Am" in uppercase "AM" could be a word, so require lowercase "m" or "min"/"maj" or accidental)
  const compactKeyRe =
    /(?:^|[\s\-_(\[{|,])([A-G])([#b♯♭]?)(MAJ|MIN|Maj|Min|maj|min|m)(?=$|[\s\-_)\]}|,])/;

  const spacedMatch = working.match(spacedKeyRe);
  if (spacedMatch) {
    const root = normalizeRoot(spacedMatch[1], spacedMatch[2] || '');
    const scale = spacedMatch[3].toLowerCase().startsWith('maj') ? 'Maj' : 'Min';
    const candidate = `${root} ${scale}`;
    if ((MUSICAL_KEYS as readonly string[]).includes(candidate)) {
      musicalKey = candidate;
      working = working.replace(spacedMatch[0], ' ');
    }
  } else {
    const compactMatch = working.match(compactKeyRe);
    if (compactMatch) {
      const root = normalizeRoot(compactMatch[1], compactMatch[2] || '');
      const scaleRaw = compactMatch[3].toLowerCase();
      const scale = scaleRaw.startsWith('maj') ? 'Maj' : 'Min';
      const candidate = `${root} ${scale}`;
      if ((MUSICAL_KEYS as readonly string[]).includes(candidate)) {
        musicalKey = candidate;
        working = working.replace(compactMatch[0], ' ');
      }
    }
  }

  // 3. Extract BPM: first try explicit "165 BPM" / "165bpm", then standalone 2-3 digit number (60..220)
  let bpm: number | null = null;
  const explicitBpmRe = /(?:^|[\s\-_(\[{|,])(\d{2,3})\s*bpm(?=$|[\s\-_)\]}|,])/i;
  const explicitBpmMatch = working.match(explicitBpmRe);
  if (explicitBpmMatch) {
    const val = Number(explicitBpmMatch[1]);
    if (val >= 55 && val <= 230) {
      bpm = val;
      working = working.replace(explicitBpmMatch[0], ' ');
    }
  } else {
    // Look for standalone numbers like "165" (preferring the last one in case title starts with a number like "24K 140")
    const standaloneMatches = [...working.matchAll(/(?:^|[\s\-_(\[{|,])(\d{2,3})(?=$|[\s\-_)\]}|,])/g)];
    for (let i = standaloneMatches.length - 1; i >= 0; i--) {
      const m = standaloneMatches[i];
      const val = Number(m[1]);
      if (val >= 65 && val <= 220) {
        bpm = val;
        const start = m.index ?? 0;
        working = working.slice(0, start) + ' ' + working.slice(start + m[0].length);
        break;
      }
    }
  }

  // 4. Clean leftover punctuation / empty brackets / trailing dashes
  let cleanTitle = working
    .replace(/[\(\[\{]\s*[\)\]\}]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—|,]+/, '')
    .replace(/[\s\-–—|,]+$/, '')
    .trim();

  if (!cleanTitle) {
    cleanTitle = rawTitle || 'UNTITLED';
  }

  return {
    title: cleanTitle.toUpperCase(),
    rawTitle: rawTitle.toUpperCase(),
    bpm,
    musicalKey,
  };
}

/**
 * Strips extension and normalizes stem for matching audio + cover image filenames
 * e.g. "POPPIN 165 BMAJ @MIRAY.mp3" & "POPPIN 165 BMAJ @MIRAY.jpg" -> same stem
 */
export function getFilenameStem(filename: string): string {
  return filename.replace(/\.[^.]+$/, '').trim().toLowerCase();
}
