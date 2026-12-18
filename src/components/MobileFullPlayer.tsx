import React, { useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Heart,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Share2,
  ShoppingBag,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { usePlayer } from '../context/PlayerContext';
import { useToast } from '../context/ToastContext';
import type { Beat } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { formatMoney } from '../utils/cartDeals';
import { WaveformCanvas } from './WaveformCanvas';

interface MobileFullPlayerProps {
  onOpenLicenseModal: (beat: Beat) => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

export const MobileFullPlayer: React.FC<MobileFullPlayerProps> = ({
  onOpenLicenseModal,
  onLikesChanged,
}) => {
  const { isFavorite, toggleFavorite } = useAuth();
  const { getDisplayPrice } = useCart();
  const { t } = useLanguage();
  const { showToast } = useToast();
  const {
    currentBeat,
    queue,
    isPlaying,
    currentTime,
    duration,
    isShuffle,
    repeatMode,
    fullscreenOpen,
    setFullscreenOpen,
    playBeat,
    togglePlay,
    seekTo,
    next,
    prev,
    toggleShuffle,
    cycleRepeatMode,
  } = usePlayer();

  const [showQueue, setShowQueue] = useState(false);
  const [copied, setCopied] = useState(false);
  const touchStartYRef = useRef<number | null>(null);

  if (!fullscreenOpen || !currentBeat) return null;

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const displayPrice = getDisplayPrice(currentBeat);
  const liked = isFavorite(currentBeat.id);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartYRef.current === null) return;
    const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current;
    if (endY - touchStartYRef.current > 80) {
      setFullscreenOpen(false);
    }
    touchStartYRef.current = null;
  };

  const handleShare = () => {
    const url = `${window.location.origin}/beats/${currentBeat.slug || currentBeat.id}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    showToast(t.catalog.shareCopied, 'success');
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="fixed inset-0 z-[75] flex flex-col bg-[#070709] px-5 pt-4 pb-safe overflow-y-auto"
    >
      {/* Top Drag Handle & Header */}
      <div className="flex items-center justify-between pb-4">
        <button
          type="button"
          onClick={() => setFullscreenOpen(false)}
          aria-label={t.player.collapse}
          className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-zinc-300"
        >
          <ChevronDown className="h-5 w-5" />
        </button>

        <div className="text-center">
          <div className="mx-auto mb-1 h-1 w-9 rounded-full bg-white/20" />
          <span className="font-mono-tech text-[10px] tracking-[0.2em] text-zinc-400 uppercase">
            NOW PLAYING
          </span>
        </div>

        <button
          type="button"
          onClick={() => setShowQueue((v) => !v)}
          aria-label={t.player.queue}
          className={`inline-flex h-11 w-11 items-center justify-center rounded-2xl border transition-colors ${
            showQueue
              ? 'border-[#B9FF38]/40 bg-[#B9FF38]/15 text-[#B9FF38]'
              : 'border-white/10 bg-white/5 text-zinc-300'
          }`}
        >
          <ListMusic className="h-5 w-5" />
        </button>
      </div>

      {showQueue ? (
        <div className="flex-1 overflow-y-auto space-y-2 pb-6">
          <h3 className="font-display text-sm font-bold text-white uppercase tracking-wider mb-3">
            {t.player.queue} ({queue.length})
          </h3>
          {queue.map((beat) => {
            const active = beat.id === currentBeat.id;
            return (
              <button
                key={beat.id}
                type="button"
                onClick={() => {
                  playBeat(beat, queue);
                  setShowQueue(false);
                }}
                className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left ${
                  active
                    ? 'border-[#B9FF38]/40 bg-[#B9FF38]/10'
                    : 'border-white/10 bg-[#101014]'
                }`}
              >
                <img src={beat.coverUrl} alt={beat.title} className="h-12 w-12 rounded-xl object-cover" />
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-sm font-bold ${active ? 'text-[#B9FF38]' : 'text-white'}`}>
                    {beat.title}
                  </p>
                  <p className="font-mono-tech text-xs text-zinc-400">
                    {beat.bpm} BPM • {beat.musicalKey}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-1 flex-col justify-between pb-6 max-w-md mx-auto w-full">
          {/* Large Cover */}
          <div className="mx-auto w-full max-w-[320px] aspect-square overflow-hidden rounded-3xl border border-white/10 bg-zinc-900 shadow-2xl">
            <img
              src={currentBeat.coverUrl}
              alt={currentBeat.title}
              className="h-full w-full object-cover"
            />
          </div>

          {/* Info + Favorite/Share */}
          <div className="mt-6 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-display truncate text-2xl font-bold text-white">
                {currentBeat.title}
              </h2>
              <p className="mt-1 font-mono-tech text-xs text-zinc-400">
                {currentBeat.genre} • {currentBeat.bpm} BPM • {currentBeat.musicalKey}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  await toggleFavorite(currentBeat.id, (cnt) => onLikesChanged?.(currentBeat.id, cnt));
                }}
                aria-label="Favorite"
                className={`inline-flex h-11 w-11 items-center justify-center rounded-2xl border ${
                  liked
                    ? 'border-rose-500/40 bg-rose-500/15 text-rose-400'
                    : 'border-white/10 bg-white/5 text-zinc-300'
                }`}
              >
                <Heart className={`h-5 w-5 ${liked ? 'fill-rose-400' : ''}`} />
              </button>
              <button
                type="button"
                onClick={handleShare}
                aria-label="Share"
                className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-zinc-300"
              >
                {copied ? <Check className="h-5 w-5 text-[#B9FF38]" /> : <Share2 className="h-5 w-5" />}
              </button>
            </div>
          </div>

          {/* Interactive Waveform */}
          <div className="mt-5">
            <WaveformCanvas
              peaks={currentBeat.waveform}
              progress={progress}
              isActive={true}
              height={46}
              barWidth={3}
              barGap={2}
              onSeek={seekTo}
            />
            <div className="mt-1.5 flex justify-between font-mono-tech text-[11px] text-zinc-400">
              <span>{formatDuration(currentTime)}</span>
              <span>{formatDuration(duration || currentBeat.duration)}</span>
            </div>
          </div>

          {/* Transport */}
          <div className="mt-5 flex items-center justify-between px-2">
            <button
              type="button"
              onClick={toggleShuffle}
              aria-label={t.player.shuffle}
              className={`inline-flex h-11 w-11 items-center justify-center rounded-xl ${
                isShuffle ? 'text-[#B9FF38]' : 'text-zinc-400'
              }`}
            >
              <Shuffle className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={prev}
              aria-label="Previous"
              className="inline-flex h-12 w-12 items-center justify-center rounded-2xl text-white"
            >
              <SkipBack className="h-6 w-6" />
            </button>

            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="flex h-16 w-16 items-center justify-center rounded-full bg-[#B9FF38] text-[#070709] shadow-xl"
            >
              {isPlaying ? (
                <Pause className="h-7 w-7 fill-current" />
              ) : (
                <Play className="h-7 w-7 fill-current translate-x-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={next}
              aria-label="Next"
              className="inline-flex h-12 w-12 items-center justify-center rounded-2xl text-white"
            >
              <SkipForward className="h-6 w-6" />
            </button>

            <button
              type="button"
              onClick={cycleRepeatMode}
              aria-label="Repeat"
              className={`inline-flex h-11 w-11 items-center justify-center rounded-xl ${
                repeatMode !== 'off' ? 'text-[#B9FF38]' : 'text-zinc-400'
              }`}
            >
              {repeatMode === 'one' ? (
                <Repeat1 className="h-5 w-5" />
              ) : (
                <Repeat className="h-5 w-5" />
              )}
            </button>
          </div>

          {/* Buy Button */}
          <button
            type="button"
            disabled={currentBeat.status === 'sold'}
            onClick={() => {
              setFullscreenOpen(false);
              onOpenLicenseModal(currentBeat);
            }}
            className="btn-accent mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-sm font-bold disabled:opacity-40"
          >
            <ShoppingBag className="h-4 w-4" />
            <span>
              {currentBeat.status === 'sold'
                ? t.catalog.sold
                : `${t.beatPage.buyLicense} — ${formatMoney(displayPrice.price)}`}
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
