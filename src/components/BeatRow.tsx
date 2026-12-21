import React, { useState } from 'react';
import { Check, Download, Heart, ListPlus, Pause, Play, Share2, ShoppingBag, Zap } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { getBeatDropTime, usePlayer } from '../context/PlayerContext';
import { useToast } from '../context/ToastContext';
import type { Beat } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { formatMoney } from '../utils/cartDeals';
import { getDisplayBeatTags } from '../utils/taxonomy';
import { WaveformCanvas } from './WaveformCanvas';

interface BeatRowProps {
  beat: Beat;
  index: number;
  queue: Beat[];
  onSelectTag: (tag: string) => void;
  onOpenLicenseModal: (beat: Beat) => void;
  onOpenBeatPage?: (beat: Beat) => void;
  onOpenFreeDemo?: (beat: Beat) => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

export const BeatRow: React.FC<BeatRowProps> = ({
  beat,
  index,
  queue,
  onSelectTag,
  onOpenLicenseModal,
  onOpenBeatPage,
  onOpenFreeDemo,
  onLikesChanged,
}) => {
  const { isFavorite, toggleFavorite } = useAuth();
  const { currentBeat, isPlaying, currentTime, duration, playBeat, playFromDrop, addToQueue, seekTo } =
    usePlayer();
  const { isInCart, getDisplayPrice } = useCart();
  const { lang, t } = useLanguage();
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);

  const isCurrent = currentBeat?.id === beat.id;
  const isThisPlaying = isCurrent && isPlaying;
  const progress = isCurrent && duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const cartEntry = isInCart(beat.id);
  const isSold = beat.status === 'sold';
  const liked = isFavorite(beat.id);
  const displayPrice = getDisplayPrice(beat);
  const dropTime = getBeatDropTime(beat);
  const displayTags = getDisplayBeatTags(beat);

  const handleShare = (e: React.MouseEvent) => {
    e.stopPropagation();
    const url = `${window.location.origin}/beats/${beat.slug || beat.id}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    showToast(t.catalog.shareCopied, 'success');
    setTimeout(() => setCopied(false), 1800);
  };

  const handleFavorite = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const wasLiked = liked;
    await toggleFavorite(beat.id, (cnt) => onLikesChanged?.(beat.id, cnt));
    showToast(
      wasLiked ? t.catalog.removedFromFavorites : t.catalog.addedToFavorites,
      wasLiked ? 'info' : 'success'
    );
  };

  return (
    <div
      onClick={() => playBeat(beat, queue)}
      className={`miray-track-row rounded-2xl group grid grid-cols-[auto_1fr_auto] md:grid-cols-[36px_minmax(195px,1.4fr)_minmax(160px,1.7fr)_72px_80px_56px_220px] items-center gap-2.5 sm:gap-3.5 px-2 sm:px-3 py-3 transition-colors cursor-pointer ${
        isCurrent ? 'is-current' : ''
      }`}
    >
      {/* Play Button (desktop left column) + Cover on mobile */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          playBeat(beat, queue);
        }}
        aria-label={`${isThisPlaying ? (lang === 'ru' ? 'Пауза' : 'Pause') : (lang === 'ru' ? 'Слушать' : 'Play')} ${beat.title}`}
        className={`hidden md:inline-flex h-10 w-9 items-center justify-center transition-colors cursor-pointer ${
          isCurrent ? 'text-[#f35b4f]' : 'text-[#e9dfcf] hover:text-[#f35b4f]'
        }`}
      >
        {isThisPlaying ? (
          <Pause className="h-[18px] w-[18px] fill-current" />
        ) : (
          <Play className="h-[18px] w-[18px] fill-current translate-x-0.5" />
        )}
      </button>

      {/* Mobile cover+play button */}
      <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-[3px] border border-white/10 bg-[#181413] md:hidden">
        <img
          src={beat.coverUrl}
          alt={beat.title}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover brightness-75"
        />
        <span
          className={`absolute inset-0 flex items-center justify-center ${
            isCurrent ? 'text-[#f35b4f]' : 'text-[#f2eade]'
          }`}
        >
          {isThisPlaying ? (
            <Pause className="h-4 w-4 fill-current drop-shadow" />
          ) : (
            <Play className="h-4 w-4 fill-current translate-x-0.5 drop-shadow" />
          )}
        </span>
        <span className="sr-only">
          {lang === 'ru' ? `Трек ${index + 1}` : `Track ${index + 1}`}
        </span>
      </div>

      {/* Cover (desktop) + Title & Meta */}
      <div className="flex min-w-0 items-center gap-3.5">
        <div className="relative hidden md:block h-13 w-13 shrink-0 overflow-hidden rounded-[3px] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)] bg-[#181413]">
          <img
            src={beat.coverUrl}
            alt={beat.title}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
          {isThisPlaying && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/50">
              <div className="flex items-end gap-[2px] h-3.5">
                <span className="eq-bar-1 w-[2.5px] h-full rounded-full bg-[#e44337]" />
                <span className="eq-bar-2 w-[2.5px] h-full rounded-full bg-[#cab38b]" />
                <span className="eq-bar-3 w-[2.5px] h-full rounded-full bg-[#e44337]" />
              </div>
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <a
              href={`/beats/${beat.slug || beat.id}`}
              onClick={(e) => {
                e.stopPropagation();
                if (onOpenBeatPage) {
                  e.preventDefault();
                  onOpenBeatPage(beat);
                }
              }}
              className={`truncate text-[15px] sm:text-[16px] font-bold tracking-[0.02em] transition-colors ${
                isCurrent ? 'text-[#f35b4f]' : 'text-[#f2eade] hover:text-[#f35b4f]'
              }`}
            >
              {beat.title}
            </a>
            {isSold && (
              <span className="rounded-[3px] bg-[#af201f]/25 border border-[#e44337]/40 px-1.5 py-0.5 text-[10px] font-bold text-[#ffb5ad] uppercase">
                {t.catalog.sold}
              </span>
            )}
            {beat.hasFreeDemo && !isSold && (
              <span className="hidden sm:inline-block rounded-[3px] border border-[#cab38b]/35 bg-[#cab38b]/10 px-1.5 py-0.5 font-mono-tech text-[9px] font-bold text-[#cab38b] uppercase">
                DEMO
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] text-[#afa79d] hidden md:inline">{beat.genre}</span>
            <span className="text-[12px] text-[#afa79d] md:hidden font-mono-tech tracking-[-0.02em]">
              {beat.bpm} BPM · {beat.musicalKey}
            </span>
            {displayTags.slice(0, 2).map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTag(tag);
                }}
                className="hidden lg:inline-block rounded-[3px] border border-[#312b29] bg-[#161211] px-1.5 py-0.5 text-[10px] text-[#afa79d] transition-colors hover:border-[#cab38b]/50 hover:text-[#f2eade] cursor-pointer"
              >
                #{tag}
              </button>
            ))}
            {dropTime !== null && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  playFromDrop(beat, queue);
                }}
                title={`${t.v3.skipToDrop} (${formatDuration(dropTime)})`}
                className="inline-flex items-center gap-0.5 rounded-[3px] border border-[#6e3a32] bg-[#271311] px-1.5 py-0.5 font-mono-tech text-[10px] font-bold text-[#cab38b] hover:border-[#e44337] hover:text-[#fff7e9] cursor-pointer"
              >
                <Zap className="h-2.5 w-2.5 text-[#e44337]" />
                <span>{t.v3.dropMarker}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Inline Interactive Waveform */}
      <div className="hidden md:block px-1">
        <WaveformCanvas
          peaks={beat.waveform}
          progress={progress}
          isActive={isCurrent}
          height={36}
          barWidth={2}
          barGap={2}
          dropTime={dropTime}
          markers={beat.markers}
          duration={isCurrent && duration > 0 ? duration : beat.duration}
          onSeek={(ratio) => {
            if (isCurrent) {
              seekTo(ratio);
            } else {
              playBeat(beat, queue, ratio);
            }
          }}
        />
      </div>

      {/* BPM */}
      <div className="hidden md:block font-mono-tech text-[13px] text-[#d9cfc5] text-center whitespace-nowrap">
        {beat.bpm} <span className="text-[11px] text-[#a79c94]">BPM</span>
      </div>

      {/* Key */}
      <div className="hidden md:block font-mono-tech text-[13px] text-[#d9cfc5] text-center whitespace-nowrap">
        {beat.musicalKey}
      </div>

      {/* Duration */}
      <div className="hidden md:block font-mono-tech text-[13px] text-[#afa79d] text-center whitespace-nowrap">
        {formatDuration(beat.duration)}
      </div>

      {/* Actions */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-end gap-1 sm:gap-1.5"
      >
        <button
          type="button"
          onClick={() => {
            addToQueue(beat);
            showToast(`${t.v3.addedToQueueToast}: ${beat.title}`, 'info');
          }}
          title={t.v3.addToQueue}
          aria-label={t.v3.addToQueue}
          className="hidden xl:inline-flex h-9 w-9 items-center justify-center rounded-[4px] text-[#a99f99] transition-colors hover:bg-white/[0.05] hover:text-[#f2eade] cursor-pointer"
        >
          <ListPlus className="h-4 w-4" />
        </button>

        {beat.hasFreeDemo && !isSold && onOpenFreeDemo && (
          <button
            type="button"
            onClick={() => onOpenFreeDemo(beat)}
            title={t.catalog.freeDemo}
            aria-label={t.catalog.freeDemo}
            className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-[4px] text-[#a99f99] transition-colors hover:bg-white/[0.05] hover:text-[#cab38b] cursor-pointer"
          >
            <Download className="h-4 w-4" />
          </button>
        )}

        <button
          type="button"
          onClick={handleFavorite}
          title={liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites}
          aria-label={liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites}
          aria-pressed={liked}
          className={`inline-flex h-9 w-9 items-center justify-center rounded-[4px] transition-colors cursor-pointer ${
            liked ? 'text-[#ef5145]' : 'text-[#a99f99] hover:text-[#ef5145]'
          }`}
        >
          <Heart className={`h-[18px] w-[18px] ${liked ? 'fill-[#ef5145]' : ''}`} />
        </button>

        <button
          type="button"
          onClick={handleShare}
          title={t.beatPage.share}
          aria-label={t.beatPage.share}
          className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-[4px] text-[#a99f99] transition-colors hover:bg-white/[0.05] hover:text-[#f2eade] cursor-pointer"
        >
          {copied ? (
            <Check className="h-4 w-4 text-[#cab38b]" />
          ) : (
            <Share2 className="h-3.5 w-3.5" />
          )}
        </button>

        <button
          type="button"
          disabled={isSold}
          onClick={() => onOpenLicenseModal(beat)}
          className={`inline-flex h-10 items-center gap-1.5 sm:gap-2 rounded-[4px] px-2.5 sm:px-3.5 text-[13px] sm:text-[14px] font-semibold transition-all whitespace-nowrap ${
            isSold
              ? 'cursor-not-allowed border border-[#312b29] bg-[#161211] text-[#7a7169]'
              : cartEntry
              ? 'border border-[#e44337] bg-[#461c19] text-[#ffece7] hover:bg-[#b42621] cursor-pointer'
              : 'btn-night-price cursor-pointer'
          }`}
        >
          {isSold ? (
            t.catalog.sold
          ) : cartEntry ? (
            <>
              <Check className="h-3.5 w-3.5 text-[#ff7768]" />
              <span>{formatMoney(displayPrice.price ?? 29.99)}</span>
              <span className="hidden sm:inline font-mono-tech text-[10px] uppercase text-[#cab38b]">
                {cartEntry.licenseKey}
              </span>
            </>
          ) : displayPrice.isExclusive ? (
            <>
              <ShoppingBag className="h-4 w-4 text-[#ff7768]" />
              <span>{t.catalog.makeOfferShort}</span>
            </>
          ) : (
            <>
              <ShoppingBag className="h-4 w-4 text-[#ff7768]" />
              <span>{formatMoney(displayPrice.price ?? 29.99)}</span>
              {displayPrice.licenseKey !== 'mp3' && (
                <span className="hidden sm:inline rounded bg-black/30 px-1 py-0.5 font-mono-tech text-[9px] uppercase text-[#cab38b]">
                  {displayPrice.licenseKey}
                </span>
              )}
            </>
          )}
        </button>
      </div>
    </div>
  );
};
