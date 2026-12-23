import type { Beat, CartItem, LicenseKey } from '../types/store';

export type LeaseLicenseKey = Exclude<LicenseKey, 'exclusive'>;

export const BASE_LEASE_ORDER: LeaseLicenseKey[] = ['mp3', 'wav', 'stems', 'unlimited'];

export interface BeatOfferResolution {
  /** Active catalog offer tier used by price filter, price sort, and primary Buy display */
  licenseKey: LicenseKey;
  /** Valid positive finite price for licenseKey, or null if Exclusive (make-offer) or unavailable */
  price: number | null;
  /** True when Exclusive ("Make Offer") is active — never substitutes $0 or MP3 price */
  isExclusive: boolean;
  /** True when the explicitly requested tier (or all lease tiers) has no valid price on this beat */
  isUnavailable: boolean;
  /** True when driven by an explicit per-beat non-cart override */
  isIndividualOverride: boolean;
  /** Independent cart state for this beat (never mutated by filters) */
  inCartLicenseKey: LeaseLicenseKey | null;
  inCartPrice: number | null;
}

export interface ResolveBeatOfferOptions {
  globalLicense: LicenseKey | null;
  beatOverrides?: Record<string, LeaseLicenseKey>;
  cartItem?: CartItem;
}

/**
 * Checks whether a specific license tier is actually deliverable/available for a beat
 * based on server-verified readiness metadata (never trusts non-empty price alone!).
 */
export function isTierAvailableForBeat(
  beat: Beat | null | undefined,
  key: LicenseKey
): boolean {
  if (!beat) return false;
  if (beat.status === 'sold') return false;
  if (beat.tierAvailability && beat.tierAvailability[key] !== undefined) {
    return beat.tierAvailability[key] === 'ready';
  }
  if (Array.isArray(beat.availableLicenses)) {
    return beat.availableLicenses.includes(key);
  }
  return true;
}

export function isTierTemporarilyUnavailable(
  beat: Beat | null | undefined,
  key: LicenseKey
): boolean {
  return Boolean(beat?.tierAvailability && beat.tierAvailability[key] === 'temp_unavailable');
}

/**
 * Strictly extracts a valid positive finite price for a specific lease tier.
 * Never falls back to $0, MP3 price, or a hardcoded constant.
 * Returns null if the tier's deliverable files are not ready on the server.
 */
export function getValidTierPrice(beat: Beat | null | undefined, key: LeaseLicenseKey): number | null {
  if (!beat || !beat.prices) return null;
  if (!isTierAvailableForBeat(beat, key)) return null;
  const raw = beat.prices[key];
  if (raw === null || raw === undefined || raw === ('' as unknown)) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

/**
 * Single authoritative rule for resolving a beat's active catalog offer.
 * Used identically by:
 * - Mobile filter draft counter
 * - Applied catalog filters (maxPrice)
 * - Price sorting (price_asc)
 * - Beat rows, cards, detail page, and sticky player price labels
 */
export function resolveBeatOffer(
  beat: Beat,
  { globalLicense, beatOverrides, cartItem }: ResolveBeatOfferOptions
): BeatOfferResolution {
  const inCartLicenseKey = cartItem ? cartItem.licenseKey : null;
  const inCartPrice = cartItem ? getValidTierPrice(beat, cartItem.licenseKey) : null;

  // 1. Explicit individual non-cart override for this specific beat
  const override = beatOverrides?.[beat.id];
  if (override) {
    const price = getValidTierPrice(beat, override);
    return {
      licenseKey: override,
      price,
      isExclusive: false,
      isUnavailable: price === null,
      isIndividualOverride: true,
      inCartLicenseKey,
      inCartPrice,
    };
  }

  // 2. Global Exclusive selection ("Make Offer" — separate state without fake price)
  if (globalLicense === 'exclusive') {
    return {
      licenseKey: 'exclusive',
      price: null,
      isExclusive: true,
      isUnavailable: false,
      isIndividualOverride: false,
      inCartLicenseKey,
      inCartPrice,
    };
  }

  // 3. Explicit global lease selection (compare exact price of THAT tier; never substitute MP3/$0)
  if (globalLicense) {
    const price = getValidTierPrice(beat, globalLicense);
    return {
      licenseKey: globalLicense,
      price,
      isExclusive: false,
      isUnavailable: price === null,
      isIndividualOverride: false,
      inCartLicenseKey,
      inCartPrice,
    };
  }

  // 4. No explicit tier selection -> first available valid base lease tier
  for (const baseKey of BASE_LEASE_ORDER) {
    const price = getValidTierPrice(beat, baseKey);
    if (price !== null) {
      return {
        licenseKey: baseKey,
        price,
        isExclusive: false,
        isUnavailable: false,
        isIndividualOverride: false,
        inCartLicenseKey,
        inCartPrice,
      };
    }
  }

  return {
    licenseKey: 'mp3',
    price: null,
    isExclusive: false,
    isUnavailable: true,
    isIndividualOverride: false,
    inCartLicenseKey,
    inCartPrice,
  };
}

/**
 * Exact maxPrice comparison against the resolved catalog offer.
 * Exclusive (make-offer) and unavailable offers do not match a numeric maxPrice cap.
 */
export function offerMatchesMaxPrice(offer: BeatOfferResolution, maxPrice: number): boolean {
  if (!Number.isFinite(maxPrice) || maxPrice <= 0) return true;
  if (offer.isExclusive || offer.isUnavailable || offer.price === null) return false;
  return offer.price <= maxPrice;
}

/**
 * Deterministic ascending price comparator using resolved catalog offers.
 * Exclusive and unavailable offers always sort after priced offers.
 */
export function compareBeatsByOfferPriceAsc(
  a: Beat,
  offerA: BeatOfferResolution,
  b: Beat,
  offerB: BeatOfferResolution
): number {
  const rankA = offerA.isExclusive || offerA.isUnavailable || offerA.price === null ? Number.POSITIVE_INFINITY : offerA.price;
  const rankB = offerB.isExclusive || offerB.isUnavailable || offerB.price === null ? Number.POSITIVE_INFINITY : offerB.price;
  if (rankA !== rankB) return rankA - rankB;
  return String(a.title || '').localeCompare(String(b.title || ''));
}

export function shortLicenseTag(key: LicenseKey, lang: 'en' | 'ru'): string {
  const map: Record<LicenseKey, { en: string; ru: string }> = {
    mp3: { en: 'MP3', ru: 'MP3' },
    wav: { en: 'WAV', ru: 'WAV' },
    stems: { en: 'Stems', ru: 'Stems' },
    unlimited: { en: 'Unlimited', ru: 'Безлимит' },
    exclusive: { en: 'Exclusive', ru: 'Эксклюзив' },
  };
  return map[key]?.[lang] || key.toUpperCase();
}
