// Supabase client.
import { createClient } from '@supabase/supabase-js';
import {
  SUPABASE_DEFAULT_ANON_KEY,
  SUPABASE_DEFAULT_URL,
} from '@/config/supabase.defaults';
import type { Database } from './types';

const configuredUrl = import.meta.env.VITE_SUPABASE_URL || SUPABASE_DEFAULT_URL;
// Support both the legacy anon key name and the newer publishable key name.
const configuredAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY ??
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  SUPABASE_DEFAULT_ANON_KEY;

const hasExplicitEnv = Boolean(
  import.meta.env.VITE_SUPABASE_URL &&
    (import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY),
);

export const supabaseConfigured = Boolean(configuredUrl && configuredAnonKey);
export const supabaseUrl = configuredUrl;
const supabaseAnonKey = configuredAnonKey;

if (!hasExplicitEnv && import.meta.env.DEV) {
  console.info(
    '[Supabase] Using project defaults from src/config/supabase.defaults.ts (override with VITE_SUPABASE_* in .env).',
  );
}

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
    flowType: 'pkce',
  },
  global: {
    headers: {
      'X-Client-Info': 'supabase-js-web',
    },
  },
  realtime: {
    params: {
      eventsPerSecond: 2,
    },
    // Run the heartbeat on the main thread. In sandboxed/embedded browsers
    // the default Web Worker heartbeat fails to connect, which silently
    // breaks every postgres_changes subscription (room chat included).
    worker: false,
    heartbeatIntervalMs: 30000,
    reconnectAfterMs: (attempts: number) => Math.min(attempts * 1000, 10000),
  },
  db: {
    schema: 'public',
  },
})

// Note: the supabase client handles network errors internally.
