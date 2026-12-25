import { useState } from 'react';
import { Check, Download, Heart, ListPlus, Pause, Play, Share2, ShoppingBag, Zap } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { getBeatDropTime, usePlayer } from '../context/PlayerContext';
import { useToast } from '../context/ToastContext';
import type { Beat, LicenseKey } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { getValidTierPrice, shortLicenseTag } from '../utils/beatPricing';
import { formatMoney } from '../utils/cartDeals';
import { getDisplayBeatTags } from '../utils/taxonomy';
import { localizeMood } from '../utils/licenseI18n';
import { WaveformCanvas } from './WaveformCanvas';
import { BeatCover } from './BeatCover';

export interface BeatItemProps {
  beat: Beat;
  queue: Beat[];
  onSelectTag: (tag: string) => void;
  onOpenLicenseModal: (beat: Beat, initialLicenseKey?: LicenseKey) => void;
  onOpenBeatPage?: (beat: Beat) => void;
  onOpenFreeDemo?: (beat: Beat) => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

export const BeatRow = (props: BeatItemProps & { index: number }) => <BeatItem {...props} />;

// The list and the sleeve grid share one set of transport and licensing controls.
export const BeatItem = ({
  beat,
  index,
  queue,
  onSelectTag,
  onOpenLicenseModal,
  onOpenBeatPage,
  onOpenFreeDemo,
  onLikesChanged,
}: BeatItemProps & { index?: number }) => {
  const asCard = index === undefined;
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

  const favoriteLabel = liked ? t.catalog.removeFromFavorites : t.catalog.addToFavorites;
  const path = `/beats/${beat.slug || beat.id}`;
  const playLabel = isThisPlaying ? t.player.pause : t.player.play;
  const PlayIcon = isThisPlaying ? Pause : Play;
  const isUnavailable = !isSold && displayPrice.isUnavailable;
  const amount = displayPrice.isExclusive || displayPrice.isUnavailable ? null : displayPrice.price;
  const price = isSold
    ? t.catalog.sold
    : isUnavailable
    ? lang === 'ru'
      ? 'Пока недоступно'
      : 'Currently unavailable'
    : displayPrice.isExclusive
    ? t.catalog.makeOfferShort
    : formatMoney(amount!);
  const cartTierPrice = cartEntry ? getValidTierPrice(beat, cartEntry.licenseKey) : null;
  const hasDifferentTierInCart = Boolean(
    cartEntry && cartEntry.licenseKey !== displayPrice.licenseKey && cartTierPrice !== null
  );
  const hasSameTierInCart = Boolean(cartEntry && cartEntry.licenseKey === displayPrice.licenseKey);
  const showLicense =
    !isSold &&
    !isUnavailable &&
    (displayPrice.isExclusive || displayPrice.licenseKey !== 'mp3' || Boolean(cartEntry));
  const offerTierShort = shortLicenseTag(displayPrice.licenseKey, lang);
  const offerAriaLabel = isSold
    ? `${t.catalog.sold} · ${beat.title}`
    : hasSameTierInCart
    ? `${t.catalog.inCart} · ${offerTierShort} · ${beat.title} · ${price}`
    : `${offerTierShort} · ${beat.title} · ${price}`;

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin + path);
      setCopied(true);
      showToast(t.catalog.shareCopied, 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast(lang === 'ru' ? 'Не удалось скопировать ссылку' : 'Could not copy the link', 'error');
    }
  };

  const handleFavorite = async () => {
    await toggleFavorite(beat.id, (count) => onLikesChanged?.(beat.id, count));
    showToast(
      liked ? t.catalog.removedFromFavorites : t.catalog.addedToFavorites,
      liked ? 'info' : 'success'
    );
  };

  const seek = (ratio: number) => {
    if (isCurrent) seekTo(ratio);
    else playBeat(beat, queue, ratio);
  };

  return (
    <article
      className={`group mr-record ${asCard ? 'mr-sleeve' : 'miray-track-row'} ${isCurrent ? 'is-current' : ''}`}
      aria-label={beat.title}
      onClick={(event) => {
        if (!asCard && !(event.target as Element).closest('a,button,[role="slider"],input')) {
          playBeat(beat, queue);
        }
      }}
    >
      <div className="mr-record-body">
        {!asCard && <span className="mr-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>}
        <button type="button" className="mr-cover" aria-label={`${playLabel} ${beat.title}`}
          onClick={() => playBeat(beat, queue)}>
          <BeatCover
            beat={beat}
            variant={asCard ? 'card' : 'thumb'}
            size={asCard ? 624 : 200}
            eager={(index ?? 0) < 8}
            hasTopLeftStamp={Boolean(asCard && beat.featured && !isSold)}
            alt=""
          />
          <span className="mr-play" key={playLabel}><PlayIcon size={17} fill="currentColor" /></span>
          {asCard && beat.featured && !isSold && (
            <span className="mr-stamp">{lang === 'ru' ? 'Выбор MIRAY' : 'Featured'}</span>
          )}
        </button>
        <div className="mr-info">
          <a className="mr-title" href={path} onClick={(event) => {
            if (onOpenBeatPage && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
              event.preventDefault();
              onOpenBeatPage(beat);
            }
          }}>{beat.title}</a>
          {asCard && <p>{[beat.genre, localizeMood(beat.mood, lang)].filter(Boolean).join(' · ')}</p>}
          <div className="mr-tags">
            {displayTags.slice(0, 2).map((tag) => (
              <button type="button" key={tag} onClick={() => onSelectTag(tag)}>#{tag}</button>
            ))}
            {dropTime !== null && (
              <button type="button" className="mr-drop" onClick={() => playFromDrop(beat, queue)}
                title={`${t.v3.skipToDrop} (${formatDuration(dropTime)})`} aria-label={t.v3.skipToDrop}>
                <Zap size={12} />{t.v3.dropMarker}
              </button>
            )}
          </div>
        </div>
        {!asCard && (
          <div className="mr-wave">
            <WaveformCanvas peaks={beat.waveform} progress={progress} isActive={isCurrent}
              height={38} barWidth={2} barGap={2} dropTime={dropTime} markers={beat.markers}
              duration={isCurrent && duration > 0 ? duration : beat.duration} onSeek={seek} />
          </div>
        )}
        <div className="mr-spec">
          <span>{beat.bpm > 0 ? beat.bpm + ' BPM' : '—'}</span><span>{beat.musicalKey || '—'}</span><span>{beat.duration > 0 ? formatDuration(beat.duration) : '—'}</span>
        </div>
        <div className="mr-actions">
          <button type="button" onClick={handleFavorite} title={favoriteLabel} aria-label={favoriteLabel} aria-pressed={liked}>
            <Heart size={17} fill={liked ? 'currentColor' : 'none'} />
            {asCard && Boolean(beat.likesCount) && <span>{beat.likesCount}</span>}
          </button>
          <button type="button" title={t.v3.addToQueue} aria-label={t.v3.addToQueue} onClick={() => {
            addToQueue(beat);
            showToast(`${t.v3.addedToQueueToast}: ${beat.title}`, 'info');
          }}><ListPlus size={18} /></button>
          {beat.hasFreeDemo && !isSold && onOpenFreeDemo && (
            <button type="button" onClick={() => onOpenFreeDemo(beat)}
              title={t.catalog.freeDemo} aria-label={t.catalog.freeDemo}><Download size={17} /></button>
          )}
          <button type="button" onClick={handleShare} title={t.beatPage.share} aria-label={t.beatPage.share}>
            {copied ? <Check size={17} /> : <Share2 size={16} />}
          </button>
        </div>
        <div className="mr-price-slot">
          <button
            type="button"
            className="mr-price"
            data-testid={`beat-offer-btn-${beat.id}`}
            disabled={isSold}
            data-in-cart={hasSameTierInCart}
            data-unavailable={isUnavailable || undefined}
            data-offer-tier={displayPrice.licenseKey}
            data-offer-price={amount ?? ''}
            aria-label={offerAriaLabel}
            onClick={() => onOpenLicenseModal(beat, displayPrice.licenseKey)}
          >
            {!isSold && (hasSameTierInCart ? <Check size={17} /> : <ShoppingBag size={16} />)}
            <span>
              {!isSold && (
                <span className="sr-only">
                  {hasSameTierInCart ? `${t.catalog.inCart} · ` : ''}
                  {offerTierShort}{' '}
                </span>
              )}
              {price}
              {showLicense && <small>{offerTierShort}</small>}
            </span>
          </button>
          {hasDifferentTierInCart && !isSold && cartEntry && cartTierPrice !== null && (
            <button
              type="button"
              className="mr-cart-pill"
              data-testid={`in-cart-tier-badge-${beat.id}`}
              data-cart-tier={cartEntry.licenseKey}
              data-cart-price={cartTierPrice}
              aria-label={`${t.catalog.inCart} · ${shortLicenseTag(cartEntry.licenseKey, lang)} · ${beat.title} · ${formatMoney(cartTierPrice)}`}
              onClick={() => onOpenLicenseModal(beat, cartEntry.licenseKey)}
            >
              <Check size={12} aria-hidden="true" />
              <span>
                {lang === 'ru'
                  ? `В корз.: ${shortLicenseTag(cartEntry.licenseKey, lang)} · ${formatMoney(cartTierPrice)}`
                  : `In cart: ${shortLicenseTag(cartEntry.licenseKey, lang)} · ${formatMoney(cartTierPrice)}`}
              </span>
            </button>
          )}
        </div>
      </div>
    </article>
  );
};
