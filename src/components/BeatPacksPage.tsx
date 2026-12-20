import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Layers,
  Music,
  Play,
  ShoppingBag,
} from 'lucide-react';
import { useCart, type LeaseLicenseKey } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { usePlayer } from '../context/PlayerContext';
import { useToast } from '../context/ToastContext';
import type { Beat, BeatPack, LicenseTier } from '../types/store';
import { formatDuration } from '../utils/audioPeaks';
import { formatMoney, fromCents, toCents } from '../utils/cartDeals';
import { localizeLicenseTier } from '../utils/licenseI18n';

interface BeatPacksPageProps {
  packs: BeatPack[];
  allBeats: Beat[];
  licenses: LicenseTier[];
  selectedSlug?: string | null;
  onBack: () => void;
  onOpenPack: (slug: string) => void;
  onOpenBeatPage: (beat: Beat) => void;
}

export const BeatPacksPage: React.FC<BeatPacksPageProps> = ({
  packs,
  allBeats,
  licenses,
  selectedSlug = null,
  onBack,
  onOpenPack,
  onOpenBeatPage,
}) => {
  const { t, lang } = useLanguage();
  const { showToast } = useToast();
  const { playAll, playBeat } = usePlayer();
  const { addPack, isPackInCart, getPackDuplicateBeatIds, setIsOpen } = useCart();

  const [selectedTierByPack, setSelectedTierByPack] = useState<Record<string, LeaseLicenseKey>>({});

  const publishedPacks = useMemo(() => packs.filter((p) => p.published), [packs]);
  const beatMap = useMemo(() => new Map(allBeats.map((b) => [b.id, b])), [allBeats]);
  const localizedLicenses = useMemo(
    () => licenses.map((l) => localizeLicenseTier(l, lang)),
    [licenses, lang]
  );

  const resolvePackData = (pack: BeatPack) => {
    const tracks = (pack.beatIds || [])
      .map((id) => beatMap.get(id))
      .filter((b): b is Beat => Boolean(b && b.status === 'active'));
    const allowed: LeaseLicenseKey[] =
      pack.allowedLicenses && pack.allowedLicenses.length > 0
        ? pack.allowedLicenses
        : ['mp3', 'wav'];
    const tierKey: LeaseLicenseKey =
      selectedTierByPack[pack.id] && allowed.includes(selectedTierByPack[pack.id])
        ? selectedTierByPack[pack.id]
        : allowed[0];
    const tierObj = localizedLicenses.find((l) => l.key === tierKey);
    const standardCents = tracks.reduce(
      (sum, b) => sum + toCents(b.prices?.[tierKey] ?? tierObj?.price ?? 29.99),
      0
    );
    const packCents =
      typeof pack.prices?.[tierKey] === 'number' && (pack.prices[tierKey] || 0) > 0
        ? toCents(pack.prices[tierKey]!)
        : Math.round(standardCents * 0.75);
    const savingsCents = Math.max(0, standardCents - packCents);
    const totalDuration = tracks.reduce((sum, b) => sum + (Number(b.duration) || 0), 0);
    return {
      tracks,
      allowed,
      tierKey,
      standardPrice: fromCents(standardCents),
      packPrice: fromCents(packCents),
      savings: fromCents(savingsCents),
      totalDuration,
    };
  };

  const singlePack = selectedSlug
    ? publishedPacks.find((p) => p.slug === selectedSlug || p.id === selectedSlug) || null
    : null;

  const renderPackCard = (pack: BeatPack, detailed = false) => {
    const info = resolvePackData(pack);
    const inCart = isPackInCart(pack.id);
    const duplicateIds = getPackDuplicateBeatIds(pack);
    const coverSrc = pack.coverUrl || info.tracks[0]?.coverUrl || '/og-cover.svg';

    return (
      <div
        key={pack.id}
        className="overflow-hidden rounded-3xl border border-white/10 bg-[#101014] p-5 sm:p-6 flex flex-col justify-between gap-5"
      >
        <div className={detailed ? 'grid grid-cols-1 gap-6 lg:grid-cols-12' : 'space-y-4'}>
          <div className={detailed ? 'lg:col-span-5' : ''}>
            <div
              onClick={() => info.tracks.length > 0 && playAll(info.tracks)}
              className="relative aspect-square w-full max-w-[360px] mx-auto overflow-hidden rounded-2xl border border-white/10 bg-zinc-900 cursor-pointer group"
            >
              <img src={coverSrc} alt={pack.title} loading="lazy" className="h-full w-full object-cover" />
              <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-85 group-hover:opacity-100 transition-opacity">
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#B9FF38] text-[#070709] shadow-xl group-hover:scale-105 transition-transform">
                  <Play className="h-5 w-5 fill-current translate-x-0.5" />
                </span>
              </div>
              <span className="absolute left-3 top-3 rounded-lg bg-[#B9FF38] px-2.5 py-1 font-mono-tech text-[10px] font-bold text-[#070709] uppercase">
                {info.tracks.length} {t.v3.beatsCountShort}
              </span>
              {info.savings > 0 && (
                <span className="absolute right-3 top-3 rounded-lg bg-black/80 border border-[#B9FF38]/35 px-2.5 py-1 font-mono-tech text-[10px] font-bold text-[#B9FF38]">
                  {t.v3.packSavings} {formatMoney(info.savings)}
                </span>
              )}
            </div>
          </div>

          <div className={detailed ? 'lg:col-span-7 flex flex-col justify-between space-y-4' : 'space-y-4'}>
            <div>
              <div className="flex flex-wrap items-center gap-2 font-mono-tech text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1 text-[#B9FF38]">
                  <Layers className="h-3.5 w-3.5" />
                  BEAT PACK
                </span>
                <span>•</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {formatDuration(info.totalDuration)}
                </span>
              </div>

              {detailed ? (
                <h1 className="font-display mt-2 text-2xl sm:text-3xl font-bold text-white">
                  {pack.title}
                </h1>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenPack(pack.slug)}
                  className="font-display mt-2 text-xl font-bold text-white hover:text-[#B9FF38] transition-colors cursor-pointer text-left"
                >
                  {pack.title}
                </button>
              )}

              {pack.description && (
                <p className="mt-1.5 text-sm text-zinc-400 leading-relaxed">{pack.description}</p>
              )}

              {/* Included Tracklist */}
              <div className="mt-4 rounded-2xl border border-white/[0.08] bg-black/35 p-3">
                <p className="mb-2 font-mono-tech text-[10px] text-zinc-500 uppercase">
                  {t.v3.packTracks} ({info.tracks.length})
                </p>
                <div className="max-h-48 overflow-y-auto divide-y divide-white/[0.05]">
                  {info.tracks.map((tr, i) => (
                    <div
                      key={tr.id}
                      className="flex items-center justify-between gap-2 py-1.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => playBeat(tr, info.tracks)}
                        className="flex items-center gap-2 min-w-0 text-left text-zinc-200 hover:text-[#B9FF38] cursor-pointer"
                      >
                        <span className="font-mono-tech text-[10px] text-zinc-500 w-4">{i + 1}.</span>
                        <span className="truncate font-semibold">{tr.title}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenBeatPage(tr)}
                        className="font-mono-tech text-[10px] text-zinc-400 hover:text-white shrink-0 cursor-pointer"
                      >
                        {tr.bpm} BPM • {tr.musicalKey}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* License selector */}
              <div className="mt-4 flex flex-wrap gap-1.5">
                {info.allowed.map((lk) => {
                  const lic = localizedLicenses.find((l) => l.key === lk);
                  const active = info.tierKey === lk;
                  return (
                    <button
                      key={lk}
                      type="button"
                      onClick={() =>
                        setSelectedTierByPack((prev) => ({ ...prev, [pack.id]: lk }))
                      }
                      className={`rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer transition-all ${
                        active
                          ? 'border-[#B9FF38] bg-[#B9FF38]/12 text-[#B9FF38]'
                          : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:border-white/25'
                      }`}
                    >
                      {lic?.name || lk.toUpperCase()}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-white/[0.08]">
              {duplicateIds.length > 0 && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {t.v3.packDuplicateWarn.replace('{count}', String(duplicateIds.length))}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono-tech text-2xl font-bold text-[#B9FF38]">
                      {formatMoney(info.packPrice)}
                    </span>
                    {info.standardPrice > info.packPrice && (
                      <span className="font-mono-tech text-xs text-zinc-500 line-through">
                        {formatMoney(info.standardPrice)}
                      </span>
                    )}
                  </div>
                  {info.savings > 0 && (
                    <p className="text-[11px] text-emerald-300">
                      {t.v3.packSavings} {formatMoney(info.savings)} ({t.v3.packStandardPrice}{' '}
                      {formatMoney(info.standardPrice)})
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => info.tracks.length > 0 && playAll(info.tracks)}
                    className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 text-xs font-semibold text-zinc-200 hover:border-white/30 hover:text-white cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>{t.v3.packPlayAll}</span>
                  </button>

                  <button
                    type="button"
                    disabled={info.tracks.length === 0}
                    onClick={() => {
                      const res = addPack(pack, info.tierKey, info.packPrice, info.standardPrice);
                      if (res.duplicateBeatIds.length > 0) {
                        showToast(
                          t.v3.packDuplicateWarn.replace(
                            '{count}',
                            String(res.duplicateBeatIds.length)
                          ),
                          'info'
                        );
                      } else {
                        showToast(`${t.catalog.addedToCart}: ${pack.title}`, 'success');
                      }
                      setIsOpen(true);
                    }}
                    className="btn-accent inline-flex h-11 items-center gap-2 rounded-xl px-5 text-xs font-bold cursor-pointer disabled:opacity-40"
                  >
                    {inCart ? <Check className="h-4 w-4" /> : <ShoppingBag className="h-4 w-4" />}
                    <span>{inCart ? t.v3.packInCart : t.v3.packAddToCart}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8"
      style={{
        paddingBottom: 'calc(var(--sticky-player-height, 0px) + 3rem + env(safe-area-inset-bottom, 0px))',
      }}
    >
      <button
        type="button"
        onClick={onBack}
        className="mb-5 inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#101014] px-3.5 py-2 text-xs font-semibold text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>{t.beatPage.backToCatalog}</span>
      </button>

      {selectedSlug ? (
        singlePack ? (
          renderPackCard(singlePack, true)
        ) : (
          <div className="rounded-3xl border border-white/10 bg-[#101014] p-12 text-center">
            <p className="font-mono-tech text-xs text-[#B9FF38]">404</p>
            <h1 className="font-display mt-2 text-2xl font-bold text-white">{t.notFound.title}</h1>
            <p className="mt-1 text-sm text-zinc-400">{t.notFound.desc}</p>
          </div>
        )
      ) : (
        <>
          <div className="mb-8">
            <span className="font-mono-tech text-[11px] tracking-[0.2em] text-[#B9FF38] uppercase">
              CURATED BUNDLES
            </span>
            <h1 className="font-display mt-1 text-3xl sm:text-4xl font-bold text-white">
              {t.v3.packsTitle}
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-zinc-400">{t.v3.packsSubtitle}</p>
          </div>

          {publishedPacks.length === 0 ? (
            <div className="rounded-3xl border border-white/10 bg-[#101014] p-12 text-center">
              <Music className="mx-auto h-10 w-10 text-zinc-600" />
              <p className="mt-3 text-sm text-zinc-400">{t.v3.packsEmpty}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {publishedPacks.map((pack) => renderPackCard(pack, false))}
            </div>
          )}
        </>
      )}
    </div>
  );
};
