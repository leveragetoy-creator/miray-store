export const MIX_SESSION_KEY = 'miray_catalog_mix_session_v1';
export const MIX_PREV_TOP5_KEY = 'miray_catalog_mix_prev_top5_v1';
export const MIX_VIEW_STATE_KEY = 'miray_catalog_view_state_v1';
export const MIX_IDLE_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const MIX_TOP_K = 5;

export interface MixSessionPayload {
  order: string[];
  createdAt: number;
  lastActiveAt: number;
}

// In-memory fallbacks when sessionStorage or localStorage are unavailable/blocked
let memorySession: MixSessionPayload | null = null;
let memoryPrevTop5: string[] = [];

function getSafeStorage(kind: 'session' | 'local'): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    const s = kind === 'session' ? window.sessionStorage : window.localStorage;
    const probeKey = '__miray_mix_probe__';
    s.setItem(probeKey, '1');
    s.removeItem(probeKey);
    return s;
  } catch {
    return null;
  }
}

export function resetCatalogMixMemoryForTests(): void {
  memorySession = null;
  memoryPrevTop5 = [];
}

/**
 * Unbiased Fisher–Yates shuffle on a fresh copy of `items`.
 * Never uses `Array.prototype.sort(() => Math.random() - 0.5)`.
 */
export function shuffleFisherYates<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Generates a fresh permutation of unique IDs respecting the top-5 non-overlap rule:
 * - When >= 10 unique IDs exist, the new first 5 have 0 overlap with `prevTop5`.
 * - When < 10 unique IDs exist, overlap in the first 5 is minimized (e.g., 6 beats -> 4 common max).
 * - Whenever >= 2 unique IDs exist and `prevTop5[0]` is present, the first track (`result[0]`) changes.
 * - Every input ID appears in the result exactly once.
 */
export function buildCatalogMix(
  ids: readonly string[],
  prevTop5: readonly string[] = [],
  rng: () => number = Math.random
): string[] {
  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id === 'string' && id && !seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }
  const n = uniqueIds.length;
  if (n <= 1) return uniqueIds;

  const cleanPrevTop5 = prevTop5.filter((id) => seen.has(id)).slice(0, MIX_TOP_K);
  const prevSet = new Set(cleanPrevTop5);

  const fresh = shuffleFisherYates(
    uniqueIds.filter((id) => !prevSet.has(id)),
    rng
  );
  const overlap = shuffleFisherYates(
    uniqueIds.filter((id) => prevSet.has(id)),
    rng
  );

  const topCount = Math.min(MIX_TOP_K, n);

  if (fresh.length >= topCount) {
    const firstTop = fresh.slice(0, topCount);
    const tail = shuffleFisherYates([...fresh.slice(topCount), ...overlap], rng);
    return [...firstTop, ...tail];
  }

  // Fewer than `topCount` fresh candidates: put ALL fresh first to minimize overlap
  const needFromOverlap = topCount - fresh.length;
  const overlapCopy = overlap.slice();

  // If no fresh items exist (e.g. n <= 5 and all were in prevTop5), guarantee a new first track
  if (fresh.length === 0 && cleanPrevTop5.length > 0 && overlapCopy[0] === cleanPrevTop5[0] && overlapCopy.length >= 2) {
    const swapIdx = 1 + Math.floor(rng() * (overlapCopy.length - 1));
    const tmp = overlapCopy[0];
    overlapCopy[0] = overlapCopy[swapIdx];
    overlapCopy[swapIdx] = tmp;
  }

  const firstTop = [...fresh, ...overlapCopy.slice(0, needFromOverlap)];
  const tail = overlapCopy.slice(needFromOverlap);
  return [...firstTop, ...tail];
}

/**
 * Reconciles an existing stable mix order against the current catalog IDs:
 * - Removes IDs that are no longer present (e.g. drafted/sold/deleted)
 * - Preserves the exact relative order of all remaining IDs
 * - Appends any newly added IDs at the end (shuffled if multiple) without reordering existing beats
 */
export function reconcileMixOrder(
  existingOrder: readonly string[],
  currentIds: readonly string[],
  rng: () => number = Math.random
): string[] {
  const currentSet = new Set(currentIds);
  const kept: string[] = [];
  const keptSet = new Set<string>();
  for (const id of existingOrder) {
    if (currentSet.has(id) && !keptSet.has(id)) {
      keptSet.add(id);
      kept.push(id);
    }
  }
  const added: string[] = [];
  for (const id of currentIds) {
    if (!keptSet.has(id)) {
      keptSet.add(id);
      added.push(id);
    }
  }
  if (added.length > 1) {
    return [...kept, ...shuffleFisherYates(added, rng)];
  }
  return [...kept, ...added];
}

export function readPrevTop5(storage: Storage | null = getSafeStorage('local')): string[] {
  if (!storage) return memoryPrevTop5.slice();
  try {
    const raw = storage.getItem(MIX_PREV_TOP5_KEY);
    if (!raw) return memoryPrevTop5.slice();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const clean = parsed.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, MIX_TOP_K);
      memoryPrevTop5 = clean;
      return clean;
    }
  } catch {
    // ignore corrupted storage
  }
  return memoryPrevTop5.slice();
}

export function writePrevTop5(ids: readonly string[], storage: Storage | null = getSafeStorage('local')): void {
  const top5 = ids.slice(0, MIX_TOP_K);
  memoryPrevTop5 = top5;
  if (!storage) return;
  try {
    storage.setItem(MIX_PREV_TOP5_KEY, JSON.stringify(top5));
  } catch {
    // ignore quota / privacy errors
  }
}

export function readMixSession(storage: Storage | null = getSafeStorage('session')): MixSessionPayload | null {
  if (!storage) return memorySession ? { ...memorySession, order: memorySession.order.slice() } : null;
  try {
    const raw = storage.getItem(MIX_SESSION_KEY);
    if (!raw) return memorySession ? { ...memorySession, order: memorySession.order.slice() } : null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      Array.isArray(parsed.order) &&
      typeof parsed.createdAt === 'number' &&
      typeof parsed.lastActiveAt === 'number'
    ) {
      const payload: MixSessionPayload = {
        order: parsed.order.filter((x: unknown): x is string => typeof x === 'string' && x.length > 0),
        createdAt: parsed.createdAt,
        lastActiveAt: parsed.lastActiveAt,
      };
      memorySession = payload;
      return payload;
    }
  } catch {
    // ignore corrupted session
  }
  return memorySession ? { ...memorySession, order: memorySession.order.slice() } : null;
}

export function writeMixSession(
  payload: MixSessionPayload,
  storage: Storage | null = getSafeStorage('session')
): void {
  memorySession = { ...payload, order: payload.order.slice() };
  if (!storage) return;
  try {
    storage.setItem(MIX_SESSION_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota / privacy errors
  }
}

export function touchMixSessionActivity(now: number = Date.now()): void {
  const sess = readMixSession();
  if (!sess || sess.order.length === 0) return;
  if (now - sess.lastActiveAt < 15_000) return; // throttle writes
  writeMixSession({ ...sess, lastActiveAt: now });
}

/**
 * Resolves the stable general catalog mix for the current visit:
 * - Empty catalog -> returns [] without mutating storage!
 * - Existing session within 30min idle TTL -> reconciles against current IDs without reshuffling.
 * - New tab OR session idle >= 30min -> generates fresh mix avoiding previous top 5 and persists both session & prevTop5.
 */
export function resolveSessionCatalogMix(
  catalogIds: readonly string[],
  {
    now = Date.now(),
    forceFresh = false,
    sessionStore = getSafeStorage('session'),
    localStore = getSafeStorage('local'),
    rng = Math.random,
  }: {
    now?: number;
    forceFresh?: boolean;
    sessionStore?: Storage | null;
    localStore?: Storage | null;
    rng?: () => number;
  } = {}
): { order: string[]; refreshed: boolean } {
  if (!catalogIds || catalogIds.length === 0) {
    return { order: [], refreshed: false };
  }

  const existing = readMixSession(sessionStore);
  const isExpired = Boolean(existing && now - existing.lastActiveAt >= MIX_IDLE_TTL_MS);

  if (!forceFresh && existing && existing.order.length > 0 && !isExpired) {
    const reconciled = reconcileMixOrder(existing.order, catalogIds, rng);
    writeMixSession(
      {
        order: reconciled,
        createdAt: existing.createdAt,
        lastActiveAt: now,
      },
      sessionStore
    );
    return { order: reconciled, refreshed: false };
  }

  const prevTop5 =
    existing && existing.order.length > 0
      ? existing.order.slice(0, MIX_TOP_K)
      : readPrevTop5(localStore);

  const freshOrder = buildCatalogMix(catalogIds, prevTop5, rng);
  writeMixSession(
    {
      order: freshOrder,
      createdAt: now,
      lastActiveAt: now,
    },
    sessionStore
  );
  writePrevTop5(freshOrder, localStore);
  return { order: freshOrder, refreshed: true };
}

/**
 * Applies a stable ID order to any list of beats in O(N).
 * Beats not found in `orderIds` are appended in their original order.
 */
export function applyOrderById<T extends { id: string }>(
  items: readonly T[],
  orderIds: readonly string[]
): T[] {
  if (items.length <= 1 || orderIds.length === 0) return items.slice();
  const rank = new Map<string, number>();
  for (let i = 0; i < orderIds.length; i += 1) {
    rank.set(orderIds[i], i);
  }
  const ordered: T[] = [];
  const rest: T[] = [];
  for (const item of items) {
    if (rank.has(item.id)) ordered.push(item);
    else rest.push(item);
  }
  ordered.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  return [...ordered, ...rest];
}
