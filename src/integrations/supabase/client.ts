// Supabase client.
import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';

const configuredUrl = import.meta.env.VITE_SUPABASE_URL;
// Support both the legacy anon key name and the newer publishable key name.
const configuredAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY ?? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const supabaseConfigured = Boolean(configuredUrl && configuredAnonKey);
// 发布构建如果没有带上公开的 Supabase 配置，仍允许游客进入本机试玩。
export const supabaseUrl = configuredUrl || 'https://placeholder.supabase.co';
const supabaseAnonKey = configuredAnonKey || 'public-anon-placeholder';

if (!supabaseConfigured) {
  console.warn(
    'Missing Supabase configuration: online login, rooms, and ranked play stay unavailable until VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are set.',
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
