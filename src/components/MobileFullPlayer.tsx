import React, { useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  GripVertical,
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
  Timer,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { getBeatDropTime, usePlayer, type VisualizerMode } from '../context/PlayerContext';
import { useToast } from '../context/ToastContext';
import type { Beat } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { formatMoney } from '../utils/cartDeals';
import { AudioVisualizer } from './AudioVisualizer';
import { ModalPortal } from './ModalPortal';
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
    visualizerMode,
    analyserNode,
    quickPreviewActive,
    quickPreviewRemaining,
    toggleQuickPreview,
    setVisualizerMode,
    setFullscreenOpen,
    playBeat,
    playFromDrop,
    togglePlay,
    seekTo,
    next,
    prev,
    toggleShuffle,
    cycleRepeatMode,
    removeFromQueue,
    reorderQueue,
  } = usePlayer();

  const [showQueue, setShowQueue] = useState(false);
  const [copied, setCopied] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const gestureRef = useRef<{ x: number; y: number } | null>(null);

  if (!fullscreenOpen || !currentBeat) return null;

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const displayPrice = getDisplayPrice(currentBeat);
  const liked = isFavorite(currentBeat.id);
  const dropTime = getBeatDropTime(currentBeat);

  // Non-intrusive swipe gestures on artwork zone (down = collapse, left = next, right = prev)
  const handleSwipeStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    if (!touch) return;
    gestureRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleSwipeEnd = (e: React.TouchEvent) => {
    if (!gestureRef.current) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - gestureRef.current.x;
    const dy = touch.clientY - gestureRef.current.y;
    gestureRef.current = null;

    if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) next();
      else prev();
    } else if (dy > 85 && Math.abs(dy) > Math.abs(dx) * 1.4) {
      setFullscreenOpen(false);
    }
  };

  const handleShare = () => {
    const url = `${window.location.origin}/beats/${currentBeat.slug || currentBeat.id}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    showToast(t.catalog.shareCopied, 'success');
    setTimeout(() => setCopied(false), 1800);
  };

  const handleFavorite = () => {
    const wasLiked = liked;
    toggleFavorite(currentBeat.id, (cnt) => onLikesChanged?.(currentBeat.id, cnt));
    showToast(
      wasLiked ? t.catalog.removedFromFavorites : t.catalog.addedToFavorites,
      wasLiked ? 'info' : 'success'
    );
  };

  const vizModes: { id: VisualizerMode; label: string }[] = [
    { id: 'waveform', label: t.player.vizWaveform },
    { id: 'spectrum', label: t.player.vizSpectrum },
    { id: 'circular', label: t.player.vizCircular },
    { id: 'minimal', label: t.player.vizMinimal },
  ];

  return (
    <ModalPortal isOpen={fullscreenOpen} onClose={() => setFullscreenOpen(false)} zIndexClass="z-[85]">
      <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#070709]">
        {/* Dynamic Blurred Cover Ambient Background */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          <img
            key={currentBeat.id}
            src={currentBeat.coverUrl}
            alt=""
            className="h-full w-full scale-125 object-cover opacity-28 blur-3xl transition-opacity duration-500"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#070709]/75 via-[#070709]/85 to-[#070709]" />
        </div>

        {/* Content */}
        <div className="relative z-10 flex flex-1 flex-col overflow-y-auto px-5 pt-4 pb-safe">
          {/* Top Header */}
          <div className="mx-auto flex w-full max-w-lg items-center justify-between pb-3 shrink-0">
            <button
              type="button"
              onClick={() => setFullscreenOpen(false)}
              aria-label={t.player.collapse}
              className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-white/12 bg-black/40 text-zinc-200 backdrop-blur-md cursor-pointer"
            >
              <ChevronDown className="h-5 w-5" />
            </button>

            <div className="text-center">
              <div className="mx-auto mb-1 h-1 w-9 rounded-full bg-white/25" />
              <span className="font-mono-tech text-[10px] tracking-[0.2em] text-[#B9FF38] uppercase">
                {t.player.nowPlaying}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowQueue((v) => !v)}
              aria-label={t.player.queue}
              className={`inline-flex h-11 w-11 items-center justify-center rounded-2xl border backdrop-blur-md transition-colors cursor-pointer ${
                showQueue
                  ? 'border-[#B9FF38]/50 bg-[#B9FF38]/15 text-[#B9FF38]'
                  : 'border-white/12 bg-black/40 text-zinc-200'
              }`}
            >
              <ListMusic className="h-5 w-5" />
            </button>
          </div>

          {showQueue ? (
            <div className="mx-auto flex-1 w-full max-w-lg overflow-y-auto space-y-2 pb-6">
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-display text-sm font-bold text-white uppercase tracking-wider">
                  {t.player.queue} ({queue.length})
                </h3>
                <span className="text-[11px] text-zinc-400">{t.player.dragHint}</span>
              </div>

              {queue.length === 0 ? (
                <p className="py-10 text-center text-xs text-zinc-500">{t.player.emptyQueue}</p>
              ) : (
                queue.map((beat, idx) => {
                  const active = beat.id === currentBeat.id;
                  return (
                    <div
                      key={beat.id}
                      draggable
                      onDragStart={() => setDragIdx(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIdx !== null && dragIdx !== idx) {
                          reorderQueue(dragIdx, idx);
                        }
                        setDragIdx(null);
                      }}
                      className={`flex items-center gap-2.5 rounded-2xl border p-2.5 transition-all ${
                        active
                          ? 'border-[#B9FF38]/45 bg-[#B9FF38]/10'
                          : 'border-white/10 bg-[#101014]/90'
                      }`}
                    >
                      <span className="cursor-grab text-zinc-500 px-1" aria-hidden="true">
                        <GripVertical className="h-4 w-4" />
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          playBeat(beat, queue);
                          setShowQueue(false);
                        }}
                        className="flex flex-1 items-center gap-3 min-w-0 text-left cursor-pointer"
                      >
                        <img
                          src={beat.coverUrl}
                          alt={beat.title}
                          className="h-11 w-11 rounded-xl object-cover shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p
                            className={`truncate text-sm font-bold ${
                              active ? 'text-[#B9FF38]' : 'text-white'
                            }`}
                          >
                            {beat.title}
                          </p>
                          <p className="font-mono-tech text-[11px] text-zinc-400">
                            {beat.bpm} BPM • {beat.musicalKey}
                          </p>
                        </div>
                      </button>
                      {!active && (
                        <button
                          type="button"
                          onClick={() => removeFromQueue(beat.id)}
                          aria-label={t.player.removeFromQueue}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-zinc-500 hover:bg-white/10 hover:text-white cursor-pointer"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="mx-auto flex flex-1 w-full max-w-md flex-col justify-between pb-6">
              {/* Swipeable Artwork + Visualizer Mode */}
              <div
                onTouchStart={handleSwipeStart}
                onTouchEnd={handleSwipeEnd}
                className="space-y-3"
              >
                <div className="mx-auto w-full max-w-[270px] sm:max-w-[300px] aspect-square overflow-hidden rounded-3xl border border-white/15 bg-zinc-900 shadow-2xl transition-all duration-300">
                  <img
                    key={currentBeat.id}
                    src={currentBeat.coverUrl}
                    alt={currentBeat.title}
                    className="h-full w-full object-cover animate-[fadeIn_240ms_ease-out]"
                  />
                </div>

                {/* Audio-Reactive Visualizer + Mode Switcher */}
                <div className="rounded-2xl border border-white/10 bg-black/45 p-2.5 backdrop-blur-md">
                  <AudioVisualizer
                    analyser={analyserNode}
                    isPlaying={isPlaying}
                    mode={visualizerMode}
                    fallbackPeaks={currentBeat.waveform}
                    progress={progress}
                    height={62}
                  />
                  <div className="mt-2 flex items-center justify-center gap-1">
                    {vizModes.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setVisualizerMode(m.id)}
                        className={`rounded-lg px-2 py-1 font-mono-tech text-[10px] font-semibold transition-all cursor-pointer ${
                          visualizerMode === m.id
                            ? 'bg-[#B9FF38] text-[#070709]'
                            : 'text-zinc-400 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Track Info + Heart/Share */}
              <div className="mt-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-display truncate text-xl sm:text-2xl font-bold text-white">
                    {currentBeat.title}
                  </h2>
                  <p className="mt-0.5 font-mono-tech text-xs text-zinc-300">
                    {currentBeat.genre} • {currentBeat.bpm} BPM • {currentBeat.musicalKey}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {dropTime !== null && (
                      <button
                        type="button"
                        onClick={() => playFromDrop(currentBeat)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#B9FF38]/35 bg-[#B9FF38]/15 px-2.5 py-1 font-mono-tech text-[10px] font-bold text-[#B9FF38] cursor-pointer"
                      >
                        <Zap className="h-3 w-3" />
                        <span>
                          {t.v3.skipToDrop} ({formatDuration(dropTime)})
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleQuickPreview(30)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono-tech text-[10px] font-bold cursor-pointer ${
                        quickPreviewActive
                          ? 'border-[#B9FF38] bg-[#B9FF38] text-[#070709]'
                          : 'border-white/15 bg-white/[0.06] text-zinc-200'
                      }`}
                    >
                      <Timer className="h-3 w-3" />
                      <span>
                        {quickPreviewActive
                          ? `${t.v3.quickPreviewActive}: ${quickPreviewRemaining}s`
                          : t.v3.quickPreview}
                      </span>
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleFavorite}
                    aria-label={liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites}
                    aria-pressed={liked}
                    className={`inline-flex h-11 w-11 items-center justify-center rounded-2xl border cursor-pointer ${
                      liked
                        ? 'border-rose-500/45 bg-rose-500/15 text-rose-400'
                        : 'border-white/12 bg-black/40 text-zinc-200'
                    }`}
                  >
                    <Heart className={`h-5 w-5 ${liked ? 'fill-rose-400' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={handleShare}
                    aria-label={t.player.copyLink}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-white/12 bg-black/40 text-zinc-200 cursor-pointer"
                  >
                    {copied ? <Check className="h-5 w-5 text-[#B9FF38]" /> : <Share2 className="h-5 w-5" />}
                  </button>
                </div>
              </div>

              {/* Interactive Scrubbing Waveform */}
              <div className="mt-4">
                <WaveformCanvas
                  peaks={currentBeat.waveform}
                  progress={progress}
                  isActive={true}
                  height={40}
                  barWidth={3}
                  barGap={2}
                  onSeek={seekTo}
                />
                <div className="mt-1 flex justify-between font-mono-tech text-[11px] text-zinc-400">
                  <span>{formatDuration(currentTime)}</span>
                  <span>{formatDuration(duration || currentBeat.duration)}</span>
                </div>
              </div>

              {/* Transport */}
              <div className="mt-3 flex items-center justify-between px-2">
                <button
                  type="button"
                  onClick={toggleShuffle}
                  aria-label={t.player.shuffle}
                  aria-pressed={isShuffle}
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-xl cursor-pointer ${
                    isShuffle ? 'text-[#B9FF38]' : 'text-zinc-400'
                  }`}
                >
                  <Shuffle className="h-5 w-5" />
                </button>

                <button
                  type="button"
                  onClick={prev}
                  aria-label={t.player.prev}
                  className="inline-flex h-12 w-12 items-center justify-center rounded-2xl text-white cursor-pointer"
                >
                  <SkipBack className="h-6 w-6" />
                </button>

                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? t.player.pause : t.player.play}
                  className="flex h-16 w-16 items-center justify-center rounded-full bg-[#B9FF38] text-[#070709] shadow-xl cursor-pointer"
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
                  aria-label={t.player.next}
                  className="inline-flex h-12 w-12 items-center justify-center rounded-2xl text-white cursor-pointer"
                >
                  <SkipForward className="h-6 w-6" />
                </button>

                <button
                  type="button"
                  onClick={cycleRepeatMode}
                  aria-label={
                    repeatMode === 'one'
                      ? t.player.repeatOne
                      : repeatMode === 'all'
                      ? t.player.repeatAll
                      : t.player.repeatOff
                  }
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-xl cursor-pointer ${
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
                className="btn-accent mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-sm font-bold disabled:opacity-40 cursor-pointer"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>
                  {currentBeat.status === 'sold'
                    ? t.catalog.sold
                    : displayPrice.isExclusive
                    ? `${t.licensing.makeOffer}`
                    : `${t.beatPage.buyLicense} — ${formatMoney(displayPrice.price ?? 29.99)}`}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </ModalPortal>
  );
};
