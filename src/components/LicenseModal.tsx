import React, { useEffect, useState } from 'react';
import { Check, Crown, ExternalLink, FileText, Send, ShoppingBag, X } from 'lucide-react';
import { submitOrder } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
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
  const { user, requireAuth } = useAuth();
  const { addItem, setIsOpen, isInCart } = useCart();
  const [tab, setTab] = useState<'lease' | 'exclusive'>(initialTab);
  const [selectedLease, setSelectedLease] = useState<Exclude<LicenseKey, 'exclusive'>>(
    (beat && isInCart(beat.id)?.licenseKey) || 'stems'
  );
  const [previewContractKey, setPreviewContractKey] = useState<LicenseKey | null>(null);

  // Exclusive offer form state
  const [artistName, setArtistName] = useState(user?.artistName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [socialHandle, setSocialHandle] = useState(user?.socialHandle || '');
  const [offerAmount, setOfferAmount] = useState('500');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedOrder, setSubmittedOrder] = useState<Order | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, beat]);

  useEffect(() => {
    if (user) {
      setArtistName((prev) => prev || user.artistName);
      setEmail((prev) => prev || user.email);
      setSocialHandle((prev) => prev || user.socialHandle || '');
    }
  }, [user]);

  if (!beat) return null;

  const leaseTiers = licenses.filter(
    (l): l is LicenseTier & { key: Exclude<LicenseKey, 'exclusive'> } => l.key !== 'exclusive'
  );

  const handleAddLease = () => {
    if (
      !requireAuth('Register or sign in first to add beats to your cart.', () => {
        addItem(beat, selectedLease);
        onClose();
        setIsOpen(true);
      })
    ) {
      return;
    }
  };

  const handleSubmitOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const parsedOffer = Math.max(0, Number(offerAmount) || 0);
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
      });
      setSubmittedOrder(order);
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-white/10 bg-[#111114] p-6 shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute right-4 top-4 rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:text-white cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Beat header */}
        <div className="flex items-center gap-4 pr-10">
          <img
            src={beat.coverUrl}
            alt={beat.title}
            className="h-16 w-16 rounded-2xl border border-white/10 object-cover"
          />
          <div>
            <h3 className="font-display text-xl font-bold text-white">{beat.title}</h3>
            <p className="font-mono-tech text-xs text-zinc-400">
              {beat.bpm} BPM • {beat.musicalKey} • {beat.genre}
            </p>
          </div>
        </div>

        {/* Tabs */}
        <div className="mt-5 grid grid-cols-2 gap-2 rounded-2xl border border-white/10 bg-black/40 p-1">
          <button
            type="button"
            onClick={() => setTab('lease')}
            className={`rounded-xl py-2 text-xs font-semibold transition-all cursor-pointer ${
              tab === 'lease'
                ? 'bg-white text-zinc-950'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Lease Licenses
          </button>
          <button
            type="button"
            onClick={() => setTab('exclusive')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-all cursor-pointer ${
              tab === 'exclusive'
                ? 'bg-white text-zinc-950'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Crown className="h-3.5 w-3.5" /> Exclusive Offer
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
                    onClick={() => setSelectedLease(tier.key)}
                    className={`w-full rounded-2xl border p-4 text-left transition-all cursor-pointer ${
                      active
                        ? 'border-white/50 bg-white/[0.08]'
                        : 'border-white/10 bg-white/[0.02] hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                            active
                              ? 'border-white bg-white text-zinc-950'
                              : 'border-zinc-600'
                          }`}
                        >
                          {active && <Check className="h-2.5 w-2.5" />}
                        </span>
                        <span className="font-display text-sm font-bold text-white">
                          {tier.name}
                        </span>
                        {tier.popular && (
                          <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-zinc-200">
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
            </div>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => setPreviewContractKey(selectedLease)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
              >
                <FileText className="h-4 w-4" /> Preview Contract
              </button>
              <button
                type="button"
                onClick={handleAddLease}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-white py-3 text-sm font-bold text-zinc-950 transition-all hover:bg-zinc-200 cursor-pointer"
              >
                <ShoppingBag className="h-4 w-4" />
                Add {leaseTiers.find((t) => t.key === selectedLease)?.name} to Cart (
                {formatMoney(beat.prices[selectedLease] ?? 29.99)})
              </button>
            </div>
          </div>
        ) : submittedOrder ? (
          <div className="mt-5 space-y-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5">
            <div>
              <p className="font-mono-tech text-xs text-emerald-300">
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
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-xs font-bold text-zinc-950 hover:bg-zinc-200"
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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-xs font-bold text-white hover:bg-white/20"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Copy &amp; Open IG DM
                </a>
              )}
              {channelLinks?.emailUrl && (
                <a
                  href={channelLinks.emailUrl}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-xs font-bold text-white hover:bg-white/20"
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
              Once accepted, the beat is removed from the storefront and all stems &amp; ownership rights transfer to you.
            </p>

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
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm text-white outline-none focus:border-white/40"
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
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm text-white outline-none focus:border-white/40"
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
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 font-mono-tech text-sm text-white outline-none focus:border-white/40"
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
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm text-white outline-none focus:border-white/40"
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
                className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-white/40"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-white py-3 text-sm font-bold text-zinc-950 transition-all hover:bg-zinc-200 disabled:opacity-50 cursor-pointer"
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
