import type { LicenseTier } from '../types/store';

const RU_TEXT_MAP: Record<string, string> = {
  // Tier Names
  'MP3 Lease': 'MP3 Лицензия',
  'WAV Lease': 'WAV Лицензия',
  'Trackout Stems': 'Trackout Стем-дорожки',
  'Unlimited License': 'Безлимитная лицензия',
  'Exclusive Rights': 'Эксклюзивные права',

  // Badges
  Starter: 'Базовый',
  'Studio Standard': 'Студийный стандарт',
  'MOST POPULAR': 'САМЫЙ ПОПУЛЯРНЫЙ',
  'Most Popular': 'Самый популярный',
  'Pro Rollout': 'Про-релиз',
  '1 of 1 Ownership': 'Полный выкуп 1 из 1',

  // Formats
  'Untagged MP3': 'MP3 без тегов',
  'Untagged MP3 (320kbps)': 'MP3 без тегов',
  'Untagged 24-bit WAV + MP3': '24-бит WAV + MP3 без тегов',
  'Full Trackouts (WAV Stems) + WAV + MP3': 'Полные стемы (WAV Trackouts) + WAV + MP3',
  'Full Stems + Master WAV + Exclusive Transfer': 'Полные стемы + мастер WAV + передача эксклюзивных прав',

  // Streams / Distribution / Videos / Radio caps
  '50,000 Audio Streams': 'До 50 000 аудиопрослушиваний',
  '250,000 Audio Streams': 'До 250 000 аудиопрослушиваний',
  '750,000 Audio Streams': 'До 750 000 аудиопрослушиваний',
  'Unlimited Audio Streams': 'Безлимитные аудиопрослушивания',
  'Unlimited Streams & Monetization': 'Безлимитные стримы и монетизация',
  '2,500 Copies': 'До 2 500 копий',
  '10,000 Copies': 'До 10 000 копий',
  '25,000 Copies': 'До 25 000 копий',
  'Unlimited Distribution': 'Безлимитная дистрибуция',
  '1 Music Video': '1 музыкальный клип',
  '2 Music Videos': '2 музыкальных клипа',
  'Unlimited Music Videos': 'Безлимитные музыкальные клипы',
  'Non-Profit Live / Radio': 'Некоммерческие выступления / радио',
  '2 Radio Stations': 'До 2 радиостанций',
  'Unlimited Radio Broadcasting': 'Безлимитная ротация на радио',
  'Unlimited Commercial Rights': 'Безлимитные коммерческие права',
  'Full Commercial & Sync Ownership': 'Полные коммерческие и sync-права',

  // Feature bullets
  'Untagged High-Quality MP3 (320kbps)': 'MP3 высокого качества без тегов',
  'Untagged High-Quality MP3': 'MP3 высокого качества без тегов',
  'Up to 50,000 Monetized Streams': 'До 50 000 аудиопрослушиваний',
  'Up to 50,000 Audio Streams': 'До 50 000 аудиопрослушиваний',
  '1 Commercial Music Video': '1 коммерческий музыкальный клип',
  'Commercial Music Video': 'Коммерческий музыкальный клип',
  'Instant Lease Contract PDF':
    'После проверки оплаты мы автоматически отправим файлы и именную PDF-лицензию на ваш email',
  'Once we verify your payment, we’ll automatically email your files and personalized PDF license.':
    'После проверки оплаты мы автоматически отправим файлы и именную PDF-лицензию на ваш email',
  'Untagged 24-Bit WAV + 320kbps MP3': '24-битный WAV + MP3 без тегов',
  'Untagged 24-Bit WAV + MP3': '24-битный WAV + MP3 без тегов',
  'Up to 250,000 Monetized Streams': 'До 250 000 аудиопрослушиваний',
  'Up to 250,000 Audio Streams': 'До 250 000 аудиопрослушиваний',
  '2 Commercial Music Videos': '2 коммерческих музыкальных клипа',
  'For-Profit Live Performances': 'Коммерческие концерты и выступления',
  'Separated Individual WAV Stems (Mix-Ready)': 'Раздельные WAV-стемы (готовы к сведению)',
  'Untagged 24-Bit Master WAV + MP3': '24-битный мастер WAV + MP3 без тегов',
  'Up to 750,000 Monetized Streams': 'До 750 000 аудиопрослушиваний',
  'Up to 750,000 Audio Streams': 'До 750 000 аудиопрослушиваний',
  'Unlimited Music Videos & Radio': 'Безлимитные клипы и ротация на радио',
  'Full Separated Stems + Master WAV + MP3': 'Полные раздельные стемы + мастер WAV + MP3',
  'Unlimited Monetized Streams & Sales': 'Безлимитные аудиопрослушивания и продажи',
  'Unlimited Audio Streams & Sales': 'Безлимитные аудиопрослушивания и продажи',
  'Unlimited Music Videos & Sync Prep': 'Безлимитные клипы и подготовка под sync',
  'Non-Exclusive Commercial Clearance': 'Неэксклюзивные коммерческие права',
  'Неэксклюзивная коммерческая очистка прав': 'Неэксклюзивные коммерческие права',
  'Beat Removed From Store Immediately': 'Бит немедленно снимается с продажи',
  'Full Master WAV + Separated Stems': 'Полный мастер WAV + раздельные стемы',
  'Unlimited Commercial & Publishing Rights': 'Безлимитные коммерческие права и паблишинг',
  'Custom Negotiated Agreement': 'Индивидуальный договор выкупа прав',
};

const RU_MOOD_MAP: Record<string, string> = {
  dark: 'Мрачный',
  aggressive: 'Агрессивный',
  melodic: 'Мелодичный',
  atmospheric: 'Атмосферный',
  energetic: 'Энергичный',
  emotional: 'Эмоциональный',
  hard: 'Жёсткий',
  experimental: 'Экспериментальный',
  ambient: 'Эмбиент',
  sad: 'Грустный',
  evil: 'Зловещий',
  hypnotic: 'Гипнотичный',
  futuristic: 'Футуристичный',
};

const RU_INSTRUMENT_MAP: Record<string, string> = {
  synth: 'Синтезатор',
  piano: 'Пианино',
  guitar: 'Гитара',
  bell: 'Колокола',
  pluck: 'Плак',
  '808': '808 Бас',
  'distorted bass': 'Перегруженный бас',
  pad: 'Пэд',
  strings: 'Струнные',
  'vocal sample': 'Вокальный сэмпл',
};

export function translatePhrase(raw: string | undefined, lang: 'en' | 'ru'): string {
  const s = String(raw || '').trim();
  if (!s || lang === 'en') return s;
  if (RU_TEXT_MAP[s]) return RU_TEXT_MAP[s];

  // Dynamic fallback patterns for custom numbers configured in Admin
  let out = s;
  out = out.replace(/^Up to ([\d,]+) (?:Monetized|Audio) Streams$/i, 'До $1 аудиопрослушиваний');
  out = out.replace(/^([\d,]+) Audio Streams$/i, 'До $1 аудиопрослушиваний');
  out = out.replace(/^До ([\d\s]+) монетизируемых прослушиваний$/i, 'До $1 аудиопрослушиваний');
  out = out.replace(/^Безлимитные монетизируемые стримы и продажи$/i, 'Безлимитные аудиопрослушивания и продажи');
  out = out.replace(/^([\d,]+) Copies$/i, 'До $1 копий');
  out = out.replace(/^(\d+) Music Videos?$/i, '$1 муз. клип(а)');
  out = out.replace(/^(\d+) Commercial Music Videos?$/i, '$1 коммерч. клип(а)');
  out = out.replace(/^(\d+) Radio Stations?$/i, 'До $1 радиостанций');
  return out;
}

const EN_LEGACY_DELIVERY_COPY =
  'Once we verify your payment, we’ll automatically email your files and personalized PDF license.';
const RU_LEGACY_DELIVERY_COPY =
  'После проверки оплаты мы автоматически отправим файлы и именную PDF-лицензию на ваш email';

function stripOverpromisedBitrate(text: string): string {
  return text
    .replace(/\s*\(320\s*(?:kbps|кбит\/с)\)/gi, '')
    .replace(/\b320\s*(?:kbps|кбит\/с)\s+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function normalizeStreamUnitCopy(text: string, lang: 'en' | 'ru'): string {
  if (lang === 'en') {
    return text
      .replace(/\bMonetized Streams\b/gi, 'Audio Streams');
  }
  return text
    .replace(/монетизируемых прослушиваний/gi, 'аудиопрослушиваний')
    .replace(/Безлимитные монетизируемые стримы и продажи/gi, 'Безлимитные аудиопрослушивания и продажи');
}

function normalizeFeatureCopy(raw: string | undefined, lang: 'en' | 'ru'): string {
  const s = String(raw || '').trim();
  if (!s) return s;
  if (/instant\s+lease\s+contract\s+pdf|instant\s+pdf|мгновенн\S*\s+договор/i.test(s)) {
    return lang === 'ru' ? RU_LEGACY_DELIVERY_COPY : EN_LEGACY_DELIVERY_COPY;
  }
  const translated = lang === 'ru' ? translatePhrase(s, 'ru') : s;
  return normalizeStreamUnitCopy(stripOverpromisedBitrate(translated), lang);
}

export function localizeLicenseTier(tier: LicenseTier, lang: 'en' | 'ru'): LicenseTier {
  if (lang === 'en') {
    return {
      ...tier,
      format: stripOverpromisedBitrate(tier.format || ''),
      features: (tier.features || []).map((f) => normalizeFeatureCopy(f, 'en')),
    };
  }
  return {
    ...tier,
    name: tier.nameRu || translatePhrase(tier.name, 'ru'),
    badge: tier.badgeRu || translatePhrase(tier.badge, 'ru'),
    format: stripOverpromisedBitrate(tier.formatRu || translatePhrase(tier.format, 'ru')),
    streamsCap: tier.streamsCapRu || translatePhrase(tier.streamsCap, 'ru'),
    distributionCap: tier.distributionCapRu || translatePhrase(tier.distributionCap, 'ru'),
    musicVideos: tier.musicVideosRu || translatePhrase(tier.musicVideos, 'ru'),
    radioRights: tier.radioRightsRu || translatePhrase(tier.radioRights, 'ru'),
    features:
      Array.isArray(tier.featuresRu) && tier.featuresRu.length > 0
        ? tier.featuresRu.map((f) => normalizeFeatureCopy(f, 'ru'))
        : (tier.features || []).map((f) => normalizeFeatureCopy(f, 'ru')),
  };
}

export function localizeMood(mood: string, lang: 'en' | 'ru'): string {
  if (!mood) return '';
  if (lang === 'en') return mood;
  return RU_MOOD_MAP[mood.trim().toLowerCase()] || mood;
}

export function localizeInstrument(instrument: string, lang: 'en' | 'ru'): string {
  if (!instrument) return '';
  if (lang === 'en') return instrument;
  return RU_INSTRUMENT_MAP[instrument.trim().toLowerCase()] || instrument;
}
