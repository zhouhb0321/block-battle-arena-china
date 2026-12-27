-- Server-side badge eligibility before award_user_badge inserts.

CREATE OR REPLACE FUNCTION public.badge_rank_index(_rank text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE _rank
    WHEN 'D' THEN 1 WHEN 'D+' THEN 2 WHEN 'C-' THEN 3 WHEN 'C' THEN 4 WHEN 'C+' THEN 5
    WHEN 'B-' THEN 6 WHEN 'B' THEN 7 WHEN 'B+' THEN 8 WHEN 'A-' THEN 9 WHEN 'A' THEN 10
    WHEN 'A+' THEN 11 WHEN 'S-' THEN 12 WHEN 'S' THEN 13 WHEN 'S+' THEN 14
    ELSE 0
  END;
$$;

CREATE OR REPLACE FUNCTION public.user_is_eligible_for_badge(_uid uuid, _badge_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cond jsonb;
  cond_type text;
  threshold_num numeric;
  threshold_text text;
  game_mode text;
  prof record;
  friend_cnt bigint;
  best_time numeric;
  finesse_best numeric;
BEGIN
  SELECT unlock_condition INTO cond FROM public.badges WHERE badge_id = _badge_id;
  IF cond IS NULL THEN
    RETURN false;
  END IF;

  cond_type := cond->>'type';
  threshold_num := NULLIF(cond->>'threshold', '')::numeric;
  threshold_text := cond->>'threshold';
  game_mode := cond->>'game_mode';

  SELECT * INTO prof FROM public.user_profiles WHERE id = _uid;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT count(*)::bigint INTO friend_cnt
  FROM public.friendships
  WHERE user_id = _uid AND status = 'accepted';

  CASE cond_type
    WHEN 'login_count' THEN
      RETURN true;
    WHEN 'games_won' THEN
      RETURN prof.games_won >= COALESCE(threshold_num, 0);
    WHEN 'games_played' THEN
      RETURN prof.games_played >= COALESCE(threshold_num, 0);
    WHEN 'friend_count' THEN
      RETURN friend_cnt >= COALESCE(threshold_num, 0);
    WHEN 'registration_year' THEN
      RETURN EXTRACT(YEAR FROM prof.created_at)::integer <= COALESCE(threshold_num, 9999)::integer;
    WHEN 'rank_achieved' THEN
      RETURN public.badge_rank_index(prof.rank) >= public.badge_rank_index(threshold_text);
    WHEN 'sprint_time' THEN
      SELECT ubr.best_time INTO best_time
      FROM public.user_best_records ubr
      WHERE ubr.user_id = _uid
        AND ubr.game_mode = COALESCE(game_mode, 'sprint_40')
      ORDER BY ubr.best_time ASC NULLS LAST
      LIMIT 1;
      RETURN best_time IS NOT NULL AND best_time <= COALESCE(threshold_num, best_time);
    WHEN 'finesse_high', 'finesse_perfect' THEN
      SELECT GREATEST(
        COALESCE(MAX((metadata->>'finesse_efficiency')::numeric), 0),
        COALESCE(MAX((metadata->>'efficiency')::numeric), 0),
        COALESCE(MAX((metadata->>'finesse')::numeric), 0)
      ) INTO finesse_best
      FROM public.game_replays
      WHERE user_id = _uid;
      RETURN finesse_best >= COALESCE(threshold_num, 100);
    ELSE
      RETURN false;
  END CASE;
END;
$$;

REVOKE ALL ON FUNCTION public.user_is_eligible_for_badge(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_is_eligible_for_badge(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.award_user_badge(_badge_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'auth required');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.badges WHERE badge_id = _badge_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'unknown badge');
  END IF;

  IF NOT public.user_is_eligible_for_badge(_uid, _badge_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'not eligible');
  END IF;

  INSERT INTO public.user_badges (user_id, badge_id)
  VALUES (_uid, _badge_id)
  ON CONFLICT DO NOTHING;

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.award_user_badge(text) FROM public;
GRANT EXECUTE ON FUNCTION public.award_user_badge(text) TO authenticated;