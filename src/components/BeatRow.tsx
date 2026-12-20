import React, { useState } from 'react';
import { Check, Download, Heart, ListPlus, Play, Share2, ShoppingBag, Zap } from 'lucide-react';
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
      className={`group grid grid-cols-[auto_1fr_auto] md:grid-cols-[44px_minmax(190px,1.4fr)_minmax(180px,1.8fr)_72px_76px_64px_228px] items-center gap-3 rounded-2xl border px-3 py-2.5 transition-all cursor-pointer ${
        isCurrent
          ? 'border-[#B9FF38]/40 bg-[#B9FF38]/[0.04]'
          : 'border-white/[0.07] bg-[#101014] hover:border-white/20 hover:bg-[#141419]'
      }`}
    >
      {/* Cover + Play */}
      <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-zinc-900">
        <img
          src={beat.coverUrl}
          alt={beat.title}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
        <div
          className={`absolute inset-0 flex items-center justify-center bg-black/55 transition-opacity ${
            isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {isThisPlaying ? (
            <div className="flex items-end gap-[2px] h-3.5">
              <span className="eq-bar-1 w-[3px] h-full rounded-full bg-[#B9FF38]" />
              <span className="eq-bar-2 w-[3px] h-full rounded-full bg-[#B9FF38]/80" />
              <span className="eq-bar-3 w-[3px] h-full rounded-full bg-[#B9FF38]" />
            </div>
          ) : isCurrent ? (
            <Play className="h-4 w-4 text-[#B9FF38] fill-[#B9FF38] translate-x-0.5" />
          ) : (
            <Play className="h-4 w-4 text-white fill-white translate-x-0.5" />
          )}
        </div>
        <span className="sr-only">
          {lang === 'ru' ? `Трек ${index + 1}` : `Track ${index + 1}`}
        </span>
      </div>

      {/* Title & Tags */}
      <div className="min-w-0">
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
            className={`font-display truncate text-sm font-semibold transition-colors ${
              isCurrent ? 'text-[#B9FF38]' : 'text-white hover:text-[#B9FF38]'
            }`}
          >
            {beat.title}
          </a>
          {isSold && (
            <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300 uppercase">
              {t.catalog.sold}
            </span>
          )}
          {beat.hasFreeDemo && !isSold && (
            <span className="hidden sm:inline-block rounded bg-[#B9FF38]/12 border border-[#B9FF38]/25 px-1.5 py-0.5 text-[9px] font-bold text-[#B9FF38] uppercase">
              DEMO
            </span>
          )}
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-zinc-400 md:hidden font-mono-tech">
            {beat.bpm} BPM • {beat.musicalKey}
          </span>
          {displayTags.slice(0, 3).map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectTag(tag);
              }}
              className="rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-zinc-400 transition-colors hover:bg-white/15 hover:text-white cursor-pointer"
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
              className="inline-flex items-center gap-0.5 rounded-md border border-[#B9FF38]/30 bg-[#B9FF38]/10 px-1.5 py-0.5 font-mono-tech text-[10px] font-bold text-[#B9FF38] hover:bg-[#B9FF38]/20 cursor-pointer"
            >
              <Zap className="h-2.5 w-2.5" />
              <span>{t.v3.dropMarker}</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Interactive Waveform */}
      <div className="hidden md:block px-2">
        <WaveformCanvas
          peaks={beat.waveform}
          progress={progress}
          isActive={isCurrent}
          height={34}
          barWidth={2.5}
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
      <div className="hidden md:block font-mono-tech text-xs text-zinc-300 text-center">
        {beat.bpm}
        <span className="block text-[10px] text-zinc-500">BPM</span>
      </div>

      {/* Key */}
      <div className="hidden md:block font-mono-tech text-xs text-zinc-300 text-center">
        {beat.musicalKey}
        <span className="block text-[10px] text-zinc-500">KEY</span>
      </div>

      {/* Duration */}
      <div className="hidden md:block font-mono-tech text-xs text-zinc-400 text-center">
        {formatDuration(beat.duration)}
      </div>

      {/* Actions */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-end gap-1.5"
      >
        <button
          type="button"
          onClick={() => {
            addToQueue(beat);
            showToast(`${t.v3.addedToQueueToast}: ${beat.title}`, 'info');
          }}
          title={t.v3.addToQueue}
          aria-label={t.v3.addToQueue}
          className="hidden lg:inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
        >
          <ListPlus className="h-3.5 w-3.5" />
        </button>
        {beat.hasFreeDemo && !isSold && onOpenFreeDemo && (
          <button
            type="button"
            onClick={() => onOpenFreeDemo(beat)}
            title={t.catalog.freeDemo}
            aria-label={t.catalog.freeDemo}
            className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={handleFavorite}
          title={liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites}
          aria-label={liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites}
          aria-pressed={liked}
          className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
            liked
              ? 'border-rose-500/40 bg-rose-500/15 text-rose-400'
              : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:bg-white/10 hover:text-white'
          }`}
        >
          <Heart className={`h-3.5 w-3.5 ${liked ? 'fill-rose-400' : ''}`} />
        </button>

        <button
          type="button"
          onClick={handleShare}
          title={t.beatPage.share}
          aria-label={t.beatPage.share}
          className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-[#B9FF38]" />
          ) : (
            <Share2 className="h-3.5 w-3.5" />
          )}
        </button>

        <button
          type="button"
          disabled={isSold}
          onClick={() => onOpenLicenseModal(beat)}
          className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-all whitespace-nowrap ${
            isSold
              ? 'cursor-not-allowed bg-white/5 text-zinc-500'
              : cartEntry
              ? 'border border-[#B9FF38]/35 bg-[#B9FF38]/15 text-[#B9FF38] hover:bg-[#B9FF38]/25 cursor-pointer'
              : 'btn-accent cursor-pointer'
          }`}
        >
          {isSold ? (
            t.catalog.sold
          ) : cartEntry ? (
            <>
              <Check className="h-3.5 w-3.5" />
              <span>{formatMoney(displayPrice.price ?? 29.99)}</span>
              <span className="font-mono-tech text-[9px] uppercase opacity-80">
                {cartEntry.licenseKey}
              </span>
            </>
          ) : displayPrice.isExclusive ? (
            <>
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>{t.catalog.makeOfferShort}</span>
            </>
          ) : (
            <>
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>{formatMoney(displayPrice.price ?? 29.99)}</span>
              {displayPrice.licenseKey !== 'mp3' && (
                <span className="rounded bg-black/20 px-1 py-0.5 font-mono-tech text-[9px] uppercase">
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
