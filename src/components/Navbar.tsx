import React, { useEffect, useRef } from 'react';
import { Heart, Menu, ShoppingBag, ArrowUpRight, User as UserIcon, X } from 'lucide-react';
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

  const menu = useRef<HTMLDialogElement>(null);
  const header = useRef<HTMLElement>(null);
  const isRu = lang === 'ru';
  const currentPath = window.location.pathname;

  useEffect(() => {
    const bar = header.current!;
    const size = new ResizeObserver(() => {
      document.documentElement.style.setProperty('--nav-height', bar.offsetHeight + 'px');
    });
    size.observe(bar);
    const wide = matchMedia('(min-width: 1120px)');
    const onResize = () => { if (wide.matches) menu.current?.close(); };
    wide.addEventListener('change', onResize);
    return () => {
      size.disconnect();
      wide.removeEventListener('change', onResize);
    };
  }, []);

  const close = () => menu.current?.close();
  const go = (path: string) => {
    close();
    if (path.startsWith('#')) {
      const scroll = () => document.getElementById(path.slice(1))?.scrollIntoView();
      if (currentPath === '/') scroll();
      else {
        onNavigate('/');
        requestAnimationFrame(() => requestAnimationFrame(scroll));
      }
    } else {
      onNavigate(path);
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  };

  function account() {
    close();
    if (user) onOpenAccount();
    else openAuthModal('login');
  }

  const links = [
    { path: '#catalog', name: t.nav.catalog },
    { path: '#licenses', name: t.nav.licensing },
    { path: 'custom', name: isRu ? 'На заказ' : t.nav.customBeat },
    ...(hasPacks ? [{ path: '/packs', name: t.v3.navPacks }] : []),
    { path: '/discover', name: t.v3.navDiscover },
    { path: '/my-orders', name: isRu ? 'Мои заказы' : 'My Orders' },
    { path: '#contact', name: t.nav.contact },
  ];

  const renderLinks = (mobile: boolean) => links.map(({ path, name }) => {
    if (!mobile && path === '#contact') return null;
    const orders = path === '/my-orders';
    return (
      <button
        key={path} type="button"
        data-testid={orders ? 'nav-my-orders-' + (mobile ? 'mobile' : 'desktop') : undefined}
        aria-current={currentPath === path ? 'page' : undefined}
        onClick={() => {
          if (path === 'custom') { close(); onOpenCustomBeat(); }
          else go(path);
        }}
      >
        {name}
        {mobile && <ArrowUpRight size={17} aria-hidden="true" />}
      </button>
    );
  });

  return (
    <header className="house-bar" ref={header}>
      {settings.heroAnnouncement && <div className="house-notice">{settings.heroAnnouncement}</div>}
      <div className="house-inner">
        <button type="button" className="house-brand" onClick={() => go('/')} aria-label="MIRAY">
          <MirayLogo size={36} withWordmark />
        </button>
        <nav className="house-links" aria-label={isRu ? 'Основное меню' : 'Main navigation'}>
          {isAdminRoute
            ? <button type="button" onClick={() => go('/')}>← {t.nav.backToStore}</button>
            : renderLinks(false)}
        </nav>

        <div className="house-tools">
          <button type="button" data-testid="nav-lang-toggle" title={t.nav.switchLanguage}
            aria-label={t.nav.switchLanguage} onClick={toggleLang} className="house-language">
            {lang.toUpperCase()}
          </button>
          {onToggleFavorites && (
            <button type="button" title={t.catalog.saved} aria-label={t.catalog.saved}
              onClick={onToggleFavorites} aria-pressed={favoritesOnly}>
              <Heart size={19} fill={favoritesOnly ? 'currentColor' : 'none'} />
            </button>
          )}
          <button type="button" onClick={account} className="house-profile"
            aria-label={user ? t.nav.myAccount : t.nav.signIn} title={user?.artistName || t.nav.signIn}>
            <UserIcon size={20} />
            <span>{user?.artistName || t.nav.signIn}</span>
          </button>
          <button type="button" className="house-cart" onClick={() => setIsOpen(true)}
            aria-label={t.nav.cart + (totalCartCount ? ' · ' + totalCartCount : '')}>
            <ShoppingBag size={18} />
            <span>{t.nav.cart}</span>
            {totalCartCount > 0 && <b key={totalCartCount}>{totalCartCount}</b>}
          </button>
          <button type="button" onClick={() => menu.current?.showModal()} className="house-hamburger"
            aria-haspopup="dialog" aria-controls="house-menu" aria-label={t.nav.openMenu}>
            <Menu size={23} />
          </button>
        </div>
      </div>
      <dialog ref={menu} className="house-menu" id="house-menu" aria-label={t.nav.openMenu}
        onClick={e => { if (e.target === e.currentTarget) close(); }}>
        <div>
          <div className="house-menu-top">
            <MirayLogo withWordmark size={35} />
            <button type="button" aria-label={t.nav.closeMenu} onClick={close}><X size={25} /></button>
          </div>
          <nav>{renderLinks(true)}</nav>
          <div className="house-menu-bottom">
            <button className="btn-accent" type="button" onClick={account}>
              <UserIcon size={17} /> {user ? t.nav.myAccount : t.nav.signIn}
            </button>
            {!user && (
              <button type="button" onClick={() => { close(); openAuthModal('register'); }}>
                {t.nav.register}
              </button>
            )}
          </div>
        </div>
      </dialog>
    </header>
  );
};
