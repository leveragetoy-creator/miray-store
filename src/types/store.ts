export type LicenseKey = 'mp3' | 'wav' | 'stems' | 'unlimited' | 'exclusive';

export type BulkDealType = 'BOGO' | 'BUY2GET1' | 'NONE';

export type BeatStatus = 'active' | 'sold' | 'draft';

export type OrderStatus = 'new' | 'negotiating' | 'paid' | 'delivered';

export interface User {
  id: string;
  artistName: string;
  email: string;
  socialHandle: string;
  provider?: 'email' | 'telegram' | 'instagram';
  emailVerified?: boolean;
  favoriteBeatIds?: string[];
  createdAt: string;
}

export interface AuthProvidersInfo {
  smtpConfigured: boolean;
  telegramOAuthReady: boolean;
  telegramBotUsername: string;
  telegramBotId?: string;
  instagramOAuthReady: boolean;
}

export interface AdminAuthConfig {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpFrom: string;
  smtpPassSet: boolean;
  emailWebhookUrl?: string;
  brevoApiKeySet?: boolean;
  telegramBotUsername: string;
  telegramBotTokenSet: boolean;
  telegramAdminChatId?: string;
  instagramClientId: string;
  instagramClientSecretSet: boolean;
  instagramRedirectUri: string;
}

export interface BeatPrices {
  mp3: number;
  wav: number;
  stems: number;
  unlimited: number;
  exclusive: number | null;
}

export interface DeliveryLinks {
  mp3Url?: string;
  wavUrl?: string;
  stemsUrl?: string;
}

export interface Beat {
  id: string;
  title: string;
  producer: string;
  bpm: number;
  musicalKey: string;
  genre: string;
  mood: string;
  tags: string[];
  duration: number;
  audioUrl: string;
  coverUrl: string;
  waveform: number[];
  prices: BeatPrices;
  deliveryLinks?: DeliveryLinks;
  featured: boolean;
  freeDownload: boolean;
  status: BeatStatus;
  plays: number;
  likesCount?: number;
  cartAddsCount?: number;
  createdAt: string;
}

export interface LicenseTier {
  key: LicenseKey;
  name: string;
  badge: string;
  price: number | null;
  popular: boolean;
  format: string;
  streamsCap: string;
  distributionCap: string;
  musicVideos: string;
  radioRights: string;
  features: string[];
}

export interface StoreSettings {
  storeName: string;
  producerLegalName?: string;
  tagline: string;
  bio: string;
  location: string;
  instagramHandle: string;
  telegramHandle: string;
  whatsappNumber: string;
  contactEmail: string;
  paypalMeUrl: string;
  paymentInstructions?: string;
  stripeEnabled: boolean;
  bulkDeal: BulkDealType;
  heroAnnouncement: string;
}

export interface StoreData {
  settings: StoreSettings;
  contactsUnlocked?: boolean;
  authProviders?: AuthProvidersInfo;
  licenses: LicenseTier[];
  beats: Beat[];
}

export interface CartItem {
  beat: Beat;
  licenseKey: Exclude<LicenseKey, 'exclusive'>;
  addedAt: number;
}

export interface OrderItem {
  beatId: string;
  beatTitle: string;
  licenseKey: LicenseKey;
  licenseName: string;
  price: number;
  isFreeBogo: boolean;
  itemIndex?: number;
  downloads?: DeliveryLinks;
}

export interface ContractData {
  isSample: boolean;
  isExclusive: boolean;
  agreementTitle: string;
  agreementSubtitle?: string;
  rightsSummary?: string;
  preamble?: string;
  agreementCode: string;
  effectiveDate: string;
  licensorName: string;
  producerBrand: string;
  licensorEmail: string;
  licenseeName: string;
  licenseeEmail: string;
  beatTitle: string;
  beatMeta: string;
  licenseName: string;
  feeDisplay: string;
  hasSignatureImage?: boolean;
  clauses: Array<{ title: string; body: string }>;
}

export interface CustomBeatBrief {
  style: string;
  bpmMood: string;
  references: string;
  budget: string;
  deadline: string;
}

export interface PromoCode {
  id: string;
  code: string;
  discountType: 'percent' | 'fixed';
  value: number;
  minSubtotal: number;
  maxUses: number | null;
  usedCount: number;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
}

export interface Order {
  id: string;
  userId?: string;
  orderCode: string;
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
  status: OrderStatus;
  createdAt: string;
}

export interface BeatAnalyticsRow {
  id: string;
  title: string;
  coverUrl: string;
  bpm: number;
  musicalKey: string;
  genre: string;
  plays: number;
  likesCount: number;
  cartAddsCount: number;
  ordersCount: number;
  revenue: number;
}

export interface AdminAnalytics {
  totalPlays: number;
  totalLikes: number;
  totalCartAdds: number;
  totalOrders: number;
  paidOrdersCount: number;
  customInquiriesCount: number;
  topBeats: BeatAnalyticsRow[];
}

export interface AdminStats {
  totalBeats: number;
  activeBeats: number;
  totalPlays: number;
  totalLikes?: number;
  totalCartAdds?: number;
  newOrdersCount: number;
  exclusiveOffersCount: number;
  customInquiriesCount?: number;
  paidOrdersCount?: number;
  totalRevenue: number;
  totalUsers?: number;
}

export interface AdminOverviewData extends StoreData {
  orders: Order[];
  users?: User[];
  promoCodes?: PromoCode[];
  authConfig?: AdminAuthConfig;
  stats: AdminStats;
  analytics?: AdminAnalytics;
}
