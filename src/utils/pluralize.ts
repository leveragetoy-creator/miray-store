import type { Language } from '../i18n/translations';

const ruPlural = new Intl.PluralRules('ru');
const enPlural = new Intl.PluralRules('en');

/**
 * Formats Russian & English beat counts using Intl.PluralRules:
 * RU: 0 битов, 1 бит, 2 бита, 3 бита, 5 битов, 11 битов, 21 бит, 22 бита, 111 битов, 172 бита
 * EN: 0 beats, 1 beat, 2 beats
 */
export function formatBeatsCount(count: number, lang: Language): string {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (lang === 'ru') {
    const cat = ruPlural.select(n);
    const word = cat === 'one' ? 'бит' : cat === 'few' ? 'бита' : 'битов';
    return `${n} ${word}`;
  }
  const cat = enPlural.select(n);
  return `${n} ${cat === 'one' ? 'beat' : 'beats'}`;
}

export function formatTracksCount(count: number, lang: Language): string {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (lang === 'ru') {
    const cat = ruPlural.select(n);
    const word = cat === 'one' ? 'трек' : cat === 'few' ? 'трека' : 'треков';
    return `${n} ${word}`;
  }
  const cat = enPlural.select(n);
  return `${n} ${cat === 'one' ? 'track' : 'tracks'}`;
}

export function formatLicensesCount(count: number, lang: Language): string {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (lang === 'ru') {
    const cat = ruPlural.select(n);
    const word = cat === 'one' ? 'лицензия' : cat === 'few' ? 'лицензии' : 'лицензий';
    return `${n} ${word}`;
  }
  const cat = enPlural.select(n);
  return `${n} ${cat === 'one' ? 'license' : 'licenses'}`;
}
