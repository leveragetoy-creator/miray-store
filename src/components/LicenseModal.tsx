import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Crown,
  ExternalLink,
  FileText,
  Send,
  ShoppingBag,
  X,
} from 'lucide-react';
import { submitOrder } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCart, type LeaseLicenseKey } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type { Beat, LicenseKey, LicenseTier, Order, StoreSettings } from '../types/store';
import { buildChannelLinks, buildOrderSummaryText, formatMoney } from '../utils/cartDeals';
import { ContractPreviewModal } from './ContractPreviewModal';

interface LicenseModalProps {
  beat: Beat | null;
  licenses: LicenseTier[];
  settings: StoreSettings;
  initialTab?: 'lease' | 'exclusive';
  onClose: () => void;
}

export const LicenseModal: React.FC<LicenseModalProps> = ({
  beat,
  licenses,
  settings,
  initialTab = 'lease',
  onClose,
}) => {
  const { user } = useAuth();
  const { addItem, setIsOpen, isInCart, getSelectedLicense, setSelectedLicense } = useCart();
  const { t } = useLanguage();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'lease' | 'exclusive'>(initialTab);
  const [selectedLease, setSelectedLeaseState] = useState<LeaseLicenseKey>('mp3');
  const [showCompare, setShowCompare] = useState(false);
  const [previewContractKey, setPreviewContractKey] = useState<LicenseKey | null>(null);

  // Exclusive offer form state (guest or user — no registration wall!)
  const [artistName, setArtistName] = useState(user?.artistName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [socialHandle, setSocialHandle] = useState(user?.socialHandle || '');
  const [offerAmount, setOfferAmount] = useState('500');
  const [notes, setNotes] = useState('');
  const [website, setWebsite] = useState(''); // honeypot
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedOrder, setSubmittedOrder] = useState<Order | null>(null);

  useEffect(() => {
    setTab(initialTab);
    setSubmittedOrder(null);
    setError(null);
    if (beat) {
      setSelectedLeaseState(getSelectedLicense(beat.id));
    }
  }, [initialTab, beat, getSelectedLicense]);

  useEffect(() => {
    if (user) {
      setArtistName((prev) => prev || user.artistName);
      setEmail((prev) => prev || user.email);
      setSocialHandle((prev) => prev || user.socialHandle || '');
    }
  }, [user]);

  useEffect(() => {
    if (!beat) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [beat, onClose]);

  if (!beat) return null;

  const leaseTiers = licenses.filter(
    (l): l is LicenseTier & { key: LeaseLicenseKey } => l.key !== 'exclusive'
  );
  const existingCartItem = isInCart(beat.id);

  const handleSelectLeaseTier = (key: LeaseLicenseKey) => {
    setSelectedLeaseState(key);
    // Persist user's chosen license immediately so catalog displays the matching tier price!
    setSelectedLicense(beat.id, key);
  };

  const handleAddLease = () => {
    addItem(beat, selectedLease);
    const tierName = leaseTiers.find((l) => l.key === selectedLease)?.name || selectedLease.toUpperCase();
    showToast(`${beat.title} (${tierName}) — ${t.catalog.addedToCart}`, 'success');
    onClose();
    setIsOpen(true);
  };

  const handleSubmitOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const parsedOffer = Math.max(50, Number(offerAmount) || 0);
      const { order } = await submitOrder({
        type: 'exclusive_offer',
        artistName,
        email,
        socialHandle,
        contactChannel: 'telegram',
        notes: notes || `Exclusive rights inquiry for "${beat.title}"`,
        items: [
          {
            beatId: beat.id,
            beatTitle: beat.title,
            licenseKey: 'exclusive',
            licenseName: 'Exclusive Rights Offer',
            price: parsedOffer,
            isFreeBogo: false,
          },
        ],
        subtotal: parsedOffer,
        discount: 0,
        total: parsedOffer,
        idempotencyKey: `excl-${beat.id}-${email.trim().toLowerCase()}-${parsedOffer}`,
        website,
      });
      setSubmittedOrder(order);
      showToast('Exclusive offer sent!', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send offer.');
    } finally {
      setSubmitting(false);
    }
  };

  const summaryText = submittedOrder
    ? buildOrderSummaryText({
        orderCode: submittedOrder.orderCode,
        artistName: submittedOrder.artistName,
        email: submittedOrder.email,
        socialHandle: submittedOrder.socialHandle,
        items: submittedOrder.items,
        subtotal: submittedOrder.subtotal,
        discount: submittedOrder.discount,
        total: submittedOrder.total,
        storeName: settings.storeName,
        notes: submittedOrder.notes,
      })
    : '';
  const channelLinks = submittedOrder ? buildChannelLinks(settings, summaryText) : null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-white/12 bg-[#101014] p-5 sm:p-6 shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Beat header */}
        <div className="flex items-center gap-4 pr-10">
          <img
            src={beat.coverUrl}
            alt={beat.title}
            className="h-16 w-16 shrink-0 rounded-2xl border border-white/10 object-cover"
          />
          <div className="min-w-0">
            <h3 className="font-display truncate text-xl font-bold text-white">{beat.title}</h3>
            <p className="font-mono-tech text-xs text-zinc-400">
              {beat.bpm} BPM • {beat.musicalKey} • {beat.genre}
            </p>
          </div>
        </div>

        {/* Tabs */}
        <div className="mt-5 grid grid-cols-2 gap-2 rounded-2xl border border-white/10 bg-[#0A0A0D] p-1">
          <button
            type="button"
            onClick={() => setTab('lease')}
            className={`min-h-[40px] rounded-xl py-2 text-xs font-bold transition-all cursor-pointer ${
              tab === 'lease'
                ? 'bg-[#B9FF38] text-[#070709]'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            {t.licensing.leaseTab}
          </button>
          <button
            type="button"
            onClick={() => setTab('exclusive')}
            className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition-all cursor-pointer ${
              tab === 'exclusive'
                ? 'bg-[#B9FF38] text-[#070709]'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Crown className="h-3.5 w-3.5" /> {t.licensing.exclusiveTab}
          </button>
        </div>

        {tab === 'lease' ? (
          <div className="mt-5 space-y-3">
            <div className="space-y-2.5">
              {leaseTiers.map((tier) => {
                const price = beat.prices[tier.key] ?? tier.price ?? 29.99;
                const active = selectedLease === tier.key;
                return (
                  <button
                    key={tier.key}
                    type="button"
                    onClick={() => handleSelectLeaseTier(tier.key)}
                    className={`w-full rounded-2xl border p-4 text-left transition-all cursor-pointer ${
                      active
                        ? 'border-[#B9FF38]/70 bg-[#B9FF38]/[0.07]'
                        : 'border-white/10 bg-[#141419] hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            active
                              ? 'border-[#B9FF38] bg-[#B9FF38] text-[#070709]'
                              : 'border-zinc-600'
                          }`}
                        >
                          {active && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                        </span>
                        <span className="font-display text-sm font-bold text-white">
                          {tier.name}
                        </span>
                        {tier.popular && (
                          <span className="rounded-full bg-[#B9FF38]/15 px-2 py-0.5 text-[10px] font-bold text-[#B9FF38]">
                            POPULAR
                          </span>
                        )}
                      </div>
                      <span className="font-mono-tech text-base font-bold text-white">
                        {formatMoney(price)}
                      </span>
                    </div>
                    <p className="mt-1.5 pl-6 text-xs text-zinc-400">
                      {tier.format} • {tier.streamsCap} • {tier.musicVideos}
                    </p>
                  </button>
                );
              })}

              {/* Quick Exclusive Option Row */}
              <button
                type="button"
                onClick={() => setTab('exclusive')}
                className="w-full rounded-2xl border border-dashed border-white/15 bg-black/30 p-3.5 text-left transition-all hover:border-white/30 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Crown className="h-4 w-4 text-[#B9FF38]" />
                    <span className="font-display text-sm font-bold text-white">
                      Exclusive Rights
                    </span>
                  </div>
                  <span className="font-mono-tech text-xs font-semibold text-[#B9FF38]">
                    Make Offer →
                  </span>
                </div>
              </button>
            </div>

            {/* Expandable License Comparison Table */}
            <div className="rounded-2xl border border-white/10 bg-[#0A0A0D] overflow-hidden">
              <button
                type="button"
                onClick={() => setShowCompare((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
              >
                <span>
                  {showCompare ? t.licensing.hideCompare : t.licensing.compareToggle}
                </span>
                {showCompare ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>

              {showCompare && (
                <div className="overflow-x-auto border-t border-white/10 px-3 pb-3 pt-2">
                  <table className="w-full text-left text-[11px]">
                    <thead>
                      <tr className="border-b border-white/10 font-mono-tech text-zinc-500">
                        <th className="py-2 pr-3">Tier</th>
                        <th className="py-2 pr-3">Files</th>
                        <th className="py-2 pr-3">Streams</th>
                        <th className="py-2 pr-3">Videos</th>
                        <th className="py-2 text-right">Price</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] text-zinc-300">
                      {leaseTiers.map((tier) => (
                        <tr key={tier.key}>
                          <td className="py-2 pr-3 font-semibold text-white">{tier.name}</td>
                          <td className="py-2 pr-3">{tier.format}</td>
                          <td className="py-2 pr-3">{tier.streamsCap}</td>
                          <td className="py-2 pr-3">{tier.musicVideos}</td>
                          <td className="py-2 text-right font-mono-tech font-bold text-[#B9FF38]">
                            {formatMoney(beat.prices[tier.key] ?? tier.price ?? 29.99)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => setPreviewContractKey(selectedLease)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
              >
                <FileText className="h-4 w-4" /> {t.licensing.previewContract}
              </button>
              <button
                type="button"
                onClick={handleAddLease}
                className="btn-accent inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold cursor-pointer"
              >
                <ShoppingBag className="h-4 w-4" />
                {existingCartItem ? t.licensing.updateCart : t.licensing.addToCart} —{' '}
                {leaseTiers.find((l) => l.key === selectedLease)?.name} (
                {formatMoney(beat.prices[selectedLease] ?? 29.99)})
              </button>
            </div>
          </div>
        ) : submittedOrder ? (
          <div className="mt-5 space-y-4 rounded-2xl border border-[#B9FF38]/35 bg-[#B9FF38]/[0.06] p-5">
            <div>
              <p className="font-mono-tech text-xs font-bold text-[#B9FF38]">
                OFFER LOGGED • #{submittedOrder.orderCode}
              </p>
              <h4 className="font-display mt-1 text-lg font-bold text-white">
                Exclusive Offer Submitted!
              </h4>
              <p className="mt-1 text-xs text-zinc-300">
                For fastest response, send your offer summary directly via Telegram or Instagram DM:
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {channelLinks?.telegramUrl && (
                <a
                  href={channelLinks.telegramUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold"
                >
                  <Send className="h-3.5 w-3.5" /> Open Telegram
                </a>
              )}
              {channelLinks?.instagramUrl && (
                <a
                  href={channelLinks.instagramUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => navigator.clipboard?.writeText(summaryText).catch(() => {})}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-4 py-2.5 text-xs font-bold text-white hover:bg-white/20"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Copy &amp; Open IG DM
                </a>
              )}
              {channelLinks?.emailUrl && (
                <a
                  href={channelLinks.emailUrl}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-4 py-2.5 text-xs font-bold text-white hover:bg-white/20"
                >
                  Email Producer
                </a>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmitOffer} className="mt-5 space-y-3.5">
            <p className="text-xs text-zinc-400">
              Submit an exclusive buyout offer for <strong className="text-white">{beat.title}</strong>.
              Once accepted and paid, the beat is permanently retired from the store and all stems &amp; master rights transfer to you.
            </p>

            {/* Hidden anti-spam honeypot */}
            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              className="hidden"
              aria-hidden="true"
            />

            {error && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Artist / Label Name *
                </label>
                <input
                  required
                  value={artistName}
                  onChange={(e) => setArtistName(e.target.value)}
                  placeholder="e.g. Lil Nova"
                  className="w-full rounded-xl border border-white/10 bg-[#0A0A0D] px-3 py-2.5 text-sm text-white outline-none focus:border-[#B9FF38]/60"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Email for Contract &amp; Stems *
                </label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="artist@gmail.com"
                  className="w-full rounded-xl border border-white/10 bg-[#0A0A0D] px-3 py-2.5 text-sm text-white outline-none focus:border-[#B9FF38]/60"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Your Offer (USD) *
                </label>
                <input
                  required
                  type="number"
                  min={50}
                  step="10"
                  value={offerAmount}
                  onChange={(e) => setOfferAmount(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#0A0A0D] px-3 py-2.5 font-mono-tech text-sm text-white outline-none focus:border-[#B9FF38]/60"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Instagram or Telegram Handle
                </label>
                <input
                  value={socialHandle}
                  onChange={(e) => setSocialHandle(e.target.value)}
                  placeholder="@yourhandle"
                  className="w-full rounded-xl border border-white/10 bg-[#0A0A0D] px-3 py-2.5 text-sm text-white outline-none focus:border-[#B9FF38]/60"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Project Details / Release Timeline
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Tell us about your upcoming single, album, or custom edit requests..."
                className="w-full rounded-xl border border-white/10 bg-[#0A0A0D] px-3 py-2 text-sm text-white outline-none focus:border-[#B9FF38]/60"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="btn-accent w-full min-h-[44px] rounded-xl py-3 text-sm font-bold disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Submitting Offer...' : `Submit $${offerAmount || 0} Exclusive Offer`}
            </button>
          </form>
        )}
      </div>

      <ContractPreviewModal
        licenseKey={previewContractKey}
        beatId={beat.id}
        onClose={() => setPreviewContractKey(null)}
      />
    </div>
  );
};
