import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Download,
  FileText,
  Heart,
  LayoutDashboard,
  LogOut,
  Play,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  User as UserIcon,
  X,
} from 'lucide-react';
import { fetchMyOrders, getOrderContractPdfUrl } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { usePlayer } from '../context/PlayerContext';
import { useToast } from '../context/ToastContext';
import type { Beat, LicenseKey, Order } from '../types/store';
import { BeatCover } from './BeatCover';
import { formatMoney } from '../utils/cartDeals';
import { ModalPortal } from './ModalPortal';

interface AccountModalProps {
  open: boolean;
  beats?: Beat[];
  onClose: () => void;
  onSignOut: () => void;
  onOpenLicenseModal?: (beat: Beat, initialLicenseKey?: LicenseKey) => void;
  onOpenStudio?: () => void;
}

type AccountSection =
  | 'overview'
  | 'purchases'
  | 'downloads'
  | 'favorites'
  | 'recent'
  | 'licenses'
  | 'custom'
  | 'settings';

export const AccountModal: React.FC<AccountModalProps> = ({
  open,
  beats = [],
  onClose,
  onSignOut,
  onOpenLicenseModal,
  onOpenStudio,
}) => {
  const { user, favoriteBeatIds, updateProfile } = useAuth();
  const { getDisplayPrice } = useCart();
  const { recentlyPlayedIds, playBeat } = usePlayer();
  const { t, language } = useLanguage();
  const { showToast } = useToast();

  const [section, setSection] = useState<AccountSection>('overview');
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const [artistName, setArtistName] = useState('');
  const [socialHandle, setSocialHandle] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    if (!open || !user) return;
    setArtistName(user.artistName || '');
    setSocialHandle(user.socialHandle || '');
    setLoading(true);
    fetchMyOrders()
      .then((res) => setOrders(res.orders))
      .catch(() => setOrders([]))
      .finally(() => setLoading(false));
  }, [open, user]);

  const beatMap = useMemo(() => new Map(beats.map((b) => [b.id, b])), [beats]);
  const favoriteBeats = useMemo(
    () => favoriteBeatIds.map((id) => beatMap.get(id)).filter((b): b is Beat => Boolean(b)),
    [favoriteBeatIds, beatMap]
  );
  const recentBeats = useMemo(
    () => recentlyPlayedIds.map((id) => beatMap.get(id)).filter((b): b is Beat => Boolean(b)),
    [recentlyPlayedIds, beatMap]
  );

  const beatOrders = useMemo(() => orders.filter((o) => o.type !== 'custom_beat'), [orders]);
  const customOrders = useMemo(() => orders.filter((o) => o.type === 'custom_beat'), [orders]);
  const unlockedOrders = useMemo(
    () => beatOrders.filter((o) => o.status === 'paid' || o.status === 'delivered'),
    [beatOrders]
  );

  if (!open || !user) return null;

  const navItems: { id: AccountSection; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: 'overview', label: t.account.overview, icon: <LayoutDashboard className="h-3.5 w-3.5" /> },
    { id: 'purchases', label: t.account.purchases, icon: <ShoppingBag className="h-3.5 w-3.5" />, count: beatOrders.length },
    { id: 'downloads', label: t.account.downloads, icon: <Download className="h-3.5 w-3.5" />, count: unlockedOrders.length },
    { id: 'favorites', label: t.account.favorites, icon: <Heart className="h-3.5 w-3.5" />, count: favoriteBeats.length },
    { id: 'recent', label: t.account.recentlyPlayed, icon: <Clock className="h-3.5 w-3.5" />, count: recentBeats.length },
    { id: 'licenses', label: t.account.licenses, icon: <FileText className="h-3.5 w-3.5" />, count: beatOrders.length },
    { id: 'custom', label: t.account.customOrders, icon: <Sliders className="h-3.5 w-3.5" />, count: customOrders.length },
    { id: 'settings', label: t.account.settings, icon: <Settings className="h-3.5 w-3.5" /> },
  ];

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await updateProfile({
        artistName: artistName.trim(),
        socialHandle: socialHandle.trim(),
      });
      showToast(t.account.profileSaved, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update profile', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <ModalPortal isOpen={open} onClose={onClose} zIndexClass="z-[120]">
      <div
        onClick={onClose}
        className="flex h-[100dvh] w-full items-center justify-center bg-black/82 p-3 sm:p-4 backdrop-blur-md"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.nav.myAccount}
          onClick={(e) => e.stopPropagation()}
          className="pass-wallet relative flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/12 bg-[#151111] shadow-2xl"
        >
          {/* Top Bar */}
          <div className="pass-top flex items-center justify-between gap-2 border-b border-white/10 px-4 py-4 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#84352b] bg-[#2c1614] text-[#cab38b]">
                <UserIcon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-poster truncate text-xl sm:text-2xl text-[#f3e7d5]">
                  {user.artistName}
                </h3>
                <p className="truncate text-xs text-zinc-400">
                  {user.email || user.socialHandle}
                  {user.email && user.socialHandle ? ` • ${user.socialHandle}` : ''}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {user.isOwner === true && onOpenStudio && (
                <button
                  type="button"
                  data-testid="account-open-studio-btn"
                  onClick={() => {
                    onClose();
                    onOpenStudio();
                  }}
                  className="btn-accent inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold cursor-pointer"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{language === 'ru' ? 'Студия продюсера' : 'Producer Studio'}</span>
                    <span className="sm:hidden">{language === 'ru' ? 'Студия' : 'Studio'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label={t.licensing.closeModal}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Body: Sidebar + Content */}
          <div className="flex flex-1 flex-col md:flex-row overflow-hidden">
            <aside className="flex md:flex-col gap-1 overflow-x-auto md:overflow-y-auto border-b md:border-b-0 md:border-r border-white/10 bg-black/25 p-2.5 md:w-52 shrink-0 no-scrollbar">
              {navItems.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                      onClick={() => setSection(item.id)}
                    className={`inline-flex items-center justify-between gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition-all cursor-pointer ${
                      active
                        ? 'bg-[#b82721] text-[#fff7e9]'
                        : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      {item.icon}
                      <span>{item.label}</span>
                    </span>
                    {typeof item.count === 'number' && item.count > 0 && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 font-mono-tech text-[10px] ${
                          active ? 'bg-black/20 text-[#fff7e9]' : 'bg-white/10 text-zinc-300'
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}

              <div className="hidden md:block mt-auto pt-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    onSignOut();
                    onClose();
                  }}
                  className="inline-flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-zinc-400 hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" /> {t.account.signOut}
                </button>
              </div>
            </aside>

            <main className="flex-1 overflow-y-auto p-5 pb-safe">
              {loading && section !== 'favorites' && section !== 'recent' && section !== 'settings' ? (
                <p className="py-12 text-center text-xs text-zinc-500">{t.account.loading}</p>
              ) : section === 'overview' ? (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="rounded-2xl border border-white/10 bg-black/35 p-3.5">
                      <p className="text-[11px] text-zinc-400">{t.account.purchases}</p>
                      <p className="font-mono-tech mt-1 text-2xl font-bold text-white">{beatOrders.length}</p>
                    </div>
                    <div className="rounded-2xl border border-white/10 bg-black/35 p-3.5">
                      <p className="text-[11px] text-zinc-400">{t.account.downloads}</p>
                      <p className="font-mono-tech mt-1 text-2xl font-bold text-[#cab38b]">{unlockedOrders.length}</p>
                    </div>
                    <div className="rounded-2xl border border-white/10 bg-black/35 p-3.5">
                      <p className="text-[11px] text-zinc-400">{t.account.favorites}</p>
                      <p className="font-mono-tech mt-1 text-2xl font-bold text-white">{favoriteBeats.length}</p>
                    </div>
                    <div className="rounded-2xl border border-white/10 bg-black/35 p-3.5">
                      <p className="text-[11px] text-zinc-400">{t.account.customOrders}</p>
                      <p className="font-mono-tech mt-1 text-2xl font-bold text-white">{customOrders.length}</p>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
                    <p className="font-mono-tech text-[10px] text-zinc-400 uppercase mb-2">
                      {t.account.statusLabel}
                    </p>
                    <p className="text-xs text-zinc-300 leading-relaxed">
                      {language === 'ru'
                        ? `Авторизация: ${user.provider || 'email'}. Все купленные биты и PDF-лицензии доступны во вкладках «${t.account.downloads}» и «${t.account.licenses}».`
                        : `Signed in via ${user.provider || 'email'}. Your purchased untagged files and signed PDF agreements are always accessible under ${t.account.downloads} & ${t.account.licenses}.`}
                    </p>
                  </div>
                </div>
              ) : section === 'purchases' ? (
                beatOrders.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-black/30 p-8 text-center">
                    <ShoppingBag className="mx-auto h-6 w-6 text-zinc-500" />
                    <p className="mt-2 text-xs text-zinc-400">{t.account.noPurchases}</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {beatOrders.map((order) => (
                      <div key={order.id} className="rounded-2xl border border-white/10 bg-black/35 p-4 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tech font-bold text-white">#{order.orderCode}</span>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                              order.status === 'paid' || order.status === 'delivered'
                                ? 'border-[#84352b] bg-[#2c1614] text-[#cab38b]'
                                : 'border-white/15 bg-white/5 text-zinc-300'
                            }`}
                          >
                            {order.status}
                          </span>
                        </div>
                        <div className="mt-2.5 space-y-1.5">
                          {order.items.map((it, idx) => (
                            <div key={idx} className="flex items-center justify-between text-zinc-300">
                              <span>
                                {it.beatTitle} <span className="text-zinc-500">({it.licenseName})</span>
                              </span>
                              <span className="font-mono-tech text-white">{formatMoney(it.price)}</span>
                            </div>
                          ))}
                        </div>
                        <div className="mt-3 flex justify-between border-t border-white/10 pt-2 font-mono-tech font-bold text-white">
                          <span>{t.cart.total}</span>
                          <span className="text-[#cab38b]">{formatMoney(order.total)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : section === 'downloads' ? (
                unlockedOrders.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-black/30 p-8 text-center">
                    <Download className="mx-auto h-6 w-6 text-zinc-500" />
                    <p className="mt-2 text-xs text-zinc-400">{t.account.noDownloads}</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {unlockedOrders.map((order) => (
                      <div key={order.id} className="rounded-2xl border border-white/10 bg-black/35 p-4 text-xs space-y-2.5">
                        <span className="font-mono-tech font-bold text-[#cab38b]">#{order.orderCode}</span>
                        {order.items.map((it, idx) => (
                          <div key={idx} className="rounded-xl border border-white/10 bg-[#181413] p-3">
                            <p className="font-semibold text-white">{it.beatTitle}</p>
                            <p className="text-[11px] text-zinc-400">{it.licenseName}</p>
                            <div className="mt-2.5 flex flex-wrap gap-2">
                              {it.downloads?.mp3Url && (
                                <a href={it.downloads.mp3Url} target="_blank" rel="noreferrer" className="btn-accent inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold">
                                  <Download className="h-3 w-3" /> Untagged MP3
                                </a>
                              )}
                              {it.downloads?.wavUrl && (
                                <a href={it.downloads.wavUrl} target="_blank" rel="noreferrer" className="btn-accent inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold">
                                  <Download className="h-3 w-3" /> 24-Bit WAV
                                </a>
                              )}
                              {it.downloads?.stemsUrl && (
                                <a href={it.downloads.stemsUrl} target="_blank" rel="noreferrer" className="btn-accent inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold">
                                  <Download className="h-3 w-3" /> Stems ZIP
                                </a>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )
              ) : section === 'favorites' || section === 'recent' ? (
                (() => {
                  const list = section === 'favorites' ? favoriteBeats : recentBeats;
                  if (list.length === 0) {
                    return (
                      <div className="rounded-2xl border border-white/10 bg-black/30 p-8 text-center text-xs text-zinc-400">
                        {section === 'favorites' ? t.account.noFavorites : t.account.noRecent}
                      </div>
                    );
                  }
                  return (
                    <div className="space-y-2">
                      {list.map((beat) => (
                        <div key={beat.id} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/35 p-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="mr-ah-box mr-ah-box--44">
                              <BeatCover beat={beat} variant="thumb" size={44} alt={beat.title} />
                            </span>
                            <div className="min-w-0">
                              <p className="font-display truncate text-sm font-bold text-white">{beat.title}</p>
                              <p className="font-mono-tech text-[11px] text-zinc-400">
                                {beat.bpm} BPM • {beat.musicalKey} • {beat.genre}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => playBeat(beat, list)}
                              aria-label={t.player.play}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white hover:bg-[#e44337] hover:text-[#fff7e9] cursor-pointer"
                            >
                              <Play className="h-3.5 w-3.5 fill-current" />
                            </button>
                            {onOpenLicenseModal && (() => {
                              const offer = getDisplayPrice(beat);
                              return (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onOpenLicenseModal(beat, offer.licenseKey);
                                  }}
                                  className="btn-accent rounded-xl px-3 py-2 text-[11px] font-bold cursor-pointer"
                                >
                                  {offer.isUnavailable
                                    ? language === 'ru'
                                      ? 'Пока недоступно'
                                      : 'Currently unavailable'
                                    : offer.isExclusive
                                    ? t.catalog.makeOfferShort
                                    : formatMoney(offer.price!)}
                                </button>
                              );
                            })()}
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()
              ) : section === 'licenses' ? (
                beatOrders.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-black/30 p-8 text-center text-xs text-zinc-400">
                    {t.account.noLicenses}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {beatOrders.flatMap((order) =>
                      order.items.map((it, idx) => (
                        <div key={`${order.id}-${idx}`} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/35 p-3.5 text-xs">
                          <div>
                            <p className="font-semibold text-white">
                              {it.beatTitle} — {it.licenseName}
                            </p>
                            <p className="font-mono-tech text-[11px] text-zinc-400">
                              #{order.orderCode} • {new Date(order.createdAt).toLocaleDateString()}
                            </p>
                          </div>
                          <a
                            href={getOrderContractPdfUrl(order.id, idx, false)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#84352b] bg-[#2c1614] px-3 py-2 text-[11px] font-bold text-[#cab38b] hover:bg-[#2c1614]"
                          >
                            <FileText className="h-3.5 w-3.5" /> PDF
                          </a>
                        </div>
                      ))
                    )}
                  </div>
                )
              ) : section === 'custom' ? (
                customOrders.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-black/30 p-8 text-center text-xs text-zinc-400">
                    {t.account.noCustom}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {customOrders.map((order) => (
                      <div key={order.id} className="rounded-2xl border border-white/10 bg-black/35 p-4 text-xs space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono-tech font-bold text-white">#{order.orderCode}</span>
                          <span className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] uppercase text-zinc-300">
                            {order.status}
                          </span>
                        </div>
                        <p className="text-zinc-200 font-semibold">{order.customBrief?.style}</p>
                        <p className="text-zinc-400">
                          {order.customBrief?.budget} • {order.customBrief?.deadline}
                        </p>
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <form onSubmit={handleSaveProfile} className="max-w-md space-y-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.account.artistNameLabel}
                    </label>
                    <input
                      required
                      value={artistName}
                      onChange={(e) => setArtistName(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#cab38b]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">Email</label>
                    <input
                      disabled
                      value={user.email || 'Telegram Auth'}
                      className="w-full rounded-xl border border-white/10 bg-black/25 px-3.5 py-2.5 text-sm text-zinc-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {language === 'ru' ? 'ID аккаунта магазина' : 'Store Account ID'}
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        readOnly
                        data-testid="account-store-user-id"
                        value={user.id}
                        className="w-full rounded-xl border border-white/10 bg-black/35 px-3.5 py-2.5 font-mono-tech text-xs text-zinc-200 select-all"
                      />
                      <button
                        type="button"
                        data-testid="account-copy-user-id-btn"
                        onClick={() => {
                          navigator.clipboard?.writeText(user.id).catch(() => {});
                          setCopiedId(true);
                          showToast(
                            language === 'ru' ? 'ID аккаунта скопирован' : 'Account ID copied',
                            'success'
                          );
                          setTimeout(() => setCopiedId(false), 1800);
                        }}
                        className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
                      >
                        {copiedId ? (
                          <Check className="h-3.5 w-3.5 text-[#cab38b]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{language === 'ru' ? 'Копировать' : 'Copy'}</span>
                      </button>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-snug text-zinc-500">
                      {language === 'ru'
                        ? 'Внутренний ID вашей учётной записи MIRAY STORE (для серверной настройки MIRAY_OWNER_USER_ID). Он отличается от числового Telegram ID.'
                        : 'Internal MIRAY STORE account ID (used for server setting MIRAY_OWNER_USER_ID). This is separate from your numeric Telegram ID.'}
                    </p>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.account.socialHandleLabel}
                    </label>
                    <input
                      value={socialHandle}
                      onChange={(e) => setSocialHandle(e.target.value)}
                      placeholder="@handle"
                      className="w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#cab38b]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="btn-accent rounded-xl px-5 py-2.5 text-xs font-bold disabled:opacity-50 cursor-pointer"
                  >
                    {savingProfile ? '...' : t.account.saveProfile}
                  </button>

                  <div className="pt-4 border-t border-white/10 md:hidden">
                    <button
                      type="button"
                      onClick={() => {
                        onSignOut();
                        onClose();
                      }}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 py-2.5 text-xs font-semibold text-zinc-200"
                    >
                      <LogOut className="h-3.5 w-3.5" /> {t.account.signOut}
                    </button>
                  </div>
                </form>
              )}
            </main>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};
