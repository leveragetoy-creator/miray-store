import type { LicenseKey } from '../types/store';

export interface TierDeliverableSpec {
  key: LicenseKey;
  autoFiles: ('mp3' | 'wav' | 'stems' | 'midi')[];
  manualExtraFiles: ('wav' | 'stems')[];
  includesZipStems: boolean;
  includesMasterWav: boolean;
}

/**
 * Single source of truth for what each license tier delivers automatically vs
 * separately by producer email when WAV / Stems are delivered manually.
 */
export const TIER_DELIVERABLE_SPECS: Record<LicenseKey, TierDeliverableSpec> = {
  mp3: {
    key: 'mp3',
    autoFiles: ['mp3'],
    manualExtraFiles: [],
    includesZipStems: false,
    includesMasterWav: false,
  },
  wav: {
    key: 'wav',
    autoFiles: ['mp3'],
    manualExtraFiles: ['wav'],
    includesZipStems: false,
    includesMasterWav: true,
  },
  stems: {
    key: 'stems',
    autoFiles: ['mp3'],
    manualExtraFiles: ['wav', 'stems'],
    includesZipStems: true,
    includesMasterWav: true,
  },
  unlimited: {
    key: 'unlimited',
    autoFiles: ['mp3'],
    manualExtraFiles: ['wav', 'stems'],
    includesZipStems: true,
    includesMasterWav: true,
  },
  exclusive: {
    key: 'exclusive',
    autoFiles: ['mp3', 'wav', 'stems', 'midi'],
    manualExtraFiles: [],
    includesZipStems: true,
    includesMasterWav: true,
  },
};

export function getTierCardDeliveryNote(
  key: LicenseKey,
  hasManualExtra: boolean,
  lang: 'en' | 'ru'
): string | null {
  if (!hasManualExtra) return null;
  const spec = TIER_DELIVERABLE_SPECS[key];
  if (!spec || spec.manualExtraFiles.length === 0) return null;

  if (key === 'wav') {
    return lang === 'ru'
      ? 'После подтверждения оплаты владельцем чистый MP3 и именная PDF-лицензия откроются на странице заказа · мастер WAV продюсер отправит отдельно на почту.'
      : 'After the owner confirms payment, your clean MP3 & personalized PDF license unlock on the order page · the producer separately emails the Master WAV.';
  }

  if (key === 'unlimited') {
    return lang === 'ru'
      ? 'После подтверждения оплаты владельцем чистый MP3 и именная PDF-лицензия Unlimited откроются на странице заказа · мастер WAV и ZIP с дорожками продюсер отправит отдельно на почту.'
      : 'After the owner confirms payment, your clean MP3 & personalized Unlimited PDF license unlock on the order page · the producer separately emails the Master WAV and Stems ZIP.';
  }

  return lang === 'ru'
    ? 'После подтверждения оплаты владельцем чистый MP3 и именная PDF-лицензия откроются на странице заказа · мастер WAV и ZIP с дорожками продюсер отправит отдельно на почту.'
    : 'After the owner confirms payment, your clean MP3 & personalized PDF license unlock on the order page · the producer separately emails the Master WAV and Stems ZIP.';
}

export function getTierCompareDeliveryCell(
  key: LicenseKey,
  hasManualExtra: boolean,
  lang: 'en' | 'ru'
): string {
  if (key === 'mp3') {
    return lang === 'ru'
      ? 'Чистый MP3 + PDF после подтверждения оплаты владельцем'
      : 'Clean MP3 + PDF after owner payment confirmation';
  }
  if (key === 'wav') {
    return hasManualExtra
      ? lang === 'ru'
        ? 'Чистый MP3 + PDF после подтверждения оплаты · мастер WAV отдельно на почту'
        : 'Clean MP3 + PDF after owner confirmation · Master WAV emailed separately'
      : lang === 'ru'
      ? 'Мастер WAV + MP3 + PDF после подтверждения оплаты владельцем'
      : 'Master WAV + MP3 + PDF after owner payment confirmation';
  }
  if (key === 'stems' || key === 'unlimited') {
    return hasManualExtra
      ? lang === 'ru'
        ? 'Чистый MP3 + PDF после подтверждения оплаты · мастер WAV и ZIP с дорожками отдельно на почту'
        : 'Clean MP3 + PDF after owner confirmation · Master WAV & Stems ZIP emailed separately'
      : lang === 'ru'
      ? 'ZIP с дорожками + WAV + MP3 + PDF после подтверждения оплаты владельцем'
      : 'Stems ZIP + WAV + MP3 + PDF after owner payment confirmation';
  }
  return lang === 'ru'
    ? 'Полный комплект после подтверждения оплаты владельцем'
    : 'Full kit after owner payment confirmation';
}

export function getTierCompactManualNote(key: LicenseKey, lang: 'en' | 'ru'): string | null {
  if (key === 'wav') {
    return lang === 'ru'
      ? 'Чистый MP3 + PDF после подтверждения оплаты владельцем · мастер WAV продюсер отправит отдельно на почту'
      : 'Clean MP3 + PDF after owner payment confirmation · producer emails Master WAV separately';
  }
  if (key === 'unlimited') {
    return lang === 'ru'
      ? 'Чистый MP3 + PDF Unlimited после подтверждения оплаты владельцем · мастер WAV и ZIP с дорожками продюсер отправит отдельно на почту'
      : 'Clean MP3 + Unlimited PDF after owner payment confirmation · producer emails Master WAV & Stems ZIP separately';
  }
  if (key === 'stems') {
    return lang === 'ru'
      ? 'Чистый MP3 + PDF после подтверждения оплаты владельцем · мастер WAV и ZIP с дорожками продюсер отправит отдельно на почту'
      : 'Clean MP3 + PDF after owner payment confirmation · producer emails Master WAV & Stems ZIP separately';
  }
  return null;
}

export function getTierBeatDetailManualNote(key: LicenseKey, lang: 'en' | 'ru'): string | null {
  if (key === 'wav') {
    return lang === 'ru'
      ? 'После подтверждения оплаты владельцем чистый MP3 и именная PDF-лицензия откроются на странице заказа. Мастер WAV продюсер отдельно отправит на почту из заказа.'
      : 'After the owner confirms payment, your clean MP3 and personalized PDF license unlock on the order page. The producer will separately email the Master WAV to your order email.';
  }
  if (key === 'unlimited') {
    return lang === 'ru'
      ? 'После подтверждения оплаты владельцем чистый MP3 и именная PDF-лицензия Unlimited откроются на странице заказа. Мастер WAV и ZIP с дорожками продюсер отдельно отправит на почту из заказа.'
      : 'After the owner confirms payment, your clean MP3 and personalized Unlimited PDF license unlock on the order page. The producer will separately email the Master WAV and Stems ZIP to your order email.';
  }
  if (key === 'stems') {
    return lang === 'ru'
      ? 'После подтверждения оплаты владельцем чистый MP3 и именная PDF-лицензия откроются на странице заказа. Мастер WAV и ZIP с дорожками продюсер отдельно отправит на почту из заказа.'
      : 'After the owner confirms payment, your clean MP3 and personalized PDF license unlock on the order page. The producer will separately email the Master WAV and Stems ZIP to your order email.';
  }
  return null;
}

export function getTierAutoDeliveryNote(key: LicenseKey, lang: 'en' | 'ru'): string | null {
  if (key === 'wav') {
    return lang === 'ru'
      ? 'После подтверждения оплаты владельцем чистый MP3, мастер WAV и именная PDF-лицензия откроются на странице заказа.'
      : 'After the owner confirms payment, clean MP3, Master WAV, and your personalized PDF license unlock on the order page.';
  }
  if (key === 'unlimited') {
    return lang === 'ru'
      ? 'После подтверждения оплаты владельцем чистый MP3, мастер WAV, ZIP с дорожками и именная PDF-лицензия Unlimited откроются на странице заказа.'
      : 'After the owner confirms payment, clean MP3, Master WAV, Stems ZIP, and your personalized Unlimited PDF license unlock on the order page.';
  }
  if (key === 'stems') {
    return lang === 'ru'
      ? 'После подтверждения оплаты владельцем чистый MP3, мастер WAV, ZIP с дорожками и именная PDF-лицензия откроются на странице заказа.'
      : 'After the owner confirms payment, clean MP3, Master WAV, Stems ZIP, and your personalized PDF license unlock on the order page.';
  }
  return null;
}

export function getCartManualExtraLabel(hasManualStems: boolean, lang: 'en' | 'ru'): string {
  if (hasManualStems) {
    return lang === 'ru' ? 'Мастер WAV и ZIP с дорожками' : 'Master WAV and Stems ZIP';
  }
  return lang === 'ru' ? 'Мастер WAV' : 'Master WAV';
}

export function getFaqFilesAnswer(lang: 'en' | 'ru'): string {
  if (lang === 'ru') {
    return 'MP3 Lease включает чистый MP3 без тегов. WAV Lease включает чистый MP3 и 24-bit студийный мастер WAV. Trackout Stems и Unlimited включают чистый MP3, 24-bit мастер WAV и ZIP с раздельными дорожками (stems). К каждому заказу прилагается официальная именная PDF-лицензия MIRAY PRODUCTION.';
  }
  return 'MP3 Lease includes a clean untagged MP3. WAV Lease includes a clean untagged MP3 and a 24-bit studio Master WAV. Trackout Stems and Unlimited Licenses include a clean untagged MP3, 24-bit Master WAV, and a ZIP archive of separated trackout stems. Every order includes an official personalized MIRAY PRODUCTION PDF license agreement.';
}

export function getFaqDeliveryAnswer(lang: 'en' | 'ru'): string {
  if (lang === 'ru') {
    return 'После подтверждения оплаты владельцем чистый MP3 и именная PDF-лицензия откроются на странице заказа. Для WAV Lease продюсер отдельно отправит на почту мастер WAV. Для Trackout Stems и Unlimited — мастер WAV и ZIP с дорожками. Ссылки также дублируются на почту и доступны в разделе «Загрузки» личного кабинета и в «Моих заказах» (/my-orders).';
  }
  return 'After the owner confirms your payment, your clean untagged MP3 and personalized PDF license unlock on the order page. For WAV Lease, the producer separately emails the Master WAV. For Trackout Stems and Unlimited License, the producer separately emails the Master WAV and Stems ZIP. Download links are also emailed and stay available in Downloads and My Orders (/my-orders).';
}
