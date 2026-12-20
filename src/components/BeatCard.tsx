import React from 'react';
import { Check, Download, Heart, ListPlus, Pause, Play, ShoppingBag, Zap } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { getBeatDropTime, usePlayer } from '../context/PlayerContext';
import { useToast } from '../context/ToastContext';
import type { Beat } from '../types/store';
import { formatMoney } from '../utils/cartDeals';
import { localizeMood } from '../utils/licenseI18n';
import { getDisplayBeatTags } from '../utils/taxonomy';

interface BeatCardProps {
  beat: Beat;
  queue: Beat[];
  onSelectTag: (tag: string) => void;
  onOpenLicenseModal: (beat: Beat) => void;
  onOpenBeatPage?: (beat: Beat) => void;
  onOpenFreeDemo?: (beat: Beat) => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

export const BeatCard: React.FC<BeatCardProps> = ({
  beat,
  queue,
  onSelectTag,
  onOpenLicenseModal,
  onOpenBeatPage,
  onOpenFreeDemo,
  onLikesChanged,
}) => {
  const { isFavorite, toggleFavorite } = useAuth();
  const { currentBeat, isPlaying, playBeat, playFromDrop, addToQueue } = usePlayer();
  const { isInCart, getDisplayPrice } = useCart();
  const { t, lang } = useLanguage();
  const { showToast } = useToast();

  const isCurrent = currentBeat?.id === beat.id;
  const isThisPlaying = isCurrent && isPlaying;
  const cartEntry = isInCart(beat.id);
  const isSold = beat.status === 'sold';
  const liked = isFavorite(beat.id);
  const displayPrice = getDisplayPrice(beat);
  const dropTime = getBeatDropTime(beat);
  const displayTags = getDisplayBeatTags(beat);

  const handleToggleFavorite = async (e: React.MouseEvent) => {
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
      className={`group flex flex-col overflow-hidden rounded-2xl border transition-all duration-200 ${
        isCurrent
          ? 'border-[#B9FF38]/45 bg-[#131418]'
          : 'border-white/[0.08] bg-[#101014] hover:border-white/20 hover:bg-[#141419]'
      }`}
    >
      {/* Artwork */}
      <div
        onClick={() => playBeat(beat, queue)}
        className="relative aspect-square w-full overflow-hidden bg-zinc-900 cursor-pointer"
      >
        <img
          src={beat.coverUrl}
          alt={beat.title}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
        />
        <div
          className={`absolute inset-0 flex items-center justify-center bg-black/45 transition-opacity ${
            isThisPlaying ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          <div
            className={`flex h-12 w-12 items-center justify-center rounded-full shadow-xl transition-transform group-hover:scale-105 ${
              isThisPlaying ? 'bg-[#B9FF38] text-[#070709]' : 'bg-white text-zinc-950'
            }`}
          >
            {isThisPlaying ? (
              <Pause className="h-5 w-5 fill-current" />
            ) : (
              <Play className="h-5 w-5 fill-current translate-x-0.5" />
            )}
          </div>
        </div>

        {/* Top badges */}
        <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5">
          {isSold ? (
            <span className="rounded-md bg-rose-600/90 px-2 py-0.5 text-[10px] font-bold tracking-wider text-white uppercase">
              {t.catalog.sold}
            </span>
          ) : beat.featured ? (
            <span className="rounded-md bg-[#B9FF38] px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#070709] uppercase">
              FEATURED
            </span>
          ) : null}
        </div>

        <div className="absolute right-2.5 top-2.5 rounded-md border border-white/10 bg-black/75 px-2 py-0.5 font-mono-tech text-[10px] font-medium text-zinc-200 backdrop-blur-md">
          {beat.bpm} BPM • {beat.musicalKey}
        </div>
      </div>

      {/* Info */}
      <div className="flex flex-1 flex-col justify-between p-3.5 sm:p-4">
        <div>
          <div className="flex items-center justify-between gap-2">
            <a
              href={`/beats/${beat.slug || beat.id}`}
              onClick={(e) => {
                if (onOpenBeatPage) {
                  e.preventDefault();
                  onOpenBeatPage(beat);
                }
              }}
              className="font-display truncate text-sm font-bold text-white hover:text-[#B9FF38] transition-colors"
            >
              {beat.title}
            </a>
            <button
              type="button"
              onClick={handleToggleFavorite}
              title={liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites}
              aria-label={liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites}
              aria-pressed={liked}
              className={`inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] transition-colors cursor-pointer ${
                liked
                  ? 'text-rose-400 bg-rose-500/10'
                  : 'text-zinc-500 hover:text-white hover:bg-white/5'
              }`}
            >
              <Heart className={`h-3.5 w-3.5 ${liked ? 'fill-rose-400' : ''}`} />
              {(beat.likesCount || 0) > 0 && (
                <span className="font-mono-tech text-[10px]">{beat.likesCount}</span>
              )}
            </button>
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            {beat.genre} • {localizeMood(beat.mood, lang)}
          </p>

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {displayTags.slice(0, 2).map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTag(tag);
                }}
                className="rounded-md bg-white/[0.05] px-2 py-0.5 text-[10px] text-zinc-400 hover:bg-white/15 hover:text-white cursor-pointer"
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
                title={t.v3.skipToDrop}
                className="inline-flex items-center gap-0.5 rounded-md border border-[#B9FF38]/30 bg-[#B9FF38]/10 px-1.5 py-0.5 font-mono-tech text-[10px] font-bold text-[#B9FF38] hover:bg-[#B9FF38]/20 cursor-pointer"
              >
                <Zap className="h-2.5 w-2.5" />
                <span>{t.v3.dropMarker}</span>
              </button>
            )}
          </div>
        </div>

        <div className="mt-3.5 flex items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              addToQueue(beat);
              showToast(`${t.v3.addedToQueueToast}: ${beat.title}`, 'info');
            }}
            title={t.v3.addToQueue}
            aria-label={t.v3.addToQueue}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
          >
            <ListPlus className="h-3.5 w-3.5" />
          </button>
          {beat.hasFreeDemo && !isSold && onOpenFreeDemo && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenFreeDemo(beat);
              }}
              title={t.catalog.freeDemo}
              aria-label={t.catalog.freeDemo}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={isSold}
            onClick={() => onOpenLicenseModal(beat)}
            className={`inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-all ${
              isSold
                ? 'cursor-not-allowed bg-white/5 text-zinc-500'
                : cartEntry
                ? 'bg-[#B9FF38]/15 text-[#B9FF38] border border-[#B9FF38]/35 hover:bg-[#B9FF38]/25 cursor-pointer'
                : 'btn-accent cursor-pointer'
            }`}
          >
            {isSold ? (
              t.catalog.sold
            ) : cartEntry ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span>
                  {t.catalog.inCart} ({cartEntry.licenseKey.toUpperCase()} • {formatMoney(displayPrice.price ?? 29.99)})
                </span>
              </>
            ) : displayPrice.isExclusive ? (
              <>
                <ShoppingBag className="h-3.5 w-3.5" />
                <span>{t.licensing.makeOffer}</span>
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
    </div>
  );
};
