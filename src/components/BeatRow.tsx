import React, { useState } from 'react';
import { Check, Download, Heart, Pause, Play, Share2, ShoppingBag } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { usePlayer } from '../context/PlayerContext';
import type { Beat } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { formatMoney } from '../utils/cartDeals';
import { WaveformCanvas } from './WaveformCanvas';

interface BeatRowProps {
  beat: Beat;
  index: number;
  queue: Beat[];
  onSelectTag: (tag: string) => void;
  onOpenLicenseModal: (beat: Beat) => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

export const BeatRow: React.FC<BeatRowProps> = ({
  beat,
  index,
  queue,
  onSelectTag,
  onOpenLicenseModal,
  onLikesChanged,
}) => {
  const { isFavorite, toggleFavorite } = useAuth();
  const { currentBeat, isPlaying, currentTime, duration, playBeat, seekTo } = usePlayer();
  const { isInCart } = useCart();
  const [copied, setCopied] = useState(false);

  const isCurrent = currentBeat?.id === beat.id;
  const isThisPlaying = isCurrent && isPlaying;
  const progress = isCurrent && duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const cartEntry = isInCart(beat.id);
  const isSold = beat.status === 'sold';
  const liked = isFavorite(beat.id);

  const handleShare = (e: React.MouseEvent) => {
    e.stopPropagation();
    const url = `${window.location.origin}/?beat=${beat.id}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      onClick={() => playBeat(beat, queue)}
      className={`group grid grid-cols-[auto_1fr_auto] md:grid-cols-[44px_minmax(190px,1.4fr)_minmax(180px,1.8fr)_72px_76px_64px_204px] items-center gap-3 rounded-2xl border px-3 py-2.5 transition-all cursor-pointer ${
        isCurrent
          ? 'border-white/35 bg-white/[0.06]'
          : 'border-white/[0.07] bg-[#101013] hover:border-white/20 hover:bg-[#151518]'
      }`}
    >
      {/* Index / Cover + Play */}
      <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-zinc-900">
        <img src={beat.coverUrl} alt={beat.title} className="h-full w-full object-cover" />
        <div
          className={`absolute inset-0 flex items-center justify-center bg-black/55 transition-opacity ${
            isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {isThisPlaying ? (
            <div className="flex items-end gap-[2px] h-3.5">
              <span className="eq-bar-1 w-[3px] h-full rounded-full bg-white" />
              <span className="eq-bar-2 w-[3px] h-full rounded-full bg-zinc-300" />
              <span className="eq-bar-3 w-[3px] h-full rounded-full bg-white" />
            </div>
          ) : isCurrent ? (
            <Pause className="h-4 w-4 text-white fill-white" />
          ) : (
            <Play className="h-4 w-4 text-white fill-white translate-x-0.5" />
          )}
        </div>
        <span className="sr-only">Track {index + 1}</span>
      </div>

      {/* Title & Tags */}
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h3 className="font-display truncate text-sm font-semibold text-white">
            {beat.title}
          </h3>
          {isSold && (
            <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300 uppercase">
              SOLD
            </span>
          )}
          {beat.freeDownload && !isSold && (
            <span className="hidden sm:inline-block rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">
              FREE MP3
            </span>
          )}
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-zinc-400 md:hidden font-mono-tech">
            {beat.bpm} BPM • {beat.musicalKey}
          </span>
          {beat.tags.slice(0, 3).map((tag) => (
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
        </div>
      </div>

      {/* Inline Interactive Waveform (desktop & tablet) */}
      <div className="hidden md:block px-2">
        <WaveformCanvas
          peaks={beat.waveform}
          progress={progress}
          isActive={isCurrent}
          height={34}
          barWidth={2.5}
          barGap={2}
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
        {beat.freeDownload && (
          <a
            href={beat.audioUrl}
            download={`${beat.title.replace(/\s+/g, '_')}_Tagged_Preview.wav`}
            title="Download tagged demo preview"
            className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
          </a>
        )}

        <button
          type="button"
          onClick={() => toggleFavorite(beat.id, (cnt) => onLikesChanged?.(beat.id, cnt))}
          title={liked ? 'Remove from Favorites' : 'Save to Favorites'}
          aria-label={liked ? 'Remove from Favorites' : 'Save to Favorites'}
          className={`inline-flex h-8 w-8 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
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
          title="Copy direct link to beat"
          className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-400" />
          ) : (
            <Share2 className="h-3.5 w-3.5" />
          )}
        </button>

        <button
          type="button"
          disabled={isSold}
          onClick={() => onOpenLicenseModal(beat)}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-all ${
            isSold
              ? 'cursor-not-allowed bg-white/5 text-zinc-500'
              : cartEntry
              ? 'border border-emerald-500/35 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 cursor-pointer'
              : 'bg-white text-zinc-950 hover:bg-zinc-200 cursor-pointer'
          }`}
        >
          {isSold ? (
            'Sold'
          ) : cartEntry ? (
            <>
              <Check className="h-3.5 w-3.5" />
              <span>Added</span>
            </>
          ) : (
            <>
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>{formatMoney(beat.prices.mp3)}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
