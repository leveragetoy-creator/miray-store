import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Heart,
  Pause,
  Play,
  Share2,
  ShoppingBag,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { getBeatDropTime, usePlayer } from '../context/PlayerContext';
import { useToast } from '../context/ToastContext';
import type { Beat, LicenseKey } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { formatMoney } from '../utils/cartDeals';
import { getDisplayBeatTags } from '../utils/taxonomy';
import { AudioVisualizer } from './AudioVisualizer';
import { BeatCover } from './BeatCover';
import { WaveformCanvas } from './WaveformCanvas';

interface DiscoverPageProps {
  beats: Beat[];
  onBack: () => void;
  onOpenLicenseModal: (beat: Beat, initialLicenseKey?: LicenseKey) => void;
  onOpenBeatPage: (beat: Beat) => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

export const DiscoverPage: React.FC<DiscoverPageProps> = ({
  beats,
  onBack,
  onOpenLicenseModal,
  onOpenBeatPage,
  onLikesChanged,
}) => {
  const { t, lang } = useLanguage();
  const { showToast } = useToast();
  const { isFavorite, toggleFavorite } = useAuth();
  const { getDisplayPrice } = useCart();
  const {
    currentBeat,
    isPlaying,
    currentTime,
    duration,
    analyserNode,
    visualizerMode,
    playBeat,
    playFromDrop,
    seekTo,
  } = usePlayer();

  const activeBeats = useMemo(() => beats.filter((b) => b.status === 'active'), [beats]);
  const [index, setIndex] = useState(0);
  const [hasInteracted, setHasInteracted] = useState(false);
  const [copied, setCopied] = useState(false);
  const [heartPulse, setHeartPulse] = useState(false);

  const touchStartYRef = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);

  const beat = activeBeats[index] || null;

  const goTo = (nextIdx: number) => {
    if (activeBeats.length === 0) return;
    const wrapped = (nextIdx + activeBeats.length) % activeBeats.length;
    setIndex(wrapped);
    // Only auto-play on swipe/next if the user has already initiated audio playback!
    if (hasInteracted) {
      const target = activeBeats[wrapped];
      if (target) playBeat(target, activeBeats);
    }
  };

  if (!beat) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center">
        <p className="text-sm text-zinc-400">{t.catalog.noResultsTitle}</p>
        <button
          type="button"
          onClick={onBack}
          className="btn-accent mt-4 inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold cursor-pointer"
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
  const displayPrice = getDisplayPrice(beat);
  const dropTime = getBeatDropTime(beat);
  const tags = getDisplayBeatTags(beat);

  const handlePlayToggle = () => {
    setHasInteracted(true);
    playBeat(beat, activeBeats);
  };

  const handleFavorite = async () => {
    const wasLiked = liked;
    await toggleFavorite(beat.id, (cnt) => onLikesChanged?.(beat.id, cnt));
    showToast(
      wasLiked ? t.catalog.removedFromFavorites : t.catalog.addedToFavorites,
      wasLiked ? 'info' : 'success'
    );
  };

  const handleCoverTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 320) {
      // Double-tap cover -> add to favorites
      if (!liked) {
        handleFavorite();
      }
      setHeartPulse(true);
      setTimeout(() => setHeartPulse(false), 600);
      lastTapRef.current = 0;
    } else {
      lastTapRef.current = now;
      handlePlayToggle();
    }
  };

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
      className="mr-library-page mr-discover"
      style={{
        paddingBottom: 'calc(var(--sticky-player-height, 0px) + 1.5rem + env(safe-area-inset-bottom, 0px))',
      }}
      onTouchStart={(e) => {
        touchStartYRef.current = (e.target as Element).closest('[role="slider"]') ? null : e.touches[0]?.clientY ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchStartYRef.current === null) return;
        const dy = (e.changedTouches[0]?.clientY ?? touchStartYRef.current) - touchStartYRef.current;
        touchStartYRef.current = null;
        if (dy < -55) goTo(index + 1);
        else if (dy > 55) goTo(index - 1);
      }}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{t.beatPage.backToCatalog}</span>
        </button>

        <div data-testid="discover-counter" className="mr-reel-count" aria-live="polite">
          {index + 1} / {activeBeats.length}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => goTo(index - 1)}
            aria-label={t.v3.discoverPrev}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
          >
            <ChevronUp className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => goTo(index + 1)}
            aria-label={t.v3.discoverNext}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="mr-reel"><div style={{ transform: `scaleX(${(index + 1) / activeBeats.length})` }} /></div>
      <div className="mr-discover-layout">
        <button type="button" className="mr-artwork" aria-label={isThisPlaying ? t.player.pause : t.player.play}
          onClick={handleCoverTap}>
          <BeatCover key={beat.id} beat={beat} variant="detail" size={624} eager alt={beat.title} />
          <span className="mr-round-play" data-playing={isThisPlaying}>
            {isThisPlaying ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" />}
          </span>
          {heartPulse && <Heart className="mr-heart" size={76} fill="currentColor" />}
          <span className="mr-label">{beat.genre}</span>
          <span className="mr-discount">{beat.bpm} BPM · {beat.musicalKey}</span>
        </button>

        {/* Info + Visualizer + Waveform */}
        <div className="mr-discover-info">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <button
                type="button"
                onClick={() => onOpenBeatPage(beat)}
                className="mr-detail-heading text-left"
              >
                {beat.title}
              </button>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {tags.slice(0, 4).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[10px] text-zinc-300"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            </div>

            {dropTime !== null && (
              <button
                type="button"
                onClick={() => {
                  setHasInteracted(true);
                  playFromDrop(beat, activeBeats);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#84352b] bg-[#2c1614] px-2.5 py-1.5 font-mono-tech text-[10px] font-bold text-[var(--gold)] cursor-pointer"
              >
                <Zap className="h-3 w-3" />
                <span>{t.v3.skipToDrop}</span>
              </button>
            )}
          </div>

          {/* Live Audio Visualizer */}
          <div className="mr-console">
            <AudioVisualizer
              analyser={analyserNode}
              fallbackPeaks={beat.waveform}
              progress={progress}
              isPlaying={isThisPlaying}
              mode={visualizerMode}
              height={46}
            />
            <div className="mt-1.5">
              <WaveformCanvas
                peaks={beat.waveform}
                progress={progress}
                isActive={isCurrent}
                height={26}
                barWidth={2.5}
                barGap={2}
                dropTime={dropTime}
                markers={beat.markers}
                duration={isCurrent && duration > 0 ? duration : beat.duration}
                onSeek={(ratio) => {
                  setHasInteracted(true);
                  if (isCurrent) seekTo(ratio);
                  else playBeat(beat, activeBeats, ratio);
                }}
              />
            </div>
            <div className="mt-2 flex justify-between gap-2 text-center font-mono-tech text-[11px] text-zinc-400">
              <span>{formatDuration(isCurrent ? currentTime : 0)}</span>
              <span>{t.v3.discoverHintSwipe}</span>
              <span>{formatDuration(isCurrent && duration > 0 ? duration : beat.duration)}</span>
            </div>
          </div>

          {/* Actions Row */}
          <div className="mr-purchase flex items-center gap-2">
            <button
              type="button"
              onClick={handleFavorite}
              aria-label={liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites}
              aria-pressed={liked}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border cursor-pointer ${
                liked
                  ? 'border-rose-500/40 bg-rose-500/15 text-[var(--red)]'
                  : 'border-[var(--border-warm)] bg-white/[0.04] text-zinc-300 hover:text-white'
              }`}
            >
              <Heart className={`h-4 w-4 ${liked ? 'fill-[var(--red)]' : ''}`} />
            </button>

            <button
              type="button"
              onClick={handleShare}
              aria-label={t.beatPage.share}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border-warm)] bg-white/[0.04] text-zinc-300 hover:text-white cursor-pointer"
            >
              {copied ? <Check className="h-4 w-4 text-[var(--gold)]" /> : <Share2 className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => onOpenLicenseModal(beat, displayPrice.licenseKey)}
              className="btn-accent flex h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold cursor-pointer"
            >
              <ShoppingBag className="h-4 w-4" />
              <span>
                {displayPrice.isUnavailable
                  ? lang === 'ru'
                    ? 'Пока недоступно'
                    : 'Currently unavailable'
                  : displayPrice.isExclusive
                  ? t.catalog.makeOfferShort
                  : `${t.licensing.addToCart} • ${formatMoney(displayPrice.price!)}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
