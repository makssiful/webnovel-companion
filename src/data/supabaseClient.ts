import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const nativeStorageAdapter = {
  getItem: async (key: string): Promise<string | null> => {
    try {
      const secureVal = await SecureStore.getItemAsync(key);
      if (secureVal !== null) return secureVal;
    } catch {
      // Fallback to AsyncStorage for oversized values or unsupported environments
    }
    return AsyncStorage.getItem(key);
  },
  setItem: async (key: string, value: string): Promise<void> => {
    if (value.length <= 1800) {
      try {
        await SecureStore.setItemAsync(key, value);
        return;
      } catch {
        // Fallback below
      }
    }
    await AsyncStorage.setItem(key, value);
  },
  removeItem: async (key: string): Promise<void> => {
    try {
      await SecureStore.deleteItemAsync(key);
    } catch {
      // Ignore if not present
    }
    await AsyncStorage.removeItem(key);
  },
};

let cachedClient: SupabaseClient | null = null;

export function getSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

export function getSupabaseClient(): SupabaseClient {
  if (cachedClient) return cachedClient;
  const cfg = getSupabaseConfig();
  if (!cfg) {
    throw new Error('Supabase configuration is missing (EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY).');
  }

  cachedClient = createClient(cfg.url, cfg.anonKey, {
    auth: {
      storage: Platform.OS === 'web' ? undefined : nativeStorageAdapter,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: Platform.OS === 'web',
    },
  });

  return cachedClient;
}
