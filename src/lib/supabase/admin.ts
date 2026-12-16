import 'server-only';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { env } from '@/env';

/**
 * Lightweight Supabase admin client used strictly for Agent Hub's own
 * runtime configuration, session persistence, and AI usage tracking (`site_settings`).
 * Tourism catalog/bookings/partners operations go strictly over HTTP APIs to GHAEXPLORE.
 */
export function createAdminClient() {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for hub state persistence');
  }

  return createSupabaseClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    }
  );
}
