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
  upsellMessage: string | null;
  upsellProgress: { current: number; target: number } | null;
}

function isDealDateActive(cfg?: DealConfig): boolean {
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
  dealConfig?: DealConfig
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

  if (!isDealDateActive(dealConfig) || !dealConfig) {
    return {
      pricedItems: baseList,
      subtotal,
      discount: 0,
      total: subtotal,
      freeCount: 0,
      dealLabel: null,
      upsellMessage: null,
      upsellProgress: null,
    };
  }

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

  let freeCount = 0;
  let dealLabel: string | null = null;
  let upsellMessage: string | null = null;
  let upsellProgress: { current: number; target: number } | null = null;

  if (dealConfig.type === 'BUY2GET1') {
    const mod = eligibleCount % 3;
    if (eligibleCount > 0 && eligibleCount < 3) {
      const needed = 3 - eligibleCount;
      upsellMessage =
        needed === 1
          ? 'Add 1 more beat to unlock a FREE beat!'
          : `Add ${needed} more beats to unlock Buy 2 Get 1 FREE!`;
      upsellProgress = { current: eligibleCount, target: 3 };
    } else if (eligibleCount >= 3 && meetsMin) {
      freeCount = Math.floor(eligibleCount / 3);
      dealLabel = 'Buy 2 Get 1 Free';
      if (mod > 0) {
        const needed = 3 - mod;
        upsellMessage = `Add ${needed} more ${needed === 1 ? 'beat' : 'beats'} for another FREE beat!`;
        upsellProgress = { current: mod, target: 3 };
      }
    }
  } else if (dealConfig.type === 'BUY3GET2') {
    const mod = eligibleCount % 5;
    if (eligibleCount > 0 && eligibleCount < 5) {
      const needed = 5 - eligibleCount;
      upsellMessage = `Add ${needed} more ${needed === 1 ? 'beat' : 'beats'} to unlock Buy 3 Get 2 FREE!`;
      upsellProgress = { current: eligibleCount, target: 5 };
    } else if (eligibleCount >= 5 && meetsMin) {
      freeCount = Math.floor(eligibleCount / 5) * 2;
      dealLabel = 'Buy 3 Get 2 Free';
      if (mod > 0) {
        const needed = 5 - mod;
        upsellMessage = `Add ${needed} more ${needed === 1 ? 'beat' : 'beats'} for 2 more FREE beats!`;
        upsellProgress = { current: mod, target: 5 };
      }
    }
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
    upsellMessage,
    upsellProgress,
  };
}

export function formatMoney(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

export function buildOrderSummaryText(params: {
  orderCode: string;
  artistName: string;
  email: string;
  socialHandle?: string;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  total: number;
  promoCode?: string;
  dealLabel?: string;
  storeName: string;
  notes?: string;
}): string {
  const lines = [
    `🔥 NEW BEAT ORDER — ${params.storeName}`,
    `Order ID: #${params.orderCode}`,
    `Artist: ${params.artistName}`,
    `Email: ${params.email}`,
  ];
  if (params.socialHandle) {
    lines.push(`Social / IG / TG: ${params.socialHandle}`);
  }
  lines.push('', 'Tracks:');
  for (const item of params.items) {
    const priceLabel = item.isFreeBogo ? 'FREE (DEAL)' : formatMoney(item.price);
    lines.push(`• ${item.beatTitle} [${item.licenseName}] — ${priceLabel}`);
  }
  lines.push('');
  if (params.discount > 0) {
    lines.push(`Subtotal: ${formatMoney(params.subtotal)}`);
    lines.push(
      params.promoCode
        ? `Promo (${params.promoCode}): -${formatMoney(params.discount)}`
        : params.dealLabel
        ? `Deal (${params.dealLabel}): -${formatMoney(params.discount)}`
        : `Discount: -${formatMoney(params.discount)}`
    );
  }
  lines.push(`Total: ${formatMoney(params.total)}`);
  if (params.notes) {
    lines.push(`Notes: ${params.notes}`);
  }
  return lines.join('\n');
}

export function buildChannelLinks(settings: StoreSettings, messageText: string) {
  const encoded = encodeURIComponent(messageText);
  const tgHandle = (settings.telegramHandle || '').replace(/^@/, '').trim();
  const igHandle = (settings.instagramHandle || '').replace(/^@/, '').trim();
  const waDigits = (settings.whatsappNumber || '').replace(/[^0-9]/g, '');

  return {
    telegramUrl: tgHandle ? `https://t.me/${tgHandle}?text=${encoded}` : null,
    instagramUrl: igHandle ? `https://ig.me/m/${igHandle}` : null,
    instagramProfileUrl: igHandle ? `https://instagram.com/${igHandle}` : null,
    whatsappUrl: waDigits ? `https://wa.me/${waDigits}?text=${encoded}` : null,
    emailUrl: settings.contactEmail
      ? `mailto:${settings.contactEmail}?subject=${encodeURIComponent(
          `Beat Order — ${settings.storeName}`
        )}&body=${encoded}`
      : null,
  };
}
