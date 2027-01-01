/**
 * Default Supabase project for production builds (Grok Build cannot inject VITE_* secrets).
 * These are the public URL and anon/publishable key — protected by RLS, not the service role.
 * Override locally via .env VITE_SUPABASE_* when needed.
 */
export const SUPABASE_DEFAULT_PROJECT_ID = 'wcwnyvoezudyxiayyzek';

export const SUPABASE_DEFAULT_URL = `https://${SUPABASE_DEFAULT_PROJECT_ID}.supabase.co`;

export const SUPABASE_DEFAULT_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Indjd255dm9lenVkeXhpYXl5emVrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTA4MTkxNTUsImV4cCI6MjA2NjM5NTE1NX0.uqrT2Ry_WuzlGS-5pq0VgK97jLom3xJS69g2PSbtLiQ';