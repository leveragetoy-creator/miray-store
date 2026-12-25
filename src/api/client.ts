import type {
  AdminAuthConfig,
  AdminOverviewData,
  AnalyticsRange,
  Beat,
  BeatPack,
  BuyerExchangeOrder,
  ContractData,
  CustomBeatBrief,
  ExchangeMethodId,
  ExchangeSettingsAdmin,
  FinanceOverview,
  LicenseKey,
  LicenseTier,
  MetadataHistoryEntry,
  Order,
  OrderItem,
  OrderStatus,
  PaginatedBeatsResponse,
  PayoutBatch,
  PromoCode,
  StoreData,
  StoreSettings,
  User,
} from '../types/store';

const ADMIN_TOKEN_KEY = 'miray_admin_token';
const USER_TOKEN_KEY = 'miray_user_token';

export function getAdminToken(): string | null {
  try {
    return sessionStorage.getItem(ADMIN_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAdminToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getUserToken(): string | null {
  try {
    return localStorage.getItem(USER_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setUserToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(USER_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(USER_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

async function handleJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

function adminAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getAdminToken() || getUserToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

export async function logoutUserApi(): Promise<void> {
  const token = getUserToken();
  if (token) {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
  }
  setUserToken(null);
  setAdminToken(null);
}

export async function reauthAdminApi(password: string): Promise<{ ok: boolean; reverifiedAt: string }> {
  const res = await fetch('/api/admin/reauth', {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ password }),
  });
  return handleJson<{ ok: boolean; reverifiedAt: string }>(res);
}

function userAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getUserToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

// ==================== USER AUTH ====================

export interface RequestCodeResponse {
  ok: boolean;
  email?: string;
  handle?: string;
  provider?: 'telegram' | 'instagram';
  deliveryMode: 'email' | 'local_preview';
  devCode?: string;
  expiresInSeconds: number;
}

export async function requestEmailRegisterCode(payload: {
  artistName: string;
  email: string;
  password: string;
  socialHandle?: string;
}): Promise<RequestCodeResponse> {
  const res = await fetch('/api/auth/register/request-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<RequestCodeResponse>(res);
}

export async function verifyEmailRegisterCode(payload: {
  email: string;
  code: string;
}): Promise<{ token: string; user: User }> {
  const res = await fetch('/api/auth/register/verify-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await handleJson<{ token: string; user: User }>(res);
  setUserToken(data.token);
  return data;
}

export async function loginWithTelegramOAuth(
  tgData: Record<string, string | number>
): Promise<{ token: string; user: User }> {
  const res = await fetch('/api/auth/telegram', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(tgData),
  });
  const data = await handleJson<{ token: string; user: User }>(res);
  setUserToken(data.token);
  return data;
}

export async function loginUser(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; user: User }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await handleJson<{ token: string; user: User }>(res);
  setUserToken(data.token);
  return data;
}

export async function fetchCurrentUser(): Promise<{ user: User }> {
  const res = await fetch('/api/auth/me', {
    headers: userAuthHeaders(),
  });
  return handleJson<{ user: User }>(res);
}

export async function updateUserProfile(payload: {
  artistName?: string;
  socialHandle?: string;
  newPassword?: string;
}): Promise<{ user: User }> {
  const res = await fetch('/api/auth/profile', {
    method: 'PATCH',
    headers: userAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson<{ user: User }>(res);
}

export async function mergeFavoritesApi(beatIds: string[]): Promise<{ favoriteBeatIds: string[] }> {
  const res = await fetch('/api/auth/favorites/merge', {
    method: 'POST',
    headers: userAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ beatIds }),
  });
  return handleJson<{ favoriteBeatIds: string[] }>(res);
}

export async function fetchMyOrders(): Promise<{ orders: Order[] }> {
  const res = await fetch('/api/auth/orders', {
    headers: userAuthHeaders(),
  });
  return handleJson<{ orders: Order[] }>(res);
}

// ==================== STOREFRONT ====================

export async function fetchStoreData(fresh = false): Promise<StoreData> {
  const res = await fetch(fresh ? '/api/store?fresh=1' : '/api/store', {
    headers: userAuthHeaders(),
  });
  return handleJson<StoreData>(res);
}

export async function fetchBeatDetail(
  slugOrId: string
): Promise<{ beat: Beat; similarBeats: Beat[] }> {
  const res = await fetch(`/api/beats/${encodeURIComponent(slugOrId)}`);
  return handleJson<{ beat: Beat; similarBeats: Beat[] }>(res);
}

export async function requestFreeDemo(
  beatId: string,
  payload: { artistName?: string; email: string; marketingOptIn?: boolean; website?: string }
): Promise<{ ok: boolean; downloadUrl: string; filename: string }> {
  const res = await fetch(`/api/beats/${encodeURIComponent(beatId)}/free-demo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<{ ok: boolean; downloadUrl: string; filename: string }>(res);
}

export function recordStoreVisit(): void {
  fetch('/api/analytics/visit', { method: 'POST' }).catch(() => {});
}

export function recordSearchTerm(query: string, zeroResults = false): void {
  if (!query || query.trim().length < 2) return;
  fetch('/api/analytics/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: query.trim(), zeroResults }),
  }).catch(() => {});
}

export async function recordBeatListen(
  beatId: string,
  seconds: number,
  completed: boolean
): Promise<void> {
  if (!beatId || seconds < 3) return;
  await fetch('/api/analytics/listen', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ beatId, seconds, completed }),
  }).catch(() => {});
}

export async function fetchPaginatedBeats(
  params: {
    limit?: number;
    offset?: number;
    q?: string;
    genre?: string;
    key?: string;
    mood?: string;
    tag?: string | null;
    typeBeat?: string | null;
    minBpm?: number | null;
    maxBpm?: number | null;
    maxPrice?: number;
    sort?: string;
    favorites?: string[];
  },
  signal?: AbortSignal
): Promise<PaginatedBeatsResponse> {
  const qs = new URLSearchParams();
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.offset) qs.set('offset', String(params.offset));
  if (params.q?.trim()) qs.set('q', params.q.trim());
  if (params.genre && params.genre !== 'All') qs.set('genre', params.genre);
  if (params.key && params.key !== 'All') qs.set('key', params.key);
  if (params.mood && params.mood !== 'All') qs.set('mood', params.mood);
  if (params.tag) qs.set('tag', params.tag);
  if (params.typeBeat) qs.set('typeBeat', params.typeBeat);
  if (params.minBpm !== null && params.minBpm !== undefined) qs.set('minBpm', String(params.minBpm));
  if (params.maxBpm !== null && params.maxBpm !== undefined) qs.set('maxBpm', String(params.maxBpm));
  if (params.maxPrice && params.maxPrice > 0) qs.set('maxPrice', String(params.maxPrice));
  if (params.sort) qs.set('sort', params.sort);
  if (params.favorites && params.favorites.length > 0) qs.set('favorites', params.favorites.join(','));
  const res = await fetch(`/api/beats?${qs.toString()}`, { signal });
  return handleJson<PaginatedBeatsResponse>(res);
}

export async function fetchPopularSearches(): Promise<string[]> {
  try {
    const res = await fetch('/api/search/popular');
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.terms) ? data.terms : [];
  } catch {
    return [];
  }
}

export async function createPaymentSession(payload: {
  provider: string;
  artistName: string;
  email: string;
  socialHandle: string;
  contactChannel: string;
  notes: string;
  items: OrderItem[];
  packs?: Array<{ packId: string; licenseKey: Exclude<LicenseKey, 'exclusive'> }>;
  promoCode?: string;
  idempotencyKey?: string;
  website?: string;
}): Promise<{
  order: Order;
  guestAccessToken: string;
  provider: string;
  sessionId: string;
  checkoutUrl: string;
}> {
  const res = await fetch('/api/payments/create-session', {
    method: 'POST',
    headers: userAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function completeSandboxPayment(payload: {
  orderId: string;
  sessionId: string;
  token: string;
  outcome: 'paid' | 'failed' | 'cancelled';
}): Promise<{ ok: boolean; status: string; alreadyProcessed: boolean }> {
  const res = await fetch('/api/payments/sandbox/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function fetchPaymentOrderStatus(
  orderId: string,
  guestToken?: string
): Promise<{ order: Order }> {
  const qs = guestToken ? `?guestToken=${encodeURIComponent(guestToken)}` : '';
  const res = await fetch(`/api/payments/order-status/${encodeURIComponent(orderId)}${qs}`, {
    headers: userAuthHeaders(),
  });
  return handleJson<{ order: Order }>(res);
}

export async function recordBeatPlay(beatId: string): Promise<{ id: string; plays: number }> {
  const res = await fetch(`/api/beats/${encodeURIComponent(beatId)}/play`, {
    method: 'POST',
  });
  return handleJson<{ id: string; plays: number }>(res);
}

export async function recordBeatCartAdd(beatId: string): Promise<void> {
  await fetch(`/api/beats/${encodeURIComponent(beatId)}/cart-add`, {
    method: 'POST',
  }).catch(() => {});
}

export async function toggleFavoriteBeatApi(beatId: string): Promise<{
  beatId: string;
  favorited: boolean;
  likesCount: number;
  favoriteBeatIds: string[];
}> {
  const res = await fetch(`/api/auth/favorites/${encodeURIComponent(beatId)}`, {
    method: 'POST',
    headers: userAuthHeaders(),
  });
  return handleJson<{
    beatId: string;
    favorited: boolean;
    likesCount: number;
    favoriteBeatIds: string[];
  }>(res);
}

export interface ValidatePromoResponse {
  valid: boolean;
  code: string;
  discountType: 'percent' | 'fixed';
  value: number;
  discountAmount: number;
  finalTotal: number;
}

export async function validatePromoCode(
  code: string,
  subtotal: number,
  items: Array<{ licenseKey: string; price: number }> = []
): Promise<ValidatePromoResponse> {
  const res = await fetch('/api/promos/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, subtotal, items }),
  });
  return handleJson<ValidatePromoResponse>(res);
}

export interface SubmitOrderPayload {
  type: 'order' | 'exclusive_offer' | 'custom_beat';
  artistName: string;
  email: string;
  socialHandle: string;
  contactChannel: string;
  notes: string;
  items: OrderItem[];
  packs?: Array<{ packId: string; licenseKey: Exclude<LicenseKey, 'exclusive'> }>;
  subtotal: number;
  discount: number;
  total: number;
  promoCode?: string;
  customBrief?: CustomBeatBrief;
  idempotencyKey?: string;
  website?: string;
}

export async function submitOrder(
  payload: SubmitOrderPayload
): Promise<{ order: Order; guestAccessToken?: string }> {
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: userAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson<{ order: Order; guestAccessToken?: string }>(res);
}

// ==================== ADMIN ====================

export async function adminLogin(password: string): Promise<string> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = await handleJson<{ token: string }>(res);
  setAdminToken(data.token);
  return data.token;
}

export async function adminLogout(): Promise<void> {
  try {
    await fetch('/api/admin/logout', {
      method: 'POST',
      headers: adminAuthHeaders(),
    });
  } finally {
    setAdminToken(null);
  }
}

export async function fetchAdminOverview(range: AnalyticsRange = '30d'): Promise<AdminOverviewData> {
  const res = await fetch(`/api/admin/overview?range=${encodeURIComponent(range)}`, {
    headers: adminAuthHeaders(),
  });
  return handleJson<AdminOverviewData>(res);
}

export async function bulkUpdateBeats(payload: {
  ids: string[];
  changes: Record<string, unknown>;
  dryRun?: boolean;
}): Promise<{
  ok: boolean;
  dryRun?: boolean;
  affectedCount?: number;
  updatedCount?: number;
  preview?: Array<{
    id: string;
    title: string;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
  }>;
  historyEntry?: MetadataHistoryEntry;
}> {
  const res = await fetch('/api/beats/bulk-update', {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function fetchDuplicateBeats(): Promise<{
  groups: Array<{
    reason: string;
    key: string;
    beats: Array<{
      id: string;
      title: string;
      bpm: number;
      musicalKey: string;
      duration: number;
      status: string;
    }>;
  }>;
}> {
  const res = await fetch('/api/admin/duplicates', {
    headers: adminAuthHeaders(),
  });
  return handleJson(res);
}

export async function suggestBeatDrop(beatId: string): Promise<{
  beatId: string;
  suggestedDropTime: number | null;
  confidence: 'detected' | 'none';
}> {
  const res = await fetch(`/api/beats/${encodeURIComponent(beatId)}/suggest-drop`, {
    method: 'POST',
    headers: adminAuthHeaders(),
  });
  return handleJson(res);
}

export async function createAdminPack(payload: {
  title: string;
  description?: string;
  coverUrl?: string;
  beatIds: string[];
  allowedLicenses: Exclude<LicenseKey, 'exclusive'>[];
  prices: Partial<Record<Exclude<LicenseKey, 'exclusive'>, number>>;
  published?: boolean;
}): Promise<{ pack: BeatPack }> {
  const res = await fetch('/api/admin/packs', {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function updateAdminPack(
  id: string,
  payload: Partial<{
    title: string;
    description: string;
    coverUrl: string;
    beatIds: string[];
    allowedLicenses: Exclude<LicenseKey, 'exclusive'>[];
    prices: Partial<Record<Exclude<LicenseKey, 'exclusive'>, number>>;
    published: boolean;
  }>
): Promise<{ pack: BeatPack }> {
  const res = await fetch(`/api/admin/packs/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function deleteAdminPack(id: string): Promise<void> {
  const res = await fetch(`/api/admin/packs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: adminAuthHeaders(),
  });
  await handleJson(res);
}

export async function downloadAdminAnalyticsCsv(): Promise<void> {
  const res = await fetch('/api/admin/analytics.csv', {
    headers: adminAuthHeaders(),
  });
  if (!res.ok) throw new Error('Failed to export CSV');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'miray-store-analytics.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function setFeaturedBeatApi(beatId: string): Promise<void> {
  const res = await fetch(`/api/admin/beats/${encodeURIComponent(beatId)}/feature`, {
    method: 'POST',
    headers: adminAuthHeaders(),
  });
  await handleJson<{ ok: boolean }>(res);
}

export async function createBeat(formData: FormData): Promise<{ beat: Beat }> {
  const res = await fetch('/api/beats', {
    method: 'POST',
    headers: adminAuthHeaders(),
    body: formData,
  });
  return handleJson<{ beat: Beat }>(res);
}

export async function updateBeat(id: string, formData: FormData): Promise<{ beat: Beat }> {
  const res = await fetch(`/api/beats/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: adminAuthHeaders(),
    body: formData,
  });
  return handleJson<{ beat: Beat }>(res);
}

export async function deleteBeat(id: string): Promise<void> {
  const res = await fetch(`/api/beats/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: adminAuthHeaders(),
  });
  await handleJson<{ ok: boolean }>(res);
}

export async function bulkDeleteBeats(ids: string[]): Promise<{ ok: boolean; removedCount: number }> {
  const res = await fetch('/api/beats/bulk-delete', {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ ids }),
  });
  return handleJson<{ ok: boolean; removedCount: number }>(res);
}

export async function updateOrderStatus(id: string, status: OrderStatus): Promise<{ order: Order }> {
  const res = await fetch(`/api/orders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ status }),
  });
  return handleJson<{ order: Order }>(res);
}

export async function deleteOrder(id: string): Promise<void> {
  const res = await fetch(`/api/orders/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: adminAuthHeaders(),
  });
  await handleJson<{ ok: boolean }>(res);
}

export async function deliverOrder(
  id: string,
  note = ''
): Promise<{ order: Order; emailSent: boolean; emailNote: string }> {
  const res = await fetch(`/api/orders/${encodeURIComponent(id)}/deliver`, {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ note }),
  });
  return handleJson<{ order: Order; emailSent: boolean; emailNote: string }>(res);
}

export async function clearDemoBeats(): Promise<{ ok: boolean; removedCount: number }> {
  const res = await fetch('/api/admin/demo-beats', {
    method: 'DELETE',
    headers: adminAuthHeaders(),
  });
  return handleJson<{ ok: boolean; removedCount: number }>(res);
}

export async function detectTelegramAdminChat(): Promise<{
  ok: boolean;
  chatId: string;
  username: string;
}> {
  const res = await fetch('/api/admin/telegram/detect-chat', {
    method: 'POST',
    headers: adminAuthHeaders(),
  });
  return handleJson<{ ok: boolean; chatId: string; username: string }>(res);
}

export async function sendTestTelegramAlert(): Promise<{ ok: boolean }> {
  const res = await fetch('/api/admin/telegram/test', {
    method: 'POST',
    headers: adminAuthHeaders(),
  });
  return handleJson<{ ok: boolean }>(res);
}

export async function createPromoCode(payload: {
  code: string;
  discountType: 'percent' | 'fixed';
  value: number;
  minSubtotal?: number;
  maxUses?: number | null;
  startDate?: string | null;
  expiresAt?: string | null;
  allowedLicenses?: Exclude<LicenseKey, 'exclusive'>[];
  active?: boolean;
}): Promise<{ promo: PromoCode }> {
  const res = await fetch('/api/admin/promos', {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson<{ promo: PromoCode }>(res);
}

export async function updatePromoCode(
  id: string,
  payload: Partial<Pick<PromoCode, 'active' | 'value' | 'maxUses' | 'expiresAt'>>
): Promise<{ promo: PromoCode }> {
  const res = await fetch(`/api/admin/promos/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson<{ promo: PromoCode }>(res);
}

export async function deletePromoCode(id: string): Promise<void> {
  const res = await fetch(`/api/admin/promos/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: adminAuthHeaders(),
  });
  await handleJson<{ ok: boolean }>(res);
}

export async function fetchContractPreview(
  licenseKey: LicenseKey,
  beatId?: string
): Promise<{ contract: ContractData }> {
  const qs = new URLSearchParams({ licenseKey });
  if (beatId) qs.set('beatId', beatId);
  const res = await fetch(`/api/contracts/preview?${qs.toString()}`);
  return handleJson<{ contract: ContractData }>(res);
}

export function getSampleContractPdfUrl(licenseKey: LicenseKey, beatId?: string): string {
  const qs = new URLSearchParams({ licenseKey });
  if (beatId) qs.set('beatId', beatId);
  return `/api/contracts/preview.pdf?${qs.toString()}`;
}

export function getOrderContractPdfUrl(
  orderId: string,
  itemIndex: number,
  asAdmin = false,
  guestToken?: string
): string {
  const qs = new URLSearchParams();
  if (guestToken) {
    qs.set('guestToken', guestToken);
  } else {
    const token = asAdmin ? getAdminToken() : getUserToken();
    if (token) qs.set('token', token);
  }
  const str = qs.toString();
  return `/api/orders/${encodeURIComponent(orderId)}/contract/${itemIndex}.pdf${str ? `?${str}` : ''}`;
}

export async function updateStoreSettings(payload: {
  settings?: Partial<StoreSettings>;
  licenses?: LicenseTier[];
  newAdminPassword?: string;
  authConfig?: Partial<AdminAuthConfig> & {
    smtpPass?: string;
    brevoApiKey?: string;
    telegramBotToken?: string;
    instagramClientSecret?: string;
  };
}): Promise<{ settings: StoreSettings; licenses: LicenseTier[]; authConfig?: AdminAuthConfig }> {
  const res = await fetch('/api/settings', {
    method: 'PUT',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson<{ settings: StoreSettings; licenses: LicenseTier[]; authConfig?: AdminAuthConfig }>(res);
}

// ==================== EXCHANGERBOTALI PAYMENTS & ORDER STATUS API ====================

export async function createExchangeOrderApi(payload: {
  locale: 'ru' | 'en';
  artistName: string;
  email: string;
  socialHandle?: string;
  contactChannel?: string;
  notes?: string;
  items: Array<{ beatId: string; licenseKey: LicenseKey; price?: number }>;
  packs?: Array<{ packId: string; licenseKey: Exclude<LicenseKey, 'exclusive'> }>;
  promoCode?: string;
  paymentMethod: ExchangeMethodId | 'manual_request';
  type?: 'order' | 'exclusive_offer';
  idempotencyKey?: string;
  website?: string;
}): Promise<{
  order: BuyerExchangeOrder;
  guestAccessToken: string | null;
  orderUrl: string | null;
  deduplicated?: boolean;
}> {
  const res = await fetch('/api/exchange/orders', {
    method: 'POST',
    headers: userAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function fetchExchangeOrderStatus(
  orderCode: string,
  accessToken?: string
): Promise<{ order: BuyerExchangeOrder }> {
  const headers: Record<string, string> = userAuthHeaders();
  if (accessToken) headers['x-order-access'] = accessToken;
  const res = await fetch(`/api/exchange/orders/${encodeURIComponent(orderCode)}`, {
    headers,
  });
  return handleJson(res);
}

export async function submitExchangeOrderProof(
  orderCode: string,
  accessToken: string,
  formData: FormData
): Promise<{ ok: boolean; order: BuyerExchangeOrder }> {
  const headers: Record<string, string> = userAuthHeaders();
  if (accessToken) headers['x-order-access'] = accessToken;
  const res = await fetch(`/api/exchange/orders/${encodeURIComponent(orderCode)}/proof`, {
    method: 'POST',
    headers,
    body: formData,
  });
  return handleJson(res);
}

export async function cancelExchangeOrder(
  orderCode: string,
  accessToken?: string
): Promise<{ ok: boolean; order: BuyerExchangeOrder }> {
  const headers: Record<string, string> = userAuthHeaders({ 'Content-Type': 'application/json' });
  if (accessToken) headers['x-order-access'] = accessToken;
  const res = await fetch(`/api/exchange/orders/${encodeURIComponent(orderCode)}/cancel`, {
    method: 'POST',
    headers,
  });
  return handleJson(res);
}

export async function recoverExchangeOrderAccess(
  email: string,
  orderCode?: string,
  locale?: 'ru' | 'en'
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/exchange/orders/recover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, orderCode, locale }),
  });
  return handleJson(res);
}

export interface AdminExchangeSettingsResponse {
  exchangeSettings: ExchangeSettingsAdmin;
  readiness: {
    telegramBotConfigured: boolean;
    telegramOwnerConfigured: boolean;
    telegramWebhookSecretSet: boolean;
    emailConfigured: boolean;
    privateStorageReady: boolean;
    exchangerBotUrlValid: boolean;
    methods: Record<
      ExchangeMethodId,
      {
        id: ExchangeMethodId;
        enabled: boolean;
        urlValid: boolean;
        host: string;
        urlError: string;
        readyToEnable: boolean;
        warnings: string[];
      }
    >;
  };
  telegramBotStatus: {
    enabled: boolean;
    botTokenSet: boolean;
    ownerIdSet: boolean;
    ownerChatIdSet: boolean;
    webhookSecretSet: boolean;
    outboxCount: number;
  };
  storageStatus: {
    mode: string;
    dataRootConfigured: boolean;
  };
}

export async function fetchAdminExchangeSettings(): Promise<AdminExchangeSettingsResponse> {
  const res = await fetch('/api/admin/exchange/settings', {
    headers: adminAuthHeaders(),
  });
  return handleJson(res);
}

export async function saveAdminExchangeSettings(
  payload: Partial<ExchangeSettingsAdmin>
): Promise<{ ok: boolean; exchangeSettings: ExchangeSettingsAdmin }> {
  const res = await fetch('/api/admin/exchange/settings', {
    method: 'PUT',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function revokeAdminPaymentLinks(payload: {
  orderId?: string | null;
  methodId?: ExchangeMethodId | null;
  reason?: string;
}): Promise<{ ok: boolean; affected: number }> {
  const res = await fetch('/api/admin/exchange/revoke-links', {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function fetchAdminExchangeOrders(params?: {
  q?: string;
  state?: string;
  method?: string;
}): Promise<{
  orders: Array<Record<string, any>>;
  pendingManualCount?: number;
  finance: FinanceOverview;
  payoutBatches: PayoutBatch[];
  exclusiveReserves: Array<Record<string, any>>;
}> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set('q', params.q);
  if (params?.state) qs.set('state', params.state);
  if (params?.method) qs.set('method', params.method);
  const res = await fetch(`/api/admin/exchange/orders${qs.toString() ? `?${qs.toString()}` : ''}`, {
    headers: adminAuthHeaders(),
  });
  return handleJson(res);
}

export async function fetchAdminReceiptBlobUrl(orderId: string, receiptId: string): Promise<string> {
  const res = await fetch(
    `/api/admin/exchange/receipts/${encodeURIComponent(orderId)}/${encodeURIComponent(receiptId)}`,
    { headers: adminAuthHeaders() }
  );
  if (!res.ok) throw new Error('Не удалось загрузить чек.');
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function assignAdminOrderLink(
  orderId: string,
  payload: {
    expectedVersion?: number;
    methodId?: ExchangeMethodId;
    url: string;
    recipientName?: string;
    paypalEmail?: string;
    amountMode?: 'fixed' | 'manual';
  }
): Promise<{ ok: boolean; order: Record<string, any> }> {
  const res = await fetch(`/api/admin/exchange/orders/${encodeURIComponent(orderId)}/assign-link`, {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function transitionAdminOrder(
  orderId: string,
  payload: {
    action: 'hold' | 'resume' | 'request_info' | 'reject' | 'cancel' | 'release_reserve';
    expectedVersion?: number | null;
    reason?: string;
  }
): Promise<{ ok: boolean; order: Record<string, any> }> {
  const res = await fetch(`/api/admin/exchange/orders/${encodeURIComponent(orderId)}/transition`, {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function confirmAdminOrderPayment(
  orderId: string,
  payload: {
    expectedVersion?: number | null;
    expectedReceiptVersion?: string | null;
    source: string;
    verificationMode?: 'manual_exchange_payout' | 'external_payment_id';
    ownerConfirmedPayout?: boolean;
    verifiedPaymentId?: string;
    grossCents?: number | null;
    currency?: string | null;
    ownerNotes?: string;
    corrections?: Record<string, string> | null;
    confirmWithoutDelivery?: boolean;
    allowDuplicateReceiptOverride?: boolean;
  }
): Promise<{ ok: boolean; order: Record<string, any>; deduplicated?: boolean; deliveryResult?: any }> {
  const res = await fetch(`/api/admin/exchange/orders/${encodeURIComponent(orderId)}/confirm`, {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function markAdminOrderWaitingPayout(
  orderId: string,
  expectedVersion?: number | null
): Promise<{ ok: boolean; order: Record<string, any> }> {
  const res = await fetch(`/api/admin/exchange/orders/${encodeURIComponent(orderId)}/waiting-payout`, {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ expectedVersion }),
  });
  return handleJson(res);
}

export async function markAdminOrderManualFulfillment(
  orderId: string,
  payload: {
    target?: 'all' | 'item' | 'format';
    lineId?: string | null;
    format?: string | null;
    expectedVersion?: number | null;
    note?: string;
  }
): Promise<{
  ok: boolean;
  order: Record<string, any>;
  deduplicated?: boolean;
  changedLabels?: string[];
  pendingManualCount?: number;
}> {
  const res = await fetch(`/api/admin/exchange/orders/${encodeURIComponent(orderId)}/manual-fulfillment`, {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function recordAdminOrderNetPayout(
  orderId: string,
  payload: { netPayoutCents: number; netPayoutCurrency?: string; note?: string }
): Promise<{ ok: boolean; order: Record<string, any>; finance: FinanceOverview }> {
  const res = await fetch(`/api/admin/exchange/orders/${encodeURIComponent(orderId)}/record-payout`, {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function remediateAdminOrderVerification(
  orderId: string,
  payload: {
    mode: 'fix_manual_payout' | 'fix_external_id' | 'mark_test_no_payout';
    verifiedPaymentId?: string;
    source?: string;
    ownerNotes?: string;
  }
): Promise<{ ok: boolean; order: Record<string, any>; finance: FinanceOverview }> {
  const res = await fetch(`/api/admin/exchange/orders/${encodeURIComponent(orderId)}/remediate-verification`, {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function fetchAdminOrderReadiness(orderId: string): Promise<{
  ok: boolean;
  hasTemporaryError: boolean;
  unavailableItems: Array<{
    beatId: string;
    beatTitle: string;
    licenseKey: string;
    licenseName: string;
    missingFiles: string[];
    temporaryError: boolean;
  }>;
  summaryRu: string;
  summaryEn: string;
}> {
  const res = await fetch(`/api/admin/exchange/orders/${encodeURIComponent(orderId)}/readiness`, {
    headers: adminAuthHeaders(),
  });
  return handleJson(res);
}

export interface AdminBeatReadinessReport {
  beatId: string;
  beatTitle: string;
  slug: string;
  status: string;
  assetVersion?: string;
  files: Record<'mp3' | 'wav' | 'stems' | 'midi', { ok: boolean; status: string; reason: string }>;
  availableLicenses: LicenseKey[];
  tierAvailability?: Record<LicenseKey, 'ready' | 'unavailable' | 'temp_unavailable'>;
  tierFulfillment?: Partial<Record<LicenseKey, 'auto' | 'manual_extra'>>;
  hasMissingFiles: boolean;
  unsellableCore?: boolean;
  problemReasons?: string[];
}

export interface AdminCatalogReadinessReport {
  totalBeats: number;
  publishedBeats: number;
  readyFullCount: number;
  missingFilesCount: number;
  unsellableCount?: number;
  storageMode: 'supabase' | 'local';
  checkedAt: string;
  tierSummary: Record<
    LicenseKey,
    { readyCount: number; manualExtraCount?: number; unavailableCount: number; tempErrorCount: number }
  >;
  reasonSummary: Record<
    | 'missing_link'
    | 'missing_object'
    | 'access_denied'
    | 'temporary_error'
    | 'missing_version'
    | 'unsupported_external',
    number
  >;
  items: AdminBeatReadinessReport[];
}

export async function fetchAdminCatalogReadiness(
  filter: string = 'all',
  fresh = false,
  tier: string = 'all'
): Promise<AdminCatalogReadinessReport> {
  const qs = new URLSearchParams({ filter });
  if (tier && tier !== 'all') qs.set('tier', tier);
  if (fresh) qs.set('fresh', '1');
  const res = await fetch(`/api/admin/exchange/catalog-readiness?${qs.toString()}`, {
    headers: adminAuthHeaders(),
  });
  return handleJson<AdminCatalogReadinessReport>(res);
}

export async function retryAdminOrderDelivery(orderId: string): Promise<Record<string, any>> {
  const res = await fetch(`/api/admin/exchange/orders/${encodeURIComponent(orderId)}/retry-delivery`, {
    method: 'POST',
    headers: adminAuthHeaders(),
  });
  return handleJson(res);
}

export async function resendAdminOrderEmail(orderId: string): Promise<Record<string, any>> {
  const res = await fetch(`/api/admin/exchange/orders/${encodeURIComponent(orderId)}/resend-email`, {
    method: 'POST',
    headers: adminAuthHeaders(),
  });
  return handleJson(res);
}

export async function createAdminPayoutBatch(payload: {
  source: string;
  payoutRef: string;
  netReceivedCents: number;
  currency?: string;
  paidOutAt?: string;
  orderIds: string[];
  note?: string;
}): Promise<{ ok: boolean; batch: PayoutBatch; finance: FinanceOverview }> {
  const res = await fetch('/api/admin/exchange/payouts', {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function flushAdminTelegramOutbox(): Promise<{ ok: boolean; flushed: number }> {
  const res = await fetch('/api/admin/exchange/telegram/flush-outbox', {
    method: 'POST',
    headers: adminAuthHeaders(),
  });
  return handleJson(res);
}

export async function cleanupAdminExpiredReceipts(): Promise<{ ok: boolean; purgedCount: number }> {
  const res = await fetch('/api/admin/exchange/cleanup-receipts', {
    method: 'POST',
    headers: adminAuthHeaders(),
  });
  return handleJson(res);
}

// ==================== GUEST ORDER HISTORY, PERSONAL DISCOUNTS, PRICE OFFERS & FUNNEL ====================

export async function requestGuestHistoryCodeApi(email: string, locale?: 'ru' | 'en'): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/exchange/guest-history/request-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, locale }),
  });
  return handleJson(res);
}

export async function verifyGuestHistoryCodeApi(
  email: string,
  code: string
): Promise<{ ok: boolean; email: string; sessionToken: string }> {
  const res = await fetch('/api/exchange/guest-history/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code }),
  });
  return handleJson(res);
}

export async function fetchGuestHistoryOrdersApi(sessionToken?: string): Promise<{
  email: string;
  orders: Array<BuyerExchangeOrder & { accessToken?: string | null }>;
  personalDiscounts: Array<{
    id: string;
    code: string;
    discountType: 'percent' | 'fixed';
    value: number;
    currency: string;
    expiresAt: string | null;
    allowedLicenses: string[];
    remainingUses: number | null;
  }>;
}> {
  const headers: Record<string, string> = userAuthHeaders();
  if (sessionToken) headers['x-guest-history-token'] = sessionToken;
  const res = await fetch('/api/exchange/guest-history/orders', { headers });
  return handleJson(res);
}

export async function createPriceOfferApi(payload: {
  beatId: string;
  licenseKey: LicenseKey;
  offeredPrice: number;
  artistName: string;
  email: string;
  contact?: string;
  comment?: string;
  idempotencyKey?: string;
  website?: string;
}): Promise<{ offer: Record<string, any>; accessToken: string | null; offerUrl: string | null; deduplicated?: boolean }> {
  const res = await fetch('/api/exchange/offers', {
    method: 'POST',
    headers: userAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function fetchPriceOfferApi(
  offerCode: string,
  accessToken: string
): Promise<{ offer: Record<string, any> }> {
  const res = await fetch(`/api/exchange/offers/${encodeURIComponent(offerCode)}`, {
    headers: { 'x-offer-access': accessToken },
  });
  return handleJson(res);
}

export async function acceptPriceOfferApi(
  offerCode: string,
  accessToken: string,
  paymentMethod: ExchangeMethodId
): Promise<{ order: BuyerExchangeOrder; guestAccessToken: string | null; orderUrl: string | null }> {
  const res = await fetch(`/api/exchange/offers/${encodeURIComponent(offerCode)}/accept`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-offer-access': accessToken,
    },
    body: JSON.stringify({ paymentMethod }),
  });
  return handleJson(res);
}

export async function fetchAdminPersonalDiscounts(): Promise<{ discounts: Array<Record<string, any>> }> {
  const res = await fetch('/api/admin/exchange/personal-discounts', { headers: adminAuthHeaders() });
  return handleJson(res);
}

export interface AdminTelegramDiagnostics {
  botTokenConfigured: boolean;
  ownerIdConfigured: boolean;
  ownerChatIdConfigured: boolean;
  webhookSecretConfigured: boolean;
  outboxCount: number;
  getMe: { id: number; username: string; firstName: string } | null;
  webhookInfo: {
    isSet: boolean;
    host: string;
    path: string;
    pendingUpdateCount: number;
    allowedUpdates: string[] | null;
    includesMessage: boolean;
    includesCallbackQuery: boolean;
    lastErrorDate: number | null;
    lastErrorMessage: string | null;
  } | null;
  error: string | null;
}

export async function fetchAdminTelegramDiagnostics(): Promise<AdminTelegramDiagnostics> {
  const res = await fetch('/api/admin/telegram/diagnostics', { headers: adminAuthHeaders() });
  return handleJson(res);
}

export async function syncAdminTelegramWebhook(): Promise<{
  ok: boolean;
  webhookHost: string;
  webhookPath: string;
  pendingUpdateCount: number;
  allowedUpdates: string[];
  lastErrorMessage: string | null;
}> {
  const res = await fetch('/api/admin/telegram/sync-webhook', {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
  });
  return handleJson(res);
}

export async function createAdminPersonalDiscount(payload: Record<string, any>): Promise<{ ok: boolean; discount: Record<string, any> }> {
  const res = await fetch('/api/admin/exchange/personal-discounts', {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function revokeAdminPersonalDiscount(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/admin/exchange/personal-discounts/${encodeURIComponent(id)}/revoke`, {
    method: 'POST',
    headers: adminAuthHeaders(),
  });
  return handleJson(res);
}

export async function fetchAdminPriceOffers(): Promise<{
  offers: Array<Record<string, any>>;
  offerEnabledLicenses: string[];
}> {
  const res = await fetch('/api/admin/exchange/offers', { headers: adminAuthHeaders() });
  return handleJson(res);
}

export async function updateAdminOfferConfig(offerEnabledLicenses: string[]): Promise<{ ok: boolean }> {
  const res = await fetch('/api/admin/exchange/offers/config', {
    method: 'PUT',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ offerEnabledLicenses }),
  });
  return handleJson(res);
}

export async function respondAdminPriceOffer(
  id: string,
  payload: { decision: 'accept' | 'reject' | 'counter'; counterPrice?: number; expiresInHours?: number; ownerNote?: string }
): Promise<{ ok: boolean; offer: Record<string, any> }> {
  const res = await fetch(`/api/admin/exchange/offers/${encodeURIComponent(id)}/respond`, {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function fetchAdminFunnelAnalytics(params?: {
  range?: string;
  beatId?: string;
  licenseKey?: string;
}): Promise<{
  range: string;
  playRule: string;
  conversionFormula: string;
  funnel: {
    plays: number;
    cartAdds: number;
    ordersCreated: number;
    proofsSubmitted: number;
    confirmedSales: number;
    licensesIssued: number;
    deliveryJobsCount: number;
    readyPackages: number;
    deliveryEmailsSent: number;
    confirmedRevenueCents: number;
    orderToPaidPct: number;
    proofToPaidPct: number;
  };
  byMethod: Record<string, { orders: number; confirmedSales: number; revenueCents: number }>;
}> {
  const qs = new URLSearchParams();
  if (params?.range) qs.set('range', params.range);
  if (params?.beatId) qs.set('beatId', params.beatId);
  if (params?.licenseKey) qs.set('licenseKey', params.licenseKey);
  const res = await fetch(`/api/admin/exchange/funnel${qs.toString() ? `?${qs.toString()}` : ''}`, {
    headers: adminAuthHeaders(),
  });
  return handleJson(res);
}
