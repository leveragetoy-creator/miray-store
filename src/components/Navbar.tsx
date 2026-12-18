import React, { useState } from 'react';
import {
  Disc3,
  Menu,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import type { LicenseTier, StoreSettings } from '../types/store';
import { calculateCartSummary, formatMoney } from '../utils/cartDeals';

interface NavbarProps {
  settings: StoreSettings;
  licenses: LicenseTier[];
  view: 'store' | 'admin';
  onChangeView: (view: 'store' | 'admin') => void;
  onOpenAccount: () => void;
  onOpenCustomBeat: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  settings,
  licenses,
  view,
  onChangeView,
  onOpenAccount,
  onOpenCustomBeat,
}) => {
  const { user, openAuthModal, requireAuth } = useAuth();
  const { items, setIsOpen } = useCart();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const summary = calculateCartSummary(items, licenses, settings.bulkDeal);

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    if (view !== 'store') {
      onChangeView('store');
      setTimeout(() => {
        document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } else {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleOpenCart = () => {
    setMobileMenuOpen(false);
    requireAuth('Create an account or sign in to use your cart and buy beats.', () => {
      setIsOpen(true);
    });
  };

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0A0A0B]/90 backdrop-blur-xl">
      {settings.heroAnnouncement && (
        <div className="border-b border-white/10 bg-white/[0.03] px-4 py-1.5 text-center text-[11px] font-medium tracking-[0.16em] text-zinc-300 uppercase">
          {settings.heroAnnouncement}
        </div>
      )}

      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
        {/* Brand */}
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            onChangeView('store');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="flex shrink-0 items-center gap-2.5 sm:gap-3 text-left group cursor-pointer"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-zinc-950 transition-transform group-hover:scale-105">
            <Disc3 className="h-5 w-5" />
          </div>
          <div className="whitespace-nowrap">
            <span className="font-display text-sm sm:text-base font-bold tracking-wider text-white block leading-none">
              {settings.storeName}
            </span>
            <span className="font-mono-tech text-[9px] sm:text-[10px] tracking-[0.18em] text-zinc-400 uppercase block mt-0.5">
              BEAT STORE
            </span>
          </div>
        </button>

        {/* Center Navigation */}
        <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-zinc-400">
          <button
            type="button"
            onClick={() => scrollToSection('catalog')}
            className="hover:text-white transition-colors cursor-pointer"
          >
            Catalog
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('licenses')}
            className="hover:text-white transition-colors cursor-pointer"
          >
            Licensing
          </button>
          <button
            type="button"
            onClick={onOpenCustomBeat}
            className="hover:text-white transition-colors cursor-pointer"
          >
            Custom Beat
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('contact')}
            className="hover:text-white transition-colors cursor-pointer"
          >
            Contact
          </button>
        </nav>

        {/* Actions */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => onChangeView(view === 'admin' ? 'store' : 'admin')}
            className={`hidden md:inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-all cursor-pointer ${
              view === 'admin'
                ? 'border-white/30 bg-white/15 text-white'
                : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{view === 'admin' ? 'Back to Store' : 'Admin'}</span>
          </button>

          {user ? (
            <button
              type="button"
              onClick={onOpenAccount}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-2.5 sm:px-3 py-2 text-xs font-medium text-white hover:bg-white/10 cursor-pointer"
            >
              <UserIcon className="h-3.5 w-3.5 text-zinc-300 shrink-0" />
              <span className="max-w-[78px] sm:max-w-[110px] truncate">{user.artistName}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="hidden sm:inline-flex items-center rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => openAuthModal('register')}
                className="inline-flex items-center rounded-xl border border-white/25 bg-white/10 px-2.5 sm:px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer"
              >
                Register
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleOpenCart}
            className="relative inline-flex items-center gap-1.5 sm:gap-2 rounded-xl bg-white px-3 sm:px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-all hover:bg-zinc-200 cursor-pointer"
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            <span>{user && items.length > 0 ? formatMoney(summary.total) : 'Cart'}</span>
            {user && items.length > 0 && (
              <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-zinc-900 px-1 text-[10px] font-bold text-white">
                {items.length}
              </span>
            )}
          </button>

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="inline-flex lg:hidden h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-white/10 bg-[#0D0D10] px-4 py-4 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => scrollToSection('catalog')}
              className="rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-left text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
            >
              Catalog
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('licenses')}
              className="rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-left text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
            >
              Licensing
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenCustomBeat();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2.5 text-left text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
            >
              <Sliders className="h-3.5 w-3.5" /> Custom Beat
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('contact')}
              className="rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-left text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
            >
              Contact
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-3">
            {!user ? (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  openAuthModal('login');
                }}
                className="flex-1 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
              >
                Sign In to Existing Account
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAccount();
                }}
                className="flex-1 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
              >
                My Account &amp; Orders
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onChangeView(view === 'admin' ? 'store' : 'admin');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs font-medium text-zinc-400 hover:text-white cursor-pointer"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{view === 'admin' ? 'Store' : 'Admin'}</span>
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
