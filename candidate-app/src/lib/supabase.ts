/**
 * Supabase client for Candidate_App.
 * Uses lazy initialisation so the client is only created when first accessed,
 * avoiding issues with Constants not being ready at module load time.
 */
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';

function getSupabaseConfig(): { url: string; anonKey: string } {
  const url = Constants.expoConfig?.extra?.supabaseUrl as string | undefined;
  const anonKey = Constants.expoConfig?.extra?.supabaseAnonKey as string | undefined;

  if (!url || !anonKey) {
    throw new Error('Supabase config missing from Expo app config.');
  }

  return { url, anonKey };
}

let _client: SupabaseClient | null = null;

export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    if (!_client) {
      const { url, anonKey } = getSupabaseConfig();
      _client = createClient(url, anonKey, {
        auth: {
          storage: AsyncStorage,
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: false,
        },
      });
    }
    return (_client as unknown as Record<string | symbol, unknown>)[prop];
  },
});

export function edgeFunctionUrl(name: string): string {
  const { url } = getSupabaseConfig();
  return `${url}/functions/v1/${name}`;
}

export function edgeFunctionAnonHeaders(): Record<string, string> {
  const { anonKey } = getSupabaseConfig();
  return {
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
  };
}
