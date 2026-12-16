import type {
  AdminAuthConfig,
  AdminOverviewData,
  Beat,
  ContractData,
  CustomBeatBrief,
  LicenseKey,
  LicenseTier,
  Order,
  OrderItem,
  OrderStatus,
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
  const token = getAdminToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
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

export async function fetchMyOrders(): Promise<{ orders: Order[] }> {
  const res = await fetch('/api/auth/orders', {
    headers: userAuthHeaders(),
  });
  return handleJson<{ orders: Order[] }>(res);
}

// ==================== STOREFRONT ====================

export async function fetchStoreData(): Promise<StoreData> {
  const res = await fetch('/api/store', {
    headers: userAuthHeaders(),
  });
  return handleJson<StoreData>(res);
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
  subtotal: number
): Promise<ValidatePromoResponse> {
  const res = await fetch('/api/promos/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, subtotal }),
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
  subtotal: number;
  discount: number;
  total: number;
  promoCode?: string;
  customBrief?: CustomBeatBrief;
}

export async function submitOrder(payload: SubmitOrderPayload): Promise<{ order: Order }> {
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: userAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleJson<{ order: Order }>(res);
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

export async function fetchAdminOverview(): Promise<AdminOverviewData> {
  const res = await fetch('/api/admin/overview', {
    headers: adminAuthHeaders(),
  });
  return handleJson<AdminOverviewData>(res);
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
  expiresAt?: string | null;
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
  asAdmin = false
): string {
  const token = asAdmin ? getAdminToken() : getUserToken();
  const qs = token ? `?token=${encodeURIComponent(token)}` : '';
  return `/api/orders/${encodeURIComponent(orderId)}/contract/${itemIndex}.pdf${qs}`;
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
