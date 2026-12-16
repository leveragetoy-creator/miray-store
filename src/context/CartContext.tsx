import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { recordBeatCartAdd } from '../api/client';
import type { Beat, CartItem, LicenseKey } from '../types/store';

type LeaseLicenseKey = Exclude<LicenseKey, 'exclusive'>;

interface CartContextValue {
  items: CartItem[];
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  addItem: (beat: Beat, licenseKey: LeaseLicenseKey) => void;
  removeItem: (beatId: string) => void;
  updateLicense: (beatId: string, licenseKey: LeaseLicenseKey) => void;
  clearCart: () => void;
  isInCart: (beatId: string) => CartItem | undefined;
}

const CART_STORAGE_KEY = 'miray_beat_cart_v1';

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
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    } catch {
      // ignore storage errors
    }
  }, [items]);

  const addItem = useCallback((beat: Beat, licenseKey: LeaseLicenseKey) => {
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
