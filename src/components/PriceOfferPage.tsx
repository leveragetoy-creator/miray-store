import React, { useEffect, useState } from 'react';
import '../orders.css';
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
      <div className="order-page mx-auto max-w-lg px-4 py-16 text-center text-xs text-[var(--low)]">
        {isRu ? 'Загрузка предложения...' : 'Loading offer...'}
      </div>
    );
  }

  if (!offer) {
    return (
      <div className="order-page mx-auto max-w-lg px-4 py-16">
        <div className="order-paper text-center space-y-3">
          <Lock className="mx-auto h-7 w-7 text-[var(--low)]" />
          <p className="text-sm font-bold text-[var(--fg)]">{error || (isRu ? 'Нет доступа к предложению' : 'Access denied')}</p>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex items-center gap-1 text-xs text-[var(--gold)] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {isRu ? 'В каталог' : 'Back to Catalog'}
          </button>
        </div>
      </div>
    );
  }

  const canProceed = offer.status === 'accepted' || offer.status === 'countered';
  const offerLabels: Record<string, string> = isRu
    ? { accepted: 'Принято', countered: 'Встречная цена', pending: 'На рассмотрении', rejected: 'Отклонено', expired: 'Истекло', converted: 'Заказ создан' }
    : { accepted: 'Accepted', countered: 'Counteroffer', pending: 'Pending', rejected: 'Rejected', expired: 'Expired', converted: 'Order created' };

  return (
    <div className="order-page mx-auto max-w-xl px-4 py-10 pb-28 space-y-5">
      <button
        type="button"
        onClick={() => onNavigate('/')}
        className="inline-flex items-center gap-1.5 btn-night-outline px-3 py-2 text-xs text-[var(--order-ink)] hover:text-[var(--fg)] cursor-pointer"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> {isRu ? 'Каталог' : 'Catalog'}
      </button>

      <div className="order-paper space-y-5">
        <div className="order-head">
          <div>
            <p className="order-eyebrow">
              {isRu ? 'СОГЛАСОВАНИЕ ЦЕНЫ' : 'PRICE OFFER'} // {offer.offerCode}
            </p>
            <h1 className="font-poster mt-1 text-3xl">{offer.beatTitle}</h1>
            <p className="text-xs text-[var(--low)]">{offer.licenseName}</p>
          </div>

          <span className={`order-stamp ${canProceed ? 'is-ready' : ''}`}>
            {canProceed ? <CheckCircle2 className="h-3.5 w-3.5 text-[var(--gold)]" /> : offer.status === 'rejected' ? <XCircle className="h-3.5 w-3.5 text-[var(--order-alert)]" /> : <Clock className="h-3.5 w-3.5 text-[var(--gold)]" />}
            {offerLabels[offer.status] || offer.status}
          </span>
        </div>

        <div className="order-track space-y-2 text-sm">
          <div className="flex flex-wrap justify-between gap-2 text-[var(--low)]">
            <span>{isRu ? 'Ваше предложение' : 'Your Offer'}</span>
            <span className="font-mono-tech text-[var(--fg)]">
              {((Number(offer.offeredCents) || 0) / 100).toFixed(2)} {offer.currency}
            </span>
          </div>
          {offer.agreedCents && (
            <div className="order-total">
              <span>{isRu ? 'Согласованная цена' : 'Agreed Price'}</span>
              <span className="font-mono-tech text-[var(--gold)]">
                {((Number(offer.agreedCents) || 0) / 100).toFixed(2)} {offer.currency}
              </span>
            </div>
          )}
          {offer.expiresAt && (
            <p className="text-xs text-[var(--gold)] pt-1">
              {isRu ? 'Действует до:' : 'Valid until:'} {new Date(offer.expiresAt).toLocaleString()}
            </p>
          )}
          {offer.ownerNote && <p className="text-[var(--order-ink)] pt-1">{offer.ownerNote}</p>}
        </div>

        {error && (
          <div className="order-warning" role="alert">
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
                    className="order-method px-3.5 py-2.5 text-left text-xs font-bold cursor-pointer"
                    aria-pressed={method === m.id}
                  >
                    <CreditCard className="inline h-3.5 w-3.5 mr-1.5 text-[var(--gold)]" />
                    {isRu ? m.label : m.labelEn}
                  </button>
                ))}
              </div>
            )}

            {!methods.length && (
              <p className="order-note" role="status">
                {isRu ? 'Сейчас нет доступных способов оплаты.' : 'No payment methods are available right now.'}
              </p>
            )}
            <p className="order-subtitle">
              {isRu
                ? 'Согласование цены закрепляет её за вами, но файлы и PDF откроются только после оплаты и подтверждения владельцем.'
                : 'Accepting the price creates your order, and files + PDF unlock only after payment verification by the owner.'}
            </p>

            <button
              type="button"
              disabled={submitting || methods.length === 0}
              onClick={handleAccept}
              className="btn-accent inline-flex h-12 w-full items-center justify-center rounded-[var(--radius-control)] text-sm font-extrabold cursor-pointer disabled:opacity-50"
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
