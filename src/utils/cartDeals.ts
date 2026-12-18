import type {
  BulkDealType,
  CartItem,
  DealConfig,
  LicenseTier,
  OrderItem,
  StoreSettings,
} from '../types/store';

export interface PricedCartItem {
  item: CartItem;
  licenseTier: LicenseTier | undefined;
  unitPrice: number;
  isFreeBogo: boolean;
  finalPrice: number;
}

export interface CartSummary {
  pricedItems: PricedCartItem[];
  subtotal: number;
  discount: number;
  total: number;
  freeCount: number;
  dealLabel: string | null;
  stackWithPromo: boolean;
  upsellMessage: string | null;
  upsellProgress: { current: number; target: number; unlocked: boolean } | null;
}

export function isDealActiveNow(cfg?: DealConfig): boolean {
  if (!cfg || !cfg.active || cfg.type === 'NONE') return false;
  const now = Date.now();
  if (cfg.startDate && /^\d{4}-\d{2}-\d{2}$/.test(cfg.startDate)) {
    const startMs = new Date(`${cfg.startDate}T00:00:00.000Z`).getTime();
    if (Number.isFinite(startMs) && now < startMs) return false;
  }
  if (cfg.endDate && /^\d{4}-\d{2}-\d{2}$/.test(cfg.endDate)) {
    const endMs = new Date(`${cfg.endDate}T23:59:59.999Z`).getTime();
    if (Number.isFinite(endMs) && now > endMs) return false;
  }
  return true;
}

export function calculateCartSummary(
  items: CartItem[],
  licenses: LicenseTier[],
  _legacyBulkDeal: BulkDealType,
  dealConfig?: DealConfig,
  lang: 'en' | 'ru' = 'en'
): CartSummary {
  const baseList: PricedCartItem[] = items.map((item) => {
    const tier = licenses.find((l) => l.key === item.licenseKey);
    const priceFromBeat = item.beat.prices[item.licenseKey];
    const unitPrice = Number(priceFromBeat ?? tier?.price ?? 29.99);
    return {
      item,
      licenseTier: tier,
      unitPrice,
      isFreeBogo: false,
      finalPrice: unitPrice,
    };
  });

  const subtotal = Number(baseList.reduce((acc, entry) => acc + entry.unitPrice, 0).toFixed(2));

  if (!isDealActiveNow(dealConfig) || !dealConfig) {
    return {
      pricedItems: baseList,
      subtotal,
      discount: 0,
      total: subtotal,
      freeCount: 0,
      dealLabel: null,
      stackWithPromo: false,
      upsellMessage: null,
      upsellProgress: null,
    };
  }

  const isRu = lang === 'ru';
  const stackWithPromo = Boolean(dealConfig.stackWithPromo);
  const repeatable = dealConfig.repeatable !== false;

  const allowed =
    Array.isArray(dealConfig.allowedLicenses) && dealConfig.allowedLicenses.length > 0
      ? dealConfig.allowedLicenses
      : ['mp3', 'wav', 'stems', 'unlimited'];

  const eligibleEntries = baseList
    .map((entry, idx) => ({ entry, idx }))
    .filter(({ entry }) => allowed.includes(entry.item.licenseKey));

  const eligibleCount = eligibleEntries.length;
  const eligibleSubtotal = Number(
    eligibleEntries.reduce((sum, e) => sum + e.entry.unitPrice, 0).toFixed(2)
  );
  const meetsMin = !dealConfig.minSubtotal || eligibleSubtotal >= dealConfig.minSubtotal;

  // Storewide percent / fixed deals
  if (dealConfig.type === 'PERCENT') {
    const pct = Math.min(95, Math.max(1, Number(dealConfig.value) || 0));
    const discount = meetsMin ? Number(((eligibleSubtotal * pct) / 100).toFixed(2)) : 0;
    return {
      pricedItems: baseList,
      subtotal,
      discount,
      total: Math.max(0, Number((subtotal - discount).toFixed(2))),
      freeCount: 0,
      dealLabel: discount > 0 ? dealConfig.title || `${pct}% OFF` : null,
      stackWithPromo,
      upsellMessage:
        !meetsMin && dealConfig.minSubtotal
          ? isRu
            ? `Добавь биты до $${dealConfig.minSubtotal.toFixed(2)} для скидки ${pct}%`
            : `Add beats to reach $${dealConfig.minSubtotal.toFixed(2)} for ${pct}% OFF`
          : null,
      upsellProgress: null,
    };
  }

  if (dealConfig.type === 'FIXED') {
    const val = Math.max(0, Number(dealConfig.value) || 0);
    const discount = meetsMin ? Number(Math.min(eligibleSubtotal, val).toFixed(2)) : 0;
    return {
      pricedItems: baseList,
      subtotal,
      discount,
      total: Math.max(0, Number((subtotal - discount).toFixed(2))),
      freeCount: 0,
      dealLabel: discount > 0 ? dealConfig.title || `$${val.toFixed(2)} OFF` : null,
      stackWithPromo,
      upsellMessage:
        !meetsMin && dealConfig.minSubtotal
          ? isRu
            ? `Добавь биты до $${dealConfig.minSubtotal.toFixed(2)} для скидки $${val.toFixed(2)}`
            : `Reach $${dealConfig.minSubtotal.toFixed(2)} to unlock $${val.toFixed(2)} OFF`
          : null,
      upsellProgress: null,
    };
  }

  // Bundle deals (BUY2GET1, BUY3GET2, BOGO, CUSTOM_BUNDLE)
  let buyReq = 2;
  let freeGive = 1;
  let defaultLabel = 'Buy 2 Get 1 Free';

  if (dealConfig.type === 'BUY2GET1') {
    buyReq = 2;
    freeGive = 1;
    defaultLabel = isRu ? 'Купи 2 — получи 1 бесплатно' : 'Buy 2 Get 1 Free';
  } else if (dealConfig.type === 'BUY3GET2') {
    buyReq = 3;
    freeGive = 2;
    defaultLabel = isRu ? 'Купи 3 — получи 2 бесплатно' : 'Buy 3 Get 2 Free';
  } else if (dealConfig.type === 'BOGO') {
    buyReq = 1;
    freeGive = 1;
    defaultLabel = isRu ? 'Купи 1 — получи 1 бесплатно' : 'Buy 1 Get 1 Free';
  } else if (dealConfig.type === 'CUSTOM_BUNDLE') {
    buyReq = Math.max(1, Math.round(Number(dealConfig.buyCount) || 2));
    freeGive = Math.max(1, Math.round(Number(dealConfig.freeCount) || 1));
    defaultLabel = isRu
      ? `Купи ${buyReq} — получи ${freeGive} бесплатно`
      : `Buy ${buyReq} Get ${freeGive} Free`;
  }

  const groupSize = buyReq + freeGive;
  let freeCount = 0;
  let dealLabel: string | null = null;
  let upsellMessage: string | null = null;
  let upsellProgress: { current: number; target: number; unlocked: boolean } | null = null;

  if (eligibleCount === 0) {
    upsellMessage = isRu
      ? `Купи ${buyReq} бита — получи ${freeGive} бесплатно`
      : `Buy ${buyReq} Beats, Get ${freeGive} Free`;
    upsellProgress = { current: 0, target: groupSize, unlocked: false };
  } else if (eligibleCount < groupSize) {
    const needed = groupSize - eligibleCount;
    if (needed === 1) {
      upsellMessage = isRu
        ? 'Добавь ещё 1 бит бесплатно!'
        : 'Add 1 more beat to unlock a FREE beat!';
    } else {
      upsellMessage = isRu
        ? `Добавь ещё ${needed} ${needed === 2 || needed === 3 || needed === 4 ? 'бита' : 'битов'}, чтобы получить ${freeGive} бесплатно!`
        : `Add ${needed} more beats to unlock ${freeGive} FREE!`;
    }
    upsellProgress = { current: eligibleCount, target: groupSize, unlocked: false };
  } else if (meetsMin) {
    const cycles = repeatable ? Math.floor(eligibleCount / groupSize) : 1;
    freeCount = Math.min(eligibleCount - 1, cycles * freeGive);
    dealLabel = dealConfig.title || defaultLabel;

    const mod = repeatable ? eligibleCount % groupSize : 0;
    if (repeatable && mod > 0) {
      const needed = groupSize - mod;
      upsellMessage = isRu
        ? `Скидка применена (${freeCount} FREE)! Добавь ещё ${needed} для следующего подарка.`
        : `Deal applied (${freeCount} FREE)! Add ${needed} more for another FREE beat!`;
      upsellProgress = { current: mod, target: groupSize, unlocked: true };
    } else {
      upsellMessage = isRu
        ? `Скидка применена. Бесплатных битов: ${freeCount}!`
        : `Deal applied! ${freeCount} ${freeCount === 1 ? 'beat' : 'beats'} FREE!`;
      upsellProgress = { current: groupSize, target: groupSize, unlocked: true };
    }
  } else if (dealConfig.minSubtotal) {
    upsellMessage = isRu
      ? `Добавь биты до $${dealConfig.minSubtotal.toFixed(2)} для активации акции`
      : `Reach $${dealConfig.minSubtotal.toFixed(2)} minimum to unlock ${defaultLabel}`;
    upsellProgress = { current: eligibleCount, target: groupSize, unlocked: false };
  }

  let discount = 0;
  if (freeCount > 0) {
    const sortedAsc = [...eligibleEntries].sort((a, b) => a.entry.unitPrice - b.entry.unitPrice);
    const freeSlice = sortedAsc.slice(0, freeCount);
    for (const { idx } of freeSlice) {
      baseList[idx] = {
        ...baseList[idx],
        isFreeBogo: true,
        finalPrice: 0,
      };
      discount += baseList[idx].unitPrice;
    }
    discount = Number(discount.toFixed(2));
  }

  const total = Math.max(0, Number((subtotal - discount).toFixed(2)));

  return {
    pricedItems: baseList,
    subtotal,
    discount,
    total,
    freeCount,
    dealLabel,
    stackWithPromo,
    upsellMessage,
    upsellProgress,
  };
}

export function formatMoney(amount: number): string {
  return `$${Number(amount || 0).toFixed(2)}`;
}

export function buildOrderSummaryText(params: {
  storeName: string;
  orderCode: string;
  artistName: string;
  email: string;
  socialHandle: string;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  total: number;
  promoCode?: string;
  notes?: string;
}): string {
  const lines = [
    `🔥 NEW BEAT ORDER — ${params.storeName}`,
    `Order ID: #${params.orderCode}`,
    `Artist: ${params.artistName}`,
    `Email: ${params.email}`,
    params.socialHandle ? `Social / IG / TG: ${params.socialHandle}` : '',
    '',
    'Tracks:',
    ...params.items.map(
      (i) =>
        `• ${i.beatTitle} [${i.licenseName}] — ${
          i.isFreeBogo ? 'FREE (Bundle Deal)' : formatMoney(i.price)
        }`
    ),
    '',
    params.discount > 0
      ? `Subtotal: ${formatMoney(params.subtotal)} | Discount${
          params.promoCode ? ` (${params.promoCode})` : ''
        }: -${formatMoney(params.discount)}`
      : '',
    `Total: ${formatMoney(params.total)}`,
    params.notes ? `Note: ${params.notes}` : '',
  ].filter(Boolean);

  return lines.join('\n');
}

export function buildChannelLinks(settings: StoreSettings, summaryText: string) {
  const encoded = encodeURIComponent(summaryText);
  const tgHandle = (settings.telegramHandle || '').replace(/^@/, '').trim();
  const igHandle = (settings.instagramHandle || '').replace(/^@/, '').trim();
  const email = (settings.contactEmail || '').trim();

  return {
    telegramUrl: tgHandle ? `https://t.me/${tgHandle}?text=${encoded}` : '',
    instagramUrl: igHandle ? `https://instagram.com/${igHandle}` : '',
    emailUrl: email
      ? `mailto:${email}?subject=${encodeURIComponent(`Beat Order — ${settings.storeName}`)}&body=${encoded}`
      : '',
  };
}
