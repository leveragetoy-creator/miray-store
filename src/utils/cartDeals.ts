import type {
  BulkDealType,
  CartItem,
  DealConfig,
  LicenseKey,
  LicenseTier,
  OrderItem,
  PackCartItem,
  StoreSettings,
} from '../types/store';

export interface PricedCartItem {
  item: CartItem;
  licenseTier?: LicenseTier;
  unitPrice: number;
  isFreeBogo: boolean;
  finalPrice: number;
}

export interface CartSummary {
  pricedItems: PricedCartItem[];
  subtotal: number;
  packsSubtotal: number;
  packsSavings: number;
  discount: number;
  total: number;
  freeCount: number;
  dealLabel: string | null;
  stackWithPromo: boolean;
  upsellMessage: string | null;
  upsellProgress: { current: number; target: number; unlocked: boolean } | null;
}

export function isDealActiveNow(cfg?: DealConfig | null): boolean {
  return isDealDateActive(cfg);
}

export interface ActivePromoPreview {
  code: string;
  discountType: 'percent' | 'fixed';
  value: number;
  minSubtotal?: number;
  allowedLicenses?: Exclude<LicenseKey, 'exclusive'>[];
}

export interface CartTotals {
  subtotal: number;
  packsSubtotal: number;
  packsSavings: number;
  bundleDiscount: number;
  promoDiscount: number;
  discount: number;
  total: number;
  freeItemIndices: Set<number>;
  dealApplied: boolean;
  dealLabel: string;
  dealProgressText: string;
  dealProgressPct: number;
  dealItemsNeeded: number;
  dealActive: boolean;
  promoBlockedByBundle: boolean;
  appliedPromoCode: string | null;
}

/**
 * Exact integer-cent helpers to prevent floating-point drift (e.g. $29.99 * 3 = 8997 cents = $89.97).
 */
export function toCents(amount: number): number {
  return Math.round((Number(amount) || 0) * 100);
}

export function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

export function isDealDateActive(cfg?: DealConfig | null): boolean {
  if (!cfg || !cfg.active || !cfg.type || cfg.type === 'NONE') return false;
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

export function calculateCartTotals(
  items: CartItem[],
  bulkDeal: BulkDealType,
  dealConfig?: DealConfig | null,
  promo?: ActivePromoPreview | null,
  lang: 'en' | 'ru' = 'en',
  packItems: PackCartItem[] = []
): CartTotals {
  const priced = items.map((item, idx) => ({
    idx,
    licenseKey: item.licenseKey,
    priceCents: toCents(item.beat.prices[item.licenseKey] ?? 29.99),
  }));

  const beatsSubtotalCents = priced.reduce((sum, x) => sum + x.priceCents, 0);
  const packsSubtotalCents = packItems.reduce((sum, p) => sum + toCents(p.price), 0);
  const packsStandardCents = packItems.reduce((sum, p) => sum + toCents(p.standardPrice), 0);
  const packsSavingsCents = Math.max(0, packsStandardCents - packsSubtotalCents);
  const subtotalCents = beatsSubtotalCents + packsSubtotalCents;

  const effectiveCfg: DealConfig | null = dealConfig
    ? dealConfig
    : bulkDeal && bulkDeal !== 'NONE'
    ? {
        type: bulkDeal,
        active: true,
        startDate: null,
        endDate: null,
        minSubtotal: 0,
        allowedLicenses: ['mp3', 'wav', 'stems', 'unlimited'],
        repeatable: true,
        stackWithPromo: false,
      }
    : null;

  const dealActive = isDealDateActive(effectiveCfg);
  const freeItemIndices = new Set<number>();
  let bundleDiscountCents = 0;
  let dealLabel = '';
  let dealProgressText = '';
  let dealProgressPct = 0;
  let dealItemsNeeded = 0;

  if (dealActive && effectiveCfg) {
    const allowed =
      Array.isArray(effectiveCfg.allowedLicenses) && effectiveCfg.allowedLicenses.length > 0
        ? effectiveCfg.allowedLicenses
        : (['mp3', 'wav', 'stems', 'unlimited'] as Exclude<LicenseKey, 'exclusive'>[]);

    const eligible = priced.filter((x) => allowed.includes(x.licenseKey));
    const eligibleSubtotalCents = eligible.reduce((s, e) => s + e.priceCents, 0);
    const minSubCents = Math.max(0, toCents(effectiveCfg.minSubtotal || 0));
    const repeatable = effectiveCfg.repeatable !== false;

    if (effectiveCfg.type === 'PERCENT') {
      const pct = Math.min(95, Math.max(1, Number(effectiveCfg.value) || 0));
      dealLabel =
        effectiveCfg.title ||
        (lang === 'ru' ? `Скидка ${pct}% на заказ` : `${pct}% Off Store Deal`);
      if (minSubCents > 0 && eligibleSubtotalCents < minSubCents) {
        const left = fromCents(minSubCents - eligibleSubtotalCents);
        dealProgressPct = Math.min(95, Math.round((eligibleSubtotalCents / minSubCents) * 100));
        dealProgressText =
          lang === 'ru'
            ? `Добавьте ещё на $${left.toFixed(2)} для скидки ${pct}%`
            : `Add $${left.toFixed(2)} more to unlock ${pct}% off!`;
      } else if (eligibleSubtotalCents > 0) {
        bundleDiscountCents = Math.round((eligibleSubtotalCents * pct) / 100);
        dealProgressPct = 100;
        dealProgressText =
          lang === 'ru'
            ? `Скидка ${pct}% применена!`
            : `${pct}% discount unlocked!`;
      }
    } else if (effectiveCfg.type === 'FIXED') {
      const valCents = Math.max(0, toCents(effectiveCfg.value || 0));
      dealLabel =
        effectiveCfg.title ||
        (lang === 'ru'
          ? `Скидка $${fromCents(valCents).toFixed(2)}`
          : `$${fromCents(valCents).toFixed(2)} Off Deal`);
      if (minSubCents > 0 && eligibleSubtotalCents < minSubCents) {
        const left = fromCents(minSubCents - eligibleSubtotalCents);
        dealProgressPct = Math.min(95, Math.round((eligibleSubtotalCents / minSubCents) * 100));
        dealProgressText =
          lang === 'ru'
            ? `Добавьте ещё на $${left.toFixed(2)} для скидки $${fromCents(valCents).toFixed(2)}`
            : `Add $${left.toFixed(2)} more to unlock $${fromCents(valCents).toFixed(2)} off!`;
      } else if (eligibleSubtotalCents > 0) {
        bundleDiscountCents = Math.min(eligibleSubtotalCents, valCents);
        dealProgressPct = 100;
        dealProgressText =
          lang === 'ru'
            ? `Скидка $${fromCents(bundleDiscountCents).toFixed(2)} применена!`
            : `$${fromCents(bundleDiscountCents).toFixed(2)} discount unlocked!`;
      }
    } else {
      let buyReq = 2;
      let freeGive = 1;
      let defaultLabelEn = 'Buy 2 Get 1 Free';
      let defaultLabelRu = 'Купи 2 — получи 1 бесплатно';

      if (effectiveCfg.type === 'BUY3GET2') {
        buyReq = 3;
        freeGive = 2;
        defaultLabelEn = 'Buy 3 Get 2 Free';
        defaultLabelRu = 'Купи 3 — получи 2 бесплатно';
      } else if (effectiveCfg.type === 'BOGO') {
        buyReq = 1;
        freeGive = 1;
        defaultLabelEn = 'Buy 1 Get 1 Free';
        defaultLabelRu = 'Купи 1 — получи 1 бесплатно';
      } else if (effectiveCfg.type === 'CUSTOM_BUNDLE') {
        buyReq = Math.max(1, Math.round(Number(effectiveCfg.buyCount) || 2));
        freeGive = Math.max(1, Math.round(Number(effectiveCfg.freeCount) || 1));
        defaultLabelEn = `Buy ${buyReq} Get ${freeGive} Free`;
        defaultLabelRu = `Купи ${buyReq} — получи ${freeGive} бесплатно`;
      }

      dealLabel = effectiveCfg.title || (lang === 'ru' ? defaultLabelRu : defaultLabelEn);
      const groupSize = buyReq + freeGive;
      const count = eligible.length;

      if (count >= groupSize && (minSubCents === 0 || eligibleSubtotalCents >= minSubCents)) {
        const cycles = repeatable ? Math.floor(count / groupSize) : 1;
        const totalFree = Math.min(count - 1, cycles * freeGive);
        const sortedAsc = [...eligible].sort((a, b) => a.priceCents - b.priceCents);
        for (let i = 0; i < totalFree; i++) {
          freeItemIndices.add(sortedAsc[i].idx);
          bundleDiscountCents += sortedAsc[i].priceCents;
        }
        dealProgressPct = 100;
        dealItemsNeeded = 0;
        dealProgressText =
          lang === 'ru'
            ? totalFree === 1
              ? 'Скидка применена. Один бит бесплатно!'
              : `Скидка применена. Бесплатных битов: ${totalFree}!`
            : totalFree === 1
            ? 'Discount applied. 1 beat is FREE!'
            : `Discount applied. ${totalFree} beats are FREE!`;
      } else {
        dealItemsNeeded = Math.max(0, groupSize - count);
        dealProgressPct = Math.min(95, Math.round((count / groupSize) * 100));
        if (count === 0) {
          dealProgressText =
            lang === 'ru'
              ? `${defaultLabelRu} — добавь ${groupSize} бита в корзину`
              : `${defaultLabelEn} — Add ${groupSize} beats to your cart`;
        } else if (dealItemsNeeded === 1) {
          dealProgressText =
            lang === 'ru'
              ? 'Добавь ещё 1 бит и получи его бесплатно!'
              : 'Add 1 more beat to get it FREE!';
        } else {
          dealProgressText =
            lang === 'ru'
              ? `Добавь ещё ${dealItemsNeeded} бита, чтобы получить ${freeGive === 1 ? 'один бесплатно' : `${freeGive} бесплатно`}`
              : `Add ${dealItemsNeeded} more beats to unlock ${freeGive} FREE beat${freeGive > 1 ? 's' : ''}!`;
        }
      }
    }
  }

  // Evaluate promo code in cents
  let promoDiscountCents = 0;
  if (promo && promo.code && subtotalCents > 0) {
    const allowedPromo =
      Array.isArray(promo.allowedLicenses) && promo.allowedLicenses.length > 0
        ? promo.allowedLicenses
        : null;
    const promoEligibleBeatsCents = allowedPromo
      ? priced.filter((x) => allowedPromo.includes(x.licenseKey)).reduce((s, x) => s + x.priceCents, 0)
      : beatsSubtotalCents;
    const promoEligiblePacksCents = allowedPromo
      ? packItems
          .filter((p) => allowedPromo.includes(p.licenseKey))
          .reduce((s, p) => s + toCents(p.price), 0)
      : packsSubtotalCents;
    const promoEligibleCents = promoEligibleBeatsCents + promoEligiblePacksCents;
    const minSubCents = toCents(promo.minSubtotal || 0);
    if (subtotalCents >= minSubCents && promoEligibleCents > 0) {
      if (promo.discountType === 'fixed') {
        promoDiscountCents = Math.min(promoEligibleCents, Math.max(0, toCents(promo.value || 0)));
      } else {
        const pct = Math.min(95, Math.max(1, Number(promo.value) || 0));
        promoDiscountCents = Math.round((promoEligibleCents * pct) / 100);
      }
    }
  }

  // Anti-stacking by default unless stackWithPromo === true
  const allowStacking = Boolean(effectiveCfg?.stackWithPromo);
  let appliedBundleCents = bundleDiscountCents;
  let appliedPromoCents = promoDiscountCents;
  let promoBlockedByBundle = false;
  let appliedPromoCode: string | null = promo?.code || null;

  if (!allowStacking && appliedBundleCents > 0 && appliedPromoCents > 0) {
    if (appliedBundleCents >= appliedPromoCents) {
      appliedPromoCents = 0;
      promoBlockedByBundle = true;
      appliedPromoCode = null;
    } else {
      appliedBundleCents = 0;
      freeItemIndices.clear();
    }
  }

  const totalDiscountCents = Math.min(subtotalCents, appliedBundleCents + appliedPromoCents);
  const totalCents = Math.max(0, subtotalCents - totalDiscountCents);

  return {
    subtotal: fromCents(subtotalCents),
    packsSubtotal: fromCents(packsSubtotalCents),
    packsSavings: fromCents(packsSavingsCents),
    bundleDiscount: fromCents(appliedBundleCents),
    promoDiscount: fromCents(appliedPromoCents),
    discount: fromCents(totalDiscountCents),
    total: fromCents(totalCents),
    freeItemIndices,
    dealApplied: appliedBundleCents > 0,
    dealLabel,
    dealProgressText,
    dealProgressPct,
    dealItemsNeeded,
    dealActive,
    promoBlockedByBundle,
    appliedPromoCode,
  };
}

export function calculateCartSummary(
  items: CartItem[],
  licenses: LicenseTier[],
  legacyBulkDeal: BulkDealType,
  dealConfig?: DealConfig | null,
  lang: 'en' | 'ru' = 'en',
  packItems: PackCartItem[] = []
): CartSummary {
  const totals = calculateCartTotals(items, legacyBulkDeal, dealConfig, null, lang, packItems);
  const pricedItems: PricedCartItem[] = items.map((item, idx) => {
    const tier = licenses.find((l) => l.key === item.licenseKey);
    const unitPrice = fromCents(toCents(item.beat.prices[item.licenseKey] ?? tier?.price ?? 29.99));
    const isFreeBogo = totals.freeItemIndices.has(idx);
    return {
      item,
      licenseTier: tier,
      unitPrice,
      isFreeBogo,
      finalPrice: isFreeBogo ? 0 : unitPrice,
    };
  });

  let target = 3;
  if (dealConfig?.type === 'BUY3GET2') target = 5;
  else if (dealConfig?.type === 'BOGO') target = 2;
  else if (dealConfig?.type === 'CUSTOM_BUNDLE') {
    target = Math.max(1, Number(dealConfig.buyCount) || 2) + Math.max(1, Number(dealConfig.freeCount) || 1);
  }

  return {
    pricedItems,
    subtotal: totals.subtotal,
    packsSubtotal: totals.packsSubtotal,
    packsSavings: totals.packsSavings,
    discount: totals.bundleDiscount,
    total: totals.total,
    freeCount: totals.freeItemIndices.size,
    dealLabel: totals.dealApplied ? totals.dealLabel || null : null,
    stackWithPromo: Boolean(dealConfig?.stackWithPromo),
    upsellMessage: totals.dealActive ? totals.dealProgressText || null : null,
    upsellProgress: totals.dealActive
      ? {
          current: Math.min(target, items.length),
          target,
          unlocked: totals.dealApplied,
        }
      : null,
  };
}

export function formatMoney(amount: number): string {
  return `$${(Number(amount) || 0).toFixed(2)}`;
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
    `NEW BEAT ORDER — ${params.storeName}`,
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
