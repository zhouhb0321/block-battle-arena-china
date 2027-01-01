-- Re-apply service-role-only inserts for system-maintained tables (idempotent).

DROP POLICY IF EXISTS "System can insert battle records" ON public.battle_records;
DROP POLICY IF EXISTS "Authenticated can insert battle records" ON public.battle_records;
DROP POLICY IF EXISTS "Participants can insert battle records" ON public.battle_records;
DROP POLICY IF EXISTS "Service role inserts battle records" ON public.battle_records;
CREATE POLICY "Service role inserts battle records" ON public.battle_records
  FOR INSERT TO public WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "System can insert game records" ON public.match_games;
DROP POLICY IF EXISTS "Authenticated can insert game records" ON public.match_games;
DROP POLICY IF EXISTS "Participants can insert game records" ON public.match_games;
DROP POLICY IF EXISTS "Service role inserts game records" ON public.match_games;
CREATE POLICY "Service role inserts game records" ON public.match_games
  FOR INSERT TO public WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "System can insert security events" ON public.security_events;
DROP POLICY IF EXISTS "Authenticated or service can insert security events" ON public.security_events;
DROP POLICY IF EXISTS "Service role inserts security events" ON public.security_events;
CREATE POLICY "Service role inserts security events" ON public.security_events
  FOR INSERT TO public WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Authenticated can insert user badges" ON public.user_badges;
DROP POLICY IF EXISTS "Users can insert own badges" ON public.user_badges;