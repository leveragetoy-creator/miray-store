import type { Beat } from '../types/store';
import {
  GENRES_CATALOG,
  MOODS_CATALOG,
  TYPE_BEAT_PRESETS,
  beatMatchesGenre,
  getBeatTypeBeatArtists,
  getEffectiveBeatTags,
  normalizeGenre,
} from './taxonomy';

const FLAT_TO_SHARP: Record<string, string> = {
  db: 'c#',
  eb: 'd#',
  gb: 'f#',
  ab: 'g#',
  bb: 'a#',
};

/**
 * Normalizes any musical key notation into canonical lowercase form:
 * "Cm", "C Min", "C minor", "Cmin" -> "c min"
 * "Am", "A min", "A minor" -> "a min"
 * "F#m", "Gb minor", "F# min" -> "f# min"
 * "BMaj", "B major", "B maj" -> "b maj"
 */
export function normalizeMusicalKeyQuery(raw: string): string | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;

  const m = s.match(/^([a-g])([#b♯♭]?)\s*(minor|major|min|maj|m)?$/i);
  if (!m) return null;

  // Never treat bare single-letter words like "a" as a musical key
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

export interface ParsedMusicalQuery {
  raw: string;
  bpmExact: number | null;
  bpmRange: { min: number; max: number } | null;
  musicalKey: string | null;
  genres: string[];
  moods: string[];
  typeBeats: string[];
  tags: string[];
  textTokens: string[];
  hasStructuredParams: boolean;
}

const KNOWN_GENRES_SORTED = [...GENRES_CATALOG]
  .map((g) => g.toLowerCase())
  .sort((a, b) => b.length - a.length);

const KNOWN_MOODS_SORTED = [...MOODS_CATALOG]
  .map((m) => m.toLowerCase())
  .sort((a, b) => b.length - a.length);

const KNOWN_TYPE_BEATS_SORTED = TYPE_BEAT_PRESETS.flatMap((p) =>
  p.aliases.map((alias) => ({ alias: alias.toLowerCase(), artist: p.artistName }))
).sort((a, b) => b.alias.length - a.alias.length);

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Full structured musical search query parser.
 * Splits a raw query into:
 * - exact BPM (NEVER fuzzy!)
 * - BPM range (e.g. "145-155 BPM", "150-160")
 * - exact Musical Key (NEVER fuzzy!)
 * - recognized Genres (e.g. "Dark Trap", "Rage")
 * - recognized Moods (e.g. "Dark", "Aggressive")
 * - recognized Type Beat / Artist references (e.g. "Che Type Beat", "Ken Carson")
 * - explicit #tags and remaining text tokens (titles, producer, custom tags)
 */
export function parseMusicalQuery(rawQuery: string): ParsedMusicalQuery {
  const raw = String(rawQuery || '').trim();
  let q = raw.toLowerCase().replace(/\s+/g, ' ');
  if (!q) {
    return {
      raw: '',
      bpmExact: null,
      bpmRange: null,
      musicalKey: null,
      genres: [],
      moods: [],
      typeBeats: [],
      tags: [],
      textTokens: [],
      hasStructuredParams: false,
    };
  }

  let bpmExact: number | null = null;
  let bpmRange: { min: number; max: number } | null = null;
  let musicalKey: string | null = null;
  const genres: string[] = [];
  const moods: string[] = [];
  const typeBeats: string[] = [];
  const tags: string[] = [];

  // 0. Extract explicit #tags first
  q = q.replace(/(^|\s)#([a-z0-9_-]+)/gi, (_m, lead, tagWord) => {
    tags.push(String(tagWord).toLowerCase());
    return lead || ' ';
  });

  // 1. Detect BPM range first: "145-155 BPM", "150 - 160bpm", "145..155"
  const rangeMatch = q.match(/(?:^|\s)(\d{2,3})\s*(?:-|\.\.|to)\s*(\d{2,3})\s*(?:bpm)?(?=$|\s)/i);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (a >= 45 && a <= 235 && b >= 45 && b <= 235) {
      bpmRange = { min: Math.min(a, b), max: Math.max(a, b) };
      q = q.replace(rangeMatch[0], ' ');
    }
  }

  // 2. Detect explicit or standalone exact BPM (NEVER turned into a fuzzy range!)
  if (!bpmRange) {
    const explicitBpm = q.match(/(?:^|\s)(\d{2,3})\s*bpm(?=$|\s)/i);
    if (explicitBpm) {
      const val = Number(explicitBpm[1]);
      if (val >= 45 && val <= 235) {
        bpmExact = val;
        q = q.replace(explicitBpm[0], ' ');
      }
    } else {
      const bareBpm = q.match(/(?:^|\s)(\d{2,3})(?=$|\s)/);
      if (bareBpm) {
        const val = Number(bareBpm[1]);
        if (val >= 55 && val <= 230) {
          bpmExact = val;
          q = q.replace(bareBpm[0], ' ');
        }
      }
    }
  }

  // 3. Detect musical key phrases ("c minor", "c min", "cm", "cmin", "am", "f#m", "bb maj")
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

  // 4. Detect explicit "<artist> type beat" phrasing
  const explicitTypeBeat = q.match(/(?:^|\s)([a-z0-9]+(?:\s+[a-z0-9]+)?)\s+type\s+beats?(?=$|\s)/i);
  if (explicitTypeBeat) {
    const candidate = explicitTypeBeat[1].trim().toLowerCase();
    const preset = KNOWN_TYPE_BEATS_SORTED.find((p) => p.alias === candidate);
    typeBeats.push(preset ? preset.artist : candidate);
    q = q.replace(explicitTypeBeat[0], ' ');
  }

  // Strip remaining filler words "type beat(s)" / "instrumental(s)"
  q = q.replace(/\btype\s+beats?\b/gi, ' ').replace(/\binstrumentals?\b/gi, ' ');

  // 5. Detect multi-word / canonical Genres BEFORE single moods (so "Dark Trap" is Genre, not Mood "Dark" + "Trap")
  for (const g of KNOWN_GENRES_SORTED) {
    const re = new RegExp(`(?:^|\\s)${escapeRegex(g)}(?=$|\\s)`, 'i');
    if (re.test(q)) {
      const canonical = normalizeGenre(g);
      if (!genres.includes(canonical)) genres.push(canonical);
      q = q.replace(re, ' ');
    }
  }

  // 6. Detect known Type Beat artists (e.g. "Che 150 BPM", "Ken Carson", "Playboi Carti")
  for (const entry of KNOWN_TYPE_BEATS_SORTED) {
    const re = new RegExp(`(?:^|\\s)${escapeRegex(entry.alias)}(?=$|\\s)`, 'i');
    if (re.test(q)) {
      if (!typeBeats.some((tb) => tb.toLowerCase() === entry.artist.toLowerCase())) {
        typeBeats.push(entry.artist);
      }
      q = q.replace(re, ' ');
    }
  }

  // 7. Detect known Moods
  for (const m of KNOWN_MOODS_SORTED) {
    const re = new RegExp(`(?:^|\\s)${escapeRegex(m)}(?=$|\\s)`, 'i');
    if (re.test(q)) {
      if (!moods.includes(m)) moods.push(m);
      q = q.replace(re, ' ');
    }
  }

  const textTokens = q
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#/, '').trim())
    .filter((t) => t.length > 0 && t !== 'bpm' && t !== 'key' && t !== 'beat' && t !== 'beats');

  const hasStructuredParams = Boolean(
    bpmExact !== null ||
      bpmRange !== null ||
      musicalKey !== null ||
      genres.length > 0 ||
      moods.length > 0 ||
      typeBeats.length > 0 ||
      tags.length > 0
  );

  return {
    raw,
    bpmExact,
    bpmRange,
    musicalKey,
    genres,
    moods,
    typeBeats,
    tags,
    textTokens,
    hasStructuredParams,
  };
}

/**
 * Legacy helper kept for backward compatibility with existing callers.
 */
export function parseSmartSearchQuery(rawQuery: string): {
  bpm: number | null;
  musicalKey: string | null;
  textTokens: string[];
} {
  const parsed = parseMusicalQuery(rawQuery);
  return {
    bpm: parsed.bpmExact,
    musicalKey: parsed.musicalKey,
    textTokens: [
      ...parsed.genres.map((g) => g.toLowerCase()),
      ...parsed.moods,
      ...parsed.typeBeats.map((t) => t.toLowerCase()),
      ...parsed.tags,
      ...parsed.textTokens,
    ],
  };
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

function buildBeatHaystack(beat: Beat): { haystack: string; words: string[]; effectiveTagsLower: string[] } {
  const beatKeyNorm = normalizeMusicalKeyQuery(beat.musicalKey) || beat.musicalKey.toLowerCase();
  const effectiveTags = getEffectiveBeatTags(beat);
  const effectiveTagsLower = effectiveTags.map((t) => t.toLowerCase());
  const haystack = [
    beat.title,
    beat.producer,
    beat.genre,
    ...(beat.secondaryGenres || []),
    beat.mood,
    beat.typeBeat || '',
    beat.primaryInstrument || '',
    ...(beat.secondaryInstruments || []),
    beat.musicalKey,
    beatKeyNorm,
    beat.description || '',
    String(beat.bpm),
    `${beat.bpm}bpm`,
    ...effectiveTags,
  ]
    .join(' ')
    .toLowerCase();

  const words = haystack.split(/[^a-z0-9#]+/).filter((w) => w.length >= 2);
  return { haystack, words, effectiveTagsLower };
}

function matchesExact(beat: Beat, parsed: ParsedMusicalQuery): boolean {
  const beatKeyNorm = normalizeMusicalKeyQuery(beat.musicalKey) || beat.musicalKey.toLowerCase();
  const { haystack, effectiveTagsLower } = buildBeatHaystack(beat);

  // 1. Exact BPM (NO fuzzy range! Also allow beats whose title literally contains the exact number as a token)
  if (parsed.bpmExact !== null) {
    const titleLower = beat.title.toLowerCase();
    const numStr = String(parsed.bpmExact);
    const titleHasExactNum =
      titleLower === numStr || new RegExp(`(?:^|[^0-9])${numStr}(?:$|[^0-9])`).test(titleLower);
    if (beat.bpm !== parsed.bpmExact && !titleHasExactNum) {
      return false;
    }
  }

  // 2. Explicit BPM range ("145-155 BPM")
  if (parsed.bpmRange !== null) {
    if (beat.bpm < parsed.bpmRange.min || beat.bpm > parsed.bpmRange.max) {
      return false;
    }
  }

  // 3. Exact Musical Key (NEVER fuzzy!)
  if (parsed.musicalKey !== null && beatKeyNorm !== parsed.musicalKey) {
    return false;
  }

  // 4. Recognized Genres (matches primary/secondary genre OR tag matching that genre)
  for (const g of parsed.genres) {
    const gLow = g.toLowerCase();
    const matches = beatMatchesGenre(beat, g) || effectiveTagsLower.includes(gLow);
    if (!matches) return false;
  }

  // 5. Recognized Moods
  for (const m of parsed.moods) {
    const matches =
      (beat.mood || '').toLowerCase() === m ||
      effectiveTagsLower.includes(m) ||
      haystack.includes(m);
    if (!matches) return false;
  }

  // 6. Recognized Type Beat / Artist
  for (const tb of parsed.typeBeats) {
    const tbLow = tb.toLowerCase();
    const artists = getBeatTypeBeatArtists(beat).map((a) => a.toLowerCase());
    const matches =
      artists.includes(tbLow) ||
      effectiveTagsLower.includes(tbLow) ||
      haystack.includes(tbLow);
    if (!matches) return false;
  }

  // 7. Explicit #tags
  for (const tag of parsed.tags) {
    if (!effectiveTagsLower.includes(tag) && !haystack.includes(tag)) {
      return false;
    }
  }

  // 8. Remaining text tokens (strict exact substring match in exact pass)
  for (const token of parsed.textTokens) {
    if (!haystack.includes(token)) return false;
  }

  return true;
}

function scoreSimilarFallback(beat: Beat, parsed: ParsedMusicalQuery): number {
  const beatKeyNorm = normalizeMusicalKeyQuery(beat.musicalKey) || beat.musicalKey.toLowerCase();
  const { haystack, words, effectiveTagsLower } = buildBeatHaystack(beat);
  let score = 0;

  // Hard guard: if user asked for a specific text token with typos, check Levenshtein on words ONLY
  let matchedFuzzyText = false;
  if (parsed.textTokens.length > 0) {
    for (const token of parsed.textTokens) {
      if (haystack.includes(token)) {
        score += 40;
        matchedFuzzyText = true;
      } else if (token.length >= 4 && !/^\d+$/.test(token)) {
        const maxDist = token.length >= 7 ? 2 : 1;
        let bestDist = Infinity;
        for (const w of words) {
          if (Math.abs(w.length - token.length) > maxDist) continue;
          const d = levenshtein(token, w);
          if (d < bestDist) bestDist = d;
        }
        if (bestDist <= maxDist) {
          score += bestDist === 1 ? 30 : 20;
          matchedFuzzyText = true;
        }
      }
    }
  }

  // Genre match
  for (const g of parsed.genres) {
    if (beatMatchesGenre(beat, g) || effectiveTagsLower.includes(g.toLowerCase())) {
      score += 25;
    }
  }

  // Type beat match
  for (const tb of parsed.typeBeats) {
    const tbLow = tb.toLowerCase();
    const artists = getBeatTypeBeatArtists(beat).map((a) => a.toLowerCase());
    if (artists.includes(tbLow) || effectiveTagsLower.includes(tbLow)) {
      score += 25;
    }
  }

  // Mood match
  for (const m of parsed.moods) {
    if ((beat.mood || '').toLowerCase() === m || effectiveTagsLower.includes(m)) {
      score += 18;
    }
  }

  // Nearby BPM (only in similar fallback — NEVER in exact results!)
  if (parsed.bpmExact !== null) {
    const diff = Math.abs(beat.bpm - parsed.bpmExact);
    if (diff === 0) score += 35;
    else if (diff <= 5) score += 20;
    else if (diff <= 10) score += 10;
  } else if (parsed.bpmRange !== null) {
    if (beat.bpm >= parsed.bpmRange.min && beat.bpm <= parsed.bpmRange.max) {
      score += 30;
    } else {
      const dist = Math.min(
        Math.abs(beat.bpm - parsed.bpmRange.min),
        Math.abs(beat.bpm - parsed.bpmRange.max)
      );
      if (dist <= 6) score += 12;
    }
  }

  // Exact key bonus in similar fallback
  if (parsed.musicalKey !== null && beatKeyNorm === parsed.musicalKey) {
    score += 25;
  }

  // If ONLY textTokens were provided (no structured filters), require at least one fuzzy/exact text match
  if (!parsed.hasStructuredParams && parsed.textTokens.length > 0 && !matchedFuzzyText) {
    return 0;
  }

  return score;
}

export interface StructuredSearchResult {
  parsed: ParsedMusicalQuery;
  exactMatches: Beat[];
  similarMatches: Beat[];
}

/**
 * Separates exact matches from similar/fuzzy fallback matches.
 * NEVER mixes fuzzy or nearby-BPM results into exactMatches!
 */
export function searchBeatsStructured(beats: Beat[], rawQuery: string, maxSimilar = 8): StructuredSearchResult {
  const parsed = parseMusicalQuery(rawQuery);
  if (!parsed.raw) {
    return { parsed, exactMatches: beats, similarMatches: [] };
  }

  const exactMatches = beats.filter((b) => matchesExact(b, parsed));
  if (exactMatches.length > 0) {
    return { parsed, exactMatches, similarMatches: [] };
  }

  // Zero exact matches -> compute separate similar suggestions
  const scored = beats
    .map((beat) => ({ beat, score: scoreSimilarFallback(beat, parsed) }))
    .filter((entry) => entry.score >= 20)
    .sort((a, b) => b.score - a.score || b.beat.plays - a.beat.plays)
    .slice(0, maxSimilar)
    .map((entry) => entry.beat);

  return { parsed, exactMatches: [], similarMatches: scored };
}

/**
 * Exact boolean predicate for single-beat search check (strict AND, zero fuzzy leakage).
 */
export function matchesSmartSearch(beat: Beat, rawQuery: string): boolean {
  const parsed = parseMusicalQuery(rawQuery);
  if (!parsed.raw) return true;
  return matchesExact(beat, parsed);
}

/**
 * Multi-factor Similar Beats algorithm (genre, mood, BPM, key, Type Beat, energy, tags, listening history).
 */
export function findSimilarBeatsClient(
  targetBeat: Beat,
  allBeats: Beat[],
  limit = 4,
  excludeIds: Set<string> = new Set(),
  recentBeatIds: string[] = []
): Beat[] {
  const targetTags = new Set(getEffectiveBeatTags(targetBeat).map((t) => t.toLowerCase()));
  const targetGenre = normalizeGenre(targetBeat.genre).toLowerCase();
  const targetMood = (targetBeat.mood || '').toLowerCase();
  const targetKey = normalizeMusicalKeyQuery(targetBeat.musicalKey) || targetBeat.musicalKey.toLowerCase();
  const targetArtists = new Set(getBeatTypeBeatArtists(targetBeat).map((a) => a.toLowerCase()));
  const targetEnergy = typeof targetBeat.energy === 'number' ? targetBeat.energy : null;
  const recentSet = new Set(recentBeatIds);

  return allBeats
    .filter((b) => b.id !== targetBeat.id && b.status === 'active' && !excludeIds.has(b.id))
    .map((b) => {
      let score = 0;
      if (normalizeGenre(b.genre).toLowerCase() === targetGenre) score += 30;
      if ((b.mood || '').toLowerCase() === targetMood) score += 16;

      const bKey = normalizeMusicalKeyQuery(b.musicalKey) || b.musicalKey.toLowerCase();
      if (bKey === targetKey) score += 16;

      const diff = Math.abs(b.bpm - targetBeat.bpm);
      if (diff === 0) score += 22;
      else if (diff <= 4) score += 16;
      else if (diff <= 10) score += 10;
      else if (diff <= 18) score += 4;

      const bArtists = getBeatTypeBeatArtists(b);
      for (const a of bArtists) {
        if (targetArtists.has(a.toLowerCase())) score += 22;
      }

      if (targetEnergy !== null && typeof b.energy === 'number') {
        const eDiff = Math.abs(b.energy - targetEnergy);
        if (eDiff <= 1) score += 12;
        else if (eDiff <= 2) score += 6;
      }

      for (const tag of getEffectiveBeatTags(b)) {
        if (targetTags.has(tag.toLowerCase())) score += 8;
      }

      // Slight novelty boost for beats the user hasn't just heard
      if (!recentSet.has(b.id)) score += 3;

      return { beat: b, score };
    })
    .sort((a, b) => b.score - a.score || b.beat.plays - a.beat.plays)
    .slice(0, limit)
    .map((x) => x.beat);
}

/**
 * Builds diversified homepage recommendation rails without repeating the same beats across rails
 * when enough catalog tracks exist. Uses strictly real catalog & playback data.
 */
export function buildRecommendationRails(
  allBeats: Beat[],
  recentlyPlayedIds: string[],
  favoriteIds: string[]
): {
  recentlyPlayed: Beat[];
  recommended: Beat[];
  newReleases: Beat[];
  mostPlayed: Beat[];
  hiddenGems: Beat[];
} {
  const active = allBeats.filter((b) => b.status === 'active');
  const beatMap = new Map(active.map((b) => [b.id, b]));
  const usedAcrossRails = new Set<string>();

  // 1. Recently Played (real user session history)
  const recentlyPlayed = recentlyPlayedIds
    .map((id) => beatMap.get(id))
    .filter((b): b is Beat => Boolean(b))
    .slice(0, 4);

  // 2. Recommended For You (based on real history/favorites; for new users, balanced catalog variety)
  const seedIds = [...recentlyPlayedIds, ...favoriteIds];
  const seedBeats = seedIds
    .map((id) => beatMap.get(id))
    .filter((b): b is Beat => Boolean(b));

  let recommended: Beat[] = [];
  if (seedBeats.length > 0) {
    const scoreMap = new Map<string, number>();
    const seedSet = new Set(seedBeats.map((b) => b.id));
    for (const seed of seedBeats.slice(0, 5)) {
      const sims = findSimilarBeatsClient(seed, active, 12, seedSet, recentlyPlayedIds);
      sims.forEach((b, idx) => {
        scoreMap.set(b.id, (scoreMap.get(b.id) || 0) + (12 - idx));
      });
    }
    recommended = active
      .filter((b) => !seedSet.has(b.id) && (scoreMap.get(b.id) || 0) > 0)
      .sort((a, b) => (scoreMap.get(b.id) || 0) - (scoreMap.get(a.id) || 0))
      .slice(0, 4);
  }
  if (recommended.length < 4) {
    const existing = new Set([...recommended.map((b) => b.id), ...recentlyPlayed.map((b) => b.id)]);
    // Deterministic diverse spread across BPMs/genres for new visitors
    const rest = active
      .filter((b) => !existing.has(b.id))
      .sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || b.plays - a.plays);
    recommended = [...recommended, ...rest.slice(0, 4 - recommended.length)];
  }
  recommended.forEach((b) => usedAcrossRails.add(b.id));

  // 3. New Releases (strictly newest real createdAt, avoiding duplicates from Recommended if catalog is large)
  const byNewest = [...active].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  const newReleasesPool = active.length >= 12 ? byNewest.filter((b) => !usedAcrossRails.has(b.id)) : byNewest;
  const newReleases = (newReleasesPool.length >= 4 ? newReleasesPool : byNewest).slice(0, 4);
  newReleases.forEach((b) => usedAcrossRails.add(b.id));

  // 4. Most Played (strictly beats with real plays > 0!)
  const played = [...active]
    .filter((b) => (b.plays || 0) > 0)
    .sort((a, b) => b.plays - a.plays || (b.likesCount || 0) - (a.likesCount || 0));
  const mostPlayedPool =
    played.length >= 8 ? played.filter((b) => !usedAcrossRails.has(b.id)) : played;
  const mostPlayed = (mostPlayedPool.length >= 2 ? mostPlayedPool : played).slice(0, 4);
  mostPlayed.forEach((b) => usedAcrossRails.add(b.id));

  // 5. Hidden Gems (real catalog tracks with lower play counts / deep catalog cuts, excluding already displayed)
  const hiddenCandidates = active
    .filter((b) => !usedAcrossRails.has(b.id) && !recentlyPlayed.some((r) => r.id === b.id))
    .sort((a, b) => (a.plays || 0) - (b.plays || 0) || b.duration - a.duration);
  const hiddenGems = active.length >= 16 ? hiddenCandidates.slice(0, 4) : [];

  return { recentlyPlayed, recommended, newReleases, mostPlayed, hiddenGems };
}
