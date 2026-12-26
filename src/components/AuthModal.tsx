import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Lock, Mail, Send, ShieldCheck, UserPlus, X } from 'lucide-react';
import { useAuth, type AuthModalMode } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { AuthProvidersInfo } from '../types/store';
import { ModalPortal } from './ModalPortal';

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

const TELEGRAM_WIDGET_SRC = 'https://telegram.org/js/telegram-widget.js?22';
let telegramWidgetPromise: Promise<boolean> | null = null;

function loadTelegramWidgetLazy(timeoutMs = 3500): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Telegram?.Login?.auth) return Promise.resolve(true);
  if (telegramWidgetPromise) return telegramWidgetPromise;

  telegramWidgetPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (!ok) telegramWidgetPromise = null;
      resolve(ok);
    };

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TELEGRAM_WIDGET_SRC}"]`
    );
    const script = existing || document.createElement('script');

    const timer = window.setTimeout(() => {
      if (!window.Telegram?.Login?.auth) {
        try {
          if (!existing && script.parentNode) script.parentNode.removeChild(script);
        } catch {
          // ignore cleanup errors
        }
        finish(false);
      } else {
        finish(true);
      }
    }, timeoutMs);

    script.addEventListener('load', () => finish(Boolean(window.Telegram?.Login?.auth)), { once: true });
    script.addEventListener('error', () => finish(false), { once: true });

    if (!existing) {
      script.async = true;
      script.src = TELEGRAM_WIDGET_SRC;
      document.head.appendChild(script);
    }
  });

  return telegramWidgetPromise;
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
  const { t, lang } = useLanguage();

  const [mode, setMode] = useState<AuthModalMode>(authModalMode);
  const [step, setStep] = useState<'form' | 'otp'>('form');

  const [artistName, setArtistName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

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
    const timer = setInterval(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  // Lazy-load Telegram Login widget ONLY when user opens the auth dialog (never blocks storefront load!)
  useEffect(() => {
    if (!authModalOpen || !authProviders?.telegramOAuthReady) return;
    void loadTelegramWidgetLazy(3500);
  }, [authModalOpen, authProviders?.telegramOAuthReady]);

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
    if (index < 4) otpRefs.current[index + 1]?.focus();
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
      const res = await requestRegisterCode({ artistName, email, password });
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
      setError(lang === 'ru' ? 'Введите все 5 цифр кода.' : 'Enter all 5 digits of the verification code.');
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

  const handleTelegramLogin = async () => {
    setError(null);
    const botId = authProviders?.telegramBotId;
    if (!authProviders?.telegramOAuthReady || !botId) {
      setError(
        lang === 'ru'
          ? 'Вход через Telegram ещё не настроен администратором.'
          : 'Telegram login is not connected yet.'
      );
      return;
    }

    if (!window.Telegram?.Login?.auth) {
      setSubmitting(true);
      await loadTelegramWidgetLazy(2500);
      setSubmitting(false);
    }

    if (window.Telegram?.Login?.auth) {
      window.Telegram.Login.auth({ bot_id: botId, lang }, async (authData) => {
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

    window.location.href = `/api/auth/telegram/start?origin=${encodeURIComponent(window.location.origin)}`;
  };

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none focus:border-[#cab38b]';

  return (
    <ModalPortal isOpen={authModalOpen} onClose={closeAuthModal} zIndexClass="z-[120]">
      <div
        onClick={closeAuthModal}
        className="flex h-[100dvh] w-full items-center justify-center bg-black/82 p-4 backdrop-blur-md"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={mode === 'login' ? t.auth.signInTitle : t.auth.signUpTitle}
          onClick={(e) => e.stopPropagation()}
          className="pass-login relative max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl border border-white/12 bg-[#151111] p-6 pb-safe shadow-2xl"
        >
          <button
            type="button"
            onClick={closeAuthModal}
            aria-label={t.licensing.closeModal}
            className="absolute right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="pass-stamp">
            {step === 'otp' ? (
              <ShieldCheck className="h-5 w-5" />
            ) : mode === 'login' ? (
              <Lock className="h-5 w-5" />
            ) : (
              <UserPlus className="h-5 w-5" />
            )}
          </div>

          <h3 className="font-poster mt-4 text-3xl font-semibold text-[#f3e7d5]">
            {step === 'otp'
              ? t.auth.otpTitle
              : mode === 'login'
              ? t.auth.signInTitle
              : t.auth.signUpTitle}
          </h3>
          <p className="mt-1 text-xs text-zinc-400">
            {step === 'otp'
              ? `${t.auth.otpDesc} ${email}`
              : mode === 'login'
              ? t.auth.signInSub
              : t.auth.signUpSub}
          </p>

          {authReason && step === 'form' && (
            <p className="mt-3 rounded-xl border border-[#84352b] bg-[#2c1614]/60 px-3 py-2 text-xs text-zinc-200">
              {authReason}
            </p>
          )}

          {error && (
            <div role="alert" className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {step === 'form' ? (
            <>
              <div className="mt-5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleTelegramLogin}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 text-xs font-semibold text-white transition-all hover:border-white/30 hover:bg-white/10 disabled:opacity-50 cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5 text-[#cab38b]" />
                  {submitting ? t.auth.processing : t.auth.continueTelegram}
                </button>
              </div>

              <div className="my-4 flex items-center gap-3 text-[11px] text-zinc-500">
                <div className="h-px flex-1 bg-white/10" />
                <span>{t.auth.orEmail}</span>
                <div className="h-px flex-1 bg-white/10" />
              </div>

              <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-white/10 bg-black/45 p-1">
                <button
                  type="button"
                  onClick={() => resetToMode('login')}
                  className={`h-9 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    mode === 'login'
                      ? 'bg-[#b82721] text-[#fff7e9]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {t.auth.tabSignIn}
                </button>
                <button
                  type="button"
                  onClick={() => resetToMode('register')}
                  className={`h-9 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    mode === 'register'
                      ? 'bg-[#b82721] text-[#fff7e9]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {t.auth.tabSignUp}
                </button>
              </div>

              <form
                onSubmit={mode === 'login' ? handleLoginSubmit : handleEmailRequestCode}
                className="mt-4 space-y-3"
              >
                {mode === 'register' && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.auth.artistNameLabel}
                    </label>
                    <input
                      required
                      value={artistName}
                      onChange={(e) => setArtistName(e.target.value)}
                      placeholder={t.auth.artistNamePlaceholder}
                      className={inputClass}
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    {t.auth.emailLabel}
                  </label>
                  <input
                    required
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t.auth.emailPlaceholder}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    {t.auth.passwordLabel}
                  </label>
                  <input
                    required
                    type="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t.auth.passwordPlaceholder}
                    className={inputClass}
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-accent inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  <Mail className="h-3.5 w-3.5" />
                  {submitting
                    ? t.auth.processing
                    : mode === 'login'
                    ? t.auth.signInBtn
                    : t.auth.sendCodeBtn}
                </button>
              </form>
            </>
          ) : (
            <form onSubmit={handleVerifyEmailCode} className="mt-5 space-y-4">
              {deliveryMode === 'local_preview' && devCodePreview && (
                <div className="rounded-xl border border-[#84352b] bg-[#2c1614] px-3 py-2 font-mono-tech text-xs text-[#cab38b]">
                  DEV CODE: {devCodePreview}
                </div>
              )}

              <div className="flex justify-center gap-2">
                {otpDigits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      otpRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    value={digit}
                    onChange={(e) => handleOtpChange(idx, e.target.value)}
                    onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                    className="h-12 w-12 rounded-xl border border-white/15 bg-black/50 text-center font-mono-tech text-lg font-bold text-white outline-none focus:border-[#cab38b]"
                  />
                ))}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="btn-accent h-11 w-full rounded-xl text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {submitting ? t.auth.processing : t.auth.verifyBtn}
              </button>

              <div className="flex items-center justify-between text-xs text-zinc-400">
                <button
                  type="button"
                  onClick={() => setStep('form')}
                  className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> {t.auth.backToForm}
                </button>
                <button
                  type="button"
                  disabled={resendCooldown > 0 || submitting}
                  onClick={() => handleEmailRequestCode()}
                  className="hover:text-[#f35b4f] disabled:opacity-40 cursor-pointer"
                >
                  {resendCooldown > 0
                    ? `${t.auth.resendIn} ${resendCooldown}s`
                    : t.auth.resendCode}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </ModalPortal>
  );
};
