import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { recordBeatCartAdd } from '../api/client';
import type { Beat, CartItem, LicenseKey } from '../types/store';

export type LeaseLicenseKey = Exclude<LicenseKey, 'exclusive'>;

interface CartContextValue {
  items: CartItem[];
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  addItem: (beat: Beat, licenseKey: LeaseLicenseKey) => void;
  removeItem: (beatId: string) => void;
  updateLicense: (beatId: string, licenseKey: LeaseLicenseKey) => void;
  clearCart: () => void;
  isInCart: (beatId: string) => CartItem | undefined;
  selectedLicenses: Record<string, LeaseLicenseKey>;
  getSelectedLicense: (beatId: string) => LeaseLicenseKey;
  setSelectedLicense: (beatId: string, licenseKey: LeaseLicenseKey) => void;
  getDisplayPrice: (beat: Beat) => { licenseKey: LeaseLicenseKey; price: number };
}

const CART_STORAGE_KEY = 'miray_beat_cart_v1';
const LICENSE_PREFS_KEY = 'miray_selected_licenses_v1';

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
      // ignore storage errors
    }
    return [];
  });

  const [selectedLicenses, setSelectedLicenses] = useState<Record<string, LeaseLicenseKey>>(() => {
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
      // ignore storage errors
    }
  }, [items]);

  useEffect(() => {
    try {
      localStorage.setItem(LICENSE_PREFS_KEY, JSON.stringify(selectedLicenses));
    } catch {
      // ignore
    }
  }, [selectedLicenses]);

  const setSelectedLicense = useCallback((beatId: string, licenseKey: LeaseLicenseKey) => {
    setSelectedLicenses((prev) => ({ ...prev, [beatId]: licenseKey }));
  }, []);

  const addItem = useCallback((beat: Beat, licenseKey: LeaseLicenseKey) => {
    setSelectedLicenses((prev) => ({ ...prev, [beat.id]: licenseKey }));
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

  const removeItem = useCallback((beatId: string) => {
    setItems((prev) => prev.filter((i) => i.beat.id !== beatId));
  }, []);

  const updateLicense = useCallback((beatId: string, licenseKey: LeaseLicenseKey) => {
    setSelectedLicenses((prev) => ({ ...prev, [beatId]: licenseKey }));
    setItems((prev) =>
      prev.map((i) => (i.beat.id === beatId ? { ...i, licenseKey } : i))
    );
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
  }, []);

  const isInCart = useCallback(
    (beatId: string) => items.find((i) => i.beat.id === beatId),
    [items]
  );

  const getSelectedLicense = useCallback(
    (beatId: string): LeaseLicenseKey => {
      const cartItem = items.find((i) => i.beat.id === beatId);
      if (cartItem) return cartItem.licenseKey;
      return selectedLicenses[beatId] || 'mp3';
    },
    [items, selectedLicenses]
  );

  const getDisplayPrice = useCallback(
    (beat: Beat): { licenseKey: LeaseLicenseKey; price: number } => {
      const key = getSelectedLicense(beat.id);
      const price = Number(beat.prices?.[key] ?? beat.prices?.mp3 ?? 29.99);
      return { licenseKey: key, price };
    },
    [getSelectedLicense]
  );

  return (
    <CartContext.Provider
      value={{
        items,
        isOpen,
        setIsOpen,
        addItem,
        removeItem,
        updateLicense,
        clearCart,
        isInCart,
        selectedLicenses,
        getSelectedLicense,
        setSelectedLicense,
        getDisplayPrice,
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
