import React, { useState } from 'react';
import { Bell, Check, Save } from 'lucide-react';
import {
  detectTelegramAdminChat,
  sendTestTelegramAlert,
  updateStoreSettings,
} from '../../api/client';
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
    'w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-sm text-white outline-none focus:border-white/40';

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="rounded-3xl border border-white/10 bg-[#101013] p-6 space-y-4">
        <h3 className="font-display text-lg font-bold text-white">Storefront Branding</h3>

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
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              PayPal.me URL (optional — leave blank if you take payments via DM / exchanger)
            </label>
            <input
              value={form.paypalMeUrl}
              onChange={(e) => setForm({ ...form, paypalMeUrl: e.target.value })}
              placeholder="Leave blank for direct DM / exchanger checkout"
              className={inputClass}
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-300">
            Post-Order Payment Instructions (shown to artists after clicking Place Order)
          </label>
          <textarea
            rows={2}
            value={form.paymentInstructions || ''}
            onChange={(e) => setForm({ ...form, paymentInstructions: e.target.value })}
            placeholder="Message me on Telegram or IG DM with your Order ID to receive current PayPal / Cash App / Apple Pay / Crypto payment details..."
            className={inputClass}
          />
        </div>
      </div>

      {/* Email Verification SMTP + Telegram OAuth */}
      <div className="rounded-3xl border border-white/10 bg-[#101013] p-6 space-y-5">
        <div>
          <h3 className="font-display text-lg font-bold text-white">
            Auth &amp; Verification Integrations (SMTP / Telegram)
          </h3>
          <p className="mt-1 text-xs text-zinc-400">
            Configure SMTP (e.g. Gmail App Password) to send real 5-digit email codes, and add Telegram Bot credentials for one-click Telegram login.
          </p>
        </div>

        {/* SMTP & HTTPS Relay */}
        <div className="space-y-3 border-t border-white/10 pt-4">
          <p className="font-mono-tech text-xs text-zinc-300 uppercase">
            Email Delivery (HTTPS Webhook for Render Free / or SMTP)
          </p>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              HTTPS Email Webhook URL (Recommended on Render Free — bypasses port 465 block)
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

        {/* Telegram Login & Order Alerts */}
        <div className="space-y-3 border-t border-white/10 pt-4">
          <p className="font-mono-tech text-xs text-zinc-300 uppercase">
            Telegram Login &amp; Instant Order Alerts (@BotFather)
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Bot Username (without @)
              </label>
              <input
                value={tgBotUsername}
                onChange={(e) => setTgBotUsername(e.target.value)}
                placeholder="miray_store_bot"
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
                placeholder={
                  authConfig?.telegramBotTokenSet ? 'Leave blank to keep saved' : '123456:ABC-DEF...'
                }
                className={inputClass}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Producer Alert Chat ID
              </label>
              <input
                value={tgAdminChatId}
                onChange={(e) => setTgAdminChatId(e.target.value)}
                placeholder="Click Detect after /start in bot"
                className={`${inputClass} font-mono-tech`}
              />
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
                  setTgStatusMsg(
                    `Connected! Chat ID ${res.chatId} (${res.username || 'you'}) saved & test alert sent.`
                  );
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
                  setTgStatusMsg('Test Telegram alert sent! Check your bot chat.');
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

      {/* Full License Tiers & Contract Terms Editor */}
      <div className="rounded-3xl border border-white/10 bg-[#101013] p-6 space-y-5">
        <div>
          <h3 className="font-display text-lg font-bold text-white">
            License Tiers, Prices &amp; PDF Contract Terms
          </h3>
          <p className="mt-1 text-xs text-zinc-400">
            Changes here update both the storefront pricing cards and the generated PDF license agreements automatically.
          </p>
        </div>

        <div className="space-y-4">
          {licenseList.map((tier) => (
            <div
              key={tier.key}
              className="rounded-2xl border border-white/10 bg-black/35 p-4 space-y-3"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                    Tier Name ({tier.key.toUpperCase()})
                  </label>
                  <input
                    value={tier.name}
                    onChange={(e) => handleLicenseFieldChange(tier.key, 'name', e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-400">Badge</label>
                  <input
                    value={tier.badge}
                    onChange={(e) => handleLicenseFieldChange(tier.key, 'badge', e.target.value)}
                    className={inputClass}
                  />
                </div>
                {tier.key !== 'exclusive' ? (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                      Default Price (USD)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={tier.price ?? 0}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        handleLicenseFieldChange(tier.key, 'price', Number.isFinite(n) ? n : 0);
                      }}
                      className={`${inputClass} font-mono-tech`}
                    />
                  </div>
                ) : (
                  <div className="flex items-end pb-2 text-xs text-zinc-500 font-mono-tech">
                    Negotiated Offer (1 of 1)
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-400">Format</label>
                  <input
                    value={tier.format}
                    onChange={(e) => handleLicenseFieldChange(tier.key, 'format', e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                    Streams Cap
                  </label>
                  <input
                    value={tier.streamsCap}
                    onChange={(e) =>
                      handleLicenseFieldChange(tier.key, 'streamsCap', e.target.value)
                    }
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                    Music Videos
                  </label>
                  <input
                    value={tier.musicVideos}
                    onChange={(e) =>
                      handleLicenseFieldChange(tier.key, 'musicVideos', e.target.value)
                    }
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                    Radio / Live Rights
                  </label>
                  <input
                    value={tier.radioRights}
                    onChange={(e) =>
                      handleLicenseFieldChange(tier.key, 'radioRights', e.target.value)
                    }
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                  Bullet Features (one per line)
                </label>
                <textarea
                  rows={2}
                  value={tier.features.join('\n')}
                  onChange={(e) =>
                    handleLicenseFieldChange(
                      tier.key,
                      'features',
                      e.target.value
                        .split('\n')
                        .map((s) => s.trim())
                        .filter(Boolean)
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
