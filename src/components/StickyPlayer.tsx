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
import type { Beat, LicenseKey } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { getValidTierPrice, shortLicenseTag } from '../utils/beatPricing';
import { formatMoney } from '../utils/cartDeals';
import { WaveformCanvas } from './WaveformCanvas';
import { BeatCover } from './BeatCover';

import '../player.css';

export function RecordSleeve({
  beat,
  playing,
  variant = 'thumb',
}: {
  beat: Beat;
  playing: boolean;
  variant?: 'thumb' | 'player';
}) {
  return (
    <span className="deck-sleeve" data-spinning={playing} key={beat.id}>
      <span className="deck-vinyl" aria-hidden="true"><i /></span>
      <BeatCover
        beat={beat}
        variant={variant}
        size={variant === 'player' ? 624 : 200}
        eager={variant === 'player'}
        alt={beat.title}
        draggable={false}
      />
    </span>
  );
}

export function DeckTransport() {
  const { t } = useLanguage();
  const { isPlaying, isShuffle, repeatMode, toggleShuffle, cycleRepeatMode, togglePlay, prev, next } = usePlayer();
  const repeatTitle = repeatMode === 'one' ? t.player.repeatOne
    : repeatMode === 'all' ? t.player.repeatAll : t.player.repeatOff;
  return (
    <div className="deck-transport">
      <button type="button" className="deck-icon deck-option" onClick={toggleShuffle} aria-label={t.player.shuffle}
        aria-pressed={isShuffle} title={t.player.shuffle}><Shuffle /></button>
      <button type="button" className="deck-icon" onClick={prev} aria-label={t.player.prev}><SkipBack fill="currentColor" /></button>
      <button type="button" className="deck-icon deck-play" onClick={togglePlay} aria-label={isPlaying ? t.player.pause : t.player.play}>
        {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
      </button>
      <button type="button" className="deck-icon" onClick={() => next()} aria-label={t.player.next}><SkipForward fill="currentColor" /></button>
      <button type="button" className="deck-icon deck-option" onClick={cycleRepeatMode} aria-label={repeatTitle}
        aria-pressed={repeatMode !== 'off'} title={repeatTitle}>{repeatMode === 'one' ? <Repeat1 /> : <Repeat />}</button>
    </div>
  );
}

export function DeckQueue({ onSelect, onClose }: { onSelect?: () => void; onClose?: () => void }) {
  const { t, lang } = useLanguage();
  const { currentBeat, queue, playBeat, removeFromQueue, reorderQueue, clearQueue } = usePlayer();
  const drag = useRef<number | null>(null);
  const total = queue.reduce((sum, b) => sum + (Number(b.duration) || 0), 0);
  return (
    <div className="deck-queue">
      <div className="deck-line">
        <div className="deck-info">
          <strong>{t.player.queue} ({queue.length})</strong>
          <small>{t.v3.queueTotalTime} · {formatDuration(total)}</small>
        </div>
        {queue.length > 1 && <button className="deck-icon" onClick={clearQueue} title={t.v3.clearQueue}
          aria-label={t.v3.clearQueue}><Trash2 /></button>}
        {onClose && <button className="deck-icon" onClick={onClose} aria-label={t.licensing.closeModal}><X /></button>}
      </div>
      {queue.length === 0 && <p>{t.player.emptyQueue}</p>}
      <ol>
        {queue.map((beat, idx) => (
          <li key={beat.id} aria-current={currentBeat?.id === beat.id} draggable
            onDragStart={() => { drag.current = idx; }}
            onDragEnd={() => { drag.current = null; }}
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              if (drag.current !== null && drag.current !== idx) reorderQueue(drag.current, idx);
              drag.current = null;
            }}>
            <GripVertical size={15} aria-hidden="true" />
            <button type="button" className="deck-track" onClick={() => { playBeat(beat, queue); onSelect?.(); }}>
              <span className="mr-ah-box mr-ah-box--38">
                <BeatCover beat={beat} variant="thumb" size={38} alt="" />
              </span>
              <span className="deck-info">
                <strong>{beat.title}</strong>
                <small>{beat.bpm} BPM · {beat.musicalKey} · {formatDuration(beat.duration)}</small>
              </span>
            </button>
            {queue.length > 1 && <button className="deck-icon" disabled={idx === 0} onClick={() => reorderQueue(idx, idx - 1)}
              aria-label={(lang === 'ru' ? 'Поднять ' : 'Move up ') + beat.title}><ChevronUp /></button>}
            {currentBeat?.id !== beat.id && <button className="deck-icon" onClick={() => removeFromQueue(beat.id)}
              aria-label={t.player.removeFromQueue}><X /></button>}
          </li>
        ))}
      </ol>
    </div>
  );
}

interface StickyPlayerProps {
  onOpenLicenseModal: (beat: Beat, initialLicenseKey?: LicenseKey) => void;
  onOpenBeatPage?: (beat: Beat) => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

export const StickyPlayer: React.FC<StickyPlayerProps> = ({
  onOpenLicenseModal,
  onOpenBeatPage,
  onLikesChanged,
}) => {
  const { isFavorite, toggleFavorite } = useAuth();
  const { getDisplayPrice, isInCart } = useCart();
  const { t, lang } = useLanguage();
  const { showToast } = useToast();
  const {
    currentBeat,
    isPlaying,
    currentTime,
    duration,
    volume,
    isMuted,
    queueOpen,
    quickPreviewSeconds,
    quickPreviewActive,
    quickPreviewRemaining,
    setQuickPreviewSeconds,
    exitQuickPreviewToFull,
    setQueueOpen,
    setFullscreenOpen,
    playFromDrop,
    seekTo,
    setVolume,
    toggleMute,
  } = usePlayer();

  const barRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [previewMenuOpen, setPreviewMenuOpen] = useState(false);

  useEffect(() => {
    if (!previewMenuOpen && !queueOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && barRef.current?.contains(event.target)) return;
      setQueueOpen(false);
      setPreviewMenuOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [previewMenuOpen, queueOpen, setQueueOpen]);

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
  const cartEntry = isInCart(currentBeat.id);
  const cartTierPrice = cartEntry ? getValidTierPrice(currentBeat, cartEntry.licenseKey) : null;
  const useCartOffer = Boolean(cartEntry && cartTierPrice !== null);
  const targetLicenseKey: LicenseKey = useCartOffer ? cartEntry!.licenseKey : displayPrice.licenseKey;
  const targetPrice = useCartOffer ? cartTierPrice : displayPrice.price;
  const targetIsExclusive = !useCartOffer && displayPrice.isExclusive;
  const targetIsUnavailable = !useCartOffer && displayPrice.isUnavailable;
  const playerPriceText =
    currentBeat.status === 'sold'
      ? t.catalog.sold
      : targetIsUnavailable
      ? lang === 'ru'
        ? 'Пока недоступно'
        : 'Currently unavailable'
      : targetIsExclusive
      ? t.catalog.makeOfferShort
      : formatMoney(targetPrice!);
  const playerTierShort = shortLicenseTag(targetLicenseKey, lang);
  const playerBuyAriaLabel =
    currentBeat.status === 'sold'
      ? `${t.catalog.sold} · ${currentBeat.title}`
      : `${useCartOffer ? `${t.catalog.inCart} · ` : ''}${playerTierShort} · ${currentBeat.title} · ${playerPriceText}`;
  const liked = isFavorite(currentBeat.id);
  const effectiveVolume = isMuted ? 0 : volume;
  const volumePercent = Math.round(effectiveVolume * 100);
  const dropTime = getBeatDropTime(currentBeat);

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

  function expand() {
    setQueueOpen(false);
    setPreviewMenuOpen(false);
    setFullscreenOpen(true);
  }

  return (
    <div ref={barRef} data-sticky-player="true" className="miray-deck deck-bar"
      onKeyDown={e => {
        if (e.key === 'Escape') setPreviewMenuOpen(false);
        if (e.key === ' ' && (e.target as HTMLElement).tagName === 'BUTTON') e.stopPropagation();
      }}>
      {previewMenuOpen && (
        <div className="deck-pop">
          <div className="deck-line">
            <strong>{t.v3.quickPreview}</strong>
            <button type="button" className="deck-icon" onClick={() => setPreviewMenuOpen(false)} aria-label={t.licensing.closeModal}><X /></button>
          </div>
          <div className="deck-modes">
            {([0, 15, 30, 45] as QuickPreviewSeconds[]).map(sec => (
              <button key={sec} type="button" aria-pressed={quickPreviewActive ? sec === quickPreviewSeconds : sec === 0}
                onClick={() => { setQuickPreviewSeconds(sec); setPreviewMenuOpen(false); }}>
                {sec === 0 ? t.v3.quickPreviewOff : sec + (lang === 'ru' ? ' с' : 's')}
              </button>
            ))}
          </div>
          {quickPreviewActive && (
            <button type="button" className="deck-chip" onClick={() => { exitQuickPreviewToFull(); setPreviewMenuOpen(false); }}>
              {t.v3.fullDemo}
            </button>
          )}
        </div>
      )}
      {queueOpen && <div className="deck-pop"><DeckQueue onClose={() => setQueueOpen(false)} /></div>}

      <div className="deck-strip">
        <input type="range" min={0} max={1000} value={Math.round(progress * 1000)}
          aria-label={lang === 'ru' ? 'Перемотка' : 'Audio progress'}
          aria-valuetext={formatDuration(currentTime)} onChange={e => seekTo(Number(e.target.value) / 1000)}
          style={{ '--level': progress * 100 + '%' } as React.CSSProperties} className="deck-range deck-scrub" />
        <div className="deck-ident">
          <button type="button" onClick={expand} aria-label={t.player.expand} title={t.player.expand}>
            <RecordSleeve beat={currentBeat} playing={isPlaying} />
          </button>
          <div className="deck-info">
            <a href={`/beats/${currentBeat.slug || currentBeat.id}`} onClick={e => {
              if (window.innerWidth < 768) { e.preventDefault(); expand(); }
              else if (onOpenBeatPage) { e.preventDefault(); onOpenBeatPage(currentBeat); }
            }}>{currentBeat.title}</a>
            <small className="deck-meta">{currentBeat.bpm} BPM · {currentBeat.musicalKey}</small>
            <small className="deck-short">{formatDuration(currentTime)} / {formatDuration(duration || currentBeat.duration)}</small>
          </div>
          <button type="button" className="deck-icon deck-like" onClick={handleFavorite} aria-pressed={liked}
            aria-label={liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites}>
            <Heart fill={liked ? 'currentColor' : 'none'} />
          </button>
        </div>
        <DeckTransport />
        <div className="deck-seek">
          <time>{formatDuration(currentTime)}</time>
          <WaveformCanvas peaks={currentBeat.waveform} progress={progress} isActive height={34} barWidth={2} barGap={2}
            dropTime={dropTime} markers={currentBeat.markers} duration={duration || currentBeat.duration} onSeek={seekTo} />
          <time>{formatDuration(duration || currentBeat.duration)}</time>
        </div>
        <div className="deck-tools">
          {!!dropTime && <button className="deck-icon deck-drop" onClick={() => playFromDrop(currentBeat)}
            title={t.v3.skipToDrop + ' (' + formatDuration(dropTime) + ')'} aria-label={t.v3.skipToDrop}><Zap /></button>}
          <button className="deck-icon" onClick={() => { setQueueOpen(false); setPreviewMenuOpen(v => !v); }}
            title={t.v3.quickPreview} aria-label={t.v3.quickPreview} aria-pressed={quickPreviewActive} aria-expanded={previewMenuOpen}>
            <Timer />{quickPreviewActive && <span>{quickPreviewRemaining}</span>}
          </button>
          <button className="deck-icon deck-share" onClick={handleCopyLink} title={t.player.copyLink}
            aria-label={t.player.copyLink}>{copied ? <Check /> : <Share2 />}</button>
          <button className="deck-icon" onClick={() => { setPreviewMenuOpen(false); setQueueOpen(!queueOpen); }}
            title={t.player.queue} aria-label={t.player.queue} aria-expanded={queueOpen}><ListMusic /></button>
          <button className="deck-icon" onClick={expand} title={t.player.expand} aria-label={t.player.expand}><Maximize2 /></button>
          <div className="deck-volume">
            <button className="deck-icon" data-testid="player-mute-btn" onClick={toggleMute}
              aria-pressed={isMuted} aria-label={isMuted ? t.player.unmute : t.player.mute}>
              {effectiveVolume ? <Volume2 /> : <VolumeX />}
            </button>
            <input data-testid="player-volume-slider" className="deck-range" type="range" min={0} max={100}
              aria-valuemin={0} aria-valuemax={100} aria-valuenow={volumePercent} aria-valuetext={volumePercent + '%'}
              aria-label={t.player.volume} value={volumePercent} onChange={e => setVolume(Number(e.target.value) / 100)}
              style={{ '--level': volumePercent + '%' } as React.CSSProperties} />
            <span data-testid="player-volume-percent">{volumePercent}%</span>
          </div>
        </div>
        <button
          type="button"
          className="deck-buy"
          data-testid="sticky-player-buy-btn"
          data-offer-tier={targetLicenseKey}
          data-in-cart={useCartOffer}
          aria-label={playerBuyAriaLabel}
          disabled={currentBeat.status === 'sold'}
          onClick={() => {
            setQueueOpen(false);
            setPreviewMenuOpen(false);
            onOpenLicenseModal(currentBeat, targetLicenseKey);
          }}
        >
          {useCartOffer ? <Check size={15} /> : <ShoppingBag size={16} />}
          <span>
            {playerPriceText}
            {currentBeat.status !== 'sold' && !targetIsUnavailable && (useCartOffer || targetLicenseKey !== 'mp3') && (
              <small className="ml-1 opacity-85 text-[10px] uppercase">{playerTierShort}</small>
            )}
          </span>
        </button>
      </div>
    </div>
  );
};
