export type LicenseKey = 'mp3' | 'wav' | 'stems' | 'unlimited' | 'exclusive';

export type BulkDealType = 'NONE' | 'BOGO' | 'BUY2GET1' | 'BUY3GET2' | 'CUSTOM_BUNDLE' | 'PERCENT' | 'FIXED';

export type BeatStatus = 'active' | 'sold' | 'draft' | 'archived';

export type OrderStatus =
  | 'new'
  | 'pending'
  | 'negotiating'
  | 'paid'
  | 'delivered'
  | 'failed'
  | 'cancelled'
  | 'refunded';

export type AnalyticsRange = 'today' | '7d' | '30d' | '90d' | 'all';

export type BeatMarkerType = 'intro' | 'drop' | 'hook' | 'verse' | 'switch' | 'outro';

export interface BeatMarker {
  id: string;
  type: BeatMarkerType;
  label: string;
  time: number; // seconds
}

export interface PaymentProviderInfo {
  id: 'stripe' | 'yookassa' | 'paypal' | 'sandbox' | 'manual';
  name: string;
  mode: 'test' | 'live';
  available: boolean;
}

export interface PaymentProvidersSummary {
  providers: PaymentProviderInfo[];
  onlineAvailable: boolean;
  stripeReady: boolean;
  yookassaReady: boolean;
  paypalReady: boolean;
  sandboxReady: boolean;
}

export interface DemoLead {
  id: string;
  artistName?: string;
  email: string;
  beatId: string;
  beatTitle: string;
  marketingOptIn: boolean;
  createdAt: string;
}

export interface User {
  id: string;
  artistName: string;
  email: string;
  socialHandle: string;
  provider?: 'email' | 'telegram' | 'instagram';
  emailVerified?: boolean;
  isOwner?: boolean;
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
  slug: string;
  title: string;
  producer: string;
  description?: string;
  bpm: number;
  musicalKey: string;
  genre: string;
  secondaryGenres?: string[];
  typeBeat?: string;
  mood: string;
  energy?: number | null; // 1..10
  primaryInstrument?: string;
  secondaryInstruments?: string[];
  tags: string[];
  duration: number;
  dropTime?: number | null; // seconds (null/undefined if unknown)
  previewStart?: number | null; // seconds
  markers?: BeatMarker[];
  audioFormat?: string;
  audioBitrate?: number | null;
  audioSampleRate?: number | null;
  audioUrl: string;
  demoAudioUrl?: string;
  hasFreeDemo?: boolean;
  coverUrl: string;
  displayCoverUrl?: string;
  coverThumbUrl?: string;
  coverBakedTypography?: boolean;
  coverCatalogNo?: string;
  coverGrade?: number;
  coverVersion?: string;
  coverSource?: string;
  waveform: number[];
  prices: BeatPrices;
  deliveryLinks?: DeliveryLinks;
  availableLicenses?: LicenseKey[];
  tierAvailability?: Partial<Record<LicenseKey, 'ready' | 'unavailable' | 'temp_unavailable'>>;
  tierFulfillment?: Partial<Record<LicenseKey, 'auto' | 'manual_extra'>>;
  featured: boolean;
  freeDownload: boolean;
  status: BeatStatus;
  plays: number;
  likesCount?: number;
  cartAddsCount?: number;
  freeDownloadsCount?: number;
  createdAt: string;
}

export interface BeatPack {
  id: string;
  slug: string;
  title: string;
  description: string;
  coverUrl: string;
  beatIds: string[];
  allowedLicenses: Exclude<LicenseKey, 'exclusive'>[];
  prices: Partial<Record<Exclude<LicenseKey, 'exclusive'>, number>>;
  published: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface LicenseTier {
  key: LicenseKey;
  name: string;
  nameRu?: string;
  badge: string;
  badgeRu?: string;
  price: number | null;
  popular: boolean;
  format: string;
  formatRu?: string;
  streamsCap: string;
  streamsCapRu?: string;
  distributionCap: string;
  distributionCapRu?: string;
  musicVideos: string;
  musicVideosRu?: string;
  radioRights: string;
  radioRightsRu?: string;
  features: string[];
  featuresRu?: string[];
}

export interface DealConfig {
  type: BulkDealType;
  active: boolean;
  title?: string;
  bannerTextEn?: string;
  bannerTextRu?: string;
  showBanner?: boolean;
  buyCount?: number;
  freeCount?: number;
  value?: number;
  repeatable?: boolean;
  stackWithPromo?: boolean;
  newBuyersOnly?: boolean;
  startDate: string | null;
  endDate: string | null;
  minSubtotal: number;
  allowedLicenses: Exclude<LicenseKey, 'exclusive'>[];
}

export interface PlacementItem {
  id: string;
  artist: string;
  trackTitle: string;
  year: string;
  url?: string;
  coverUrl?: string;
  displayCoverUrl?: string;
  coverThumbUrl?: string;
}

export interface StoreSettings {
  storeName: string;
  producerLegalName?: string;
  tagline: string;
  bio: string;
  aboutProducer?: string;
  location: string;
  instagramHandle: string;
  telegramHandle: string;
  whatsappNumber: string;
  youtubeUrl?: string;
  soundcloudUrl?: string;
  contactEmail: string;
  paypalMeUrl: string;
  paymentInstructions?: string;
  stripeEnabled: boolean;
  bulkDeal: BulkDealType;
  dealConfig?: DealConfig;
  showPublicPlays?: boolean;
  showSpotlight?: boolean;
  heroAnimationEnabled?: boolean;
  paymentSandboxEnabled?: boolean;
  featuredBeatId?: string;
  spotlightBeatIds?: string[];
  placements?: PlacementItem[];
  heroAnnouncement: string;
}

export type ExchangeMethodId = 'stripe' | 'paypal';
export type ExchangeAmountMode = 'manual' | 'fixed' | 'unknown';
export type ExchangePaymentState =
  | 'awaiting_link'
  | 'awaiting_payment'
  | 'under_review'
  | 'needs_info'
  | 'on_hold'
  | 'paid'
  | 'conflict'
  | 'rejected'
  | 'cancelled';
export type ExchangeDeliveryState = 'not_started' | 'preparing' | 'ready' | 'delivered' | 'failed';

export interface PublicExchangeMethod {
  id: ExchangeMethodId;
  label: string;
  labelEn: string;
  walletHintRu: string;
  walletHintEn: string;
  amountMode: ExchangeAmountMode;
  fixedAmountCents: number | null;
  currency: string;
  recipientName: string;
  paypalEmail: string;
  requireReceipt: boolean;
  instructions: string;
  instructionsRu: string;
  host: string;
  urlVersion: number;
}

export interface PublicExchangePaymentsSummary {
  currency: string;
  supportContact: string;
  allowManualLinkRequest?: boolean;
  offerEnabledLicenses?: LicenseKey[];
  methods: PublicExchangeMethod[];
}

export interface ExchangeFeeEstimateConfig {
  percent: number | null;
  fixedCents: number | null;
  scope: 'per_payment' | 'per_payout';
  effectiveFrom: string | null;
  note: string;
}

export interface ExchangeMethodAdminConfig {
  id: ExchangeMethodId;
  enabled: boolean;
  label: string;
  url: string;
  urlVersion: number;
  paypalEmail: string;
  amountMode: ExchangeAmountMode;
  fixedAmountCents: number | null;
  currency: string;
  recipientName: string;
  requireReceipt: boolean;
  instructions: string;
  instructionsRu: string;
  feeEstimate: ExchangeFeeEstimateConfig;
  updatedAt: string | null;
}

export interface ExchangeSettingsAdmin {
  currency: string;
  exchangerBotUrl: string;
  supportContact: string;
  allowManualLinkRequest?: boolean;
  exclusiveReserveMinutes: number;
  receiptRetentionDays: number;
  methods: {
    stripe: ExchangeMethodAdminConfig;
    paypal: ExchangeMethodAdminConfig;
  };
  auditLog: Array<{
    id: string;
    at: string;
    actor: string;
    action: string;
    method: string;
    summary: string;
    previousVersion: number;
    newVersion: number;
  }>;
}

export interface BuyerExchangeOrder {
  id: string;
  orderCode: string;
  version: number;
  type: string;
  artistName: string;
  email: string;
  currency: string;
  subtotal: number;
  discount: number;
  total: number;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  promoCode: string | null;
  dealLabel: string | null;
  paymentMethod: string;
  paymentState: ExchangePaymentState;
  deliveryState: ExchangeDeliveryState;
  paymentLink: {
    method: string;
    url: string;
    version: number;
    amountMode: ExchangeAmountMode;
    recipientName: string;
    paypalEmail: string;
    requireReceipt: boolean;
    instructions: string;
    instructionsRu: string;
    revoked: boolean;
  } | null;
  payerSubmission: {
    payerEmail: string;
    paidAt: string;
    timezone: string;
    claimedTxId: string;
    payerName: string;
    comment: string;
    receiptsCount: number;
    submittedAt: string | null;
  } | null;
  infoRequestMessage: string | null;
  rejectReason: string | null;
  exclusiveReserve: { status: string; expiresAt: string | null } | null;
  supportContact: string;
  items: Array<{
    lineId: string;
    beatId: string;
    beatTitle: string;
    licenseKey: LicenseKey;
    licenseName: string;
    price: number;
    priceCents: number;
    isFreeBogo: boolean;
    expectedFiles: string[];
    deliveryPlan?: {
      autoFiles: string[];
      manualFiles: string[];
      fulfillmentMode: 'auto' | 'manual_extra';
    };
    manualFulfillment?: {
      required: boolean;
      status: 'not_required' | 'pending' | 'partial' | 'sent';
      formats: Record<
        string,
        {
          required: boolean;
          status: 'pending' | 'sent';
          sentAt?: string | null;
          sentBy?: string | null;
          channel?: string | null;
          note?: string | null;
        }
      >;
    };
    downloads: Record<string, string> | null;
  }>;
  manualFulfillmentState?: 'not_required' | 'pending' | 'partial' | 'sent';
  filesReady: boolean;
  waitingPayout?: boolean;
  deliveryNeedsAttention?: boolean;
  paymentLinkBlocked?: boolean;
  canSubmitReceipt?: boolean;
  paymentLinkAvailabilityError?: {
    temporaryError: boolean;
    summaryRu: string;
    summaryEn: string;
    unavailableItems: Array<{
      beatId: string;
      beatTitle: string;
      licenseKey: string;
      licenseName: string;
      missingFiles: string[];
      temporaryError: boolean;
    }>;
  } | null;
  emailStatus: string | null;
  createdAt: string;
  updatedAt: string;
  paidAt: string | null;
  deliveredAt: string | null;
}

export interface FinanceOverview {
  currency: string;
  totalOrdersGrossCents: number;
  confirmedGrossCents: number;
  estimatedNetCents: number | null;
  actualReceivedNetCents: number;
  actualWithheldCents: number;
  pendingPayoutGrossCents: number;
  ordersWithRecordedPayoutCount?: number;
  ordersWithUnknownPayoutCount?: number;
  payoutBatchesCount: number;
  note: string;
}

export interface PayoutBatch {
  id: string;
  source: string;
  payoutRef: string;
  grossOrdersCents: number;
  netReceivedCents: number;
  withheldCents: number;
  currency: string;
  paidOutAt: string;
  orderIds: string[];
  note: string;
  createdAt: string;
}

export interface TierCatalogStat {
  eligibleCount: number;
  manualExtraCount?: number;
  unavailableCount: number;
  temporaryErrorCount: number;
  status: 'ready' | 'empty' | 'error';
}

export interface TierCatalogSummary {
  totalPublished: number;
  checkedAt: string;
  hasTemporaryError: boolean;
  tiers: Record<LicenseKey, TierCatalogStat>;
}

export interface StoreData {
  settings: StoreSettings;
  contactsUnlocked?: boolean;
  authProviders?: AuthProvidersInfo;
  paymentProviders?: PaymentProvidersSummary;
  exchangePayments?: PublicExchangePaymentsSummary;
  licenses: LicenseTier[];
  beats: Beat[];
  tierCatalogSummary?: TierCatalogSummary;
  packs?: BeatPack[];
}

export interface PaginatedBeatsResponse {
  items: Beat[];
  similarItems: Beat[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
}

export interface CartItem {
  beat: Beat;
  licenseKey: Exclude<LicenseKey, 'exclusive'>;
  addedAt: number;
}

export interface PackCartItem {
  pack: BeatPack;
  licenseKey: Exclude<LicenseKey, 'exclusive'>;
  price: number;
  standardPrice: number;
  addedAt: number;
}

export interface OrderItem {
  beatId: string;
  beatTitle: string;
  packId?: string;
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
  genre?: string;
  bpm?: string;
  mood?: string;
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
  startDate?: string | null;
  expiresAt: string | null;
  allowedLicenses?: Exclude<LicenseKey, 'exclusive'>[];
  active: boolean;
  createdAt: string;
}

export interface Order {
  id: string;
  orderCode: string;
  type: 'cart' | 'exclusive_offer' | 'custom_beat';
  userId?: string | null;
  artistName: string;
  email: string;
  socialHandle: string;
  contactChannel?: string;
  preferredChannel: 'telegram' | 'instagram' | 'email' | 'whatsapp';
  notes: string;
  items: OrderItem[];
  packIds?: string[];
  offerAmount?: number;
  customBrief?: CustomBeatBrief;
  promoCode?: string;
  promoDiscount?: number;
  bundleDiscount?: number;
  subtotal: number;
  discount: number;
  total: number;
  status: OrderStatus;
  paymentProvider?: 'stripe' | 'yookassa' | 'paypal' | 'sandbox' | 'manual';
  paymentSessionId?: string;
  paymentStatus?: string;
  paidAt?: string | null;
  downloadToken?: string;
  createdAt: string;
}

export interface MetadataHistoryEntry {
  id: string;
  createdAt: string;
  beatCount: number;
  summary: string;
  changes: Record<string, unknown>;
}

export interface AnalyticsDay {
  date: string;
  plays: number;
  uniqueListeners: number;
  visitors: number;
  cartAdds: number;
  checkoutStarts: number;
  orders: number;
  revenue: number;
  demoDownloads: number;
}

export interface TopBeatMetric {
  id: string;
  title: string;
  coverUrl?: string;
  displayCoverUrl?: string;
  coverThumbUrl?: string;
  bpm?: number;
  musicalKey?: string;
  genre?: string;
  plays: number;
  likesCount: number;
  cartAddsCount: number;
  freeDownloadsCount?: number;
  ordersCount: number;
  revenue: number;
  status?: BeatStatus;
}

export interface AdminAnalytics {
  range?: AnalyticsRange;
  totalPlays: number;
  totalLikes: number;
  totalCartAdds: number;
  uniqueListenersTotal: number;
  visitorsTotal: number;
  checkoutStartsTotal: number;
  freeDownloadsTotal: number;
  promoUsageTotal: number;
  revenueByLicense: Record<string, number>;
  avgListenSeconds?: number;
  completionRate?: number;
  popularSearches?: Array<{ term: string; count: number }>;
  zeroResultSearches?: Array<{ term: string; count: number }>;
  popularGenres?: Array<{ genre: string; count: number; plays: number }>;
  popularBpms?: Array<{ bpm: number; count: number; plays: number }>;
  totalOrders: number;
  paidOrdersCount: number;
  customInquiriesCount: number;
  dailySeries: AnalyticsDay[];
  topBeats: TopBeatMetric[];
}

export interface AdminOverviewData {
  settings: StoreSettings;
  authConfig?: AdminAuthConfig;
  paymentProviders?: PaymentProvidersSummary;
  licenses: LicenseTier[];
  promoCodes: PromoCode[];
  demoLeads: DemoLead[];
  demoLeadsCount: number;
  packs: BeatPack[];
  metadataHistory: MetadataHistoryEntry[];
  range?: AnalyticsRange;
  beats: Beat[];
  orders: Order[];
  users: User[];
  stats: {
    totalBeats: number;
    activeBeats: number;
    totalPlays: number;
    totalLikes: number;
    totalCartAdds: number;
    uniqueListenersTotal: number;
    visitorsTotal: number;
    checkoutStartsTotal: number;
    freeDownloadsTotal: number;
    promoUsageTotal: number;
    newOrdersCount: number;
    exclusiveOffersCount: number;
    customInquiriesCount: number;
    paidOrdersCount: number;
    totalRevenue: number;
    totalUsers: number;
    avgListenSeconds?: number;
    completionRate?: number;
  };
  analytics: AdminAnalytics;
}
