import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  fetchCurrentUser,
  getUserToken,
  loginUser,
  loginWithTelegramOAuth,
  requestEmailRegisterCode,
  setUserToken,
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
  login: (payload: { email: string; password: string }) => Promise<User>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function mapOAuthErrorMessage(code: string): string {
  if (code === 'telegram_not_configured') {
    return 'Telegram login is not connected yet. Add your Telegram Bot Token in Producer Admin → Store Settings.';
  }
  if (code === 'instagram_not_configured') {
    return 'Instagram login is not connected yet. Add your Instagram App ID & Secret in Producer Admin → Store Settings.';
  }
  return 'Social sign-in could not be completed. Please try again or use email.';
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
      // 1. Handle Telegram OAuth return hash (#tgAuthResult=<base64json>)
      if (window.location.hash.includes('tgAuthResult=')) {
        const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        const encoded = hashParams.get('tgAuthResult');
        window.history.replaceState({}, '', window.location.pathname + window.location.search);
        if (encoded) {
          try {
            const jsonStr = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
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

      // 2. Handle Instagram OAuth redirect query (?auth_token=... or ?auth_error=...)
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
        login,
        logout,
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
