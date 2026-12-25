import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  Disc3,
  ExternalLink,
  FileText,
  Mail,
  Music2,
  Send,
  Sliders,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { usePlayer } from '../context/PlayerContext';
import type { Beat, LicenseKey, StoreSettings } from '../types/store';
import { buildRecommendationRails } from '../utils/beatSearch';
import { BeatCard } from './BeatCard';
import { ContractPreviewModal } from './ContractPreviewModal';
import { MirayLogo } from './MirayLogo';

interface StorefrontSectionsProps {
  beats: Beat[];
  settings: StoreSettings;
  onSelectTag: (tag: string) => void;
  onOpenLicenseModal: (beat: Beat, initialLicenseKey?: LicenseKey) => void;
  onOpenBeatPage: (beat: Beat) => void;
  onOpenFreeDemo: (beat: Beat) => void;
  onOpenCustomBeat: () => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

const FAQ_EN = [
  {
    q: 'What files do I receive after purchasing a lease?',
    a: 'MP3 Lease includes an untagged 320kbps MP3. WAV Lease adds a 24-bit studio WAV. Trackout Stems and Unlimited Licenses include untagged MP3, 24-bit WAV, and separated trackout stems. Every order includes an official MIRAY PRODUCTION signed PDF license agreement.',
  },
  {
    q: 'Do I need to create an account to buy a beat?',
    a: 'No. You can listen, save favorites, add beats to your cart, and place an order as a guest using your email. You can also create a free account afterwards to track orders and re-download files anytime.',
  },
  {
    q: 'How are files delivered after payment?',
    a: 'Every payment is manually verified by the owner first (if you request a payment link, it arrives on your order status page and by email). Once payment is confirmed, your clean untagged MP3 and personalized PDF license agreement unlock automatically and are emailed to you (and remain available in Downloads or Guest “My Orders” /my-orders). For WAV Lease and Trackout Stems, Master WAV (and Stems ZIP for Trackout) is either ready immediately when hosted on the server or sent separately by the producer to your order email.',
  },
  {
    q: 'What happens when I buy an Exclusive License?',
    a: 'Upon confirmed Exclusive buyout, the beat is permanently retired from MIRAY STORE and can no longer be licensed by anyone else. You receive 24-bit WAV master, full stems, MIDI files (when available), and the signed Exclusive Rights Agreement.',
  },
  {
    q: 'Can I monetize my song on Spotify, Apple Music, and YouTube?',
    a: 'Yes! All paid leases allow commercial release on streaming platforms within each tier’s stream limits (Unlimited & Exclusive have no caps). Publishing splits remain 50/50 unless otherwise agreed in writing.',
  },
];

const FAQ_RU = [
  {
    q: 'Какие файлы я получу после покупки лицензии?',
    a: 'MP3 Lease включает чистый MP3 320kbps без тега. WAV Lease добавляет 24-bit студийный WAV. Trackout Stems и Unlimited включают MP3, WAV и раскладку по дорожкам (stems). К каждому заказу прилагается официальный PDF-контракт MIRAY PRODUCTION.',
  },
  {
    q: 'Нужно ли регистрироваться, чтобы купить бит?',
    a: 'Нет. Вы можете слушать биты, добавлять в избранное и корзину и оформлять заказ как гость по email. После покупки можно создать бесплатный аккаунт для хранения истории и скачиваний.',
  },
  {
    q: 'Как происходит доставка файлов после оплаты?',
    a: 'Владелец вручную проверяет каждую оплату до выдачи (при ручном запросе платёжная ссылка приходит на страницу заказа и на ваш email). После подтверждения оплаты чистый MP3 без тегов и именной PDF-договор открываются автоматически, приходят на почту и доступны в разделе «Загрузки» личного кабинета или в разделе «Мои заказы» (/my-orders). Для WAV Lease и Trackout Stems мастер WAV (и архив дорожек для Trackout) либо сразу доступен с сервера, либо отправляется продюсером отдельно на email, указанный в заказе.',
  },
  {
    q: 'Что происходит при покупке Exclusive-лицензии?',
    a: 'После подтверждённой оплаты эксклюзива бит навсегда снимается с продажи в MIRAY STORE. Вы получаете WAV-мастер, полные stems, MIDI-файлы и подписанный Exclusive Rights Agreement.',
  },
  {
    q: 'Можно ли выложить трек на Spotify, Apple Music и Яндекс Музыку?',
    a: 'Да! Все платные лицензии разрешают коммерческий релиз на площадках в рамках лимитов выбранного тарифа (у Unlimited и Exclusive лимитов нет). Авторские права делятся 50/50.',
  },
];

export const StorefrontSections: React.FC<StorefrontSectionsProps> = ({
  beats,
  settings,
  onSelectTag,
  onOpenLicenseModal,
  onOpenBeatPage,
  onOpenFreeDemo,
  onOpenCustomBeat,
  onLikesChanged,
}) => {
  const { lang, language, t } = useLanguage();
  const { recentlyPlayedIds } = usePlayer();
  const { favoriteBeatIds } = useAuth();
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [previewLicense, setPreviewLicense] = useState<LicenseKey | null>(null);

  const activeBeats = useMemo(
    () => beats.filter((b) => b.status === 'active'),
    [beats]
  );

  const rails = useMemo(
    () => buildRecommendationRails(beats, recentlyPlayedIds, favoriteBeatIds),
    [beats, recentlyPlayedIds, favoriteBeatIds]
  );

  type ShelfTab = 'recommended' | 'new' | 'mostPlayed' | 'hiddenGems' | 'recent';
  const availableTabs = useMemo(() => {
    const tabs: { id: ShelfTab; label: string; items: Beat[] }[] = [];
    if (rails.recommended.length > 0)
      tabs.push({ id: 'recommended', label: t.sections.recommended, items: rails.recommended });
    if (rails.newReleases.length > 0)
      tabs.push({ id: 'new', label: t.sections.newReleases, items: rails.newReleases });
    if (rails.mostPlayed.length > 0)
      tabs.push({ id: 'mostPlayed', label: t.v3.mostPlayed, items: rails.mostPlayed });
    if (rails.hiddenGems.length > 0)
      tabs.push({ id: 'hiddenGems', label: t.v3.hiddenGems, items: rails.hiddenGems });
    if (rails.recentlyPlayed.length > 0)
      tabs.push({ id: 'recent', label: t.sections.recentlyPlayed, items: rails.recentlyPlayed });
    return tabs;
  }, [rails, t]);

  const [activeTab, setActiveTab] = useState<ShelfTab>('recommended');
  const currentTab = availableTabs.find((tab) => tab.id === activeTab) || availableTabs[0];

  const telegramHref = settings.telegramHandle
    ? `https://t.me/${settings.telegramHandle.replace(/^@/, '')}`
    : '';
  const instagramHref = settings.instagramHandle
    ? `https://instagram.com/${settings.instagramHandle.replace(/^@/, '')}`
    : '';
  const emailHref = settings.contactEmail ? `mailto:${settings.contactEmail}` : '';
  const youtubeHref = settings.youtubeUrl?.trim() || '';
  const soundcloudHref = settings.soundcloudUrl?.trim() || '';

  const faqItems = language === 'ru' ? FAQ_RU : FAQ_EN;
  const placements = Array.isArray(settings.placements) ? settings.placements : [];

  return (
    <>
      {/* Discovery Shelf (Trending / New Releases / Recently Played / Recommended) */}
      {currentTab && currentTab.items.length > 0 && (
        <section className="record-shelf border-t border-white/[0.08] py-12">
          <div className="mx-auto w-[min(92%,1420px)] sm:w-[min(88%,1420px)]">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {availableTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={currentTab.id === tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`rounded-xl px-3.5 py-2 text-xs font-bold transition-all cursor-pointer ${
                      currentTab.id === tab.id
                        ? 'bg-[#b82721] text-[#fff7e9]'
                        : 'border border-white/10 bg-[#151111] text-zinc-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="shelf-covers no-scrollbar">
              {currentTab.items.map((beat) => (
                <div key={beat.id} className="min-w-0 snap-start">
                  <BeatCard
                    beat={beat}
                    queue={currentTab.items}
                    onSelectTag={onSelectTag}
                    onOpenLicenseModal={onOpenLicenseModal}
                    onOpenBeatPage={onOpenBeatPage}
                    onOpenFreeDemo={onOpenFreeDemo}
                    onLikesChanged={onLikesChanged}
                  />
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Custom Beat Banner */}
      <section id="custom-score" className="border-t border-white/[0.08] py-12">
        <div className="mx-auto w-[min(92%,1420px)] sm:w-[min(88%,1420px)]">
          <div className="flex flex-col items-start justify-between gap-6 rounded-3xl border border-[#84352b] bg-[#151111] p-6 sm:flex-row sm:items-center sm:p-8">
            <div className="space-y-2 max-w-2xl">
              <span className="inline-flex items-center gap-1.5 font-mono-tech text-[11px] font-semibold tracking-[0.2em] text-[#cab38b] uppercase">
                <Sliders className="h-3.5 w-3.5" /> {t.sections.customBannerSub}
              </span>
              <h2 className="font-poster text-2xl sm:text-3xl font-bold text-white">
                {t.sections.customBannerTitle}
              </h2>
              <p className="text-sm text-zinc-400 leading-relaxed">{t.sections.customBannerDesc}</p>
            </div>
            <button
              type="button"
              onClick={onOpenCustomBeat}
              className="btn-accent shrink-0 rounded-xl px-6 py-3.5 text-sm font-bold cursor-pointer"
            >
              {t.sections.orderCustomBeat}
            </button>
          </div>
        </div>
      </section>

      {/* About Producer */}
      <section id="about" className="border-t border-white/[0.08] py-12">
        <div className="mx-auto w-[min(92%,1420px)] sm:w-[min(88%,1420px)]">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-center">
            <div className="lg:col-span-7 space-y-3">
              <span className="font-mono-tech text-[11px] tracking-[0.2em] text-[#cab38b] uppercase">
                {t.sections.aboutSub}
              </span>
              <h2 className="font-poster text-2xl sm:text-3xl font-bold text-white">
                {t.sections.aboutTitle}
              </h2>
              <p className="text-sm leading-relaxed text-zinc-300 max-w-2xl">
                {lang === 'ru' &&
                (!settings.aboutProducer ||
                  /^Independent producer crafting/i.test(settings.aboutProducer.trim()))
                  ? 'Независимый продюсер, создающий авторские инструменталы для артистов по всему миру. Чистое студийное звучание, пространство под вокал и прозрачные условия лицензирования.'
                  : settings.aboutProducer && !/dark trap|rage/i.test(settings.aboutProducer)
                  ? settings.aboutProducer
                  : 'Independent producer crafting original release-ready instrumentals built for vocal space and streaming clarity.'}
              </p>
            </div>

            <div className="lg:col-span-5 grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-white/[0.08] bg-[#151111] p-4">
                <p className="font-mono-tech text-2xl font-bold text-[#cab38b]">{activeBeats.length}</p>
                <p className="mt-1 text-xs text-zinc-400">{t.sections.aboutStatBeats}</p>
              </div>
              <div className="rounded-2xl border border-white/[0.08] bg-[#151111] p-4">
                <p className="font-mono-tech text-2xl font-bold text-white">24-bit</p>
                <p className="mt-1 text-xs text-zinc-400">{t.sections.aboutStatQuality}</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Placements (ONLY shown if real placements exist in Admin!) */}
      {placements.length > 0 && (
        <section id="placements" className="border-t border-white/[0.08] py-12">
          <div className="mx-auto w-[min(92%,1420px)] sm:w-[min(88%,1420px)]">
            <span className="font-mono-tech text-[11px] tracking-[0.2em] text-[#cab38b] uppercase">
              {t.sections.placementsSub}
            </span>
            <h2 className="font-poster mt-1 text-2xl sm:text-3xl font-bold text-white mb-6">
              {t.sections.placementsTitle}
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {placements.map((item) => (
                <a
                  key={item.id}
                  href={item.url || '#'}
                  target={item.url ? '_blank' : undefined}
                  rel={item.url ? 'noreferrer' : undefined}
                  className="group flex items-center gap-3.5 rounded-2xl border border-white/[0.08] bg-[#151111] p-4 hover:border-[#cab38b] transition-all"
                >
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/50 overflow-hidden">
                    {item.coverUrl ? (
                      <img src={item.coverUrl} alt={item.trackTitle} className="h-full w-full object-cover" />
                    ) : (
                      <Disc3 className="h-5 w-5 text-[#cab38b]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-display truncate text-sm font-bold text-white group-hover:text-[#f35b4f]">
                      {item.trackTitle}
                    </p>
                    <p className="truncate text-xs text-zinc-400">
                      {item.artist} {item.year ? `• ${item.year}` : ''}
                    </p>
                  </div>
                  {item.url && <ExternalLink className="h-4 w-4 text-zinc-500 group-hover:text-white shrink-0" />}
                </a>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* FAQ Accordion */}
      <section id="faq" className="border-t border-white/[0.08] py-12">
        <div className="mx-auto w-[min(92%,1420px)] sm:w-[min(88%,1420px)]">
          <div className="mb-6">
            <span className="font-mono-tech text-[11px] tracking-[0.2em] text-[#cab38b] uppercase">
              {t.sections.faqSub}
            </span>
            <h2 className="font-poster mt-1 text-2xl sm:text-3xl font-bold text-white">
              {t.sections.faqTitle}
            </h2>
          </div>

          <div className="space-y-2.5">
            {faqItems.map((item, idx) => {
              const open = openFaqIdx === idx;
              return (
                <div
                  key={idx}
                  className={`rounded-2xl border transition-colors ${
                    open ? 'border-[#84352b] bg-[#121318]' : 'border-white/[0.08] bg-[#151111]'
                  }`}
                >
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={'faq-answer-' + idx}
                    onClick={() => setOpenFaqIdx(open ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left cursor-pointer"
                  >
                    <span className="font-display text-sm font-semibold text-white">{item.q}</span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-200 ${
                        open ? 'rotate-180 text-[#cab38b]' : ''
                      }`}
                    />
                  </button>
                  <div className="faq-answer" id={'faq-answer-' + idx} aria-hidden={!open}>
                    <div><p>{item.a}</p></div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-4 text-center">
            <a
              href="/my-orders"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#cab38b] hover:underline underline-offset-4"
            >
              {lang === 'ru'
                ? 'Потеряли письмо или ссылку на заказ? Восстановить покупку →'
                : 'Lost your order email or download link? Restore purchase →'}
            </a>
          </div>
        </div>
      </section>

      {/* Public Direct Contacts (No Login Wall!) */}
      <section id="contact" className="border-t border-white/[0.08] py-12">
        <div className="mx-auto w-[min(92%,1420px)] sm:w-[min(88%,1420px)]">
          <div className="contact-strip flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="font-poster text-2xl font-bold text-white">
                {t.sections.contactTitle}
              </h2>
              <p className="mt-1.5 text-sm text-zinc-400 max-w-xl">{t.sections.contactDesc}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {telegramHref && (
                <a
                  href={telegramHref}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-accent inline-flex h-11 items-center gap-2 rounded-xl px-4 text-xs font-bold"
                >
                  <Send className="h-3.5 w-3.5" /> Telegram (@{settings.telegramHandle.replace(/^@/, '')})
                </a>
              )}
              {instagramHref && (
                <a
                  href={instagramHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 text-xs font-semibold text-white hover:bg-white/12"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Instagram (@{settings.instagramHandle.replace(/^@/, '')})
                </a>
              )}
              {emailHref && (
                <a
                  href={emailHref}
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-4 text-xs font-semibold text-zinc-200 hover:bg-white/10"
                >
                  <Mail className="h-3.5 w-3.5" /> {settings.contactEmail}
                </a>
              )}
              {youtubeHref && (
                <a
                  href={youtubeHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-4 text-xs font-semibold text-zinc-200 hover:bg-white/10"
                >
                  <Music2 className="h-3.5 w-3.5" /> YouTube
                </a>
              )}
              {soundcloudHref && (
                <a
                  href={soundcloudHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-4 text-xs font-semibold text-zinc-200 hover:bg-white/10"
                >
                  <Music2 className="h-3.5 w-3.5" /> SoundCloud
                </a>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Full Footer */}
      <footer className="house-footer border-t border-[#312b29] bg-[#0b0a0a] py-10">
        <div className="mx-auto w-[min(92%,1420px)] sm:w-[min(88%,1420px)]">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-4">
            <div className="md:col-span-2 space-y-3">
              <div className="inline-flex items-center gap-2.5">
                <MirayLogo size={34} withWordmark />
              </div>
              <p className="max-w-sm text-xs leading-relaxed text-[#afa79d]">
                {settings.tagline}
              </p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs text-zinc-400">
                {telegramHref && (
                  <a href={telegramHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-white">
                    <Send className="h-3 w-3 text-[#cab38b]" /> @{settings.telegramHandle.replace(/^@/, '')}
                  </a>
                )}
                {instagramHref && (
                  <a href={instagramHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-white">
                    <ExternalLink className="h-3 w-3 text-[#cab38b]" /> @{settings.instagramHandle.replace(/^@/, '')}
                  </a>
                )}
                {emailHref && (
                  <a href={emailHref} className="inline-flex items-center gap-1.5 hover:text-white">
                    <Mail className="h-3 w-3 text-[#cab38b]" /> {settings.contactEmail}
                  </a>
                )}
              </div>
            </div>

            <div>
              <p className="font-mono-tech text-[10px] font-semibold tracking-wider text-zinc-500 uppercase mb-3">
                {t.sections.footerNavigation}
              </p>
              <ul className="space-y-2 text-xs text-zinc-400">
                <li>
                  <a href="#catalog" className="hover:text-white">
                    {t.nav.catalog}
                  </a>
                </li>
                <li>
                  <a href="#licenses" className="hover:text-white">
                    {t.nav.licensing}
                  </a>
                </li>
                <li>
                  <button type="button" onClick={onOpenCustomBeat} className="hover:text-white cursor-pointer">
                    {t.nav.customBeat}
                  </button>
                </li>
                <li>
                  <a href="#faq" className="hover:text-white">
                    FAQ
                  </a>
                </li>
                <li>
                  <a href="#contact" className="hover:text-white">
                    {t.nav.contact}
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <p className="font-mono-tech text-[10px] font-semibold tracking-wider text-zinc-500 uppercase mb-3">
                {t.sections.footerLegal}
              </p>
              <ul className="space-y-2 text-xs text-zinc-400">
                {(['mp3', 'wav', 'stems', 'unlimited', 'exclusive'] as LicenseKey[]).map((key) => {
                  const labelRu: Record<LicenseKey, string> = {
                    mp3: 'Лицензия MP3 (PDF)',
                    wav: 'Лицензия WAV (PDF)',
                    stems: 'Лицензия Trackout Stems (PDF)',
                    unlimited: 'Безлимитная лицензия (PDF)',
                    exclusive: 'Эксклюзивный договор (PDF)',
                  };
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        onClick={() => setPreviewLicense(key)}
                        className="inline-flex items-center gap-1.5 hover:text-[#f35b4f] cursor-pointer"
                      >
                        <FileText className="h-3 w-3" />
                        <span>
                          {lang === 'ru' ? labelRu[key] : `${key.toUpperCase()} License (PDF)`}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>

          <div className="mt-8 flex flex-col items-center justify-between gap-2 border-t border-white/[0.06] pt-6 text-[11px] text-zinc-500 sm:flex-row">
            <span>
              © {new Date().getFullYear()} {settings.storeName} • {settings.producerLegalName || 'MIRAY'}
            </span>
            <span>{t.sections.footerRights}</span>
          </div>
        </div>
      </footer>

      <ContractPreviewModal licenseKey={previewLicense} onClose={() => setPreviewLicense(null)} />
    </>
  );
};
