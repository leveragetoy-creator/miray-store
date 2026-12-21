import React, { useEffect, useState } from 'react';
import { Download, FileText, X } from 'lucide-react';
import { fetchContractPreview, getSampleContractPdfUrl } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import type { ContractData, LicenseKey } from '../types/store';
import { ModalPortal } from './ModalPortal';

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
  const { lang, t } = useLanguage();
  const [docLang, setDocLang] = useState<'en' | 'ru'>('en');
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
    <ModalPortal isOpen={Boolean(licenseKey)} onClose={onClose} zIndexClass="z-[135]">
      <div
        onClick={onClose}
        className="flex h-[100dvh] w-full items-center justify-center bg-black/82 p-3 sm:p-4 backdrop-blur-md"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.contract.titleFallback}
          onClick={(e) => e.stopPropagation()}
          className="relative flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/12 bg-[#151111] shadow-2xl"
        >
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 py-4 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileText className="h-5 w-5 text-[#cab38b] shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="font-display truncate text-sm sm:text-base font-bold text-white">
                    {contract?.agreementTitle || t.contract.titleFallback}
                  </h3>
                  <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 font-mono-tech text-[9px] font-bold uppercase text-amber-300">
                    {lang === 'ru' ? 'ОБРАЗЕЦ' : 'SAMPLE'}
                  </span>
                </div>
                <p className="font-mono-tech truncate text-[11px] text-zinc-400">
                  {contract?.agreementSubtitle || t.contract.subtitleFallback}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Document edition language selector (separate from UI language!) */}
              <div
                className="inline-flex rounded-xl border border-white/10 bg-black/50 p-0.5 text-[10px] font-bold"
                role="group"
                aria-label={lang === 'ru' ? 'Язык редакции договора' : 'Contract document language'}
              >
                <button
                  type="button"
                  onClick={() => setDocLang('en')}
                  className={`rounded-lg px-2 py-1 cursor-pointer ${
                    docLang === 'en' ? 'bg-[#b82721] text-[#fff7e9]' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  EN ({lang === 'ru' ? 'офиц.' : 'official'})
                </button>
                <button
                  type="button"
                  onClick={() => setDocLang('ru')}
                  className={`rounded-lg px-2 py-1 cursor-pointer ${
                    docLang === 'ru' ? 'bg-[#b82721] text-[#fff7e9]' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  RU
                </button>
              </div>

              <a
                href={pdfUrl}
                target="_blank"
                rel="noreferrer"
                className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold"
              >
                <Download className="h-3.5 w-3.5" /> {t.contract.downloadPdf} (EN)
              </a>
              <button
                type="button"
                onClick={onClose}
                aria-label={t.contract.close}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 pb-safe space-y-5 text-xs leading-relaxed text-zinc-300">
            {docLang === 'ru' && (
              <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3.5 text-xs text-amber-100 leading-relaxed">
                <strong>{lang === 'ru' ? 'Язык документа: английский (утверждённая редакция).' : 'Document language: English (approved legal edition).'}</strong>{' '}
                {lang === 'ru'
                  ? 'Утверждённой русской редакции договора пока нет. Мы не подменяем юридический текст машинным переводом — ниже показана действующая английская редакция, которая формируется в именном PDF после подтверждения оплаты.'
                  : 'An approved Russian legal edition is not yet published. We do not replace official legal terms with machine translation — the binding English edition is shown below and issued in your PDF after payment verification.'}
              </div>
            )}
            {loading || !contract ? (
              <div className="py-12 text-center text-zinc-400">{t.contract.loading}</div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-3 rounded-2xl border border-white/10 bg-black/40 p-4 sm:grid-cols-2">
                  <div>
                    <span className="font-mono-tech text-[10px] text-zinc-500 uppercase">
                      {t.contract.licensor}
                    </span>
                    <p className="mt-0.5 font-semibold text-white">{contract.licensorName}</p>
                    <p className="text-[11px] text-zinc-400">{contract.licensorEmail}</p>
                  </div>
                  <div>
                    <span className="font-mono-tech text-[10px] text-zinc-500 uppercase">
                      {t.contract.tierAndFee}
                    </span>
                    <p className="mt-0.5 font-semibold text-white">
                      {contract.licenseName} — {contract.feeDisplay}
                    </p>
                    <p className="text-[11px] text-zinc-400">{contract.beatTitle}</p>
                  </div>
                </div>

                {contract.preamble && <p className="text-zinc-300">{contract.preamble}</p>}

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
              </>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};
