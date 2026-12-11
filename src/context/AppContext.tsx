import * as Linking from 'expo-linking';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { getRepository } from '../data';
import { GlossaryRepository } from '../data/repository';
import { UserSession } from '../domain/types';

interface AppContextValue {
  repo: GlossaryRepository;
  session: UserSession | null;
  authLoading: boolean;
  refreshTick: number;
  triggerRefresh: () => void;
  getAuthRedirectUrl: () => string;
  signOut: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({
  children,
  repository,
}: {
  children: React.ReactNode;
  repository?: GlossaryRepository;
}) {
  const repo = useMemo(() => repository ?? getRepository(), [repository]);
  const [session, setSession] = useState<UserSession | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);

  const triggerRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let mounted = true;

    repo.getSession().then((s) => {
      if (mounted) {
        setSession(s);
        setAuthLoading(false);
      }
    });

    const unsubscribe = repo.onAuthStateChange((nextSession) => {
      if (mounted) {
        setSession(nextSession);
        setAuthLoading(false);
        setRefreshTick((t) => t + 1);
      }
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [repo]);

  // Handle Android deep-link magic-link callbacks
  useEffect(() => {
    const handleUrl = async (url: string | null) => {
      if (!url || !url.includes('auth/callback')) return;
      const next = await repo.completeMagicLinkCallback(url);
      if (next) {
        setSession(next);
        setRefreshTick((t) => t + 1);
      }
    };

    Linking.getInitialURL().then(handleUrl).catch(() => {});
    const sub = Linking.addEventListener('url', (event) => {
      handleUrl(event.url).catch(() => {});
    });
    return () => sub.remove();
  }, [repo]);

  // Pull-based sync: refresh when window/app regains focus
  useEffect(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const onFocus = () => setRefreshTick((t) => t + 1);
      window.addEventListener('focus', onFocus);
      return () => window.removeEventListener('focus', onFocus);
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setRefreshTick((t) => t + 1);
    });
    return () => sub.remove();
  }, []);

  const getAuthRedirectUrl = useCallback(() => {
    if (Platform.OS === 'web') {
      const configured = process.env.EXPO_PUBLIC_WEB_REDIRECT_URL?.trim();
      if (configured) return configured;
      if (typeof window !== 'undefined') {
        return `${window.location.origin}/auth/callback`;
      }
      return 'http://localhost:8081/auth/callback';
    }
    return (
      process.env.EXPO_PUBLIC_ANDROID_REDIRECT_URL?.trim() ||
      'webnovelcompanion://auth/callback'
    );
  }, []);

  const signOut = useCallback(async () => {
    await repo.signOut();
    setSession(null);
  }, [repo]);

  const value = useMemo<AppContextValue>(
    () => ({
      repo,
      session,
      authLoading,
      refreshTick,
      triggerRefresh,
      getAuthRedirectUrl,
      signOut,
    }),
    [repo, session, authLoading, refreshTick, triggerRefresh, getAuthRedirectUrl, signOut]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}
