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
    document.getElementById('catalog')?.scrollIntoView({
      behavior: document.documentElement.dataset.motion === 'off' || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };

  return (
    <section id="licenses" className="license-box-office py-14 sm:py-20" aria-labelledby="licenses-title">
      <div className="mx-auto w-[min(92%,1420px)] sm:w-[min(88%,1420px)]">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="ticket-eyebrow">
              {t.licensing.eyebrow}
            </span>
            <h2 id="licenses-title" className="font-poster mt-2 text-4xl sm:text-5xl">
              {t.licensing.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setShowCompare((v) => !v)}
            aria-expanded={showCompare}
            className="btn-night-outline inline-flex items-center gap-2 min-h-11 px-4 text-xs font-semibold cursor-pointer"
          >
            <span>{showCompare ? t.licensing.hideCompare : t.licensing.compareToggle}</span>
            {showCompare ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* 4 Lease Tiers */}
        <div className="tier-shelf grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {leaseTiers.map((tier, index) => {
            const isSelectedGlobal = globalLicense === tier.key;
            return (
              <article
                key={tier.key}
                className="license-ticket"
                data-selected={isSelectedGlobal}
                data-popular={tier.popular}
              >
                <div className="ticket-serial">
                  <span aria-hidden="true">MR / {String(index + 1).padStart(2, '0')}</span>
                  <span className="ticket-stamp">
                    {isSelectedGlobal && <Check size={12} aria-hidden="true" />}
                    {isSelectedGlobal ? t.licensing.tierSelectedBadge : tier.badge}
                  </span>
                </div>
                <div className="ticket-face">
                  <h3 className="font-poster text-2xl">{tier.name}</h3>
                  <div className="ticket-price">
                    <span>{formatMoney(tier.price ?? 29.99)}</span>
                    <span>{t.licensing.perBeat}</span>
                  </div>

                  <p className="ticket-format font-mono-tech">
                    {tier.format}
                  </p>

                  <ul className="ticket-features">
                    {tier.features.map((feat, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--gold)]" aria-hidden="true" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="ticket-stub">
                  <button
                    type="button"
                    data-testid={`select-license-tier-${tier.key}`}
                    onClick={() => handleChooseTier(tier)}
                    aria-pressed={isSelectedGlobal}
                    className={`w-full min-h-11 py-2 px-2 text-xs font-bold cursor-pointer ${
                      isSelectedGlobal || tier.popular ? 'btn-accent' : 'btn-night-outline'
                    }`}
                  >
                    {t.licensing.selectTierAndBrowse}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewKey(tier.key)}
                    className="ticket-preview"
                  >
                    <FileText className="h-3.5 w-3.5" /> {t.licensing.readFullLicense}
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        {/* Comparison Table */}
        {showCompare && (
          <div className="ticket-compare mt-6" tabIndex={0} role="region" aria-label={t.licensing.compareToggle}>
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--rule)] bg-[var(--bg)] text-[var(--low)] font-mono-tech uppercase text-[10px]">
                  <th className="px-4 py-3">{t.licensing.compareFeature}</th>
                  {leaseTiers.map((tier) => (
                    <th key={tier.key} className="px-4 py-3 text-[var(--fg)]">
                      {tier.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rule)] text-[var(--fg)]">
                <tr>
                  <td className="px-4 py-3 font-medium text-[var(--low)]">{t.licensing.comparePrice}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3 font-mono-tech font-bold text-[var(--gold)]">
                      {formatMoney(tier.price ?? 0)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-[var(--low)]">{t.licensing.compareFormat}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">{tier.format}</td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-[var(--low)]">{t.licensing.compareStreams}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">{tier.streamsCap}</td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-[var(--low)]">{t.licensing.compareStems}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">
                      {tier.key === 'stems' || tier.key === 'unlimited' ? (
                        <span className="text-[var(--gold)]">{t.licensing.included}</span>
                      ) : (
                        <span className="text-[var(--low)]">—</span>
                      )}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-[var(--low)]">{t.licensing.compareVideos}</td>
                  {leaseTiers.map((tier) => (
                    <td key={tier.key} className="px-4 py-3">{tier.musicVideos}</td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-3 font-medium text-[var(--low)]">{t.licensing.compareRadio}</td>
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
          <div className="ticket-exclusive mt-6 flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-center">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 font-mono-tech text-[11px] font-semibold tracking-[0.2em] text-[var(--gold)] uppercase">
                <Crown className="h-3.5 w-3.5" />
                <span>{t.licensing.exclusiveEyebrow}</span>
              </div>
              <h3 className="font-poster text-3xl">
                {t.licensing.exclusiveTitle}
              </h3>
              <p className="max-w-2xl text-xs leading-relaxed text-[var(--low)]">
                {t.licensing.exclusiveDesc}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 lg:shrink-0">
              <button
                type="button"
                onClick={() => setPreviewKey('exclusive')}
                className="btn-night-outline inline-flex items-center gap-1.5 px-4 py-3 text-xs font-semibold cursor-pointer"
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
                className="btn-accent rounded-[var(--radius-control)] px-6 py-3 text-xs font-bold cursor-pointer"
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
