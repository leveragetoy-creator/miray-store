import type { Beat } from '../types/store';

export const MOODS_CATALOG = [
  'Dark',
  'Aggressive',
  'Melodic',
  'Atmospheric',
  'Energetic',
  'Emotional',
  'Hard',
  'Experimental',
  'Ambient',
  'Sad',
  'Evil',
  'Hypnotic',
  'Futuristic',
] as const;

export const INSTRUMENTS_CATALOG = [
  'Synth',
  'Piano',
  'Guitar',
  'Bell',
  'Pluck',
  '808',
  'Distorted Bass',
  'Pad',
  'Strings',
  'Vocal Sample',
] as const;

export const GENRES_CATALOG = [
  'Rage',
  'Dark Trap',
  'Trap',
  'Hyperpop',
  'Pluggnb',
  'Drill',
  'Opium',
  'Underground',
  'Experimental',
] as const;

export interface TypeBeatCollectionPreset {
  slug: string;
  artistName: string;
  title: string;
  descriptionEn: string;
  descriptionRu: string;
  accentHue: string;
  aliases: string[];
}

export const TYPE_BEAT_PRESETS: TypeBeatCollectionPreset[] = [
  {
    slug: 'che',
    artistName: 'Che',
    title: 'Che Type Beats',
    descriptionEn: 'Distorted rage synths, glitchy leads, and high-energy underground 808s inspired by the Che wave.',
    descriptionRu: 'Искажённые рейдж-синты, глитчевые лиды и плотные андеграунд 808 в стиле новой волны Che.',
    accentHue: '#B9FF38',
    aliases: ['che', 'che type', 'che type beat'],
  },
  {
    slug: 'ken-carson',
    artistName: 'Ken Carson',
    title: 'Ken Carson Type Beats',
    descriptionEn: 'Chaotic punk-rage melodies, blown-out basslines, and moshpit-ready percussion.',
    descriptionRu: 'Хаотичные панк-рейдж мелодии, перегруженный бас и взрывная перкуссия для концертов.',
    accentHue: '#E8FF59',
    aliases: ['ken carson', 'kencarson', 'ken carson type beat'],
  },
  {
    slug: 'playboi-carti',
    artistName: 'Playboi Carti',
    title: 'Playboi Carti Type Beats',
    descriptionEn: 'Dark vamp synths, minimal industrial bounce, and hypnotic futuristic textures.',
    descriptionRu: 'Мрачные вамп-синты, минималистичный индустриальный кач и гипнотичные текстуры.',
    accentHue: '#C4FF4D',
    aliases: ['playboi carti', 'carti', 'playboi carti type beat'],
  },
  {
    slug: 'destroy-lonely',
    artistName: 'Destroy Lonely',
    title: 'Destroy Lonely Type Beats',
    descriptionEn: 'Moody ambient guitars, dark atmospheric pads, and nocturnal trap drums.',
    descriptionRu: 'Мрачные эмбиент-гитары, тёмные атмосферные пэды и ночной трэп-грув.',
    accentHue: '#9EF01A',
    aliases: ['destroy lonely', 'lonely', 'destroy lonely type beat'],
  },
  {
    slug: 'yeat',
    artistName: 'Yeat',
    title: 'Yeat Type Beats',
    descriptionEn: 'Heavy bells, sci-fi synth stacks, and rumbling sub-heavy distortion.',
    descriptionRu: 'Тяжёлые колокола, футуристичные синты и глубокий перегруженный суббас.',
    accentHue: '#D9FF66',
    aliases: ['yeat', 'yeat type beat'],
  },
  {
    slug: 'osamason',
    artistName: 'OsamaSon',
    title: 'OsamaSon Type Beats',
    descriptionEn: 'Raw underground distortion, abrasive hi-hat rolls, and relentless energy.',
    descriptionRu: 'Сырой андеграундный перегруз, жёсткие хай-хэты и неудержимая энергия.',
    accentHue: '#B9FF38',
    aliases: ['osamason', 'osama son', 'osamason type beat'],
  },
];

const CANONICAL_GENRES: Record<string, string> = {
  rage: 'Rage',
  'dark trap': 'Dark Trap',
  darktrap: 'Dark Trap',
  trap: 'Trap',
  hyperpop: 'Hyperpop',
  pluggnb: 'Pluggnb',
  drill: 'Drill',
  opium: 'Opium',
  underground: 'Underground',
  experimental: 'Experimental',
};

const CANONICAL_TAGS: Record<string, string> = {
  rage: 'Rage',
  'dark trap': 'Dark Trap',
  darktrap: 'Dark Trap',
  trap: 'Trap',
  che: 'Che',
  underground: 'Underground',
  'ken carson': 'Ken Carson',
  'playboi carti': 'Playboi Carti',
  carti: 'Playboi Carti',
  'destroy lonely': 'Destroy Lonely',
  yeat: 'Yeat',
  osamason: 'OsamaSon',
  dark: 'Dark',
  aggressive: 'Aggressive',
  melodic: 'Melodic',
  atmospheric: 'Atmospheric',
  energetic: 'Energetic',
  emotional: 'Emotional',
  hard: 'Hard',
  experimental: 'Experimental',
  ambient: 'Ambient',
  sad: 'Sad',
  evil: 'Evil',
  hypnotic: 'Hypnotic',
  futuristic: 'Futuristic',
  spacey: 'Spacey',
  synth: 'Synth',
  piano: 'Piano',
  guitar: 'Guitar',
  bell: 'Bell',
  pluck: 'Pluck',
  '808': '808',
  'distorted bass': 'Distorted Bass',
  pad: 'Pad',
  strings: 'Strings',
  'vocal sample': 'Vocal Sample',
};

export function normalizeGenre(raw: string): string {
  const clean = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!clean) return 'Trap';
  const mapped = CANONICAL_GENRES[clean.toLowerCase()];
  if (mapped) return mapped;
  return clean
    .split(' ')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

export function normalizeTag(raw: string): string {
  const clean = String(raw || '')
    .replace(/^#+/, '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!clean) return '';
  const mapped = CANONICAL_TAGS[clean.toLowerCase()];
  if (mapped) return mapped;
  return clean
    .split(' ')
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

export function slugifyTerm(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Deduplicates tags case-insensitively and removes redundant copies of the same term.
 */
export function deduplicateTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags || []) {
    const norm = normalizeTag(raw);
    if (!norm) continue;
    const key = norm.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
  }
  return out;
}

/**
 * Returns all canonical tags effectively associated with a beat:
 * explicit tags + primary/secondary genres + typeBeat + mood + instruments.
 * Ensures filtering by `#Rage` finds ALL 165 Rage beats (including LOOKS, CLUJ NAPOCA, LAYER, X-MAN, ZAN).
 */
export function getEffectiveBeatTags(beat: Beat): string[] {
  const combined: string[] = [
    ...(beat.tags || []),
    beat.genre || '',
    ...(beat.secondaryGenres || []),
    beat.typeBeat || '',
    beat.mood || '',
    beat.primaryInstrument || '',
    ...(beat.secondaryInstruments || []),
  ];
  return deduplicateTags(combined);
}

/**
 * Returns clean display tags for a beat card/row (deduped, without repeating genre badge unnecessarily if desired,
 * or normalized consistently with zero case duplicates).
 */
export function getDisplayBeatTags(beat: Beat): string[] {
  const raw = [...(beat.tags || [])];
  if (beat.typeBeat) raw.unshift(beat.typeBeat);
  if (beat.primaryInstrument) raw.push(beat.primaryInstrument);
  const deduped = deduplicateTags(raw);
  if (deduped.length > 0) return deduped;
  // Fallback so beats with empty raw tags still show clickable genre/mood tags
  return deduplicateTags([beat.genre, beat.mood].filter(Boolean));
}

/**
 * Checks whether a beat matches a selected tag filter (unified across tags, genre, secondaryGenres, typeBeat, mood, instruments).
 */
export function beatMatchesTag(beat: Beat, rawTag: string): boolean {
  const norm = normalizeTag(rawTag).toLowerCase();
  if (!norm) return true;
  const effective = getEffectiveBeatTags(beat);
  return effective.some((t) => t.toLowerCase() === norm);
}

/**
 * Checks whether a beat belongs to a given genre (primary or secondary).
 */
export function beatMatchesGenre(beat: Beat, rawGenre: string): boolean {
  if (!rawGenre || rawGenre === 'All') return true;
  const target = normalizeGenre(rawGenre).toLowerCase();
  if (normalizeGenre(beat.genre).toLowerCase() === target) return true;
  return (beat.secondaryGenres || []).some((g) => normalizeGenre(g).toLowerCase() === target);
}

/**
 * Extracts canonical Type Beat artist names assigned to a beat (strictly from real `typeBeat` field or explicit matching artist tag).
 * Never invents artist associations.
 */
export function getBeatTypeBeatArtists(beat: Beat): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  const add = (name: string) => {
    const clean = name.replace(/\s+type\s+beats?$/i, '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(normalizeTag(clean));
  };

  if (beat.typeBeat && beat.typeBeat.trim()) {
    for (const part of beat.typeBeat.split(',')) {
      add(part);
    }
  }

  for (const tag of beat.tags || []) {
    const lower = normalizeTag(tag).toLowerCase();
    const preset = TYPE_BEAT_PRESETS.find((p) => p.aliases.includes(lower));
    if (preset) {
      add(preset.artistName);
    }
  }

  return out;
}

export interface ComputedTypeBeatCollection {
  slug: string;
  artistName: string;
  title: string;
  descriptionEn: string;
  descriptionRu: string;
  accentHue: string;
  beats: Beat[];
  beatCount: number;
}

/**
 * Computes real, non-empty Type Beat collections strictly from beats that actually carry the assigned artist/typeBeat.
 */
export function buildTypeBeatCollections(beats: Beat[]): ComputedTypeBeatCollection[] {
  const bySlug = new Map<string, { artistName: string; beats: Beat[] }>();

  for (const beat of beats) {
    if (beat.status === 'draft' || beat.status === 'archived') continue;
    const artists = getBeatTypeBeatArtists(beat);
    for (const artist of artists) {
      const preset = TYPE_BEAT_PRESETS.find(
        (p) => p.artistName.toLowerCase() === artist.toLowerCase() || p.aliases.includes(artist.toLowerCase())
      );
      const slug = preset ? preset.slug : slugifyTerm(artist);
      if (!slug) continue;
      const entry = bySlug.get(slug) || {
        artistName: preset ? preset.artistName : artist,
        beats: [],
      };
      if (!entry.beats.some((b) => b.id === beat.id)) {
        entry.beats.push(beat);
      }
      bySlug.set(slug, entry);
    }
  }

  const collections: ComputedTypeBeatCollection[] = [];
  for (const [slug, entry] of bySlug.entries()) {
    if (entry.beats.length === 0) continue;
    const preset = TYPE_BEAT_PRESETS.find((p) => p.slug === slug);
    collections.push({
      slug,
      artistName: entry.artistName,
      title: preset ? preset.title : `${entry.artistName} Type Beats`,
      descriptionEn:
        preset?.descriptionEn ||
        `Original MIRAY instrumentals inspired by the ${entry.artistName} sound. Independent production — not officially affiliated.`,
      descriptionRu:
        preset?.descriptionRu ||
        `Оригинальные биты MIRAY в эстетике ${entry.artistName}. Независимый продакшн без официальной аффилиации.`,
      accentHue: preset?.accentHue || '#B9FF38',
      beats: entry.beats,
      beatCount: entry.beats.length,
    });
  }

  return collections.sort((a, b) => b.beatCount - a.beatCount);
}
