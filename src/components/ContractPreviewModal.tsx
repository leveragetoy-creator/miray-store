import React, { useEffect, useState } from 'react';
import { Download, FileText, X } from 'lucide-react';
import { fetchContractPreview, getSampleContractPdfUrl } from '../api/client';
import type { ContractData, LicenseKey } from '../types/store';

interface ContractPreviewModalProps {
  licenseKey: LicenseKey | null;
  beatId?: string;
  onClose: () => void;
}

export const ContractPreviewModal: React.FC<ContractPreviewModalProps> = ({
  licenseKey,
  beatId,
  onClose,
}) => {
  const [contract, setContract] = useState<ContractData | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!licenseKey) return;
    setLoading(true);
    fetchContractPreview(licenseKey, beatId)
      .then((res) => setContract(res.contract))
      .catch(() => setContract(null))
      .finally(() => setLoading(false));
  }, [licenseKey, beatId]);

  if (!licenseKey) return null;

  const pdfUrl = getSampleContractPdfUrl(licenseKey, beatId);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[88vh] w-full max-w-2xl flex-col rounded-3xl border border-white/10 bg-[#111114] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-white" />
            <div>
              <h3 className="font-display text-base font-bold text-white">
                {contract?.agreementTitle || 'License Agreement Preview'}
              </h3>
              <p className="font-mono-tech text-[11px] text-zinc-400">
                {contract?.agreementSubtitle || 'MIRAY PRODUCTION • Official Music License'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={pdfUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-zinc-950 hover:bg-zinc-200"
            >
              <Download className="h-3.5 w-3.5" /> Download PDF
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close contract preview"
              className="rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs leading-relaxed text-zinc-300">
          {loading || !contract ? (
            <div className="py-12 text-center text-zinc-400">Loading agreement...</div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-white/10 bg-black/40 p-4 sm:grid-cols-2">
                <div>
                  <span className="font-mono-tech text-[10px] text-zinc-500 uppercase">
                    Licensor (Producer)
                  </span>
                  <p className="mt-0.5 font-semibold text-white">{contract.licensorName}</p>
                  <p className="text-[11px] text-zinc-400">{contract.licensorEmail}</p>
                </div>
                <div>
                  <span className="font-mono-tech text-[10px] text-zinc-500 uppercase">
                    License Tier &amp; Fee
                  </span>
                  <p className="mt-0.5 font-semibold text-white">
                    {contract.licenseName} — {contract.feeDisplay}
                  </p>
                  <p className="text-[11px] text-zinc-400">{contract.beatTitle}</p>
                </div>
              </div>

              {contract.preamble && (
                <p className="text-zinc-300">{contract.preamble}</p>
              )}

              <div className="space-y-4">
                {contract.clauses.map((clause, idx) => (
                  <div key={idx} className="space-y-1">
                    <h4 className="font-mono-tech text-[11px] font-bold tracking-wider text-white uppercase">
                      {clause.title}
                    </h4>
                    <p className="whitespace-pre-line text-zinc-300">{clause.body}</p>
                  </div>
                ))}
              </div>

              {/* Execution & Signatures */}
              <div className="mt-4 grid grid-cols-1 gap-4 rounded-2xl border border-white/10 bg-black/40 p-4 sm:grid-cols-2">
                <div>
                  <span className="font-mono-tech text-[10px] text-zinc-500 uppercase">
                    LICENSOR (Producer)
                  </span>
                  <div className="mt-2 h-11 flex items-center">
                    <img
                      src="/miray-signature.png"
                      alt="MIRAY Signature"
                      className="h-10 w-auto object-contain invert brightness-200"
                    />
                  </div>
                  <div className="mt-1 border-t border-white/20 pt-1.5">
                    <p className="font-semibold text-white">MIRAY — Producer</p>
                    <p className="text-[11px] text-zinc-500">
                      Authorized Signing Officer • Date: {contract.effectiveDate}
                    </p>
                  </div>
                </div>
                <div>
                  <span className="font-mono-tech text-[10px] text-zinc-500 uppercase">
                    LICENSEE (Artist / Purchaser)
                  </span>
                  <div className="mt-2 h-11 flex items-end pb-1">
                    <span className="font-mono-tech text-[11px] text-zinc-500">
                      {contract.isSample ? '[Signed upon checkout]' : contract.licenseeName}
                    </span>
                  </div>
                  <div className="mt-1 border-t border-white/20 pt-1.5">
                    <p className="font-semibold text-white">{contract.licenseeName}</p>
                    <p className="text-[11px] text-zinc-500">
                      Authorized Signing Officer • Date:{' '}
                      {contract.isSample ? 'Pending' : contract.effectiveDate}
                    </p>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
