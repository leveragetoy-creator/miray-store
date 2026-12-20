/**
 * Pure, framework-agnostic volume persistence & normalization helpers.
 * Version 2 schema prevents legacy v1 `Number(null) === 0` poisoning while preserving
 * intentional user 0% volume and mute/unmute memory.
 */

export const VOLUME_STORAGE_KEY_V2 = 'miray_player_volume_v2';
export const LEGACY_VOLUME_STORAGE_KEY_V1 = 'miray_player_volume_v1';
export const LEGACY_MUTED_STORAGE_KEY_V1 = 'miray_player_muted_v1';
export const DEFAULT_PLAYER_VOLUME = 0.75;

export interface StoredVolumeState {
  version: 2;
  volume: number; // 0..1
  muted: boolean;
  explicitZero: boolean;
  lastNonZeroVolume: number; // >0..1
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function clampVolume(val: unknown, fallback = DEFAULT_PLAYER_VOLUME): number {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string' && val.trim() === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0 || num > 1) return fallback;
  return Math.round(num * 100) / 100;
}

export function readStoredVolumeState(storage?: StorageLike | null): StoredVolumeState {
  const fallback: StoredVolumeState = {
    version: 2,
    volume: DEFAULT_PLAYER_VOLUME,
    muted: false,
    explicitZero: false,
    lastNonZeroVolume: DEFAULT_PLAYER_VOLUME,
  };

  if (!storage) return fallback;

  try {
    const rawV2 = storage.getItem(VOLUME_STORAGE_KEY_V2);
    if (rawV2 !== null && rawV2.trim() !== '') {
      const parsed = JSON.parse(rawV2);
      if (parsed && typeof parsed === 'object') {
        const rawVol = parsed.volume;
        const vol = clampVolume(rawVol, NaN);
        if (Number.isFinite(vol)) {
          const explicitZero = vol === 0 ? Boolean(parsed.explicitZero) : false;
          // Guard against accidental 0 without explicitZero flag
          const safeVolume = vol === 0 && !explicitZero ? DEFAULT_PLAYER_VOLUME : vol;
          const lastNonZeroRaw = clampVolume(parsed.lastNonZeroVolume, DEFAULT_PLAYER_VOLUME);
          const lastNonZeroVolume =
            safeVolume > 0
              ? safeVolume
              : lastNonZeroRaw > 0
              ? lastNonZeroRaw
              : DEFAULT_PLAYER_VOLUME;
          return {
            version: 2,
            volume: safeVolume,
            muted: Boolean(parsed.muted),
            explicitZero,
            lastNonZeroVolume,
          };
        }
      }
      // Corrupted v2 payload -> reset cleanly to default 75%
      return fallback;
    }

    // One-time safe migration from v1: ONLY migrate strictly positive valid numbers (>0..1),
    // because legacy v1 had a `Number(null) === 0` bug that stored "0" for new users!
    const rawV1 = storage.getItem(LEGACY_VOLUME_STORAGE_KEY_V1);
    if (rawV1 !== null && rawV1.trim() !== '') {
      const v1Num = clampVolume(rawV1, NaN);
      if (Number.isFinite(v1Num) && v1Num > 0 && v1Num <= 1) {
        const v1Muted = storage.getItem(LEGACY_MUTED_STORAGE_KEY_V1) === 'true';
        return {
          version: 2,
          volume: v1Num,
          muted: v1Muted,
          explicitZero: false,
          lastNonZeroVolume: v1Num,
        };
      }
    }
  } catch {
    return fallback;
  }

  return fallback;
}

export function writeStoredVolumeState(
  storage: StorageLike | null | undefined,
  state: StoredVolumeState
): void {
  if (!storage) return;
  try {
    storage.setItem(VOLUME_STORAGE_KEY_V2, JSON.stringify(state));
  } catch {
    // ignore quota/private-mode errors
  }
}

export function applyUserVolumeChange(
  prev: StoredVolumeState,
  nextVolInput: number
): StoredVolumeState {
  const clamped = clampVolume(nextVolInput, prev.volume);
  const explicitZero = clamped === 0;
  const lastNonZeroVolume =
    clamped > 0 ? clamped : prev.lastNonZeroVolume > 0 ? prev.lastNonZeroVolume : DEFAULT_PLAYER_VOLUME;
  return {
    version: 2,
    volume: clamped,
    muted: clamped > 0 ? false : prev.muted,
    explicitZero,
    lastNonZeroVolume,
  };
}

export function applyMuteToggle(prev: StoredVolumeState): StoredVolumeState {
  if (!prev.muted && prev.volume > 0) {
    return {
      ...prev,
      muted: true,
      lastNonZeroVolume: prev.volume,
    };
  }
  // Unmuting (or toggling when already at 0%): restore last non-zero volume (or 75%)
  const restored =
    prev.volume > 0
      ? prev.volume
      : prev.lastNonZeroVolume > 0
      ? prev.lastNonZeroVolume
      : DEFAULT_PLAYER_VOLUME;
  return {
    version: 2,
    volume: restored,
    muted: false,
    explicitZero: false,
    lastNonZeroVolume: restored,
  };
}
