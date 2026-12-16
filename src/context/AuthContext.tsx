import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  fetchCurrentUser,
  getUserToken,
  loginUser,
  loginWithTelegramOAuth,
  requestEmailRegisterCode,
  setUserToken,
  toggleFavoriteBeatApi,
  verifyEmailRegisterCode,
  type RequestCodeResponse,
} from '../api/client';
import type { User } from '../types/store';

export type AuthModalMode = 'register' | 'login';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  authModalOpen: boolean;
  authModalMode: AuthModalMode;
  authReason: string | null;
  openAuthModal: (mode?: AuthModalMode, reason?: string | null) => void;
  closeAuthModal: () => void;
  requireAuth: (reason: string, onSuccess?: () => void) => boolean;
  requestRegisterCode: (payload: {
    artistName: string;
    email: string;
    password: string;
  }) => Promise<RequestCodeResponse>;
  verifyRegisterCode: (payload: { email: string; code: string }) => Promise<User>;
  completeTelegramOAuth: (tgPayload: Record<string, string | number>) => Promise<User>;
  login: (payload: { email: string; password: string }) => Promise<User>;
  logout: () => void;
  isFavorite: (beatId: string) => boolean;
  toggleFavorite: (beatId: string, onSynced?: (likesCount: number) => void) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function mapOAuthErrorMessage(code: string): string {
  if (code === 'telegram_not_configured') {
    return 'Telegram login is not connected yet. Add your Telegram Bot Token in Producer Admin → Store Settings.';
  }
  return 'Telegram sign-in could not be completed. Please try again or use email.';
}

function decodeBase64UrlUtf8(encoded: string): string {
  let b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4;
  if (pad > 1) {
    b64 += '='.repeat(4 - pad);
  }
  const binary = atob(b64);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('register');
  const [authReason, setAuthReason] = useState<string | null>(null);

  const pendingActionRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const initAuth = async () => {
      // 1. Handle Telegram OAuth return hash (#tgAuthResult=<base64json>) with proper UTF-8 decoding
      if (window.location.hash.includes('tgAuthResult=')) {
        const match = window.location.hash.match(/[#?&]tgAuthResult=([A-Za-z0-9\-_=]+)/);
        const encoded = match?.[1] || '';
        window.history.replaceState({}, '', window.location.pathname + window.location.search);
        if (encoded) {
          try {
            const jsonStr = decodeBase64UrlUtf8(encoded);
            const tgPayload = JSON.parse(jsonStr);
            const { user: tgUser } = await loginWithTelegramOAuth(tgPayload);
            setUser(tgUser);
            setLoading(false);
            return;
          } catch (err) {
            setAuthReason(
              err instanceof Error ? err.message : 'Telegram sign-in verification failed.'
            );
            setAuthModalMode('register');
            setAuthModalOpen(true);
            setLoading(false);
            return;
          }
        }
      }

      // 2. Handle OAuth redirect query (?auth_token=... or ?auth_error=...)
      const params = new URLSearchParams(window.location.search);
      const oauthToken = params.get('auth_token');
      const authError = params.get('auth_error');
      if (oauthToken) {
        setUserToken(oauthToken);
        params.delete('auth_token');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
      } else if (authError) {
        setAuthReason(mapOAuthErrorMessage(authError));
        setAuthModalMode('register');
        setAuthModalOpen(true);
        params.delete('auth_error');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
      }

      // 3. Restore existing user session
      const token = oauthToken || getUserToken();
      if (!token) {
        setLoading(false);
        return;
      }
      try {
        const res = await fetchCurrentUser();
        setUser(res.user);
      } catch {
        setUserToken(null);
        setUser(null);
      } finally {
        setLoading(false);
      }
    };

    initAuth();
  }, []);

  const openAuthModal = useCallback(
    (mode: AuthModalMode = 'register', reason: string | null = null) => {
      setAuthModalMode(mode);
      setAuthReason(reason);
      setAuthModalOpen(true);
    },
    []
  );

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
    setAuthReason(null);
    pendingActionRef.current = null;
  }, []);

  const requireAuth = useCallback(
    (reason: string, onSuccess?: () => void): boolean => {
      if (user) {
        onSuccess?.();
        return true;
      }
      pendingActionRef.current = onSuccess || null;
      setAuthReason(reason);
      setAuthModalMode('register');
      setAuthModalOpen(true);
      return false;
    },
    [user]
  );

  const finishAuth = useCallback((authedUser: User) => {
    setUser(authedUser);
    setAuthModalOpen(false);
    setAuthReason(null);
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    if (action) {
      setTimeout(() => action(), 40);
    }
  }, []);

  const requestRegisterCode = useCallback(
    async (payload: { artistName: string; email: string; password: string }) => {
      return requestEmailRegisterCode(payload);
    },
    []
  );

  const verifyRegisterCode = useCallback(
    async (payload: { email: string; code: string }) => {
      const { user: newUser } = await verifyEmailRegisterCode(payload);
      finishAuth(newUser);
      return newUser;
    },
    [finishAuth]
  );

  const completeTelegramOAuth = useCallback(
    async (tgPayload: Record<string, string | number>) => {
      const { user: tgUser } = await loginWithTelegramOAuth(tgPayload);
      finishAuth(tgUser);
      return tgUser;
    },
    [finishAuth]
  );

  const login = useCallback(
    async (payload: { email: string; password: string }) => {
      const { user: loggedInUser } = await loginUser(payload);
      finishAuth(loggedInUser);
      return loggedInUser;
    },
    [finishAuth]
  );

  const logout = useCallback(() => {
    setUserToken(null);
    setUser(null);
    pendingActionRef.current = null;
  }, []);

  const isFavorite = useCallback(
    (beatId: string) => Boolean(user?.favoriteBeatIds?.includes(beatId)),
    [user]
  );

  const toggleFavorite = useCallback(
    (beatId: string, onSynced?: (likesCount: number) => void) => {
      const performToggle = () => {
        // Optimistic update
        setUser((prev) => {
          if (!prev) return prev;
          const existing = prev.favoriteBeatIds || [];
          const next = existing.includes(beatId)
            ? existing.filter((id) => id !== beatId)
            : [...existing, beatId];
          return { ...prev, favoriteBeatIds: next };
        });

        toggleFavoriteBeatApi(beatId)
          .then((res) => {
            setUser((prev) => (prev ? { ...prev, favoriteBeatIds: res.favoriteBeatIds } : prev));
            onSynced?.(res.likesCount);
          })
          .catch(() => {
            // Re-sync on failure
            fetchCurrentUser()
              .then((r) => setUser(r.user))
              .catch(() => {});
          });
      };

      if (!user) {
        requireAuth('Sign in or register to save favorite beats to your account.', performToggle);
        return;
      }
      performToggle();
    },
    [user, requireAuth]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authModalOpen,
        authModalMode,
        authReason,
        openAuthModal,
        closeAuthModal,
        requireAuth,
        requestRegisterCode,
        verifyRegisterCode,
        completeTelegramOAuth,
        login,
        logout,
        isFavorite,
        toggleFavorite,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
