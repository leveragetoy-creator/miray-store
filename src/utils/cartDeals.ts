import type {
  BulkDealType,
  CartItem,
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
  upsellMessage: string | null;
}

export function calculateCartSummary(
  items: CartItem[],
  licenses: LicenseTier[],
  _bulkDeal: BulkDealType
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

  return {
    pricedItems: baseList,
    subtotal,
    discount: 0,
    total: subtotal,
    freeCount: 0,
    upsellMessage: null,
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
    const priceLabel = item.isFreeBogo ? 'FREE (BOGO)' : formatMoney(item.price);
    lines.push(`• ${item.beatTitle} [${item.licenseName}] — ${priceLabel}`);
  }
  lines.push('');
  if (params.discount > 0) {
    lines.push(`Subtotal: ${formatMoney(params.subtotal)}`);
    lines.push(
      params.promoCode
        ? `Promo (${params.promoCode}): -${formatMoney(params.discount)}`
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
  const tgHandle = settings.telegramHandle.replace(/^@/, '').trim();
  const igHandle = settings.instagramHandle.replace(/^@/, '').trim();
  const waDigits = settings.whatsappNumber.replace(/[^0-9]/g, '');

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
