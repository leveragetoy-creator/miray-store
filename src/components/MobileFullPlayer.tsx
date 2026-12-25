import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Heart,
  ListMusic,
  Share2,
  ShoppingBag,
  Timer,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { getBeatDropTime, usePlayer, type VisualizerMode } from '../context/PlayerContext';
import { useToast } from '../context/ToastContext';
import type { Beat, LicenseKey } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { getValidTierPrice, shortLicenseTag } from '../utils/beatPricing';
import { formatMoney } from '../utils/cartDeals';
import { AudioVisualizer } from './AudioVisualizer';
import { ModalPortal } from './ModalPortal';
import { WaveformCanvas } from './WaveformCanvas';

import { DeckQueue, DeckTransport, RecordSleeve } from './StickyPlayer';

interface MobileFullPlayerProps {
  onOpenLicenseModal: (beat: Beat, initialLicenseKey?: LicenseKey) => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

export const MobileFullPlayer: React.FC<MobileFullPlayerProps> = ({
  onOpenLicenseModal,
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
    fullscreenOpen,
    visualizerMode,
    analyserNode,
    quickPreviewActive,
    quickPreviewRemaining,
    toggleQuickPreview,
    setVisualizerMode,
    setFullscreenOpen,
    playFromDrop,
    seekTo,
    next,
    prev,
  } = usePlayer();

  const [showQueue, setShowQueue] = useState(false);
  const [copied, setCopied] = useState(false);
  const gestureRef = useRef<{ x: number; y: number } | null>(null);

  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!fullscreenOpen) return;
    const previous = document.activeElement;
    closeRef.current?.focus();
    return () => { if (previous instanceof HTMLElement) previous.focus({ preventScroll: true }); };
  }, [fullscreenOpen]);

  if (!fullscreenOpen || !currentBeat) return null;

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const displayPrice = getDisplayPrice(currentBeat);
  const cartEntry = isInCart(currentBeat.id);
  const cartTierPrice = cartEntry ? getValidTierPrice(currentBeat, cartEntry.licenseKey) : null;
  const useCartOffer = Boolean(cartEntry && cartTierPrice !== null);
  const targetLicenseKey: LicenseKey = useCartOffer ? cartEntry!.licenseKey : displayPrice.licenseKey;
  const targetPrice = useCartOffer ? cartTierPrice : displayPrice.price;
  const targetIsExclusive = !useCartOffer && displayPrice.isExclusive;
  const targetIsUnavailable = !useCartOffer && displayPrice.isUnavailable;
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

  const close = () => setFullscreenOpen(false);
  return (
    <ModalPortal isOpen={fullscreenOpen} onClose={close} zIndexClass="z-[85]">
      <section role="dialog" aria-modal="true" aria-label={t.player.nowPlaying} className="miray-deck deck-full"
        onKeyDown={e => {
          if (e.key === ' ' && (e.target as HTMLElement).tagName === 'BUTTON') e.stopPropagation();
          if (e.key !== 'Tab') return;
          const nodes = e.currentTarget.querySelectorAll<HTMLElement>('button:enabled, [tabindex="0"]');
          const first = nodes[0], last = nodes[nodes.length - 1];
          if (e.shiftKey && e.target === first) { e.preventDefault(); last.focus(); }
          if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
        }}>
        <div className="deck-inner">
          <div className="deck-head deck-line">
            <button type="button" className="deck-icon" onClick={close} ref={closeRef} aria-label={t.player.collapse}><ChevronDown /></button>
            <div><b>MIRAY</b><span>{t.player.nowPlaying}</span></div>
            <button type="button" className="deck-icon" onClick={() => setShowQueue(v => !v)} aria-label={t.player.queue}
              aria-pressed={showQueue}><ListMusic /></button>
          </div>
          {showQueue ? <DeckQueue onSelect={() => setShowQueue(false)} /> : (
            <div className="deck-stage">
              <div className="deck-art" onTouchStart={handleSwipeStart} onTouchEnd={handleSwipeEnd}>
                <RecordSleeve beat={currentBeat} playing={isPlaying} variant="player" />
              </div>
              <div className="deck-console">
                <div className="deck-line">
                  <div className="deck-info">
                    <h2 title={currentBeat.title}>{currentBeat.title}</h2>
                    <small>{currentBeat.genre} · {currentBeat.bpm} BPM · {currentBeat.musicalKey}</small>
                  </div>
                  <button type="button" className="deck-icon deck-like" onClick={handleFavorite} aria-pressed={liked}
                    aria-label={liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites}>
                    <Heart fill={liked ? 'currentColor' : 'none'} />
                  </button>
                  <button type="button" className="deck-icon" onClick={handleShare} aria-label={t.player.copyLink}>
                    {copied ? <Check /> : <Share2 />}
                  </button>
                </div>

                <div className="deck-scope">
                  <AudioVisualizer analyser={analyserNode} isPlaying={isPlaying} mode={visualizerMode}
                    fallbackPeaks={currentBeat.waveform} progress={progress} height={56} />
                  <div className="deck-modes">
                    {vizModes.map(m => (
                      <button type="button" key={m.id} onClick={() => setVisualizerMode(m.id)}
                        aria-pressed={visualizerMode === m.id}>{m.label}</button>
                    ))}
                  </div>
                </div>
                <div>
                  <WaveformCanvas peaks={currentBeat.waveform} progress={progress} isActive height={42}
                    barWidth={2} barGap={2} dropTime={dropTime} markers={currentBeat.markers}
                    duration={duration || currentBeat.duration} onSeek={seekTo} />
                  <div className="deck-line">
                    <time>{formatDuration(currentTime)}</time>
                    <time>{formatDuration(duration || currentBeat.duration)}</time>
                  </div>
                </div>
                <DeckTransport />
                <div className="deck-cues">
                  {!!dropTime && <button className="deck-chip" onClick={() => playFromDrop(currentBeat)}>
                    <Zap size={14} />{t.v3.skipToDrop} ({formatDuration(dropTime)})
                  </button>}
                  <button className="deck-chip" onClick={() => toggleQuickPreview(30)} aria-pressed={quickPreviewActive}>
                    <Timer size={14} />
                    {quickPreviewActive ? t.v3.quickPreviewActive + ' · ' + quickPreviewRemaining + (lang === 'ru' ? ' с' : 's') : t.v3.quickPreview}
                  </button>
                </div>
                <button
                  type="button"
                  className="deck-buy"
                  data-offer-tier={targetLicenseKey}
                  data-in-cart={useCartOffer}
                  disabled={currentBeat.status === 'sold'}
                  onClick={() => {
                    close();
                    onOpenLicenseModal(currentBeat, targetLicenseKey);
                  }}
                >
                  {useCartOffer ? <Check size={18} /> : <ShoppingBag size={18} />}
                  {currentBeat.status === 'sold'
                    ? t.catalog.sold
                    : targetIsUnavailable
                    ? lang === 'ru'
                      ? 'Пока недоступно'
                      : 'Currently unavailable'
                    : targetIsExclusive
                    ? t.licensing.makeOffer
                    : useCartOffer
                    ? `${t.catalog.inCart} (${shortLicenseTag(targetLicenseKey, lang)}) — ${formatMoney(targetPrice!)}`
                    : `${t.beatPage.buyLicense} (${shortLicenseTag(targetLicenseKey, lang)}) — ${formatMoney(targetPrice!)}`}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </ModalPortal>
  );
};
