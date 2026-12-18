import type { Beat } from '../types/store';

const FLAT_TO_SHARP: Record<string, string> = {
  db: 'c#',
  eb: 'd#',
  gb: 'f#',
  ab: 'g#',
  bb: 'a#',
};

/**
 * Normalizes any musical key notation into canonical lowercase form, e.g.:
 * "Cm", "C Min", "C minor", "Cmin" -> "c min"
 * "F#m", "Gb minor", "F# min" -> "f# min"
 * "BMaj", "B major", "B maj" -> "b maj"
 */
export function normalizeMusicalKeyQuery(raw: string): string | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;

  const m = s.match(/^([a-g])([#b♯♭]?)\s*(minor|major|min|maj|m)?$/i);
  if (!m) return null;

  // Avoid treating bare single-letter words like "a" as a musical key unless followed by quality or accidental
  if (!m[2] && !m[3]) return null;

  let root = m[1].toLowerCase();
  const acc = m[2] === '♯' ? '#' : m[2] === '♭' ? 'b' : (m[2] || '').toLowerCase();
  if (acc === 'b') {
    root = FLAT_TO_SHARP[`${root}b`] || root;
  } else if (acc === '#') {
    if (root === 'e') root = 'f';
    else if (root === 'b') root = 'c';
    else root = `${root}#`;
  }

  const qual = (m[3] || '').toLowerCase();
  const scale = qual === 'm' || qual.startsWith('min') ? 'min' : qual.startsWith('maj') ? 'maj' : '';
  if (!scale) return null;
  return `${root} ${scale}`;
}

/**
 * Parses a user search string into structured BPM, Musical Key, and text tokens.
 * Examples:
 * - "159", "159 bpm", "159BPM" -> bpm: 159, textTokens: []
 * - "Cm", "C Min", "C minor", "Cmin" -> key: "c min", textTokens: []
 * - "carti type beat 150 f#m" -> bpm: 150, key: "f# min", textTokens: ["carti"]
 */
export function parseSmartSearchQuery(rawQuery: string): {
  bpm: number | null;
  musicalKey: string | null;
  textTokens: string[];
} {
  let q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return { bpm: null, musicalKey: null, textTokens: [] };

  let bpm: number | null = null;
  let musicalKey: string | null = null;

  // Strip common filler phrase "type beat" / "beats"
  q = q.replace(/\btype\s+beats?\b/gi, ' ').replace(/\binstrumentals?\b/gi, ' ');

  // 1. Detect explicit BPM like "159 bpm", "159bpm" or standalone 2-3 digit number in 50..230
  const explicitBpm = q.match(/(?:^|\s)(\d{2,3})\s*bpm(?=$|\s)/i);
  if (explicitBpm) {
    const val = Number(explicitBpm[1]);
    if (val >= 45 && val <= 235) {
      bpm = val;
      q = q.replace(explicitBpm[0], ' ');
    }
  } else {
    const bareBpm = q.match(/(?:^|\s)(\d{2,3})(?=$|\s)/);
    if (bareBpm) {
      const val = Number(bareBpm[1]);
      if (val >= 55 && val <= 230) {
        bpm = val;
        q = q.replace(bareBpm[0], ' ');
      }
    }
  }

  // 2. Detect musical key phrases like "c minor", "c min", "cm", "cmin", "f#m", "bb maj"
  const keyMatch = q.match(
    /(?:^|\s)([a-g][#b♯♭]?\s*(?:minor|major|min|maj)|[a-g][#b♯♭]?m)(?=$|\s)/i
  );
  if (keyMatch) {
    const norm = normalizeMusicalKeyQuery(keyMatch[1]);
    if (norm) {
      musicalKey = norm;
      q = q.replace(keyMatch[0], ' ');
    }
  }

  const textTokens = q
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#/, '').trim())
    .filter((t) => t.length > 0 && t !== 'bpm' && t !== 'key');

  return { bpm, musicalKey, textTokens };
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function tokenMatchesHaystack(token: string, haystack: string, words: string[]): boolean {
  if (haystack.includes(token)) return true;
  if (token.length < 4) return false;
  const maxDist = token.length >= 7 ? 2 : 1;
  for (const w of words) {
    if (Math.abs(w.length - token.length) > maxDist) continue;
    if (levenshtein(token, w) <= maxDist) return true;
  }
  return false;
}

/**
 * Matches a beat against a smart search query (with BPM, Key, and typo-tolerant text matching).
 */
export function matchesSmartSearch(beat: Beat, rawQuery: string): boolean {
  const { bpm, musicalKey, textTokens } = parseSmartSearchQuery(rawQuery);
  if (bpm === null && musicalKey === null && textTokens.length === 0) return true;

  const beatKeyNorm = normalizeMusicalKeyQuery(beat.musicalKey) || beat.musicalKey.toLowerCase();

  if (bpm !== null) {
    const titleHasNum = beat.title.toLowerCase().includes(String(bpm));
    const allowRange = textTokens.length > 0 && bpm % 5 === 0;
    const bpmMatches = allowRange ? Math.abs(beat.bpm - bpm) <= 6 : beat.bpm === bpm;
    if (!bpmMatches && !titleHasNum) return false;
  }

  if (musicalKey !== null && beatKeyNorm !== musicalKey) {
    return false;
  }

  if (textTokens.length > 0) {
    const haystack = [
      beat.title,
      beat.producer,
      beat.genre,
      beat.mood,
      beat.musicalKey,
      beatKeyNorm,
      beat.description || '',
      String(beat.bpm),
      `${beat.bpm}bpm`,
      ...(beat.tags || []),
    ]
      .join(' ')
      .toLowerCase();

    const words = haystack.split(/[^a-z0-9#]+/).filter((w) => w.length >= 3);

    for (const token of textTokens) {
      if (!tokenMatchesHaystack(token, haystack, words)) return false;
    }
  }

  return true;
}

/**
 * Client-side similar beats scoring (matches backend algorithm for instant UI display).
 */
export function findSimilarBeatsClient(targetBeat: Beat, allBeats: Beat[], limit = 4): Beat[] {
  const targetTags = new Set((targetBeat.tags || []).map((t) => t.toLowerCase()));
  const targetGenre = (targetBeat.genre || '').toLowerCase();
  const targetMood = (targetBeat.mood || '').toLowerCase();
  const targetKey = (targetBeat.musicalKey || '').toLowerCase();

  return allBeats
    .filter((b) => b.id !== targetBeat.id && b.status === 'active')
    .map((b) => {
      let score = 0;
      if ((b.genre || '').toLowerCase() === targetGenre) score += 35;
      if ((b.mood || '').toLowerCase() === targetMood) score += 15;
      if ((b.musicalKey || '').toLowerCase() === targetKey) score += 14;
      const diff = Math.abs(b.bpm - targetBeat.bpm);
      if (diff <= 5) score += 20;
      else if (diff <= 12) score += 12;
      else if (diff <= 20) score += 5;
      for (const tag of b.tags || []) {
        if (targetTags.has(tag.toLowerCase())) score += 12;
      }
      return { beat: b, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.beat);
}
