import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { recordBeatCartAdd } from '../api/client';
import type { Beat, BeatPack, CartItem, LicenseKey, PackCartItem } from '../types/store';
import {
  resolveBeatOffer,
  type BeatOfferResolution,
  type LeaseLicenseKey,
} from '../utils/beatPricing';

export type { LeaseLicenseKey, BeatOfferResolution };

interface CartContextValue {
  items: CartItem[];
  packItems: PackCartItem[];
  totalCartCount: number;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  addItem: (beat: Beat, licenseKey: LeaseLicenseKey) => void;
  removeItem: (beatId: string) => void;
  updateLicense: (beatId: string, licenseKey: LeaseLicenseKey) => void;
  addPack: (
    pack: BeatPack,
    licenseKey: LeaseLicenseKey,
    price: number,
    standardPrice: number
  ) => { duplicateBeatIds: string[] };
  removePack: (packId: string) => void;
  updatePackLicense: (
    packId: string,
    licenseKey: LeaseLicenseKey,
    price: number,
    standardPrice: number
  ) => void;
  isPackInCart: (packId: string) => PackCartItem | undefined;
  getPackDuplicateBeatIds: (pack: BeatPack) => string[];
  clearCart: () => void;
  isInCart: (beatId: string) => CartItem | undefined;
  globalLicense: LicenseKey | null;
  setGlobalLicense: (licenseKey: LicenseKey | null) => void;
  clearGlobalLicense: () => void;
  selectedLicenses: Record<string, LeaseLicenseKey>;
  getSelectedLicense: (beatId: string) => LeaseLicenseKey;
  setSelectedLicense: (beatId: string, licenseKey: LeaseLicenseKey) => void;
  getDisplayPrice: (beat: Beat) => BeatOfferResolution;
  syncCatalogCovers: (catalogBeats: Beat[]) => void;
}

const CART_STORAGE_KEY = 'miray_beat_cart_v1';
const PACK_CART_STORAGE_KEY = 'miray_pack_cart_v1';
const LICENSE_PREFS_KEY = 'miray_beat_overrides_v2';
const GLOBAL_LICENSE_KEY = 'miray_global_license_v1';
const VALID_LICENSES: LicenseKey[] = ['mp3', 'wav', 'stems', 'unlimited', 'exclusive'];

const CartContext = createContext<CartContextValue | null>(null);

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [packItems, setPackItems] = useState<PackCartItem[]>(() => {
    try {
      const saved = localStorage.getItem(PACK_CART_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [globalLicense, setGlobalLicenseState] = useState<LicenseKey | null>(() => {
    try {
      const saved = localStorage.getItem(GLOBAL_LICENSE_KEY);
      if (saved && VALID_LICENSES.includes(saved as LicenseKey)) {
        return saved as LicenseKey;
      }
    } catch {
      // ignore
    }
    return null;
  });

  /**
   * Explicit per-beat license overrides ONLY for beats outside the cart.
   * Priority Rules:
   * 1. Beat in cart -> uses cartItem.licenseKey (never silently overwritten by globalLicense).
   * 2. Explicit individual override -> beatOverrides[beatId].
   * 3. Latest globalLicense -> applies across entire non-cart catalog.
   * 4. New globalLicense clears stale non-cart overrides immediately!
   * 5. Removing a beat from cart deletes any per-beat override so no stale binding remains!
   * 6. Default fallback -> 'mp3'.
   */
  const [beatOverrides, setBeatOverrides] = useState<Record<string, LeaseLicenseKey>>(() => {
    try {
      const saved = localStorage.getItem(LICENSE_PREFS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore
    }
    return {};
  });

  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    } catch {
      // ignore
    }
  }, [items]);

  useEffect(() => {
    try {
      localStorage.setItem(PACK_CART_STORAGE_KEY, JSON.stringify(packItems));
    } catch {
      // ignore
    }
  }, [packItems]);

  useEffect(() => {
    try {
      localStorage.setItem(LICENSE_PREFS_KEY, JSON.stringify(beatOverrides));
    } catch {
      // ignore
    }
  }, [beatOverrides]);

  useEffect(() => {
    try {
      if (globalLicense) {
        localStorage.setItem(GLOBAL_LICENSE_KEY, globalLicense);
      } else {
        localStorage.removeItem(GLOBAL_LICENSE_KEY);
      }
    } catch {
      // ignore
    }
  }, [globalLicense]);

  // Rule 4: Setting a new global license clears stale individual overrides for non-cart beats
  // WITHOUT modifying licenses of beats currently inside the cart!
  const setGlobalLicense = useCallback((licenseKey: LicenseKey | null) => {
    setGlobalLicenseState(licenseKey);
    setBeatOverrides({});
  }, []);

  const clearGlobalLicense = useCallback(() => {
    setGlobalLicenseState(null);
    setBeatOverrides({});
  }, []);

  // Rule 3: Explicit individual user choice for a specific beat
  const setSelectedLicense = useCallback((beatId: string, licenseKey: LeaseLicenseKey) => {
    setBeatOverrides((prev) => ({ ...prev, [beatId]: licenseKey }));
  }, []);

  const addItem = useCallback((beat: Beat, licenseKey: LeaseLicenseKey) => {
    // Once in cart, cartItem.licenseKey is authoritative; remove redundant non-cart override
    setBeatOverrides((prev) => {
      if (!(beat.id in prev)) return prev;
      const next = { ...prev };
      delete next[beat.id];
      return next;
    });
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.beat.id === beat.id);
      if (idx !== -1) {
        const next = [...prev];
        next[idx] = { beat, licenseKey, addedAt: Date.now() };
        return next;
      }
      recordBeatCartAdd(beat.id);
      return [...prev, { beat, licenseKey, addedAt: Date.now() }];
    });
  }, []);

  // Rule 5: Removing from cart MUST NOT leave a hidden stale license binding!
  const removeItem = useCallback((beatId: string) => {
    setItems((prev) => prev.filter((i) => i.beat.id !== beatId));
    setBeatOverrides((prev) => {
      if (!(beatId in prev)) return prev;
      const next = { ...prev };
      delete next[beatId];
      return next;
    });
  }, []);

  // Updating a single cart item's license ONLY updates that cart item
  const updateLicense = useCallback((beatId: string, licenseKey: LeaseLicenseKey) => {
    setItems((prev) => prev.map((i) => (i.beat.id === beatId ? { ...i, licenseKey } : i)));
  }, []);

  const getPackDuplicateBeatIds = useCallback(
    (pack: BeatPack): string[] => {
      const packBeatSet = new Set(pack.beatIds || []);
      const inCartIds = items.filter((i) => packBeatSet.has(i.beat.id)).map((i) => i.beat.id);
      for (const otherPack of packItems) {
        if (otherPack.pack.id === pack.id) continue;
        for (const bid of otherPack.pack.beatIds || []) {
          if (packBeatSet.has(bid) && !inCartIds.includes(bid)) {
            inCartIds.push(bid);
          }
        }
      }
      return inCartIds;
    },
    [items, packItems]
  );

  const addPack = useCallback(
    (pack: BeatPack, licenseKey: LeaseLicenseKey, price: number, standardPrice: number) => {
      const duplicateBeatIds = getPackDuplicateBeatIds(pack);
      setPackItems((prev) => {
        const idx = prev.findIndex((p) => p.pack.id === pack.id);
        if (idx !== -1) {
          const next = [...prev];
          next[idx] = { pack, licenseKey, price, standardPrice, addedAt: Date.now() };
          return next;
        }
        return [...prev, { pack, licenseKey, price, standardPrice, addedAt: Date.now() }];
      });
      return { duplicateBeatIds };
    },
    [getPackDuplicateBeatIds]
  );

  const removePack = useCallback((packId: string) => {
    setPackItems((prev) => prev.filter((p) => p.pack.id !== packId));
  }, []);

  const updatePackLicense = useCallback(
    (packId: string, licenseKey: LeaseLicenseKey, price: number, standardPrice: number) => {
      setPackItems((prev) =>
        prev.map((p) => (p.pack.id === packId ? { ...p, licenseKey, price, standardPrice } : p))
      );
    },
    []
  );

  const isPackInCart = useCallback(
    (packId: string) => packItems.find((p) => p.pack.id === packId),
    [packItems]
  );

  const clearCart = useCallback(() => {
    setItems([]);
    setPackItems([]);
    setBeatOverrides({});
  }, []);

  const isInCart = useCallback(
    (beatId: string) => items.find((i) => i.beat.id === beatId),
    [items]
  );

  const getSelectedLicense = useCallback(
    (beatId: string): LeaseLicenseKey => {
      // 1. In-cart actual license
      const cartItem = items.find((i) => i.beat.id === beatId);
      if (cartItem) return cartItem.licenseKey;
      // 2. Explicit non-cart override
      if (beatOverrides[beatId]) return beatOverrides[beatId];
      // 3. Global license choice
      if (globalLicense && globalLicense !== 'exclusive') return globalLicense;
      // 4. Default base tier
      return 'mp3';
    },
    [items, beatOverrides, globalLicense]
  );

  const getDisplayPrice = useCallback(
    (beat: Beat): BeatOfferResolution => {
      const cartItem = items.find((i) => i.beat.id === beat.id);
      return resolveBeatOffer(beat, {
        globalLicense,
        beatOverrides,
        cartItem,
      });
    },
    [items, beatOverrides, globalLicense]
  );

  const syncCatalogCovers = useCallback((catalogBeats: Beat[]) => {
    if (!Array.isArray(catalogBeats) || catalogBeats.length === 0) return;
    const byId = new Map(catalogBeats.map((b) => [b.id, b]));
    setItems((prev) => {
      let changed = false;
      const next = prev.map((entry) => {
        const fresh = byId.get(entry.beat.id);
        if (!fresh) return entry;
        const nextThumb = fresh.coverThumbUrl || fresh.coverUrl;
        const prevThumb = entry.beat.coverThumbUrl || entry.beat.coverUrl;
        const availChanged =
          JSON.stringify(entry.beat.availableLicenses || null) !==
            JSON.stringify(fresh.availableLicenses || null) ||
          JSON.stringify(entry.beat.tierAvailability || null) !==
            JSON.stringify(fresh.tierAvailability || null) ||
          entry.beat.status !== fresh.status;
        if (
          !availChanged &&
          entry.beat.coverUrl === fresh.coverUrl &&
          prevThumb === nextThumb &&
          entry.beat.coverBakedTypography === fresh.coverBakedTypography &&
          entry.beat.coverCatalogNo === fresh.coverCatalogNo &&
          entry.beat.coverGrade === fresh.coverGrade &&
          entry.beat.coverVersion === fresh.coverVersion
        ) {
          return entry;
        }
        changed = true;
        // Sync cover metadata & server-verified tier availability — NEVER alter licenseKey or stored prices!
        return {
          ...entry,
          beat: {
            ...entry.beat,
            status: fresh.status,
            availableLicenses: fresh.availableLicenses,
            tierAvailability: fresh.tierAvailability,
            coverUrl: fresh.coverUrl,
            displayCoverUrl: fresh.displayCoverUrl,
            coverThumbUrl: fresh.coverThumbUrl,
            coverBakedTypography: fresh.coverBakedTypography,
            coverCatalogNo: fresh.coverCatalogNo,
            coverGrade: fresh.coverGrade,
            coverVersion: fresh.coverVersion,
            coverSource: fresh.coverSource,
          },
        };
      });
      return changed ? next : prev;
    });
  }, []);

  return (
    <CartContext.Provider
      value={{
        items,
        packItems,
        totalCartCount: items.length + packItems.length,
        isOpen,
        setIsOpen,
        addItem,
        removeItem,
        updateLicense,
        addPack,
        removePack,
        updatePackLicense,
        isPackInCart,
        getPackDuplicateBeatIds,
        clearCart,
        isInCart,
        globalLicense,
        setGlobalLicense,
        clearGlobalLicense,
        selectedLicenses: beatOverrides,
        getSelectedLicense,
        setSelectedLicense,
        getDisplayPrice,
        syncCatalogCovers,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within CartProvider');
  return ctx;
}
