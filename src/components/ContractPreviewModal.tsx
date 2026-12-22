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
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!licenseKey) {
      setLoading(true);
      setContract(null);
      return;
    }
    let active = true;
    setLoading(true);
    fetchContractPreview(licenseKey, beatId)
      .then((res) => { if (active) setContract(res.contract); })
      .catch(() => { if (active) setContract(null); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [licenseKey, beatId]);

  if (!licenseKey) return null;

  const pdfUrl = getSampleContractPdfUrl(licenseKey, beatId);

  return (
    <ModalPortal isOpen={Boolean(licenseKey)} onClose={onClose} zIndexClass="z-[135]">
      <div
        onClick={onClose}
        className="commerce-backdrop flex h-[100dvh] w-full items-center justify-center p-3 sm:p-4"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.contract.titleFallback}
          onClick={(e) => e.stopPropagation()}
          className="commerce-dialog relative flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="commerce-heading contract-heading flex-wrap">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileText className="h-5 w-5 text-[var(--gold)] shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="font-poster truncate text-lg sm:text-xl">
                    {contract?.agreementTitle || t.contract.titleFallback}
                  </h3>
                  <span className="ticket-stamp shrink-0">
                    {lang === 'ru' ? 'ОБРАЗЕЦ' : 'SAMPLE'}
                  </span>
                </div>
                <p className="font-mono-tech truncate text-[11px] text-[var(--low)]">
                  {contract?.agreementSubtitle || t.contract.subtitleFallback}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Document edition language selector (separate from UI language!) */}
              <div
                className="contract-switch inline-flex text-xs font-bold"
                role="group"
                aria-label={lang === 'ru' ? 'Язык редакции договора' : 'Contract document language'}
              >
                <button
                  type="button"
                  onClick={() => setDocLang('en')}
                  aria-pressed={docLang === 'en'}
                >
                  EN ({lang === 'ru' ? 'офиц.' : 'official'})
                </button>
                <button
                  type="button"
                  onClick={() => setDocLang('ru')}
                  aria-pressed={docLang === 'ru'}
                >
                  RU
                </button>
              </div>

              <a
                href={pdfUrl}
                target="_blank"
                rel="noreferrer"
                className="btn-accent inline-flex items-center gap-1.5 rounded-[var(--radius-control)] px-3.5 py-2 text-xs font-bold"
              >
                <Download className="h-3.5 w-3.5" /> {t.contract.downloadPdf} (EN)
              </a>
              <button
                type="button"
                onClick={onClose}
                aria-label={t.contract.close}
                className="commerce-icon"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="commerce-scroll contract-paper flex-1 overflow-y-auto p-5 sm:p-6 pb-safe space-y-5 leading-relaxed">
            {docLang === 'ru' && (
              <div className="cart-delivery">
                <strong>{lang === 'ru' ? 'Язык документа: английский (утверждённая редакция).' : 'Document language: English (approved legal edition).'}</strong>{' '}
                {lang === 'ru'
                  ? 'Утверждённой русской редакции договора пока нет. Мы не подменяем юридический текст машинным переводом — ниже показана действующая английская редакция, которая формируется в именном PDF после подтверждения оплаты.'
                  : 'An approved Russian legal edition is not yet published. We do not replace official legal terms with machine translation — the binding English edition is shown below and issued in your PDF after payment verification.'}
              </div>
            )}
            {loading ? (
              <div role="status" className="py-12 text-center text-[var(--low)]">{t.contract.loading}</div>
            ) : !contract ? (
              <div role="alert" className="commerce-error">
                {lang === 'ru'
                  ? 'Не удалось загрузить текст. Попробуйте открыть образец PDF выше.'
                  : 'Preview unavailable. Try opening the sample PDF above.'}
              </div>
            ) : (
              <>
                <div className="contract-parties grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
                  <div>
                    <span className="font-mono-tech text-[10px] text-[var(--low)] uppercase">
                      {t.contract.licensor}
                    </span>
                    <p className="mt-0.5 font-semibold text-[var(--fg)]">{contract.licensorName}</p>
                    <p className="text-[11px] text-[var(--low)]">{contract.licensorEmail}</p>
                  </div>
                  <div>
                    <span className="font-mono-tech text-[10px] text-[var(--low)] uppercase">
                      {t.contract.tierAndFee}
                    </span>
                    <p className="mt-0.5 font-semibold text-[var(--fg)]">
                      {contract.licenseName} — {contract.feeDisplay}
                    </p>
                    <p className="text-[11px] text-[var(--low)]">{contract.beatTitle}</p>
                  </div>
                </div>

                {contract.preamble && <p className="text-[var(--fg)]">{contract.preamble}</p>}

                <div className="space-y-4" lang="en">
                  {contract.clauses.map((clause, idx) => (
                    <div key={idx} className="space-y-1">
                      <h4 className="font-poster text-lg text-[var(--gold)]">
                        {clause.title}
                      </h4>
                      <p className="whitespace-pre-line text-[var(--fg)]">{clause.body}</p>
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
