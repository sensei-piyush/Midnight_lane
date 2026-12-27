import { useCallback, useEffect, useState } from 'react';
import {
  WallApiError,
  exchangeGoogleCode,
  exchangeGoogleSession,
  fetchAuthConfig,
  fetchMe,
  signInRequest,
  signOutRequest,
  signUpRequest,
  updateDisplayNameRequest,
} from '../lib/api';
import type { AuthConfig, AuthUser, MeResponse } from '../lib/types';

export interface UseAuth {
  user: AuthUser | null;
  isAdmin: boolean;
  config: AuthConfig | null;
  loading: boolean;
  needsDisplayName: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signIn: (email: string, password: string) => Promise<MeResponse>;
  signUp: (
    email: string,
    password: string,
    displayName: string,
  ) => Promise<MeResponse | { needsConfirmation: true; message: string }>;
  setDisplayName: (name: string) => Promise<MeResponse>;
  signOut: () => Promise<void>;
  beginGoogle: (redirectPath?: string) => void;
  refreshMe: () => Promise<void>;
}

export function useAuth(): UseAuth {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsDisplayName, setNeedsDisplayName] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const applyMe = useCallback((me: MeResponse) => {
    setUser(me.user);
    setIsAdmin(me.isAdmin);
    setNeedsDisplayName(me.user.displayName.trim().length === 0 || Boolean(me.needsDisplayName));
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Config loads in parallel — it must not delay session resolution.
      const cfgPromise = fetchAuthConfig();

      // Google returns either PKCE (?code=) or legacy hash tokens.
      const hash = new URLSearchParams(window.location.hash.slice(1));
      const accessToken = hash.get('access_token');
      const refreshToken = hash.get('refresh_token');
      const code = new URLSearchParams(window.location.search).get('code');
      if (code || accessToken) {
        // One-time codes must be exchanged exactly once — React dev mounts
        // effects twice, and a second exchange would fail spuriously.
        let seenCode = false;
        if (code) {
          try {
            seenCode = sessionStorage.getItem('ml-oauth-code') === code;
            if (!seenCode) sessionStorage.setItem('ml-oauth-code', code);
          } catch {
            seenCode = false;
          }
        }
        try {
          const me = seenCode
            ? await fetchMe()
            : code
              ? await exchangeGoogleCode(code)
              : await exchangeGoogleSession(accessToken as string, refreshToken);
          if (!cancelled && me) applyMe(me);
        } catch (error) {
          if (!cancelled && !seenCode) {
            setAuthError(
              error instanceof WallApiError
                ? error.message
                : 'Google sign-in could not be finished on the lane. Please try again.',
            );
          }
        }
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('code');
        cleanUrl.hash = '';
        window.history.replaceState(null, '', cleanUrl.toString());
      } else {
        const me = await fetchMe().catch(() => null);
        if (!cancelled && me) applyMe(me);
      }
      const cfg = await cfgPromise.catch(() => null);
      if (!cancelled) {
        if (cfg) setConfig(cfg);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyMe]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const me = await signInRequest(email, password);
      applyMe(me);
      return me;
    },
    [applyMe],
  );

  const signUp = useCallback(
    async (email: string, password: string, displayName: string) => {
      const result = await signUpRequest(email, password, displayName);
      if ('user' in result) applyMe(result);
      return result;
    },
    [applyMe],
  );

  const setDisplayName = useCallback(
    async (name: string) => {
      const me = await updateDisplayNameRequest(name);
      applyMe(me);
      return me;
    },
    [applyMe],
  );

  const signOut = useCallback(async () => {
    await signOutRequest();
    setUser(null);
    setIsAdmin(false);
    setNeedsDisplayName(false);
  }, []);

  const beginGoogle = useCallback((redirectPath = '/') => {
    const next = encodeURIComponent(redirectPath);
    const returnTo = encodeURIComponent(window.location.origin);
    window.location.href = `/api/auth/google?next=${next}&return_to=${returnTo}`;
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      const me = await fetchMe();
      if (me) applyMe(me);
      // No match / transient failure: keep the user we already know about
      // this session. A failed refresh must never bounce someone who just
      // signed in back to the sign-in prompt.
    } catch {
      /* keep current signed-in state */
    }
  }, [applyMe]);

  return {
    user,
    isAdmin,
    config,
    loading,
    needsDisplayName,
    authError,
    clearAuthError,
    signIn,
    signUp,
    setDisplayName,
    signOut,
    beginGoogle,
    refreshMe,
  };
}
