-- Subscribers billing fields must never be writable by authenticated clients.
DROP POLICY IF EXISTS "Users can update non-sensitive subscription fields" ON public.subscribers;
DROP POLICY IF EXISTS "Users can update their own subscription" ON public.subscribers;

REVOKE UPDATE ON TABLE public.subscribers FROM authenticated;
REVOKE UPDATE ON TABLE public.subscribers FROM anon;