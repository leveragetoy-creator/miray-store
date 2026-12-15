import React, { useState } from 'react';
import { Check, Save } from 'lucide-react';
import { updateStoreSettings } from '../../api/client';
import type { AdminAuthConfig, LicenseTier, StoreSettings } from '../../types/store';

interface SettingsTabProps {
  settings: StoreSettings;
  licenses: LicenseTier[];
  authConfig?: AdminAuthConfig;
  onSaved: () => void;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  settings,
  licenses,
  authConfig,
  onSaved,
}) => {
  const [form, setForm] = useState<StoreSettings>(settings);
  const [licenseList, setLicenseList] = useState<LicenseTier[]>(licenses);
  const [newPassword, setNewPassword] = useState('');

  // SMTP / Telegram / Instagram OAuth settings
  const [smtpHost, setSmtpHost] = useState(authConfig?.smtpHost || '');
  const [smtpPort, setSmtpPort] = useState(String(authConfig?.smtpPort || 465));
  const [smtpUser, setSmtpUser] = useState(authConfig?.smtpUser || '');
  const [smtpPass, setSmtpPass] = useState('');
  const [smtpFrom, setSmtpFrom] = useState(authConfig?.smtpFrom || '');
  const [tgBotUsername, setTgBotUsername] = useState(authConfig?.telegramBotUsername || '');
  const [tgBotToken, setTgBotToken] = useState('');
  const [igClientId, setIgClientId] = useState(authConfig?.instagramClientId || '');
  const [igClientSecret, setIgClientSecret] = useState('');
  const [igRedirectUri, setIgRedirectUri] = useState(
    authConfig?.instagramRedirectUri || 'http://localhost:5173/api/auth/instagram/callback'
  );

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const handlePriceChange = (key: string, val: string) => {
    const num = Number(val);
    setLicenseList((prev) =>
      prev.map((l) => (l.key === key ? { ...l, price: Number.isFinite(num) ? num : 0 } : l))
    );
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
          telegramBotUsername: tgBotUsername,
          telegramBotToken: tgBotToken.trim() || undefined,
          instagramClientId: igClientId,
          instagramClientSecret: igClientSecret.trim() || undefined,
          instagramRedirectUri: igRedirectUri,
        },
      });
      setNewPassword('');
      setSmtpPass('');
      setTgBotToken('');
      setIgClientSecret('');
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-sm text-white outline-none focus:border-white/40';

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="rounded-3xl border border-white/10 bg-[#101013] p-6 space-y-4">
        <h3 className="font-display text-lg font-bold text-white">Storefront Branding</h3>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">Store Name</label>
            <input
              value={form.storeName}
              onChange={(e) => setForm({ ...form, storeName: e.target.value })}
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
            Top Announcement Bar (optional)
          </label>
          <input
            value={form.heroAnnouncement}
            onChange={(e) => setForm({ ...form, heroAnnouncement: e.target.value })}
            className={inputClass}
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-300">Producer Bio</label>
          <textarea
            rows={2}
            value={form.bio}
            onChange={(e) => setForm({ ...form, bio: e.target.value })}
            className={inputClass}
          />
        </div>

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

      {/* Socials & Payments */}
      <div className="rounded-3xl border border-white/10 bg-[#101013] p-6 space-y-4">
        <h3 className="font-display text-lg font-bold text-white">Direct Order Channels &amp; PayPal</h3>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
            <label className="mb-1 block text-xs font-medium text-zinc-300">PayPal.me URL</label>
            <input
              value={form.paypalMeUrl}
              onChange={(e) => setForm({ ...form, paypalMeUrl: e.target.value })}
              placeholder="https://paypal.me/yourname"
              className={inputClass}
            />
          </div>
        </div>
      </div>

      {/* Email Verification SMTP + Telegram & Instagram OAuth */}
      <div className="rounded-3xl border border-white/10 bg-[#101013] p-6 space-y-5">
        <div>
          <h3 className="font-display text-lg font-bold text-white">
            Auth &amp; Verification Integrations (SMTP / Telegram / Instagram)
          </h3>
          <p className="mt-1 text-xs text-zinc-400">
            Configure SMTP (e.g. Gmail App Password) to send real 5-digit email codes, and add Telegram Bot / Instagram App keys for live one-click OAuth.
          </p>
        </div>

        {/* SMTP */}
        <div className="space-y-3 border-t border-white/10 pt-4">
          <p className="font-mono-tech text-xs text-zinc-300 uppercase">Email SMTP (5-Digit Code Delivery)</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">SMTP Host</label>
              <input
                value={smtpHost}
                onChange={(e) => setSmtpHost(e.target.value)}
                placeholder="smtp.gmail.com"
                className={inputClass}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">SMTP Port</label>
              <input
                type="number"
                value={smtpPort}
                onChange={(e) => setSmtpPort(e.target.value)}
                placeholder="465"
                className={`${inputClass} font-mono-tech`}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">From Header (optional)</label>
              <input
                value={smtpFrom}
                onChange={(e) => setSmtpFrom(e.target.value)}
                placeholder="MIRAY STORE <you@gmail.com>"
                className={inputClass}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">SMTP Username / Email</label>
              <input
                value={smtpUser}
                onChange={(e) => setSmtpUser(e.target.value)}
                placeholder="yourname@gmail.com"
                className={inputClass}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                SMTP Password / App Password {authConfig?.smtpPassSet ? '(saved)' : ''}
              </label>
              <input
                type="password"
                value={smtpPass}
                onChange={(e) => setSmtpPass(e.target.value)}
                placeholder={authConfig?.smtpPassSet ? 'Leave blank to keep saved' : 'App password'}
                className={inputClass}
              />
            </div>
          </div>
        </div>

        {/* Telegram Login Widget */}
        <div className="space-y-3 border-t border-white/10 pt-4">
          <p className="font-mono-tech text-xs text-zinc-300 uppercase">Telegram Login Widget (@BotFather)</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">Bot Username (without @)</label>
              <input
                value={tgBotUsername}
                onChange={(e) => setTgBotUsername(e.target.value)}
                placeholder="MirayStoreLoginBot"
                className={inputClass}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Bot Token {authConfig?.telegramBotTokenSet ? '(saved)' : ''}
              </label>
              <input
                type="password"
                value={tgBotToken}
                onChange={(e) => setTgBotToken(e.target.value)}
                placeholder={authConfig?.telegramBotTokenSet ? 'Leave blank to keep saved' : '123456:ABC-DEF...'}
                className={inputClass}
              />
            </div>
          </div>
        </div>

        {/* Instagram OAuth */}
        <div className="space-y-3 border-t border-white/10 pt-4">
          <p className="font-mono-tech text-xs text-zinc-300 uppercase">Instagram OAuth (Meta Developer App)</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">Instagram App ID</label>
              <input
                value={igClientId}
                onChange={(e) => setIgClientId(e.target.value)}
                placeholder="App Client ID"
                className={inputClass}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                App Secret {authConfig?.instagramClientSecretSet ? '(saved)' : ''}
              </label>
              <input
                type="password"
                value={igClientSecret}
                onChange={(e) => setIgClientSecret(e.target.value)}
                placeholder={authConfig?.instagramClientSecretSet ? 'Leave blank to keep saved' : 'Client Secret'}
                className={inputClass}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">Redirect URI</label>
              <input
                value={igRedirectUri}
                onChange={(e) => setIgRedirectUri(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Default License Tier Prices */}
      <div className="rounded-3xl border border-white/10 bg-[#101013] p-6 space-y-4">
        <h3 className="font-display text-lg font-bold text-white">Default License Prices (USD)</h3>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {licenseList
            .filter((l) => l.key !== 'exclusive')
            .map((tier) => (
              <div key={tier.key}>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  {tier.name}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={tier.price ?? 0}
                  onChange={(e) => handlePriceChange(tier.key, e.target.value)}
                  className={`${inputClass} font-mono-tech`}
                />
              </div>
            ))}
        </div>
      </div>

      <button
        type="submit"
        disabled={saving}
        className="inline-flex items-center gap-2 rounded-xl bg-white px-6 py-3 text-sm font-bold text-zinc-950 hover:bg-zinc-200 cursor-pointer"
      >
        {savedNotice ? (
          <>
            <Check className="h-4 w-4 text-emerald-600" /> Settings Saved!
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
