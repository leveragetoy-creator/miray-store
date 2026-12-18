import React, { useState } from 'react';
import { Check, Crown, FileText } from 'lucide-react';
import type { BulkDealType, LicenseKey, LicenseTier } from '../types/store';
import { formatMoney } from '../utils/cartDeals';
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
  const [previewKey, setPreviewKey] = useState<LicenseKey | null>(null);

  const leaseTiers = licenses.filter((l) => l.key !== 'exclusive');
  const exclusiveTier = licenses.find((l) => l.key === 'exclusive');

  return (
    <section id="licenses" className="border-t border-white/10 py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-10">
          <span className="font-mono-tech text-xs tracking-[0.2em] text-zinc-400 uppercase">
            LICENSING
          </span>
          <h2 className="font-display mt-1 text-3xl font-bold text-white">
            Licensing Tiers &amp; Pricing
          </h2>
        </div>

        {/* 4 Lease Tiers */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {leaseTiers.map((tier) => (
            <div
              key={tier.key}
              className={`relative flex flex-col justify-between rounded-3xl border p-6 transition-all ${
                tier.popular
                  ? 'border-white/30 bg-[#141417]'
                  : 'border-white/10 bg-[#101013]'
              }`}
            >
              <div>
                <div className="flex flex-col items-start gap-2">
                  <span
                    className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                      tier.popular
                        ? 'bg-white text-zinc-950'
                        : 'bg-white/5 text-zinc-400'
                    }`}
                  >
                    {tier.badge}
                  </span>
                  <span className="font-display text-lg font-bold text-white leading-tight">
                    {tier.name}
                  </span>
                </div>

                <div className="mt-4 flex items-baseline gap-1">
                  <span className="font-display text-3xl font-bold text-white">
                    {formatMoney(tier.price ?? 29.99)}
                  </span>
                  <span className="text-xs text-zinc-500">/ beat</span>
                </div>

                <p className="mt-2 min-h-[32px] font-mono-tech text-[11px] leading-relaxed text-zinc-300">
                  {tier.format}
                </p>

                <ul className="mt-5 space-y-2.5 border-t border-white/10 pt-5 text-xs text-zinc-300">
                  {tier.features.map((feat, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-300" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 space-y-2">
                <button
                  type="button"
                  onClick={() =>
                    document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' })
                  }
                  className={`w-full rounded-xl py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                    tier.popular
                      ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                      : 'border border-white/10 bg-white/5 text-white hover:bg-white/10'
                  }`}
                >
                  Select a Beat Above
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewKey(tier.key)}
                  className="inline-flex w-full items-center justify-center gap-1.5 py-1.5 text-[11px] font-medium text-zinc-400 hover:text-white cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5" /> Read Full License (PDF)
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Exclusive 1-of-1 Ownership Banner */}
        {exclusiveTier && (
          <div className="mt-6 flex flex-col items-start justify-between gap-6 rounded-3xl border border-white/15 bg-[#111114] p-6 sm:flex-row sm:items-center sm:p-8">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 font-mono-tech text-[11px] font-semibold tracking-[0.2em] text-zinc-300 uppercase">
                <Crown className="h-3.5 w-3.5" />
                <span>Exclusive 1-of-1 Buyout</span>
              </div>
              <h3 className="font-display text-2xl font-bold text-white">
                Want Full Exclusive Ownership of a Catalog Beat?
              </h3>
              <p className="max-w-2xl text-xs leading-relaxed text-zinc-400">
                Permanently retired from the store upon purchase • 100% master ownership • 24-bit WAV master, full trackout stems &amp; original MIDI files.
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setPreviewKey('exclusive')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5" /> Sample PDF
              </button>
              <button
                type="button"
                onClick={onOpenExclusiveContact}
                className="rounded-xl bg-white px-6 py-3 text-xs font-bold text-zinc-950 transition-all hover:bg-zinc-200 cursor-pointer"
              >
                Make Exclusive Offer
              </button>
            </div>
          </div>
        )}
      </div>

      <ContractPreviewModal licenseKey={previewKey} onClose={() => setPreviewKey(null)} />
    </section>
  );
};
