import React, { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Crown, FileText } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type { BulkDealType, LicenseKey, LicenseTier } from '../types/store';
import { formatMoney } from '../utils/cartDeals';
import { localizeLicenseTier } from '../utils/licenseI18n';
import { ContractPreviewModal } from './ContractPreviewModal';

interface LicenseSectionProps {
  licenses: LicenseTier[];
  bulkDeal?: BulkDealType;
  onOpenExclusiveContact: () => void;
}

export const LicenseSection: React.FC<LicenseSectionProps> = ({
  licenses,
  onOpenExclusiveContact,
}) => {
  const { t, lang } = useLanguage();
  const { globalLicense, setGlobalLicense } = useCart();
  const { showToast } = useToast();
  const [previewKey, setPreviewKey] = useState<LicenseKey | null>(null);
  const [showCompare, setShowCompare] = useState(false);

  const localized = licenses.map((l) => localizeLicenseTier(l, lang));
  const leaseTiers = localized.filter((l) => l.key !== 'exclusive');
  const exclusiveTier = localized.find((l) => l.key === 'exclusive');

  const handleChooseTier = (tier: LicenseTier) => {
    setGlobalLicense(tier.key);
    showToast(
      `${t.catalog.selectedLicenseBanner}: ${tier.name}${
        tier.price ? ` (${formatMoney(tier.price)})` : ''
      }`,
      'success'
    );
    document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <section id="licenses" className="border-t border-white/[0.08] py-14 sm:py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="font-mono-tech text-[11px] tracking-[0.2em] text-[#B9FF38] uppercase">
              {t.licensing.eyebrow}
            </span>
            <h2 className="font-display mt-1 text-2xl sm:text-3xl font-bold text-white">
              {t.licensing.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setShowCompare((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#101014] px-4 py-2 text-xs font-semibold text-zinc-200 hover:border-white/25 hover:text-white cursor-pointer"
          >
            <span>{showCompare ? t.licensing.hideCompare : t.licensing.compareToggle}</span>
            {showCompare ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* 4 Lease Tiers */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {leaseTiers.map((tier) => {
            const isSelectedGlobal = globalLicense === tier.key;
            return (
              <div
                key={tier.key}
                className={`relative flex flex-col justify-between rounded-3xl border p-6 transition-all ${
                  isSelectedGlobal
                    ? 'border-[#B9FF38] bg-[#141712]'
                    : tier.popular
                    ? 'border-[#B9FF38]/40 bg-[#131418]'
                    : 'border-white/[0.08] bg-[#101014]'
                }`}
              >
                <div>
                  <div className="flex flex-col items-start gap-2">
                    <span
                      className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                        isSelectedGlobal || tier.popular
                          ? 'bg-[#B9FF38] text-[#070709]'
                          : 'bg-white/[0.06] text-zinc-400'
                      }`}
                    >
                      {isSelectedGlobal ? t.licensing.tierSelectedBadge : tier.badge}
                    </span>
                    <span className="font-display text-lg font-bold text-white leading-tight">
                      {tier.name}
                    </span>
                  </div>

                  <div className="mt-4 flex items-baseline gap-1">
                    <span className="font-display text-3xl font-bold text-white">
                      {formatMoney(tier.price ?? 29.99)}
                    </span>
                    <span className="text-xs text-zinc-500">{t.licensing.perBeat}</span>
                  </div>

                  <p className="mt-2 min-h-[32px] font-mono-tech text-[11px] leading-relaxed text-zinc-300">
                    {tier.format}
                  </p>

                  <ul className="mt-5 space-y-2.5 border-t border-white/10 pt-5 text-xs text-zinc-300">
                    {tier.features.map((feat, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <Check
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                            tier.popular || isSelectedGlobal ? 'text-[#B9FF38]' : 'text-zinc-400'
                          }`}
                        />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6 space-y-2">
                  <button
                    type="button"
                    data-testid={`select-license-tier-${tier.key}`}
                    onClick={() => handleChooseTier(tier)}
                    className={`w-full rounded-xl py-2.5 text-xs font-bold transition-all cursor-pointer ${
                      isSelectedGlobal || tier.popular
                        ? 'btn-accent'
                        : 'border border-white/10 bg-white/5 text-white hover:bg-white/10'
                    }`}
                  >
                    {t.licensing.selectTierAndBrowse}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewKey(tier.key)}
                    className="inline-flex w-full items-center justify-center gap-1.5 py-1.5 text-[11px] font-medium text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <FileText className="h-3.5 w-3.5" /> {t.licensing.readFullLicense}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Comparison Table */}
        {showCompare && (
          <div className="mt-6 overflow-x-auto rounded-2xl border border-white/10 bg-[#101014]">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-black/40 text-zinc-400 font-mono-tech uppercase text-[10px]">
                  <th className="px-4 py-3">{t.licensing.compareFeature}</th>
                  {leaseTiers.map((tier) => (
                    <th key={tier.key} className="px-4 py-3 text-white">
                      {tier.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-zinc-300">
                <tr>
                  <td className="px-4 py-3 font-medium text-zinc-400">{t.licensing.comparePrice}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3 font-mono-tech font-bold text-[#B9FF38]">
                      {formatMoney(tier.price ?? 0)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-zinc-400">{t.licensing.compareFormat}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">{tier.format}</td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-zinc-400">{t.licensing.compareStreams}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">{tier.streamsCap}</td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-zinc-400">{t.licensing.compareStems}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">
                      {tier.key === 'stems' || tier.key === 'unlimited' ? (
                        <span className="text-[#B9FF38]">{t.licensing.included}</span>
                      ) : (
                        <span className="text-zinc-500">—</span>
                      )}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-zinc-400">{t.licensing.compareVideos}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">{tier.musicVideos}</td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-zinc-400">{t.licensing.compareRadio}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">{tier.radioRights}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {/* Exclusive 1-of-1 Ownership Banner */}
        {exclusiveTier && (
          <div className="mt-6 flex flex-col items-start justify-between gap-6 rounded-3xl border border-white/12 bg-[#101014] p-6 sm:flex-row sm:items-center sm:p-8">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 font-mono-tech text-[11px] font-semibold tracking-[0.2em] text-[#B9FF38] uppercase">
                <Crown className="h-3.5 w-3.5" />
                <span>{t.licensing.exclusiveEyebrow}</span>
              </div>
              <h3 className="font-display text-2xl font-bold text-white">
                {t.licensing.exclusiveTitle}
              </h3>
              <p className="max-w-2xl text-xs leading-relaxed text-zinc-400">
                {t.licensing.exclusiveDesc}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setPreviewKey('exclusive')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5" /> {t.licensing.samplePdf}
              </button>
              <button
                type="button"
                data-testid="select-license-tier-exclusive"
                onClick={() => {
                  setGlobalLicense('exclusive');
                  onOpenExclusiveContact();
                }}
                className="btn-accent rounded-xl px-6 py-3 text-xs font-bold cursor-pointer"
              >
                {t.licensing.makeOffer}
              </button>
            </div>
          </div>
        )}
      </div>

      <ContractPreviewModal licenseKey={previewKey} onClose={() => setPreviewKey(null)} />
    </section>
  );
};
