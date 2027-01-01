
-- 1. SUBSCRIBERS: drop any client UPDATE policy (billing via service_role only).
DROP POLICY IF EXISTS "Users can update non-sensitive subscription fields" ON public.subscribers;
DROP POLICY IF EXISTS "Users can update their own subscription" ON public.subscribers;
REVOKE UPDATE ON TABLE public.subscribers FROM authenticated;
REVOKE UPDATE ON TABLE public.subscribers FROM anon;

-- 2. STORAGE: drop broad listing policies on public buckets. Public CDN URLs still work.
DROP POLICY IF EXISTS "Anyone can view ad images" ON storage.objects;
DROP POLICY IF EXISTS "Anyone can view music files" ON storage.objects;
DROP POLICY IF EXISTS "Anyone can view wallpapers" ON storage.objects;
DROP POLICY IF EXISTS "Public read access for music files" ON storage.objects;
DROP POLICY IF EXISTS "Public read access for wallpaper files" ON storage.objects;

-- 3. SECURITY DEFINER functions: revoke EXECUTE from anon/authenticated/public for
-- internal trigger/maintenance/helper functions that should never be called directly.
REVOKE EXECUTE ON FUNCTION public.log_security_event() FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.update_updated_at_column() FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.handle_updated_at() FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.set_replay_username() FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.cleanup_expired_sessions() FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.cleanup_expired_rooms() FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.audit_subscribers_access() FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.calculate_elo_change(integer, integer, integer) FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.upsert_user_session(uuid, text, timestamptz, timestamptz, text) FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.get_subscribers_safe() FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.get_user_subscription_status(uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.get_user_subscription_tier(uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.get_waiting_rooms() FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.join_room_by_code(text) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.award_user_badge(text) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.can_access_battle_room(uuid, uuid) FROM anon, PUBLIC;
