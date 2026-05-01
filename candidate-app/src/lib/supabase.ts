/**
 * Supabase client for Candidate_App.
 * Uses lazy initialisation so the client is only created when first accessed,
 * avoiding issues with Constants not being ready at module load time.
 */
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Values baked into app.json extra — always available at runtime
const SUPABASE_URL = 'https://qddgfxilizyqlybxrlsy.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzUxMzIsImV4cCI6MjA5MzIxMTEzMn0.N6wbdhd8N_Z-JXQsYJX2Wa4o2_EDPLVEE3TEc6gZpxE';

let _client: SupabaseClient | null = null;

export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    if (!_client) {
      _client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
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
  return `${SUPABASE_URL}/functions/v1/${name}`;
}
