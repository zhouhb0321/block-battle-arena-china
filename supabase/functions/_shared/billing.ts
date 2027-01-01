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