import React, { useEffect, useState } from 'react';
import { Heart, Menu, ShoppingBag, Sliders, User as UserIcon, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import type { LicenseTier, StoreSettings } from '../types/store';
import { MirayLogo } from './MirayLogo';

interface NavbarProps {
  settings: StoreSettings;
  licenses: LicenseTier[];
  hasPacks?: boolean;
  isAdminRoute: boolean;
  favoritesOnly?: boolean;
  onToggleFavorites?: () => void;
  onNavigate: (path: string) => void;
  onOpenAccount: () => void;
  onOpenCustomBeat: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  settings,
  hasPacks = false,
  isAdminRoute,
  favoritesOnly = false,
  onToggleFavorites,
  onNavigate,
  onOpenAccount,
  onOpenCustomBeat,
}) => {
  const { user, openAuthModal } = useAuth();
  const { totalCartCount, setIsOpen } = useCart();
  const { lang, toggleLang, t } = useLanguage();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isRu = lang === 'ru';
  const currentPath = typeof window !== 'undefined' ? window.location.pathname : '/';

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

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
    <header className="sticky top-0 z-40 border-b border-[#41302a] bg-[#090808]/95 backdrop-blur-md">
      {settings.heroAnnouncement && (
        <div className="border-b border-[#41302a] bg-[#2a1210] px-4 py-1.5 text-center font-mono-tech text-[11px] font-semibold tracking-[0.14em] text-[#f2eade] uppercase">
          {settings.heroAnnouncement}
        </div>
      )}

      <div className="mx-auto flex h-[62px] sm:h-[72px] w-[min(92%,1420px)] sm:w-[min(88%,1420px)] items-center justify-between gap-2 sm:gap-5">
        {/* Brand: tilted emblem + distressed MIRAY wordmark */}
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            onNavigate('/');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          aria-label="MIRAY"
          className="flex min-w-0 shrink items-center text-left group cursor-pointer"
        >
          <MirayLogo
            size={36}
            withWordmark
            className="transition-opacity duration-150 group-hover:opacity-90"
          />
        </button>

        {/* Center Navigation (no public Admin button) */}
        <nav
          aria-label="MIRAY"
          className="hidden lg:flex items-center gap-6 xl:gap-9 text-[14px] font-medium"
        >
          <button
            type="button"
            onClick={() => scrollToSection('catalog')}
            className={`relative flex h-[72px] items-center transition-colors cursor-pointer ${
              currentPath === '/'
                ? 'text-[#fff9ed] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-[#e44337]'
                : 'text-[#d9d3ca] hover:text-[#fff9ed]'
            }`}
          >
            {t.nav.catalog}
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('licenses')}
            className="flex h-[72px] items-center text-[#d9d3ca] hover:text-[#fff9ed] transition-colors cursor-pointer"
          >
            {t.nav.licensing}
          </button>
          <button
            type="button"
            onClick={onOpenCustomBeat}
            className="flex h-[72px] items-center text-[#d9d3ca] hover:text-[#fff9ed] transition-colors cursor-pointer"
          >
            {isRu ? 'На заказ' : t.nav.customBeat}
          </button>
          {hasPacks && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onNavigate('/packs');
              }}
              className={`relative flex h-[72px] items-center transition-colors cursor-pointer ${
                currentPath.startsWith('/packs')
                  ? 'text-[#fff9ed] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-[#e44337]'
                  : 'text-[#d9d3ca] hover:text-[#fff9ed]'
              }`}
            >
              {t.v3.navPacks}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onNavigate('/discover');
            }}
            className={`relative flex h-[72px] items-center transition-colors cursor-pointer ${
              currentPath === '/discover'
                ? 'text-[#fff9ed] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-[#e44337]'
                : 'text-[#d9d3ca] hover:text-[#fff9ed]'
            }`}
          >
            {t.v3.navDiscover}
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onNavigate('/my-orders');
            }}
            data-testid="nav-my-orders-desktop"
            className={`relative flex h-[72px] items-center transition-colors cursor-pointer ${
              currentPath === '/my-orders'
                ? 'text-[#fff9ed] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-[#e44337]'
                : 'text-[#d9d3ca] hover:text-[#fff9ed]'
            }`}
          >
            {isRu ? 'Мои заказы' : 'My Orders'}
          </button>
        </nav>

        {/* Right Tools */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2.5">
          {isAdminRoute && (
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="rounded-[4px] border border-[#554a44] bg-[#1a1615] px-3 py-2 text-xs font-semibold text-[#f2eade] hover:border-[#cab38b] cursor-pointer"
            >
              {t.nav.backToStore}
            </button>
          )}

          {/* Language Toggle RU / EN */}
          <button
            type="button"
            onClick={toggleLang}
            title={t.nav.switchLanguage}
            aria-label={t.nav.switchLanguage}
            data-testid="nav-lang-toggle"
            className="inline-flex h-10 items-center justify-center px-2 font-mono-tech text-[13px] font-semibold tracking-[0.04em] text-[#f2eade] hover:text-[#e44337] transition-colors cursor-pointer"
          >
            {lang.toUpperCase()}
          </button>

          <span className="hidden sm:block h-[19px] w-px bg-[#423a38]" aria-hidden="true" />

          {/* Favorites Heart Shortcut */}
          {onToggleFavorites && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onToggleFavorites();
              }}
              aria-label={t.catalog.saved}
              aria-pressed={favoritesOnly}
              title={t.catalog.saved}
              className={`inline-flex h-10 w-10 items-center justify-center transition-colors cursor-pointer ${
                favoritesOnly ? 'text-[#f35b4f]' : 'text-[#f2eade] hover:text-[#e44337]'
              }`}
            >
              <Heart className={`h-[19px] w-[19px] ${favoritesOnly ? 'fill-[#f35b4f]' : ''}`} />
            </button>
          )}

          {/* Profile / Sign In (preserves owner Studio access inside Profile) */}
          {user ? (
            <button
              type="button"
              onClick={onOpenAccount}
              className="inline-flex h-10 items-center gap-1.5 rounded-[4px] border border-[#554a44] bg-[#121010] px-2.5 sm:px-3 text-xs font-semibold text-[#f2eade] hover:border-[#cab38b] hover:bg-[#1a1615] transition-colors cursor-pointer"
            >
              <UserIcon className="h-3.5 w-3.5 text-[#cab38b] shrink-0" />
              <span className="hidden sm:inline max-w-[105px] truncate">{user.artistName}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="hidden md:inline-flex h-10 items-center rounded-[4px] border border-[#3e3430] px-3 text-[13px] font-medium text-[#d9d3ca] hover:border-[#cab38b] hover:text-[#fff9ed] transition-colors cursor-pointer"
            >
              {t.nav.signIn}
            </button>
          )}

          {/* Cart Button */}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setIsOpen(true);
            }}
            aria-label={t.nav.cart}
            className="relative inline-flex h-10 items-center justify-center gap-2 rounded-[4px] border-0 sm:border sm:border-[#554a44] px-2 sm:px-4 text-[14px] font-semibold text-[#f2eade] hover:bg-[#fff1d7]/[0.08] sm:hover:border-[#cdb99e] transition-colors cursor-pointer"
          >
            <ShoppingBag className="h-[18px] w-[18px] shrink-0" />
            <span className="hidden sm:inline">{t.nav.cart}</span>
            {totalCartCount > 0 && (
              <span className="sm:static absolute left-[22px] top-[2px] flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#ae2821] px-1 font-mono-tech text-[11px] font-bold text-[#fff7e9]">
                {totalCartCount}
              </span>
            )}
          </button>

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? t.nav.closeMenu : t.nav.openMenu}
            aria-expanded={mobileMenuOpen}
            className="inline-flex lg:hidden h-10 w-10 items-center justify-center text-[#f2eade] hover:text-[#e44337] cursor-pointer"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-[#41302a] bg-[#0e0b0b] px-4 py-4 space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => scrollToSection('catalog')}
              className="min-h-[44px] rounded-[4px] border border-[#312b29] bg-[#151111] px-3.5 py-2.5 text-left text-xs font-semibold text-[#f2eade] hover:border-[#cab38b] cursor-pointer"
            >
              {t.nav.catalog}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('licenses')}
              className="min-h-[44px] rounded-[4px] border border-[#312b29] bg-[#151111] px-3.5 py-2.5 text-left text-xs font-semibold text-[#f2eade] hover:border-[#cab38b] cursor-pointer"
            >
              {t.nav.licensing}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenCustomBeat();
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-[4px] border border-[#6e3a32] bg-[#271311] px-3.5 py-2.5 text-left text-xs font-semibold text-[#ffe9df] cursor-pointer"
            >
              <Sliders className="h-3.5 w-3.5 text-[#e44337]" /> {isRu ? 'На заказ' : t.nav.customBeat}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onNavigate('/discover');
              }}
              className="min-h-[44px] rounded-[4px] border border-[#312b29] bg-[#151111] px-3.5 py-2.5 text-left text-xs font-semibold text-[#f2eade] hover:border-[#cab38b] cursor-pointer"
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
                className="min-h-[44px] rounded-[4px] border border-[#312b29] bg-[#151111] px-3.5 py-2.5 text-left text-xs font-semibold text-[#f2eade] hover:border-[#cab38b] cursor-pointer"
              >
                {t.v3.navPacks}
              </button>
            )}
            <button
              type="button"
              onClick={() => scrollToSection('contact')}
              className="min-h-[44px] rounded-[4px] border border-[#312b29] bg-[#151111] px-3.5 py-2.5 text-left text-xs font-semibold text-[#f2eade] hover:border-[#cab38b] cursor-pointer"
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
              className="min-h-[44px] col-span-2 rounded-[4px] border border-[#55453e] bg-[#1a1514] px-3.5 py-2.5 text-left text-xs font-semibold text-[#cab38b] hover:border-[#cab38b] cursor-pointer"
            >
              {isRu ? 'Мои заказы / Восстановить покупку' : 'My Orders / Restore Purchase'}
            </button>
          </div>

          <div className="flex items-center gap-2 border-t border-[#312b29] pt-3">
            {user ? (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAccount();
                }}
                className="min-h-[44px] flex-1 rounded-[4px] border border-[#554a44] bg-[#1a1615] px-3.5 py-2 text-xs font-semibold text-[#f2eade] cursor-pointer"
              >
                {t.nav.myAccount} ({user.artistName})
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openAuthModal('login');
                  }}
                  className="min-h-[44px] flex-1 rounded-[4px] border border-[#554a44] bg-[#151111] px-3.5 py-2 text-xs font-semibold text-[#f2eade] cursor-pointer"
                >
                  {t.nav.signIn}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openAuthModal('register');
                  }}
                  className="btn-accent min-h-[44px] flex-1 rounded-[4px] px-3.5 py-2 text-xs font-bold cursor-pointer"
                >
                  {t.nav.register}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
};
