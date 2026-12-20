import React, { useMemo, useState } from 'react';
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
import type { Beat, LicenseTier, StoreSettings } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { findSimilarBeatsClient } from '../utils/beatSearch';
import { formatMoney } from '../utils/cartDeals';
import { localizeLicenseTier, localizeMood } from '../utils/licenseI18n';
import { getDisplayBeatTags } from '../utils/taxonomy';
import { BeatCard } from './BeatCard';
import { WaveformCanvas } from './WaveformCanvas';

interface BeatDetailPageProps {
  beat: Beat | null;
  allBeats: Beat[];
  licenses: LicenseTier[];
  settings: StoreSettings;
  onBack: () => void;
  onSelectBeat: (beat: Beat) => void;
  onSelectTag: (tag: string) => void;
  onOpenLicenseModal: (beat: Beat) => void;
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
  const { addItem, isInCart, getSelectedLicense, setSelectedLicense, setIsOpen } = useCart();
  const { t, lang } = useLanguage();
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);

  const similarBeats = useMemo(
    () => (beat ? findSimilarBeatsClient(beat, allBeats, 4, new Set(), recentlyPlayedIds) : []),
    [beat, allBeats, recentlyPlayedIds]
  );

  if (!beat) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-24 text-center">
        <p className="font-mono-tech text-xs text-[#B9FF38] uppercase">404</p>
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
  const selectedKey = getSelectedLicense(beat.id);
  const cartEntry = isInCart(beat.id);
  const dropTime = getBeatDropTime(beat);
  const displayTags = getDisplayBeatTags(beat);
  const keyMarkers = (beat.markers || []).filter((m) => m.time > 0);

  const getPriceForTier = (key: LeaseLicenseKey) => beat.prices[key] ?? 29.99;

  const handleShare = () => {
    const url = `${window.location.origin}/beats/${beat.slug || beat.id}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    showToast(t.catalog.shareCopied, 'success');
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="mx-auto max-w-7xl px-4 pt-3 sm:pt-5 sm:px-6 lg:px-8"
      style={{
        paddingBottom: 'calc(var(--sticky-player-height, 0px) + 2.5rem + env(safe-area-inset-bottom, 0px))',
      }}
    >
      {/* Compact Breadcrumb Back */}
      <div className="mb-3 sm:mb-4 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#101014] px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{t.beatPage.backToCatalog}</span>
        </button>
        {beat.typeBeat && (
          <span className="rounded-lg border border-[#B9FF38]/25 bg-[#B9FF38]/10 px-2.5 py-1 font-mono-tech text-[10px] font-bold text-[#B9FF38] uppercase">
            {beat.typeBeat} Type Beat
          </span>
        )}
      </div>

      {/* Main Beat Card — Compact vertical rhythm so Add to Cart stays cleanly above StickyPlayer even on 1280×720 */}
      <div className="grid grid-cols-1 gap-5 lg:gap-7 lg:grid-cols-12 items-start">
        {/* Left: Compact Cover + Meta (capped height on laptops so right-hand CTA never gets pushed below the fold) */}
        <div className="lg:col-span-4 xl:col-span-5">
          <div className="mx-auto max-w-[340px] lg:max-w-[330px] xl:max-w-[390px] overflow-hidden rounded-3xl border border-white/10 bg-[#101014]">
            <div
              onClick={() => playBeat(beat, [beat, ...similarBeats])}
              className="relative aspect-square w-full cursor-pointer group"
            >
              <img
                src={beat.coverUrl}
                alt={beat.title}
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
              />
              <div className="absolute inset-0 flex items-center justify-center bg-black/35">
                <span
                  className={`flex h-14 w-14 items-center justify-center rounded-full shadow-2xl transition-transform group-hover:scale-105 ${
                    isThisPlaying ? 'bg-[#B9FF38] text-[#070709]' : 'bg-white text-zinc-950'
                  }`}
                >
                  {isThisPlaying ? (
                    <Pause className="h-5 w-5 fill-current" />
                  ) : (
                    <Play className="h-5 w-5 fill-current translate-x-0.5" />
                  )}
                </span>
              </div>
              {isSold && (
                <span className="absolute left-3.5 top-3.5 rounded-lg bg-rose-600 px-3 py-1 text-xs font-bold text-white uppercase">
                  {t.catalog.sold}
                </span>
              )}
            </div>

            {/* Metadata grid */}
            <div className="grid grid-cols-3 divide-x divide-white/10 border-t border-white/10 bg-black/35 text-center">
              <div className="py-2.5">
                <p className="font-mono-tech text-sm font-bold text-white">{beat.bpm}</p>
                <p className="font-mono-tech text-[10px] text-zinc-500 uppercase">BPM</p>
              </div>
              <div className="py-2.5">
                <p className="font-mono-tech text-sm font-bold text-white">{beat.musicalKey}</p>
                <p className="font-mono-tech text-[10px] text-zinc-500 uppercase">KEY</p>
              </div>
              <div className="py-2.5">
                <p className="font-mono-tech text-sm font-bold text-white">
                  {formatDuration(beat.duration)}
                </p>
                <p className="font-mono-tech text-[10px] text-zinc-500 uppercase">TIME</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Title, Player, Licenses & Primary Buy Bar (tightly stacked, NEVER pushed behind sticky player!) */}
        <div className="lg:col-span-8 xl:col-span-7 space-y-3.5">
          <div>
            <div className="flex flex-wrap items-center gap-2 font-mono-tech text-[11px] text-zinc-400">
              <span className="rounded-md bg-[#B9FF38]/12 border border-[#B9FF38]/25 px-2 py-0.5 font-semibold text-[#B9FF38] uppercase">
                {beat.genre}
              </span>
              <span>•</span>
              <span>{localizeMood(beat.mood, lang)}</span>
              {typeof beat.energy === 'number' && (
                <>
                  <span>•</span>
                  <span>Energy {beat.energy}/10</span>
                </>
              )}
              <span>•</span>
              <span>
                {t.beatPage.producedBy} {beat.producer || settings.producerLegalName || 'MIRAY'}
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                {beat.title}
              </h1>
              <div className="flex flex-wrap gap-1.5">
                {displayTags.slice(0, 6).map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => onSelectTag(tag)}
                    className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Interactive Waveform Player Box */}
          <div className="rounded-2xl border border-white/10 bg-[#101014] p-3 sm:p-3.5">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => playBeat(beat, [beat, ...similarBeats])}
                aria-label={isThisPlaying ? t.player.pause : t.player.play}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#B9FF38] text-[#070709] shadow-md hover:scale-105 transition-transform cursor-pointer"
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
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono-tech text-[11px] text-zinc-400">
              <span>{formatDuration(isCurrent ? currentTime : 0)}</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {dropTime !== null && (
                  <button
                    type="button"
                    onClick={() => playFromDrop(beat, [beat, ...similarBeats])}
                    className="inline-flex items-center gap-1 rounded-md border border-[#B9FF38]/35 bg-[#B9FF38]/12 px-2 py-0.5 text-[10px] font-bold text-[#B9FF38] hover:bg-[#B9FF38]/20 cursor-pointer"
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
                      className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
                    >
                      {m.label} {formatDuration(m.time)}
                    </button>
                  ))}
              </div>
              <span>{formatDuration(isCurrent && duration > 0 ? duration : beat.duration)}</span>
            </div>
          </div>

          {/* Quick License Selector */}
          {!isSold && (
            <div>
              <p className="mb-2 font-mono-tech text-[10px] text-zinc-400 uppercase tracking-wider">
                {t.beatPage.buyLicense}
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {leaseTiers.map((tier) => {
                  const key = tier.key as LeaseLicenseKey;
                  const price = getPriceForTier(key);
                  const active = selectedKey === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSelectedLicense(beat.id, key)}
                      className={`rounded-2xl border p-2.5 text-left transition-all cursor-pointer ${
                        active
                          ? 'border-[#B9FF38] bg-[#B9FF38]/10'
                          : 'border-white/10 bg-[#101014] hover:border-white/25'
                      }`}
                    >
                      <p className="font-display text-xs font-bold text-white truncate">{tier.name}</p>
                      <p className="font-mono-tech mt-0.5 text-sm font-bold text-[#B9FF38]">
                        {formatMoney(price)}
                      </p>
                      <p className="mt-0.5 text-[10px] text-zinc-400 truncate">{tier.format}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Primary Actions — ALWAYS positioned cleanly above StickyPlayer on 1280×720+ */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              data-testid="beat-detail-add-to-cart"
              disabled={isSold}
              onClick={() => {
                addItem(beat, selectedKey);
                showToast(`${t.catalog.addedToCart}: ${beat.title} (${selectedKey.toUpperCase()})`, 'success');
                setIsOpen(true);
              }}
              className="btn-accent inline-flex h-11 flex-1 min-w-[180px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-bold disabled:opacity-40 cursor-pointer"
            >
              <ShoppingBag className="h-4 w-4" />
              <span>
                {isSold
                  ? t.catalog.sold
                  : cartEntry
                  ? `${t.licensing.updateCart} • ${formatMoney(getPriceForTier(selectedKey))}`
                  : `${t.licensing.addToCart} • ${formatMoney(getPriceForTier(selectedKey))}`}
              </span>
            </button>

            {!isSold && (
              <button
                type="button"
                onClick={() => onOpenLicenseModal(beat)}
                className="inline-flex h-11 items-center justify-center rounded-xl border border-white/15 bg-[#101014] px-3.5 text-xs font-semibold text-zinc-200 hover:border-white/30 hover:text-white cursor-pointer"
              >
                {t.beatPage.detailsLink}
              </button>
            )}

            {beat.hasFreeDemo && !isSold && (
              <button
                type="button"
                onClick={() => onOpenFreeDemo(beat)}
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-[#B9FF38]/30 bg-[#B9FF38]/10 px-3.5 text-xs font-semibold text-[#B9FF38] hover:bg-[#B9FF38]/20 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>{t.beatPage.freeDemoBtn}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                addToQueue(beat);
                showToast(`${t.v3.addedToQueueToast}: ${beat.title}`, 'info');
              }}
              title={t.v3.addToQueue}
              aria-label={t.v3.addToQueue}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-[#101014] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
            >
              <ListPlus className="h-4 w-4" />
            </button>

            <button
              type="button"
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
              className={`inline-flex h-11 w-11 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                liked
                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-400'
                  : 'border-white/10 bg-[#101014] text-zinc-300 hover:border-white/25'
              }`}
            >
              <Heart className={`h-4 w-4 ${liked ? 'fill-rose-400' : ''}`} />
            </button>

            <button
              type="button"
              onClick={handleShare}
              aria-label={t.beatPage.share}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-[#101014] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
            >
              {copied ? <Check className="h-4 w-4 text-[#B9FF38]" /> : <Share2 className="h-4 w-4" />}
            </button>
          </div>

          {beat.description && (
            <div className="rounded-2xl border border-white/[0.08] bg-[#101014] p-3.5">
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
          <h2 className="font-display text-2xl font-bold text-white mb-5">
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
