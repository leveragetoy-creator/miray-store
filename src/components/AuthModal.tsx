import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Lock, Mail, Send, ShieldCheck, UserPlus, X } from 'lucide-react';
import { useAuth, type AuthModalMode } from '../context/AuthContext';
import type { AuthProvidersInfo } from '../types/store';

interface AuthModalProps {
  authProviders?: AuthProvidersInfo;
}

declare global {
  interface Window {
    Telegram?: {
      Login?: {
        auth: (
          options: { bot_id: string; lang?: string; request_access?: string },
          callback: (authData: Record<string, string | number> | false) => void
        ) => void;
      };
    };
  }
}

export const AuthModal: React.FC<AuthModalProps> = ({ authProviders }) => {
  const {
    authModalOpen,
    authModalMode,
    authReason,
    closeAuthModal,
    requestRegisterCode,
    verifyRegisterCode,
    completeTelegramOAuth,
    login,
  } = useAuth();

  const [mode, setMode] = useState<AuthModalMode>(authModalMode);
  const [step, setStep] = useState<'form' | 'otp'>('form');

  const [artistName, setArtistName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // 5-digit OTP state (email registration only)
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '']);
  const [devCodePreview, setDevCodePreview] = useState<string | null>(null);
  const [deliveryMode, setDeliveryMode] = useState<'email' | 'local_preview'>('email');
  const [resendCooldown, setResendCooldown] = useState(0);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMode(authModalMode);
    setStep('form');
    setError(null);
    setOtpDigits(['', '', '', '', '']);
    setDevCodePreview(null);
  }, [authModalMode, authModalOpen]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setInterval(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [resendCooldown]);

  if (!authModalOpen) return null;

  const resetToMode = (nextMode: AuthModalMode) => {
    setMode(nextMode);
    setStep('form');
    setError(null);
    setOtpDigits(['', '', '', '', '']);
    setDevCodePreview(null);
  };

  const handleOtpChange = (index: number, raw: string) => {
    const digitsOnly = raw.replace(/\D/g, '');
    if (!digitsOnly) {
      const next = [...otpDigits];
      next[index] = '';
      setOtpDigits(next);
      return;
    }

    if (digitsOnly.length > 1) {
      const chars = digitsOnly.slice(0, 5).split('');
      const next = ['', '', '', '', ''];
      chars.forEach((c, idx) => {
        next[idx] = c;
      });
      setOtpDigits(next);
      otpRefs.current[Math.min(4, chars.length)]?.focus();
      return;
    }

    const next = [...otpDigits];
    next[index] = digitsOnly[0];
    setOtpDigits(next);
    if (index < 4) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  };

  const handleEmailRequestCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await requestRegisterCode({
        artistName,
        email,
        password,
      });
      setDeliveryMode(res.deliveryMode);
      setDevCodePreview(res.devCode || null);
      setOtpDigits(['', '', '', '', '']);
      setResendCooldown(30);
      setStep('otp');
      setTimeout(() => otpRefs.current[0]?.focus(), 50);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send verification code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = otpDigits.join('');
    if (code.length !== 5) {
      setError('Enter all 5 digits of the verification code.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await verifyRegisterCode({ email, code });
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login({ email, password });
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTelegramLogin = () => {
    setError(null);
    const botId = authProviders?.telegramBotId;
    if (!authProviders?.telegramOAuthReady || !botId) {
      setError(
        'Telegram login is not connected yet. Add TELEGRAM_BOT_TOKEN in Admin Settings or Render Environment.'
      );
      return;
    }

    if (window.Telegram?.Login?.auth) {
      window.Telegram.Login.auth({ bot_id: botId, lang: 'en' }, async (authData) => {
        if (!authData) return;
        setSubmitting(true);
        setError(null);
        try {
          await completeTelegramOAuth(authData);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Telegram sign-in failed.');
        } finally {
          setSubmitting(false);
        }
      });
      return;
    }

    // Fallback redirect if Telegram script was blocked by browser extension
    window.location.href = `/api/auth/telegram/start?origin=${encodeURIComponent(
      window.location.origin
    )}`;
  };

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none focus:border-white/40';

  return (
    <div
      onClick={closeAuthModal}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl border border-white/10 bg-[#111114] p-6 shadow-2xl"
      >
        <button
          type="button"
          onClick={closeAuthModal}
          aria-label="Close auth modal"
          className="absolute right-4 top-4 rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:text-white cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/15 bg-white/5 text-white">
          {step === 'otp' ? (
            <ShieldCheck className="h-5 w-5" />
          ) : mode === 'login' ? (
            <Lock className="h-5 w-5" />
          ) : (
            <UserPlus className="h-5 w-5" />
          )}
        </div>

        <h3 className="font-display mt-4 text-xl font-bold text-white">
          {step === 'otp'
            ? 'Enter 5-Digit Access Code'
            : mode === 'login'
            ? 'Sign In'
            : 'Create Your Account'}
        </h3>

        {authReason && step === 'form' && (
          <p className="mt-2 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-zinc-200">
            {authReason}
          </p>
        )}

        {/* Direct 1-Click Telegram OAuth Redirect */}
        {step === 'form' && (
          <>
            <div className="mt-5">
              <button
                type="button"
                disabled={submitting}
                onClick={handleTelegramLogin}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.05] px-4 py-2.5 text-xs font-semibold text-white transition-all hover:border-white/30 hover:bg-white/10 disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                {submitting ? 'Verifying Telegram...' : 'Continue with Telegram'}
              </button>
            </div>

            <div className="my-4 flex items-center gap-3 text-[11px] text-zinc-500">
              <div className="h-px flex-1 bg-white/10" />
              <span>or use email</span>
              <div className="h-px flex-1 bg-white/10" />
            </div>

            {/* Register / Sign In Tabs */}
            <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-white/10 bg-black/40 p-1">
              <button
                type="button"
                onClick={() => resetToMode('register')}
                className={`rounded-xl py-2 text-xs font-semibold transition-all cursor-pointer ${
                  mode === 'register' ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Register
              </button>
              <button
                type="button"
                onClick={() => resetToMode('login')}
                className={`rounded-xl py-2 text-xs font-semibold transition-all cursor-pointer ${
                  mode === 'login' ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Sign In
              </button>
            </div>
          </>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* ==================== STEP 2: 5-DIGIT EMAIL OTP ==================== */}
        {step === 'otp' ? (
          <form onSubmit={handleVerifyEmailCode} className="mt-4 space-y-4">
            <p className="text-xs text-zinc-300 leading-relaxed">
              {deliveryMode === 'email' ? (
                <>
                  We sent a 5-digit access code to <strong className="text-white">{email}</strong>.
                  Enter it below to confirm your email.
                </>
              ) : (
                <>
                  Enter the 5-digit access code for <strong className="text-white">{email}</strong>{' '}
                  to complete registration.
                </>
              )}
            </p>

            {devCodePreview && (
              <div className="rounded-2xl border border-white/15 bg-black/50 p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-400">
                    Local dev code (configure SMTP in Admin to email):
                  </span>
                  <span className="font-mono-tech text-base font-bold tracking-[0.25em] text-white">
                    {devCodePreview}
                  </span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              {otpDigits.map((digit, idx) => (
                <input
                  key={idx}
                  ref={(el) => {
                    otpRefs.current[idx] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                  maxLength={5}
                  value={digit}
                  onChange={(e) => handleOtpChange(idx, e.target.value)}
                  onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                  aria-label={`Digit ${idx + 1}`}
                  className="h-14 w-full rounded-xl border border-white/20 bg-black/60 text-center font-mono-tech text-xl font-bold text-white outline-none transition-all focus:border-white"
                />
              ))}
            </div>

            <button
              type="submit"
              disabled={submitting || otpDigits.join('').length !== 5}
              className="w-full rounded-xl bg-white py-3 text-sm font-bold text-zinc-950 transition-all hover:bg-zinc-200 disabled:opacity-45 cursor-pointer"
            >
              {submitting ? 'Verifying...' : 'Verify Code & Create Account'}
            </button>

            <div className="flex items-center justify-between text-xs text-zinc-400 pt-1">
              <button
                type="button"
                onClick={() => {
                  setStep('form');
                  setError(null);
                }}
                className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back
              </button>

              <button
                type="button"
                disabled={resendCooldown > 0 || submitting}
                onClick={() => handleEmailRequestCode()}
                className="hover:text-white disabled:opacity-40 cursor-pointer"
              >
                {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}
              </button>
            </div>
          </form>
        ) : mode === 'register' ? (
          /* ==================== STEP 1: EMAIL REGISTRATION ==================== */
          <form onSubmit={handleEmailRequestCode} className="mt-4 space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Artist / Stage Name *
              </label>
              <input
                required
                minLength={2}
                value={artistName}
                onChange={(e) => setArtistName(e.target.value)}
                placeholder="e.g. Lil Nova"
                className={inputClass}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">Email *</label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@gmail.com"
                className={inputClass}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Password (min 6 chars) *
              </label>
              <input
                required
                type="password"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className={inputClass}
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white py-3 text-sm font-bold text-zinc-950 transition-all hover:bg-zinc-200 disabled:opacity-50 cursor-pointer"
            >
              <Mail className="h-4 w-4" />
              {submitting ? 'Sending Code...' : 'Continue'}
            </button>
          </form>
        ) : (
          /* ==================== EMAIL SIGN IN ==================== */
          <form onSubmit={handleLoginSubmit} className="mt-4 space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">Email *</label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@gmail.com"
                className={inputClass}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">Password *</label>
              <input
                required
                type="password"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className={inputClass}
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 w-full rounded-xl bg-white py-3 text-sm font-bold text-zinc-950 transition-all hover:bg-zinc-200 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Signing In...' : 'Sign In'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
