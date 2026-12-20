import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock, CreditCard, Lock, XCircle } from 'lucide-react';
import { acceptPriceOfferApi, fetchPriceOfferApi } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import type { ExchangeMethodId, PublicExchangePaymentsSummary } from '../types/store';

interface PriceOfferPageProps {
  offerCode: string;
  exchangePayments?: PublicExchangePaymentsSummary;
  onNavigate: (path: string) => void;
}

export const PriceOfferPage: React.FC<PriceOfferPageProps> = ({
  offerCode,
  exchangePayments,
  onNavigate,
}) => {
  const { lang } = useLanguage();
  const isRu = lang === 'ru';
  const accessToken = new URLSearchParams(window.location.search).get('access') || '';

  const [offer, setOffer] = useState<Record<string, any> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const methods = exchangePayments?.methods || [];
  const [method, setMethod] = useState<ExchangeMethodId>(methods[0]?.id || 'stripe');

  useEffect(() => {
    setLoading(true);
    fetchPriceOfferApi(offerCode, accessToken)
      .then((res) => setOffer(res.offer))
      .catch((err) => setError(err instanceof Error ? err.message : 'Offer unavailable'))
      .finally(() => setLoading(false));
  }, [offerCode, accessToken]);

  const handleAccept = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await acceptPriceOfferApi(offerCode, accessToken, method);
      if (res.guestAccessToken) {
        try {
          sessionStorage.setItem(
            `miray_order_access_${res.order.orderCode.toUpperCase()}`,
            res.guestAccessToken
          );
        } catch {}
      }
      onNavigate(
        `/order/${encodeURIComponent(res.order.orderCode)}${
          res.guestAccessToken ? `?access=${encodeURIComponent(res.guestAccessToken)}` : ''
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create order.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center text-xs text-zinc-400">
        {isRu ? 'Загрузка предложения...' : 'Loading offer...'}
      </div>
    );
  }

  if (!offer) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <div className="rounded-3xl border border-white/10 bg-[#101015] p-6 text-center space-y-3">
          <Lock className="mx-auto h-7 w-7 text-zinc-400" />
          <p className="text-sm font-bold text-white">{error || (isRu ? 'Нет доступа к предложению' : 'Access denied')}</p>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex items-center gap-1 text-xs text-[#B9FF38] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {isRu ? 'В каталог' : 'Back to Catalog'}
          </button>
        </div>
      </div>
    );
  }

  const canProceed = offer.status === 'accepted' || offer.status === 'countered';

  return (
    <div className="mx-auto max-w-xl px-4 py-10 pb-28 space-y-5">
      <button
        type="button"
        onClick={() => onNavigate('/')}
        className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-zinc-300 hover:text-white cursor-pointer"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> {isRu ? 'Каталог' : 'Catalog'}
      </button>

      <div className="rounded-3xl border border-white/12 bg-[#101015] p-6 sm:p-8 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-mono-tech text-[10px] uppercase tracking-widest text-[#B9FF38]">
              {isRu ? 'СОГЛАСОВАНИЕ ЦЕНЫ' : 'PRICE OFFER'} // {offer.offerCode}
            </p>
            <h1 className="font-display mt-1 text-2xl font-extrabold text-white">{offer.beatTitle}</h1>
            <p className="text-xs text-zinc-400">{offer.licenseName}</p>
          </div>

          <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-bold text-white">
            {canProceed ? <CheckCircle2 className="h-3.5 w-3.5 text-[#B9FF38]" /> : offer.status === 'rejected' ? <XCircle className="h-3.5 w-3.5 text-rose-400" /> : <Clock className="h-3.5 w-3.5 text-amber-300" />}
            {offer.status}
          </span>
        </div>

        <div className="rounded-2xl border border-white/10 bg-black/40 p-4 space-y-1.5 text-xs">
          <div className="flex justify-between text-zinc-400">
            <span>{isRu ? 'Ваше предложение' : 'Your Offer'}</span>
            <span className="font-mono-tech text-zinc-200">
              {((Number(offer.offeredCents) || 0) / 100).toFixed(2)} {offer.currency}
            </span>
          </div>
          {offer.agreedCents && (
            <div className="flex justify-between text-sm font-bold text-white border-t border-white/10 pt-2">
              <span>{isRu ? 'Согласованная цена' : 'Agreed Price'}</span>
              <span className="font-mono-tech text-[#B9FF38]">
                {((Number(offer.agreedCents) || 0) / 100).toFixed(2)} {offer.currency}
              </span>
            </div>
          )}
          {offer.expiresAt && (
            <p className="text-[11px] text-amber-200 pt-1">
              {isRu ? 'Действует до:' : 'Valid until:'} {new Date(offer.expiresAt).toLocaleString()}
            </p>
          )}
          {offer.ownerNote && <p className="text-zinc-300 pt-1">{offer.ownerNote}</p>}
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}

        {canProceed && (
          <div className="space-y-3">
            {methods.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {methods.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMethod(m.id)}
                    className={`rounded-xl border px-3.5 py-2.5 text-left text-xs font-bold cursor-pointer ${
                      method === m.id ? 'border-[#B9FF38] bg-[#B9FF38]/10 text-white' : 'border-white/10 bg-black/40 text-zinc-300'
                    }`}
                  >
                    <CreditCard className="inline h-3.5 w-3.5 mr-1.5 text-[#B9FF38]" />
                    {isRu ? m.label : m.labelEn}
                  </button>
                ))}
              </div>
            )}

            <p className="text-[11px] text-zinc-400">
              {isRu
                ? 'Согласование цены закрепляет её за вами, но файлы и PDF откроются только после оплаты и подтверждения владельцем.'
                : 'Accepting the price creates your order, and files + PDF unlock only after payment verification by the owner.'}
            </p>

            <button
              type="button"
              disabled={submitting || methods.length === 0}
              onClick={handleAccept}
              className="btn-accent inline-flex h-12 w-full items-center justify-center rounded-xl text-sm font-extrabold cursor-pointer disabled:opacity-50"
            >
              {submitting
                ? isRu
                  ? 'Оформление...'
                  : 'Creating order...'
                : isRu
                ? 'Согласиться и перейти к оплате'
                : 'Accept & Proceed to Payment'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
