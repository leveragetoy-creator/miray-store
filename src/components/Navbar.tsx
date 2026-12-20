import React, { useState } from 'react';
import { Globe, Menu, ShoppingBag, Sliders, User as UserIcon, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import type { LicenseTier, StoreSettings } from '../types/store';
import { calculateCartSummary, formatMoney } from '../utils/cartDeals';
import { MirayLogo } from './MirayLogo';

interface NavbarProps {
  settings: StoreSettings;
  licenses: LicenseTier[];
  hasPacks?: boolean;
  isAdminRoute: boolean;
  onNavigate: (path: string) => void;
  onOpenAccount: () => void;
  onOpenCustomBeat: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  settings,
  licenses,
  hasPacks = false,
  isAdminRoute,
  onNavigate,
  onOpenAccount,
  onOpenCustomBeat,
}) => {
  const { user, openAuthModal } = useAuth();
  const { items, packItems, totalCartCount, setIsOpen } = useCart();
  const { lang, toggleLang, t } = useLanguage();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const summary = calculateCartSummary(
    items,
    licenses,
    settings.bulkDeal,
    settings.dealConfig,
    lang,
    packItems
  );

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    if (window.location.pathname !== '/') {
      onNavigate('/');
      setTimeout(() => {
        document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
      }, 90);
    } else {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#070709]/92 backdrop-blur-xl">
      {settings.heroAnnouncement && (
        <div className="border-b border-white/[0.08] bg-[#B9FF38]/[0.08] px-4 py-1.5 text-center font-mono-tech text-[11px] font-medium tracking-[0.14em] text-[#B9FF38] uppercase">
          {settings.heroAnnouncement}
        </div>
      )}

      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-1.5 sm:gap-2 px-3 sm:px-6 lg:px-8">
        {/* Brand */}
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            onNavigate('/');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="flex min-w-0 shrink items-center gap-2 sm:gap-2.5 text-left group cursor-pointer"
        >
          <MirayLogo
            size={34}
            className="shrink-0 transition-transform duration-200 group-hover:scale-105"
          />
          <div className="min-w-0">
            <span className="font-display truncate text-xs sm:text-base font-bold tracking-wider text-white block leading-none">
              {settings.storeName}
            </span>
            <span className="font-mono-tech text-[9px] sm:text-[10px] tracking-[0.16em] text-zinc-500 uppercase block mt-0.5">
              BEAT STORE
            </span>
          </div>
        </button>

        {/* Center Navigation (no public Admin button) */}
        <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-zinc-400">
          <button
            type="button"
            onClick={() => scrollToSection('catalog')}
            className="hover:text-white transition-colors cursor-pointer"
          >
            {t.nav.catalog}
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onNavigate('/discover');
            }}
            className="hover:text-[#B9FF38] transition-colors cursor-pointer"
          >
            {t.v3.navDiscover}
          </button>
          {hasPacks && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onNavigate('/packs');
              }}
              className="hover:text-[#B9FF38] transition-colors cursor-pointer"
            >
              {t.v3.navPacks}
            </button>
          )}
          <button
            type="button"
            onClick={() => scrollToSection('licenses')}
            className="hover:text-white transition-colors cursor-pointer"
          >
            {t.nav.licensing}
          </button>
          <button
            type="button"
            onClick={onOpenCustomBeat}
            className="hover:text-[#B9FF38] transition-colors cursor-pointer"
          >
            {t.nav.customBeat}
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('contact')}
            className="hover:text-white transition-colors cursor-pointer"
          >
            {t.nav.contact}
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onNavigate('/my-orders');
            }}
            data-testid="nav-my-orders-desktop"
            className="hover:text-[#B9FF38] transition-colors cursor-pointer"
          >
            {lang === 'ru' ? 'Мои заказы' : 'My Orders'}
          </button>
        </nav>

        {/* Actions */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {isAdminRoute && (
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer"
            >
              {t.nav.backToStore}
            </button>
          )}

          {/* Language Switcher EN / RU */}
          <button
            type="button"
            onClick={toggleLang}
            title={t.nav.switchLanguage}
            aria-label={t.nav.switchLanguage}
            className="inline-flex h-10 sm:h-9 items-center gap-1 rounded-xl border border-white/10 bg-[#101014] px-2 sm:px-2.5 text-[11px] font-mono-tech font-semibold text-zinc-300 transition-colors hover:border-white/25 hover:text-white cursor-pointer"
          >
            <Globe className="h-3.5 w-3.5 text-zinc-400" />
            <span>{lang.toUpperCase()}</span>
          </button>

          {/* Profile / Sign In */}
          {user ? (
            <button
              type="button"
              onClick={onOpenAccount}
              className="inline-flex h-10 sm:h-9 items-center gap-1.5 rounded-xl border border-white/15 bg-[#101014] px-2.5 sm:px-3 text-xs font-medium text-white hover:border-white/30 hover:bg-[#16161B] cursor-pointer"
            >
              <UserIcon className="h-3.5 w-3.5 text-[#B9FF38] shrink-0" />
              <span className="hidden sm:inline max-w-[105px] truncate">{user.artistName}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="hidden sm:inline-flex h-9 items-center rounded-xl border border-white/10 bg-[#101014] px-3 text-xs font-medium text-zinc-200 hover:border-white/25 hover:text-white cursor-pointer"
            >
              {t.nav.signIn}
            </button>
          )}

          {/* Guest + User Cart */}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setIsOpen(true);
            }}
            aria-label={t.nav.cart}
            className="btn-accent relative inline-flex h-10 sm:h-9 items-center gap-1.5 sm:gap-2 rounded-xl px-2.5 sm:px-3.5 text-xs font-bold cursor-pointer"
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">
              {totalCartCount > 0 ? formatMoney(summary.total) : t.nav.cart}
            </span>
            {totalCartCount > 0 && (
              <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#070709] px-1 text-[10px] font-bold text-[#B9FF38]">
                {totalCartCount}
              </span>
            )}
          </button>

          {/* Mobile Menu Toggle (min 44px touch target) */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? t.nav.closeMenu : t.nav.openMenu}
            className="inline-flex lg:hidden h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-[#101014] text-zinc-200 hover:bg-[#16161B] hover:text-white cursor-pointer"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-white/10 bg-[#0B0B0F] px-4 py-4 space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => scrollToSection('catalog')}
              className="min-h-[44px] rounded-xl border border-white/10 bg-[#121217] px-3.5 py-2.5 text-left text-xs font-semibold text-zinc-100 hover:border-white/25 cursor-pointer"
            >
              {t.nav.catalog}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onNavigate('/discover');
              }}
              className="min-h-[44px] rounded-xl border border-[#B9FF38]/25 bg-[#B9FF38]/[0.08] px-3.5 py-2.5 text-left text-xs font-semibold text-[#B9FF38] cursor-pointer"
            >
              {t.v3.navDiscover}
            </button>
            {hasPacks && (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigate('/packs');
                }}
                className="min-h-[44px] rounded-xl border border-white/10 bg-[#121217] px-3.5 py-2.5 text-left text-xs font-semibold text-zinc-100 hover:border-white/25 cursor-pointer"
              >
                {t.v3.navPacks}
              </button>
            )}
            <button
              type="button"
              onClick={() => scrollToSection('licenses')}
              className="min-h-[44px] rounded-xl border border-white/10 bg-[#121217] px-3.5 py-2.5 text-left text-xs font-semibold text-zinc-100 hover:border-white/25 cursor-pointer"
            >
              {t.nav.licensing}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenCustomBeat();
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#B9FF38]/30 bg-[#B9FF38]/10 px-3.5 py-2.5 text-left text-xs font-semibold text-[#B9FF38] cursor-pointer"
            >
              <Sliders className="h-3.5 w-3.5" /> {t.nav.customBeat}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('contact')}
              className="min-h-[44px] rounded-xl border border-white/10 bg-[#121217] px-3.5 py-2.5 text-left text-xs font-semibold text-zinc-100 hover:border-white/25 cursor-pointer"
            >
              {t.nav.contact}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onNavigate('/my-orders');
              }}
              data-testid="nav-my-orders-mobile"
              className="min-h-[44px] col-span-2 rounded-xl border border-white/10 bg-[#121217] px-3.5 py-2.5 text-left text-xs font-semibold text-[#B9FF38] hover:border-[#B9FF38]/40 cursor-pointer"
            >
              {lang === 'ru' ? 'Мои заказы / Восстановить покупку' : 'My Orders / Restore Purchase'}
            </button>
          </div>

          <div className="flex items-center gap-2 border-t border-white/10 pt-3">
            {!user ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openAuthModal('login');
                  }}
                  className="min-h-[44px] flex-1 rounded-xl border border-white/15 bg-[#121217] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  {t.nav.signIn}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openAuthModal('register');
                  }}
                  className="min-h-[44px] flex-1 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-zinc-950 cursor-pointer"
                >
                  {t.nav.register}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAccount();
                }}
                className="min-h-[44px] flex-1 rounded-xl border border-white/15 bg-[#121217] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                {t.nav.myAccount} ({user.artistName})
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
};
