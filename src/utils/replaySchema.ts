import { supabase } from '@/integrations/supabase/client';

export type ReplayOptionalColumn = 'share_token' | 'is_public' | 'is_verified' | 'verified_at';

const columnCache = new Map<ReplayOptionalColumn, boolean>();

export function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42703') return true;
  return /column .* does not exist/i.test(error.message || '');
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export async function replayHasColumn(column: ReplayOptionalColumn): Promise<boolean> {
  const cached = columnCache.get(column);
  if (cached !== undefined) return cached;

  const { error } = await supabase.from('compressed_replays').select(column).limit(1);
  const exists = !error;
  if (error && !isMissingColumnError(error)) {
    // Network or permission errors should not be cached as "column missing".
    return false;
  }
  columnCache.set(column, exists);
  return exists;
}

export function resetReplaySchemaCache(): void {
  columnCache.clear();
}

export async function verifiedReplayFilterEnabled(): Promise<boolean> {
  return replayHasColumn('is_verified');
}
