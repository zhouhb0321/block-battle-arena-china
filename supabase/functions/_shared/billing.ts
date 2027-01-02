import type { SupabaseClient, User } from 'https://esm.sh/@supabase/supabase-js@2';
import type Stripe from 'https://esm.sh/stripe@18.5.0';
import { HttpError } from './security.ts';

/** Billing flows must not run on unverified emails (prevents account takeover via email). */
export function assertUserEmailVerified(user: User): void {
  if (!user.email?.trim()) {
    throw new HttpError('Email required', 403);
  }
  const confirmedAt =
    user.email_confirmed_at ??
    (user as User & { confirmed_at?: string | null }).confirmed_at;
  if (!confirmedAt) {
    throw new HttpError('Confirm your email before managing billing', 403);
  }
}

export async function getStoredStripeCustomerId(
  serviceSupabase: SupabaseClient,
  userId: string,
): Promise<string | null> {
  const { data, error } = await serviceSupabase
    .from('subscribers')
    .select('stripe_customer_id')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    console.error('[billing] subscribers lookup failed:', error);
    return null;
  }
  const id = data?.stripe_customer_id;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** Ensure a stored Stripe customer is not linked to a different auth user. */
export async function assertStripeCustomerOwnedByUser(
  stripe: Stripe,
  customerId: string,
  userId: string,
): Promise<void> {
  const customer = await stripe.customers.retrieve(customerId);
  if ('deleted' in customer && customer.deleted) {
    throw new HttpError('Billing customer not found', 404);
  }
  const linked = customer.metadata?.user_id;
  if (linked && linked !== userId) {
    throw new HttpError('Billing account mismatch', 403);
  }
}

export function generateOrderNo(prefix = 'ORD'): string {
  const now = new Date();
  const datePart = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
}

export function computePeriodEnd(
  start: Date,
  billingInterval: string,
  durationDays?: number | null,
): string | null {
  if (typeof durationDays === 'number' && Number.isFinite(durationDays) && durationDays > 0) {
    return new Date(start.getTime() + durationDays * 86_400_000).toISOString();
  }
  if (billingInterval === 'lifetime') {
    return null;
  }
  const days = billingInterval === 'year' ? 365 : 30;
  return new Date(start.getTime() + days * 86_400_000).toISOString();
}

export function deriveFriendLimit(entitlements: unknown, tier: string | null | undefined): number {
  if (entitlements && typeof entitlements === 'object' && 'friend_limit' in entitlements) {
    const val = Number((entitlements as Record<string, unknown>).friend_limit);
    if (Number.isFinite(val) && val > 0) return Math.round(val);
  }
  if (tier === 'vip') return 500;
  if (tier === 'basic' || tier === 'premium') return 200;
  return 50;
}

/** Neutralize CSV formula injection (=, +, -, @, tab, CR) and quote per RFC 4180. */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}