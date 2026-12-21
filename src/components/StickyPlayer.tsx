import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronUp,
  GripVertical,
  Heart,
  ListMusic,
  Maximize2,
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
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { getBeatDropTime, usePlayer, type QuickPreviewSeconds } from '../context/PlayerContext';
import { useToast } from '../context/ToastContext';
import type { Beat } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { formatMoney } from '../utils/cartDeals';
import { WaveformCanvas } from './WaveformCanvas';

interface StickyPlayerProps {
  onOpenLicenseModal: (beat: Beat) => void;
  onOpenBeatPage?: (beat: Beat) => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

export const StickyPlayer: React.FC<StickyPlayerProps> = ({
  onOpenLicenseModal,
  onOpenBeatPage,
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
    volume,
    isMuted,
    isShuffle,
    repeatMode,
    queueOpen,
    quickPreviewSeconds,
    quickPreviewActive,
    quickPreviewRemaining,
    setQuickPreviewSeconds,
    exitQuickPreviewToFull,
    setQueueOpen,
    setFullscreenOpen,
    playBeat,
    playFromDrop,
    togglePlay,
    seekTo,
    next,
    prev,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeatMode,
    removeFromQueue,
    clearQueue,
    reorderQueue,
  } = usePlayer();

  const barRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [previewMenuOpen, setPreviewMenuOpen] = useState(false);

  // Dynamically sync CSS variable `--sticky-player-height` so all pages adapt cleanly
  useEffect(() => {
    const root = document.documentElement;
    if (!currentBeat || !barRef.current) {
      root.style.setProperty('--sticky-player-height', '0px');
      return;
    }
    const updateHeight = () => {
      const h = barRef.current?.getBoundingClientRect().height || 72;
      root.style.setProperty('--sticky-player-height', `${Math.ceil(h)}px`);
    };
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(barRef.current);
    return () => {
      ro.disconnect();
      root.style.setProperty('--sticky-player-height', '0px');
    };
  }, [currentBeat]);

  if (!currentBeat) return null;

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const displayPrice = getDisplayPrice(currentBeat);
  const liked = isFavorite(currentBeat.id);
  const effectiveVolume = isMuted ? 0 : volume;
  const volumePercent = Math.round(effectiveVolume * 100);
  const dropTime = getBeatDropTime(currentBeat);
  const totalQueueSeconds = queue.reduce((sum, b) => sum + (Number(b.duration) || 0), 0);

  const handleCopyLink = () => {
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

  const repeatTitle =
    repeatMode === 'one'
      ? t.player.repeatOne
      : repeatMode === 'all'
      ? t.player.repeatAll
      : t.player.repeatOff;

  return (
    <>
      {/* Quick Preview Popover */}
      {previewMenuOpen && (
        <div className="fixed bottom-20 right-20 z-[56] w-60 rounded-2xl border border-white/15 bg-[#151111]/98 p-3 shadow-2xl backdrop-blur-2xl">
          <div className="flex items-center justify-between mb-2">
            <span className="font-mono-tech text-[10px] font-bold uppercase text-[#cab38b]">
              {t.v3.quickPreview}
            </span>
            <button
              type="button"
              onClick={() => setPreviewMenuOpen(false)}
              className="rounded p-0.5 text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {([0, 15, 30, 45] as QuickPreviewSeconds[]).map((sec) => {
              const active =
                (sec === 0 && !quickPreviewActive) ||
                (sec > 0 && quickPreviewActive && quickPreviewSeconds === sec);
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => {
                    setQuickPreviewSeconds(sec);
                    setPreviewMenuOpen(false);
                  }}
                  className={`rounded-lg py-1.5 font-mono-tech text-[11px] font-bold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#b82721] text-[#fff7e9]'
                      : 'border border-white/10 bg-white/[0.04] text-zinc-300 hover:text-white'
                  }`}
                >
                  {sec === 0 ? t.v3.quickPreviewOff : `${sec}s`}
                </button>
              );
            })}
          </div>
          {quickPreviewActive && (
            <button
              type="button"
              onClick={() => {
                exitQuickPreviewToFull();
                setPreviewMenuOpen(false);
              }}
              className="mt-2.5 w-full rounded-lg border border-white/15 py-1.5 text-[11px] font-semibold text-zinc-200 hover:border-white/30 hover:text-white cursor-pointer"
            >
              {t.v3.fullDemo}
            </button>
          )}
        </div>
      )}

      {/* Queue Popover (Desktop & Tablet with drag-and-drop reorder, total duration, clear) */}
      {queueOpen && (
        <div className="fixed bottom-20 right-4 z-[55] w-80 max-h-[60vh] overflow-hidden rounded-2xl border border-white/15 bg-[#151111]/98 shadow-2xl backdrop-blur-2xl">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div>
              <div className="flex items-center gap-2">
                <ListMusic className="h-4 w-4 text-[#cab38b]" />
                <span className="font-display text-xs font-bold text-white uppercase tracking-wider">
                  {t.player.queue} ({queue.length})
                </span>
              </div>
              <p className="font-mono-tech text-[10px] text-zinc-500 mt-0.5">
                {t.v3.queueTotalTime}: {formatDuration(totalQueueSeconds)}
              </p>
            </div>
            <div className="flex items-center gap-1">
              {queue.length > 1 && (
                <button
                  type="button"
                  onClick={clearQueue}
                  title={t.v3.clearQueue}
                  aria-label={t.v3.clearQueue}
                  className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setQueueOpen(false)}
                aria-label={t.licensing.closeModal}
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.06] p-1.5">
            {queue.length === 0 ? (
              <p className="p-4 text-center text-xs text-zinc-500">{t.player.emptyQueue}</p>
            ) : (
              queue.map((item, idx) => {
                const active = item.id === currentBeat.id;
                return (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={() => setDragIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragIdx !== null && dragIdx !== idx) {
                        reorderQueue(dragIdx, idx);
                      }
                      setDragIdx(null);
                    }}
                    onClick={() => playBeat(item, queue)}
                    className={`flex items-center justify-between gap-2 rounded-xl px-2 py-2 cursor-pointer transition-colors ${
                      active ? 'bg-[#2c1614]' : 'hover:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <GripVertical className="h-3.5 w-3.5 shrink-0 text-zinc-600 cursor-grab" />
                      <img
                        src={item.coverUrl}
                        alt={item.title}
                        loading="lazy"
                        className="h-8 w-8 rounded-lg object-cover shrink-0"
                      />
                      <div className="min-w-0">
                        <p
                          className={`truncate text-xs font-semibold ${
                            active ? 'text-[#cab38b]' : 'text-white'
                          }`}
                        >
                          {item.title}
                        </p>
                        <p className="font-mono-tech text-[10px] text-zinc-400">
                          {item.bpm} BPM • {item.musicalKey} • {formatDuration(item.duration)}
                        </p>
                      </div>
                    </div>
                    {!active && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeFromQueue(item.id);
                        }}
                        aria-label={t.player.removeFromQueue}
                        className="rounded p-1 text-zinc-500 hover:text-white cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Fixed Bottom Bar (z-50; ALWAYS below ModalPortal z-[120]!) */}
      <div
        ref={barRef}
        data-sticky-player="true"
        className="fixed bottom-0 left-0 right-0 z-50 border-t border-[#55413a] bg-[#110e0e]/97 backdrop-blur-xl shadow-[0_-10px_40px_rgba(0,0,0,0.55)] pb-safe"
      >
        {/* Touch-friendly mobile scrubber bar */}
        <div
          role="slider"
          aria-label="Audio progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width > 0) {
              seekTo((e.clientX - rect.left) / rect.width);
            }
          }}
          className="relative h-1.5 w-full cursor-pointer bg-[#493d37] md:hidden"
        >
          <div
            className="h-full bg-[#e44337] transition-[width] duration-100"
            style={{ width: `${Math.round(progress * 1000) / 10}%` }}
          />
        </div>

        <div className="mx-auto flex w-[min(94%,1420px)] sm:w-[min(88%,1420px)] items-center gap-2 sm:gap-3.5 py-2.5">
          {/* Track Meta */}
          <div className="flex min-w-0 items-center gap-2.5 flex-1 md:flex-none md:w-52 lg:w-60">
            <button
              type="button"
              onClick={() => setFullscreenOpen(true)}
              aria-label={t.player.expand}
              className="relative h-11 w-11 shrink-0 overflow-hidden rounded-[3px] border border-[#413630] bg-[#1a1615] cursor-pointer group"
            >
              <img
                src={currentBeat.coverUrl}
                alt={currentBeat.title}
                className="h-full w-full object-cover"
              />
              <span className="md:hidden absolute inset-0 flex items-center justify-center bg-black/35">
                <ChevronUp className="h-4 w-4 text-[#f2eade]" />
              </span>
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <a
                  href={`/beats/${currentBeat.slug || currentBeat.id}`}
                  onClick={(e) => {
                    if (window.innerWidth < 768) {
                      e.preventDefault();
                      setFullscreenOpen(true);
                    } else if (onOpenBeatPage) {
                      e.preventDefault();
                      onOpenBeatPage(currentBeat);
                    }
                  }}
                  className="truncate text-sm font-bold text-[#f2eade] hover:text-[#f35b4f] transition-colors"
                >
                  {currentBeat.title}
                </a>
                <button
                  type="button"
                  onClick={handleFavorite}
                  aria-label={liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites}
                  aria-pressed={liked}
                  className={`hidden sm:inline-flex shrink-0 p-1 rounded-[3px] transition-colors cursor-pointer ${
                    liked ? 'text-[#ef5145]' : 'text-[#afa79d] hover:text-[#ef5145]'
                  }`}
                >
                  <Heart className={`h-3.5 w-3.5 ${liked ? 'fill-[#ef5145]' : ''}`} />
                </button>
              </div>
              <p className="font-mono-tech truncate text-[11px] text-[#afa79d]">
                <span className="md:hidden">
                  {formatDuration(currentTime)} / {formatDuration(duration || currentBeat.duration)}
                </span>
                <span className="hidden md:inline">
                  {currentBeat.bpm} BPM · {currentBeat.musicalKey}
                </span>
              </p>
            </div>
          </div>

          {/* Transport Controls */}
          <div className="flex items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={toggleShuffle}
              aria-label={t.player.shuffle}
              aria-pressed={isShuffle}
              title={t.player.shuffle}
              className={`hidden lg:inline-flex h-8 w-8 items-center justify-center rounded-[4px] transition-colors cursor-pointer ${
                isShuffle
                  ? 'bg-[#461c19] text-[#f35b4f]'
                  : 'text-[#afa79d] hover:bg-white/5 hover:text-[#f2eade]'
              }`}
            >
              <Shuffle className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={prev}
              aria-label={t.player.prev}
              className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-[4px] text-[#d9cfc5] hover:bg-white/5 hover:text-[#e44337] cursor-pointer"
            >
              <SkipBack className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? t.player.pause : t.player.play}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#f3e7d2] text-[#110d0b] shadow-md transition-colors hover:bg-[#ffbcab] cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 fill-current translate-x-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={next}
              aria-label={t.player.next}
              className="inline-flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-[4px] text-[#d9cfc5] hover:bg-white/5 hover:text-[#e44337] cursor-pointer"
            >
              <SkipForward className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={cycleRepeatMode}
              aria-label={repeatTitle}
              title={repeatTitle}
              className={`hidden md:inline-flex h-8 w-8 items-center justify-center rounded-[4px] transition-colors cursor-pointer ${
                repeatMode !== 'off'
                  ? 'bg-[#461c19] text-[#f35b4f]'
                  : 'text-[#afa79d] hover:bg-white/5 hover:text-[#f2eade]'
              }`}
            >
              {repeatMode === 'one' ? (
                <Repeat1 className="h-3.5 w-3.5" />
              ) : (
                <Repeat className="h-3.5 w-3.5" />
              )}
            </button>

            {dropTime !== null && (
              <button
                type="button"
                onClick={() => playFromDrop(currentBeat)}
                title={`${t.v3.skipToDrop} (${formatDuration(dropTime)})`}
                className="hidden xl:inline-flex h-8 items-center gap-1 rounded-[4px] border border-[#6e3a32] bg-[#271311] px-2 font-mono-tech text-[10px] font-bold text-[#cab38b] hover:border-[#e44337] hover:text-[#fff7e9] cursor-pointer"
              >
                <Zap className="h-3 w-3 text-[#e44337]" />
                <span>{t.v3.dropMarker}</span>
              </button>
            )}
          </div>

          {/* Center Waveform Scrubber (md+) */}
          <div className="hidden flex-1 items-center gap-3 md:flex">
            <span className="font-mono-tech w-10 text-right text-[11px] text-[#cabfb6]">
              {formatDuration(currentTime)}
            </span>
            <div className="flex-1">
              <WaveformCanvas
                peaks={currentBeat.waveform}
                progress={progress}
                isActive={true}
                height={30}
                barWidth={2}
                barGap={2}
                dropTime={dropTime}
                markers={currentBeat.markers}
                duration={duration || currentBeat.duration}
                onSeek={seekTo}
              />
            </div>
            <span className="font-mono-tech w-10 text-[11px] text-[#cabfb6]">
              {formatDuration(duration || currentBeat.duration)}
            </span>
          </div>

          {/* Right Actions: Quick Preview, Fullscreen, Share, Queue, Volume (0-100%), Buy */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPreviewMenuOpen((o) => !o)}
              title={t.v3.quickPreview}
              aria-label={t.v3.quickPreview}
              className={`hidden md:inline-flex h-8 items-center gap-1 rounded-[4px] px-2 font-mono-tech text-[10px] font-bold transition-colors cursor-pointer ${
                quickPreviewActive
                  ? 'border border-[#c94c3e] bg-[#2c1614] text-[#f2eade]'
                  : 'text-[#afa79d] hover:bg-white/5 hover:text-[#f2eade]'
              }`}
            >
              <Timer className="h-3.5 w-3.5" />
              {quickPreviewActive && <span>{quickPreviewRemaining}s</span>}
            </button>

            <button
              type="button"
              onClick={() => setFullscreenOpen(true)}
              title={t.player.expand}
              aria-label={t.player.expand}
              className="hidden md:inline-flex h-8 w-8 items-center justify-center rounded-[4px] text-[#afa79d] hover:bg-white/5 hover:text-[#f2eade] cursor-pointer"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={handleCopyLink}
              title={t.player.copyLink}
              aria-label={t.player.copyLink}
              className="hidden xl:inline-flex h-8 w-8 items-center justify-center rounded-[4px] text-[#afa79d] hover:bg-white/5 hover:text-[#f2eade] cursor-pointer"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-[#cab38b]" />
              ) : (
                <Share2 className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setQueueOpen(!queueOpen)}
              title={t.player.queue}
              aria-label={t.player.queue}
              className={`hidden md:inline-flex h-8 w-8 items-center justify-center rounded-[4px] transition-colors cursor-pointer ${
                queueOpen
                  ? 'bg-[#461c19] text-[#f35b4f]'
                  : 'text-[#afa79d] hover:bg-white/5 hover:text-[#f2eade]'
              }`}
            >
              <ListMusic className="h-4 w-4" />
            </button>

            <div className="hidden lg:flex items-center gap-1.5">
              <button
                type="button"
                data-testid="player-mute-btn"
                onClick={toggleMute}
                aria-label={isMuted ? t.player.unmute : t.player.mute}
                aria-pressed={isMuted}
                className="text-[#afa79d] hover:text-[#e44337] cursor-pointer"
              >
                {volumePercent === 0 ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
              <input
                type="range"
                data-testid="player-volume-slider"
                min={0}
                max={100}
                step={1}
                value={volumePercent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={volumePercent}
                aria-valuetext={`${volumePercent}%`}
                onChange={(e) => setVolume(Number(e.target.value) / 100)}
                aria-label={t.player.volume}
                style={{ '--pos': `${volumePercent}%` } as React.CSSProperties}
                className="night-range w-20 cursor-pointer"
              />
              <span
                data-testid="player-volume-percent"
                className="font-mono-tech w-8 text-[10px] text-[#afa79d] tabular-nums"
              >
                {volumePercent}%
              </span>
            </div>

            <button
              type="button"
              disabled={currentBeat.status === 'sold'}
              onClick={() => onOpenLicenseModal(currentBeat)}
              className="btn-night-price inline-flex h-9 items-center gap-1.5 rounded-[4px] px-3 text-xs font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <ShoppingBag className="h-3.5 w-3.5 text-[#ff7768]" />
              <span>
                {currentBeat.status === 'sold'
                  ? t.catalog.sold
                  : displayPrice.isExclusive
                  ? t.catalog.makeOfferShort
                  : formatMoney(displayPrice.price ?? 29.99)}
              </span>
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
