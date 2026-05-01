/**
 * Minimal Supabase service-role test client.
 * Uses SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from environment variables.
 * The service role key bypasses RLS, allowing raw DB constraint testing.
 */
import { createClient, SupabaseClient } from '@supabase/supabase-js';

export function createTestClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url) {
    throw new Error('SUPABASE_URL environment variable is not set');
  }
  if (!key) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY environment variable is not set');
  }

  return createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
