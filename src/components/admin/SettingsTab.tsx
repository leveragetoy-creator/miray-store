import React, { useState } from 'react';
import { Bell, Check, Disc3, Plus, Save, Trash2 } from 'lucide-react';
import {
  detectTelegramAdminChat,
  sendTestTelegramAlert,
  updateStoreSettings,
} from '../../api/client';
import type {
  AdminAuthConfig,
  LicenseTier,
  PaymentProvidersSummary,
  PlacementItem,
  StoreSettings,
} from '../../types/store';

interface SettingsTabProps {
  settings: StoreSettings;
  licenses: LicenseTier[];
  authConfig?: AdminAuthConfig;
  paymentProviders?: PaymentProvidersSummary;
  onSaved: () => void;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  settings,
  licenses,
  authConfig,
  paymentProviders,
  onSaved,
}) => {
  const [form, setForm] = useState<StoreSettings>(settings);
  const [licenseList, setLicenseList] = useState<LicenseTier[]>(licenses);
  const [newPassword, setNewPassword] = useState('');

  // New Placement inputs
  const [plArtist, setPlArtist] = useState('');
  const [plTrack, setPlTrack] = useState('');
  const [plYear, setPlYear] = useState(String(new Date().getFullYear()));
  const [plUrl, setPlUrl] = useState('');

  // SMTP & Telegram OAuth settings
  const [smtpHost, setSmtpHost] = useState(authConfig?.smtpHost || '');
  const [smtpPort, setSmtpPort] = useState(String(authConfig?.smtpPort || 465));
  const [smtpUser, setSmtpUser] = useState(authConfig?.smtpUser || '');
  const [smtpPass, setSmtpPass] = useState('');
  const [smtpFrom, setSmtpFrom] = useState(authConfig?.smtpFrom || '');
  const [emailWebhookUrl, setEmailWebhookUrl] = useState(authConfig?.emailWebhookUrl || '');
  const [tgBotUsername, setTgBotUsername] = useState(authConfig?.telegramBotUsername || '');
  const [tgBotToken, setTgBotToken] = useState('');
  const [tgAdminChatId, setTgAdminChatId] = useState(authConfig?.telegramAdminChatId || '');
  const [tgStatusMsg, setTgStatusMsg] = useState<string | null>(null);
  const [tgBusy, setTgBusy] = useState(false);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const handleLicenseFieldChange = (
    key: string,
    field: keyof LicenseTier,
    val: string | number | string[]
  ) => {
    setLicenseList((prev) =>
      prev.map((l) => (l.key === key ? { ...l, [field]: val } : l))
    );
  };

  const handleAddPlacement = () => {
    if (!plArtist.trim() || !plTrack.trim()) return;
    const item: PlacementItem = {
      id: `pl-${Date.now()}`,
      artist: plArtist.trim(),
      trackTitle: plTrack.trim(),
      year: plYear.trim(),
      url: plUrl.trim() || undefined,
    };
    setForm((prev) => ({
      ...prev,
      placements: [...(prev.placements || []), item],
    }));
    setPlArtist('');
    setPlTrack('');
    setPlUrl('');
  };

  const handleRemovePlacement = (id: string) => {
    setForm((prev) => ({
      ...prev,
      placements: (prev.placements || []).filter((p) => p.id !== id),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateStoreSettings({
        settings: form,
        licenses: licenseList,
        newAdminPassword: newPassword.trim() ? newPassword.trim() : undefined,
        authConfig: {
          smtpHost,
          smtpPort: Number(smtpPort) || 465,
          smtpSecure: (Number(smtpPort) || 465) === 465,
          smtpUser,
          smtpPass: smtpPass.trim() || undefined,
          smtpFrom,
          emailWebhookUrl: emailWebhookUrl.trim(),
          telegramBotUsername: tgBotUsername,
          telegramBotToken: tgBotToken.trim() || undefined,
          telegramAdminChatId: tgAdminChatId.trim(),
        },
      });
      setNewPassword('');
      setSmtpPass('');
      setTgBotToken('');
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-sm text-white outline-none focus:border-[var(--gold)]/45';

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Storefront Branding & Visibility */}
      <div className="rounded-3xl border border-white/[0.08] bg-[var(--bg-surface)] p-6 space-y-4">
        <h3 className="font-display text-lg font-bold text-white">Storefront Branding &amp; Visibility</h3>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">Store Name</label>
            <input
              value={form.storeName}
              onChange={(e) => setForm({ ...form, storeName: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              Producer Legal Name (for PDF Contracts)
            </label>
            <input
              value={form.producerLegalName || ''}
              onChange={(e) => setForm({ ...form, producerLegalName: e.target.value })}
              placeholder="e.g. MIRAY / Your Full Name"
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">Location</label>
            <input
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
              className={inputClass}
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-300">Hero Tagline</label>
          <input
            value={form.tagline}
            onChange={(e) => setForm({ ...form, tagline: e.target.value })}
            className={inputClass}
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-300">
            About Producer (shown in About MIRAY section)
          </label>
          <textarea
            rows={3}
            value={form.aboutProducer || form.bio || ''}
            onChange={(e) => setForm({ ...form, aboutProducer: e.target.value, bio: e.target.value })}
            className={inputClass}
          />
        </div>

        {/* Visual & Display toggles */}
        <div className="flex flex-wrap items-center gap-5 rounded-2xl border border-white/10 bg-black/30 px-4 py-3">
          <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(form.showPublicPlays)}
              onChange={(e) => setForm({ ...form, showPublicPlays: e.target.checked })}
              className="accent-[var(--gold)]"
            />
            Show Public Total Plays Counter
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={form.showSpotlight !== false}
              onChange={(e) => setForm({ ...form, showSpotlight: e.target.checked })}
              className="accent-[var(--gold)]"
            />
            Show Spotlight Selection Section
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={form.heroAnimationEnabled !== false}
              onChange={(e) => setForm({ ...form, heroAnimationEnabled: e.target.checked })}
              className="accent-[var(--gold)]"
            />
            Enable Animated Hero Background
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-amber-300 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(form.paymentSandboxEnabled)}
              onChange={(e) => setForm({ ...form, paymentSandboxEnabled: e.target.checked })}
              className="accent-[var(--gold)]"
            />
            Enable Test Payment Sandbox Mode
          </label>
        </div>

        {/* Connected Online Payment Providers Status */}
        {paymentProviders && (
          <div className="rounded-2xl border border-white/10 bg-black/35 p-4 space-y-2">
            <p className="font-mono-tech text-[11px] font-semibold uppercase text-zinc-300">
              Online Payment Providers Status (Configured via Server Env)
            </p>
            <div className="flex flex-wrap gap-2 text-xs">
              {[
                { label: 'Stripe', ready: paymentProviders.stripeReady },
                { label: 'ЮKassa', ready: paymentProviders.yookassaReady },
                { label: 'PayPal REST', ready: paymentProviders.paypalReady },
                { label: 'Sandbox Test', ready: paymentProviders.sandboxReady },
                { label: 'Manual DM Checkout', ready: true },
              ].map((p) => (
                <span
                  key={p.label}
                  className={`rounded-lg border px-2.5 py-1 font-mono-tech text-[11px] ${
                    p.ready
                      ? 'border-[var(--gold)]/35 bg-[var(--gold)]/12 text-[var(--gold)]'
                      : 'border-white/10 bg-white/5 text-zinc-500'
                  }`}
                >
                  {p.label}: {p.ready ? 'READY' : 'NOT SET'}
                </span>
              ))}
            </div>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-300">
            New Admin Password (leave blank to keep current)
          </label>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Min 4 characters"
            className={inputClass}
          />
        </div>
      </div>

      {/* Social Links & Payments */}
      <div className="rounded-3xl border border-white/[0.08] bg-[var(--bg-surface)] p-6 space-y-4">
        <h3 className="font-display text-lg font-bold text-white">Social Channels &amp; Payment</h3>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              Telegram Handle (without @)
            </label>
            <input
              value={form.telegramHandle}
              onChange={(e) => setForm({ ...form, telegramHandle: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              Instagram Handle (without @)
            </label>
            <input
              value={form.instagramHandle}
              onChange={(e) => setForm({ ...form, instagramHandle: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">Contact Email</label>
            <input
              type="email"
              value={form.contactEmail}
              onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">YouTube URL (optional)</label>
            <input
              value={form.youtubeUrl || ''}
              onChange={(e) => setForm({ ...form, youtubeUrl: e.target.value })}
              placeholder="https://youtube.com/@miray"
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">SoundCloud URL (optional)</label>
            <input
              value={form.soundcloudUrl || ''}
              onChange={(e) => setForm({ ...form, soundcloudUrl: e.target.value })}
              placeholder="https://soundcloud.com/miray"
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              PayPal.me URL (optional)
            </label>
            <input
              value={form.paypalMeUrl}
              onChange={(e) => setForm({ ...form, paypalMeUrl: e.target.value })}
              placeholder="Leave blank for DM checkout"
              className={inputClass}
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-300">
            Post-Order Payment Instructions
          </label>
          <textarea
            rows={2}
            value={form.paymentInstructions || ''}
            onChange={(e) => setForm({ ...form, paymentInstructions: e.target.value })}
            className={inputClass}
          />
        </div>
      </div>

      {/* Real Placements Manager */}
      <div className="rounded-3xl border border-white/[0.08] bg-[var(--bg-surface)] p-6 space-y-4">
        <div>
          <h3 className="font-display text-lg font-bold text-white flex items-center gap-2">
            <Disc3 className="h-4 w-4 text-[var(--gold)]" /> Official Placements (Hidden When Empty)
          </h3>
          <p className="mt-1 text-xs text-zinc-400">
            Add only real released tracks. The Placements section stays hidden on the storefront if this list is empty.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
          <input
            value={plArtist}
            onChange={(e) => setPlArtist(e.target.value)}
            placeholder="Artist Name"
            className={inputClass}
          />
          <input
            value={plTrack}
            onChange={(e) => setPlTrack(e.target.value)}
            placeholder="Track Title"
            className={inputClass}
          />
          <input
            value={plYear}
            onChange={(e) => setPlYear(e.target.value)}
            placeholder="Year"
            className={`${inputClass} font-mono-tech`}
          />
          <div className="flex gap-2">
            <input
              value={plUrl}
              onChange={(e) => setPlUrl(e.target.value)}
              placeholder="Spotify / YouTube URL"
              className={inputClass}
            />
            <button
              type="button"
              onClick={handleAddPlacement}
              className="btn-accent shrink-0 rounded-xl px-3.5 text-xs font-bold cursor-pointer"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>

        {(form.placements || []).length > 0 && (
          <div className="space-y-2">
            {(form.placements || []).map((pl) => (
              <div
                key={pl.id}
                className="flex items-center justify-between rounded-xl border border-white/10 bg-black/35 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <span className="font-semibold text-white">{pl.trackTitle}</span>{' '}
                  <span className="text-zinc-400">— {pl.artist} ({pl.year})</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemovePlacement(pl.id)}
                  className="text-zinc-500 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Email Verification SMTP + Telegram OAuth */}
      <div className="rounded-3xl border border-white/[0.08] bg-[var(--bg-surface)] p-6 space-y-5">
        <div>
          <h3 className="font-display text-lg font-bold text-white">
            Auth &amp; Notification Integrations (SMTP / Telegram)
          </h3>
        </div>

        <div className="space-y-3 border-t border-white/10 pt-4">
          <p className="font-mono-tech text-xs text-zinc-300 uppercase">
            Email Delivery (HTTPS Webhook / SMTP)
          </p>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              HTTPS Email Webhook URL (Recommended on Render Free)
            </label>
            <input
              value={emailWebhookUrl}
              onChange={(e) => setEmailWebhookUrl(e.target.value)}
              placeholder="https://script.google.com/macros/s/.../exec"
              className={inputClass}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">SMTP Host</label>
              <input value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.gmail.com" className={inputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">SMTP Port</label>
              <input type="number" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} className={`${inputClass} font-mono-tech`} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">From Header</label>
              <input value={smtpFrom} onChange={(e) => setSmtpFrom(e.target.value)} className={inputClass} />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">SMTP Username</label>
              <input value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                SMTP Password {authConfig?.smtpPassSet ? '(saved)' : ''}
              </label>
              <input type="password" value={smtpPass} onChange={(e) => setSmtpPass(e.target.value)} placeholder={authConfig?.smtpPassSet ? 'Leave blank to keep saved' : 'App password'} className={inputClass} />
            </div>
          </div>
        </div>

        <div className="space-y-3 border-t border-white/10 pt-4">
          <p className="font-mono-tech text-xs text-zinc-300 uppercase">
            Telegram Login &amp; Order Alerts (@BotFather)
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">Bot Username</label>
              <input value={tgBotUsername} onChange={(e) => setTgBotUsername(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Bot Token {authConfig?.telegramBotTokenSet ? '(saved)' : ''}
              </label>
              <input type="password" value={tgBotToken} onChange={(e) => setTgBotToken(e.target.value)} placeholder={authConfig?.telegramBotTokenSet ? 'Leave blank to keep saved' : 'Token'} className={inputClass} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">Producer Alert Chat ID</label>
              <input value={tgAdminChatId} onChange={(e) => setTgAdminChatId(e.target.value)} className={`${inputClass} font-mono-tech`} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={tgBusy}
              onClick={async () => {
                setTgBusy(true);
                setTgStatusMsg(null);
                try {
                  const res = await detectTelegramAdminChat();
                  setTgAdminChatId(res.chatId);
                  setTgStatusMsg(`Connected! Chat ID ${res.chatId} saved & test alert sent.`);
                  onSaved();
                } catch (err) {
                  setTgStatusMsg(err instanceof Error ? err.message : 'Detection failed.');
                } finally {
                  setTgBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-50 cursor-pointer"
            >
              <Bell className="h-3.5 w-3.5" /> Detect My Chat ID
            </button>

            <button
              type="button"
              disabled={tgBusy || !tgAdminChatId}
              onClick={async () => {
                setTgBusy(true);
                setTgStatusMsg(null);
                try {
                  await sendTestTelegramAlert();
                  setTgStatusMsg('Test Telegram alert sent!');
                } catch (err) {
                  setTgStatusMsg(err instanceof Error ? err.message : 'Test failed.');
                } finally {
                  setTgBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
            >
              Send Test Alert
            </button>
          </div>

          {tgStatusMsg && (
            <p className="rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs text-zinc-200">
              {tgStatusMsg}
            </p>
          )}
        </div>
      </div>

      {/* License Tiers Editor */}
      <div className="rounded-3xl border border-white/[0.08] bg-[var(--bg-surface)] p-6 space-y-5">
        <h3 className="font-display text-lg font-bold text-white">
          License Tiers, Prices &amp; PDF Contract Terms
        </h3>

        <div className="space-y-4">
          {licenseList.map((tier) => (
            <div key={tier.key} className="rounded-2xl border border-white/10 bg-black/35 p-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Tier Name ({tier.key.toUpperCase()})</label>
                  <input value={tier.name} onChange={(e) => handleLicenseFieldChange(tier.key, 'name', e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Badge</label>
                  <input value={tier.badge} onChange={(e) => handleLicenseFieldChange(tier.key, 'badge', e.target.value)} className={inputClass} />
                </div>
                {tier.key !== 'exclusive' ? (
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">Default Price (USD)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={tier.price ?? 0}
                      onChange={(e) => handleLicenseFieldChange(tier.key, 'price', Number(e.target.value) || 0)}
                      className={`${inputClass} font-mono-tech`}
                    />
                  </div>
                ) : (
                  <div className="flex items-end pb-2 text-xs text-zinc-500 font-mono-tech">
                    Negotiated Offer (1 of 1)
                  </div>
                )}
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Features (one per line)</label>
                <textarea
                  rows={2}
                  value={tier.features.join('\n')}
                  onChange={(e) =>
                    handleLicenseFieldChange(
                      tier.key,
                      'features',
                      e.target.value.split('\n').map((s) => s.trim()).filter(Boolean)
                    )
                  }
                  className={inputClass}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <button
        type="submit"
        disabled={saving}
        className="btn-accent inline-flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-bold cursor-pointer"
      >
        {savedNotice ? (
          <>
            <Check className="h-4 w-4" /> Settings Saved!
          </>
        ) : (
          <>
            <Save className="h-4 w-4" /> {saving ? 'Saving...' : 'Save All Settings'}
          </>
        )}
      </button>
    </form>
  );
};
