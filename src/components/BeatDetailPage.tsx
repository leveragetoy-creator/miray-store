import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  Heart,
  ListPlus,
  Pause,
  Play,
  Share2,
  ShoppingBag,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart, type LeaseLicenseKey } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { getBeatDropTime, usePlayer } from '../context/PlayerContext';
import { useToast } from '../context/ToastContext';
import type { Beat, LicenseKey, LicenseTier, StoreSettings } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { BASE_LEASE_ORDER, getValidTierPrice, shortLicenseTag } from '../utils/beatPricing';
import { findSimilarBeatsClient } from '../utils/beatSearch';
import { formatMoney } from '../utils/cartDeals';
import { localizeLicenseTier, localizeMood } from '../utils/licenseI18n';
import { getDisplayBeatTags } from '../utils/taxonomy';
import { BeatCard } from './BeatCard';
import { WaveformCanvas } from './WaveformCanvas';
import { BeatCover } from './BeatCover';

interface BeatDetailPageProps {
  beat: Beat | null;
  allBeats: Beat[];
  licenses: LicenseTier[];
  settings: StoreSettings;
  onBack: () => void;
  onSelectBeat: (beat: Beat) => void;
  onSelectTag: (tag: string) => void;
  onOpenLicenseModal: (beat: Beat, initialLicenseKey?: LicenseKey) => void;
  onOpenFreeDemo: (beat: Beat) => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

export const BeatDetailPage: React.FC<BeatDetailPageProps> = ({
  beat,
  allBeats,
  licenses,
  settings,
  onBack,
  onSelectBeat,
  onSelectTag,
  onOpenLicenseModal,
  onOpenFreeDemo,
  onLikesChanged,
}) => {
  const { isFavorite, toggleFavorite } = useAuth();
  const {
    currentBeat,
    isPlaying,
    currentTime,
    duration,
    recentlyPlayedIds,
    playBeat,
    playFromDrop,
    playBeatAtSeconds,
    addToQueue,
    seekTo,
  } = usePlayer();
  const { addItem, isInCart, getSelectedLicense, globalLicense, setIsOpen } = useCart();
  const { t, lang } = useLanguage();
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);

  const resolveInitialDetailKey = (): LeaseLicenseKey => {
    if (!beat) return 'mp3';
    const inCart = isInCart(beat.id);
    if (inCart) return inCart.licenseKey;
    const pref = getSelectedLicense(beat.id);
    if (getValidTierPrice(beat, pref) !== null) return pref;
    for (const k of BASE_LEASE_ORDER) {
      if (getValidTierPrice(beat, k) !== null) return k;
    }
    return 'mp3';
  };
  const [selectedKey, setSelectedKey] = useState<LeaseLicenseKey>(resolveInitialDetailKey);

  useEffect(() => {
    setSelectedKey(resolveInitialDetailKey());
  }, [beat?.id, globalLicense, isInCart, getSelectedLicense]);

  const similarBeats = useMemo(
    () => (beat ? findSimilarBeatsClient(beat, allBeats, 4, new Set(), recentlyPlayedIds) : []),
    [beat, allBeats, recentlyPlayedIds]
  );

  if (!beat) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-24 text-center">
        <p className="font-mono-tech text-xs text-[var(--gold)] uppercase">404</p>
        <h1 className="font-display mt-2 text-3xl font-bold text-white">{t.beatPage.notFoundTitle}</h1>
        <p className="mt-2 text-sm text-zinc-400">{t.beatPage.notFoundDesc}</p>
        <button
          type="button"
          onClick={onBack}
          className="btn-accent mt-6 inline-flex items-center gap-2 rounded-xl px-5 py-3 text-xs font-bold cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t.beatPage.backToCatalog}</span>
        </button>
      </div>
    );
  }

  const isCurrent = currentBeat?.id === beat.id;
  const isThisPlaying = isCurrent && isPlaying;
  const progress = isCurrent && duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const liked = isFavorite(beat.id);
  const isSold = beat.status === 'sold';
  const leaseTiers = licenses
    .filter((l) => l.key !== 'exclusive')
    .map((tier) => localizeLicenseTier(tier, lang));
  const cartEntry = isInCart(beat.id);
  const dropTime = getBeatDropTime(beat);
  const displayTags = getDisplayBeatTags(beat);
  const keyMarkers = (beat.markers || []).filter((m) => m.time > 0);

  const getPriceForTier = (key: LeaseLicenseKey) => getValidTierPrice(beat, key);
  const selectedPrice = getPriceForTier(selectedKey);
  const isSelectedUnavailable = !isSold && selectedPrice === null;
  const cartTierPrice = cartEntry ? getPriceForTier(cartEntry.licenseKey) : null;
  const isReplacingCartTier = Boolean(
    cartEntry && cartEntry.licenseKey !== selectedKey && !isSelectedUnavailable
  );

  const handleShare = async () => {
    const url = `${window.location.origin}/beats/${beat.slug || beat.id}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      showToast(lang === 'ru' ? 'Не удалось скопировать ссылку' : 'Could not copy the link', 'error');
      return;
    }
    setCopied(true);
    showToast(t.catalog.shareCopied, 'success');
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="mr-library-page mr-detail mx-auto max-w-7xl px-4 pt-3 sm:pt-5 sm:px-6 lg:px-8"
      style={{
        paddingBottom: 'calc(var(--sticky-player-height, 0px) + 2.5rem + env(safe-area-inset-bottom, 0px))',
      }}
    >
      {/* Compact Breadcrumb Back */}
      <div className="mb-3 sm:mb-4 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{t.beatPage.backToCatalog}</span>
        </button>
        {beat.typeBeat && (
          <span className="rounded-lg border border-[#84352b] bg-[#2c1614] px-2.5 py-1 font-mono-tech text-[10px] font-bold text-[var(--gold)] uppercase">
            {beat.typeBeat} Type Beat
          </span>
        )}
      </div>

      {/* Main Beat Card — Compact vertical rhythm so Add to Cart stays cleanly above StickyPlayer even on 1280×720 */}
      <div className="grid grid-cols-1 gap-5 lg:gap-7 lg:grid-cols-12 items-start">
        {/* Left: Compact Cover + Meta (capped height on laptops so right-hand CTA never gets pushed below the fold) */}
        <div className="lg:col-span-4 xl:col-span-5">
          <div className="mr-detail-art">
            <button type="button" className="mr-artwork" aria-label={isThisPlaying ? t.player.pause : t.player.play}
              onClick={() => playBeat(beat, [beat, ...similarBeats])}>
              <BeatCover beat={beat} variant="detail" size={624} eager alt={beat.title} />
              <span className="mr-round-play" data-playing={isThisPlaying}>
                {isThisPlaying ? <Pause size={21} fill="currentColor" /> : <Play size={21} fill="currentColor" />}
              </span>
              {isSold && <span className="mr-label">{t.catalog.sold}</span>}
            </button>
            {/* Metadata grid */}
            <div className="grid grid-cols-3 divide-x divide-white/10 border-t border-[var(--border-warm)] bg-black/35 text-center">
              <div className="py-2.5">
                <p className="font-vhs text-[15px] text-white">{beat.bpm}</p>
                <p className="font-vhs text-[11px] text-zinc-500 uppercase">BPM</p>
              </div>
              <div className="py-2.5">
                <p className="font-vhs text-[15px] text-white">{beat.musicalKey}</p>
                <p className="font-vhs text-[11px] text-zinc-500 uppercase">{t.catalog.colKey}</p>
              </div>
              <div className="py-2.5">
                <p className="font-vhs text-[15px] text-white">
                  {formatDuration(beat.duration)}
                </p>
                <p className="font-vhs text-[11px] text-zinc-500 uppercase">{t.catalog.colTime}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Title, Player, Licenses & Primary Buy Bar (tightly stacked, NEVER pushed behind sticky player!) */}
        <div className="lg:col-span-8 xl:col-span-7 space-y-3.5">
          <div>
            <div className="flex flex-wrap items-center gap-2 font-mono-tech text-[11px] text-zinc-400">
              <span className="rounded-md bg-[#2c1614] border border-[#84352b] px-2 py-0.5 font-semibold text-[var(--gold)] uppercase">
                {beat.genre}
              </span>
              <span>•</span>
              <span>{localizeMood(beat.mood, lang)}</span>
              {typeof beat.energy === 'number' && (
                <>
                  <span>•</span>
                  <span>{lang === 'ru' ? 'Энергия' : 'Energy'} {beat.energy}/10</span>
                </>
              )}
              <span>•</span>
              <span>
                {t.beatPage.producedBy} {beat.producer || settings.producerLegalName || 'MIRAY'}
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <h1 className="mr-detail-heading">
                {beat.title}
              </h1>
              <div className="flex flex-wrap gap-1.5">
                {displayTags.slice(0, 6).map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => onSelectTag(tag)}
                    className="rounded-lg border border-[var(--border-warm)] bg-white/[0.04] px-2 py-0.5 text-[11px] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Interactive Waveform Player Box */}
          <div className="mr-console">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => playBeat(beat, [beat, ...similarBeats])}
                aria-label={isThisPlaying ? t.player.pause : t.player.play}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] shadow-md hover:scale-105 transition-transform cursor-pointer"
              >
                {isThisPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="h-4 w-4 fill-current translate-x-0.5" />
                )}
              </button>
              <div className="flex-1 min-w-0">
                <WaveformCanvas
                  peaks={beat.waveform}
                  progress={progress}
                  isActive={isCurrent}
                  height={40}
                  barWidth={3}
                  barGap={2}
                  dropTime={dropTime}
                  markers={beat.markers}
                  duration={isCurrent && duration > 0 ? duration : beat.duration}
                  onSeek={(ratio) => {
                    if (isCurrent) seekTo(ratio);
                    else playBeat(beat, [beat, ...similarBeats], ratio);
                  }}
                />
              </div>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-vhs text-[13px] text-zinc-400">
              <span className="inline-block min-w-[4.5ch]">{formatDuration(isCurrent ? currentTime : 0)}</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {dropTime !== null && (
                  <button
                    type="button"
                    onClick={() => playFromDrop(beat, [beat, ...similarBeats])}
                    className="inline-flex items-center gap-1 rounded-md border border-[#84352b] bg-[#2c1614] px-2 py-0.5 text-[10px] font-bold text-[var(--gold)] hover:bg-[#2c1614] cursor-pointer"
                  >
                    <Zap className="h-3 w-3" />
                    <span>
                      {t.v3.skipToDrop} ({formatDuration(dropTime)})
                    </span>
                  </button>
                )}
                {keyMarkers
                  .filter((m) => m.type !== 'drop')
                  .slice(0, 4)
                  .map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => playBeatAtSeconds(beat, m.time, [beat, ...similarBeats])}
                      className="rounded-md border border-[var(--border-warm)] bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
                    >
                      {m.label} {formatDuration(m.time)}
                    </button>
                  ))}
              </div>
              <span className="inline-block min-w-[4.5ch] text-right">{formatDuration(isCurrent && duration > 0 ? duration : beat.duration)}</span>
            </div>
          </div>

          {/* Quick License Selector */}
          {!isSold && (
            <div>
              <p className="mb-2 font-mono-tech text-[10px] text-zinc-400 uppercase tracking-wider">
                {t.beatPage.buyLicense}
              </p>
              <div className="mr-tiers">
                {leaseTiers.map((tier) => {
                  const key = tier.key as LeaseLicenseKey;
                  const price = getPriceForTier(key);
                  const unavailable = price === null;
                  const active = selectedKey === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={unavailable}
                      onClick={() => !unavailable && setSelectedKey(key)}
                      aria-pressed={active}
                      className={unavailable ? 'opacity-45 cursor-not-allowed' : undefined}
                    >
                      <p className="text-xs font-bold">{tier.name}</p>
                      <p className="font-mono-tech mt-0.5 text-sm font-bold text-[var(--gold)]">
                        {unavailable
                          ? lang === 'ru'
                            ? 'Пока недоступно'
                            : 'Currently unavailable'
                          : formatMoney(price)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-zinc-400">{tier.format}</p>
                    </button>
                  );
                })}
              </div>
              {beat.tierFulfillment?.[selectedKey] === 'manual_extra' &&
                (selectedKey === 'wav' || selectedKey === 'stems' || selectedKey === 'unlimited') && (
                <p
                  data-testid="beat-detail-manual-delivery-note"
                  className="mt-2 rounded-lg border border-[var(--gold)]/30 bg-[var(--bg-surface)] px-3 py-2 text-[11px] leading-snug text-zinc-200"
                >
                  {selectedKey === 'wav'
                    ? lang === 'ru'
                      ? 'MP3 без тегов и именной PDF откроются автоматически после подтверждения оплаты владельцем. Мастер WAV продюсер отправит отдельно на почту из заказа.'
                      : 'Clean MP3 and your personalized PDF unlock automatically after owner payment confirmation. The producer will separately email the Master WAV to your order email.'
                    : selectedKey === 'unlimited'
                    ? lang === 'ru'
                      ? 'MP3 без тегов и PDF Unlimited откроются автоматически после подтверждения оплаты владельцем. Мастер WAV и архив дорожек (ZIP) продюсер отправит отдельно на почту из заказа.'
                      : 'Clean MP3 and your Unlimited PDF unlock automatically after owner payment confirmation. The producer will separately email the Master WAV and Stems ZIP to your order email.'
                    : lang === 'ru'
                    ? 'MP3 без тегов и именной PDF откроются автоматически после подтверждения оплаты владельцем. Мастер WAV и архив дорожек (ZIP) продюсер отправит отдельно на почту из заказа.'
                    : 'Clean MP3 and your personalized PDF unlock automatically after owner payment confirmation. The producer will separately email the Master WAV and Stems ZIP to your order email.'}
                </p>
              )}
            </div>
          )}

          {/* Primary Actions — ALWAYS positioned cleanly above StickyPlayer on 1280×720+ */}
          {!isSold && isReplacingCartTier && cartEntry && cartTierPrice !== null && (
            <p
              data-testid="beat-detail-replace-notice"
              className="rounded-lg border border-[var(--gold)]/45 bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] text-[var(--fg)]"
            >
              {lang === 'ru'
                ? `В корзине: ${shortLicenseTag(cartEntry.licenseKey, lang)} (${formatMoney(cartTierPrice)}) → заменится на ${shortLicenseTag(selectedKey, lang)} (${formatMoney(selectedPrice!)})`
                : `In cart: ${shortLicenseTag(cartEntry.licenseKey, lang)} (${formatMoney(cartTierPrice)}) → replaces with ${shortLicenseTag(selectedKey, lang)} (${formatMoney(selectedPrice!)})`}
            </p>
          )}
          <div className="mr-purchase flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 pt-1">
            <button
              type="button"
              data-testid="beat-detail-add-to-cart"
              data-selected-tier={selectedKey}
              disabled={isSold || isSelectedUnavailable}
              onClick={() => {
                if (isSelectedUnavailable) {
                  showToast(
                    lang === 'ru'
                      ? 'Этот тариф пока недоступен для выбранного бита.'
                      : 'This license tier is currently unavailable for this beat.',
                    'error'
                  );
                  return;
                }
                addItem(beat, selectedKey);
                showToast(`${t.catalog.addedToCart}: ${beat.title} (${selectedKey.toUpperCase()})`, 'success');
                setIsOpen(true);
              }}
              className="btn-accent inline-flex h-11 w-full sm:w-auto sm:flex-1 sm:min-w-[200px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-bold disabled:opacity-40 cursor-pointer"
            >
              <ShoppingBag className="h-4 w-4 shrink-0" />
              <span className="truncate">
                {isSold
                  ? t.catalog.sold
                  : isSelectedUnavailable
                  ? lang === 'ru'
                    ? 'Пока недоступно'
                    : 'Currently unavailable'
                  : isReplacingCartTier
                  ? `${lang === 'ru' ? 'Заменить на' : 'Replace with'} ${shortLicenseTag(selectedKey, lang)} • ${formatMoney(selectedPrice!)}`
                  : cartEntry
                  ? `${t.licensing.updateCart} • ${formatMoney(selectedPrice!)}`
                  : `${t.licensing.addToCart} • ${formatMoney(selectedPrice!)}`}
              </span>
            </button>

            <div
              data-testid="beat-detail-secondary-actions"
              className="flex w-full sm:w-auto items-center gap-1.5 sm:gap-2"
            >
              {!isSold && (
                <button
                  type="button"
                  data-testid="beat-detail-compare-btn"
                  onClick={() => onOpenLicenseModal(beat, selectedKey)}
                  className="inline-flex h-11 flex-1 sm:flex-none min-w-0 items-center justify-center rounded-xl border border-white/15 bg-[var(--bg-surface)] px-2.5 sm:px-3.5 text-xs font-semibold text-zinc-200 hover:border-white/30 hover:text-white cursor-pointer"
                >
                  <span className="truncate">{t.beatPage.detailsLink}</span>
                </button>
              )}

              {beat.hasFreeDemo && !isSold && (
                <button
                  type="button"
                  onClick={() => onOpenFreeDemo(beat)}
                  className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#84352b] bg-[#2c1614] px-3 text-xs font-semibold text-[var(--gold)] hover:bg-[#2c1614] cursor-pointer"
                >
                  <Download className="h-4 w-4 shrink-0" />
                  <span className="hidden sm:inline">{t.beatPage.freeDemoBtn}</span>
                </button>
              )}

              <button
                type="button"
                data-testid="beat-detail-queue-btn"
                onClick={() => {
                  addToQueue(beat);
                  showToast(`${t.v3.addedToQueueToast}: ${beat.title}`, 'info');
                }}
                title={t.v3.addToQueue}
                aria-label={t.v3.addToQueue}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
              >
                <ListPlus className="h-4 w-4" />
              </button>

              <button
                type="button"
                data-testid="beat-detail-favorite-btn"
                onClick={async () => {
                  const wasLiked = liked;
                  await toggleFavorite(beat.id, (cnt) => onLikesChanged?.(beat.id, cnt));
                  showToast(
                    wasLiked ? t.catalog.removedFromFavorites : t.catalog.addedToFavorites,
                    wasLiked ? 'info' : 'success'
                  );
                }}
                aria-label={liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites}
                aria-pressed={liked}
                className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                  liked
                    ? 'border-rose-500/40 bg-rose-500/15 text-[var(--red)]'
                    : 'border-[var(--border-warm)] bg-[var(--bg-surface)] text-zinc-300 hover:border-white/25'
                }`}
              >
                <Heart className={`h-4 w-4 ${liked ? 'fill-[var(--red)]' : ''}`} />
              </button>

              <button
                type="button"
                data-testid="beat-detail-share-btn"
                onClick={handleShare}
                aria-label={t.beatPage.share}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
              >
                {copied ? <Check className="h-4 w-4 text-[var(--gold)]" /> : <Share2 className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {beat.description && (
            <div className="mr-description">
              <p className="font-mono-tech text-[10px] text-zinc-500 uppercase">
                {t.beatPage.description}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-zinc-300">{beat.description}</p>
            </div>
          )}
        </div>
      </div>

      {/* Similar Beats */}
      {similarBeats.length > 0 && (
        <section className="mt-12 border-t border-white/[0.08] pt-8">
          <h2 className="mr-section-head mb-5">
            {t.sections.similarBeats}
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {similarBeats.map((sim) => (
              <BeatCard
                key={sim.id}
                beat={sim}
                queue={[beat, ...similarBeats]}
                onSelectTag={onSelectTag}
                onOpenLicenseModal={onOpenLicenseModal}
                onOpenBeatPage={onSelectBeat}
                onOpenFreeDemo={onOpenFreeDemo}
                onLikesChanged={onLikesChanged}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
