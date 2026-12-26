import { useCallback, useEffect, useState } from 'react';
import {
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

  const applyMe = useCallback((me: MeResponse) => {
    setUser(me.user);
    setIsAdmin(me.isAdmin);
    setNeedsDisplayName(me.user.displayName.trim().length === 0 || Boolean(me.needsDisplayName));
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cfg = await fetchAuthConfig();
      if (cancelled) return;
      setConfig(cfg);

      // Google OAuth returns tokens in the URL hash — exchange them for a
      // server session cookie, then scrub the address bar.
      const hash = new URLSearchParams(window.location.hash.slice(1));
      const accessToken = hash.get('access_token');
      const refreshToken = hash.get('refresh_token');
      if (accessToken) {
        try {
          const me = await exchangeGoogleSession(accessToken, refreshToken);
          if (!cancelled) applyMe(me);
        } catch {
          /* expired sign-in; me fetch below will settle state */
        }
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } else {
        const me = await fetchMe();
        if (!cancelled && me) applyMe(me);
      }
      if (!cancelled) setLoading(false);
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

  const beginGoogle = useCallback(
    (redirectPath = '/') => {
      const base = config?.supabaseUrl;
      if (!base) return;
      const redirectTo = encodeURIComponent(`${window.location.origin}${redirectPath}`);
      window.location.href = `${base}/auth/v1/authorize?provider=google&redirect_to=${redirectTo}`;
    },
    [config],
  );

  const refreshMe = useCallback(async () => {
    const me = await fetchMe();
    if (me) applyMe(me);
    else {
      setUser(null);
      setIsAdmin(false);
      setNeedsDisplayName(false);
    }
  }, [applyMe]);

  return {
    user,
    isAdmin,
    config,
    loading,
    needsDisplayName,
    signIn,
    signUp,
    setDisplayName,
    signOut,
    beginGoogle,
    refreshMe,
  };
}
