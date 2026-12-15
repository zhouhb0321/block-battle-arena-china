-- Replay verification pipeline: client uploads -> Edge Function validates ->
-- service-role write marks the row verified. Leaderboards only read verified rows.

ALTER TABLE public.compressed_replays
  ADD COLUMN IF NOT EXISTS is_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;

COMMENT ON COLUMN public.compressed_replays.is_verified IS
  'True only when a row was written by the server-side save-replay function after validation.';

-- Grandfather existing rows so current leaderboards keep working; new rows start unverified.
UPDATE public.compressed_replays
  SET is_verified = true, verified_at = COALESCE(verified_at, created_at)
  WHERE is_verified = false AND version >= '3.0';

-- Clients must not be able to self-verify.
CREATE OR REPLACE FUNCTION public.enforce_replay_verification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _is_service boolean := (auth.role() = 'service_role');
BEGIN
  IF NOT _is_service THEN
    NEW.is_verified := false;
    NEW.verified_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_replay_verification ON public.compressed_replays;
CREATE TRIGGER trg_enforce_replay_verification
  BEFORE INSERT OR UPDATE ON public.compressed_replays
  FOR EACH ROW EXECUTE FUNCTION public.enforce_replay_verification();

-- Leaderboard visibility requires verification.
DROP POLICY IF EXISTS "Authenticated users can view leaderboard replays" ON public.compressed_replays;
CREATE POLICY "Authenticated users can view leaderboard replays"
  ON public.compressed_replays FOR SELECT
  USING (
    auth.role() = 'authenticated' AND
    is_verified = true AND
    game_mode IN ('sprint40', 'timeAttack2', 'ultra2min', '40lines', 'sprint')
  );

CREATE INDEX IF NOT EXISTS idx_compressed_replays_verified_leaderboard
  ON public.compressed_replays(game_mode, is_verified);

-- Broadened game_mode whitelist for the insert validator so every mode the
-- client records (endless, sprint100, timeAttack5, team battles, ...) can be
-- persisted through the save-replay function.
CREATE OR REPLACE FUNCTION public.validate_replay_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _caller uuid := auth.uid();
  _is_service boolean := (auth.role() = 'service_role');
BEGIN
  IF NOT _is_service THEN
    IF _caller IS NULL THEN
      RAISE EXCEPTION 'Replay validation failed: authentication required';
    END IF;
    IF NEW.user_id IS DISTINCT FROM _caller THEN
      RAISE EXCEPTION 'Replay validation failed: user_id must match authenticated user';
    END IF;
  END IF;

  IF NEW.final_score IS NULL OR NEW.final_score < 0 OR NEW.final_score > 100000000 THEN
    RAISE EXCEPTION 'Replay validation failed: invalid final_score (%).', NEW.final_score;
  END IF;
  IF NEW.final_lines IS NULL OR NEW.final_lines < 0 OR NEW.final_lines > 100000 THEN
    RAISE EXCEPTION 'Replay validation failed: invalid final_lines (%).', NEW.final_lines;
  END IF;
  IF NEW.final_level IS NULL OR NEW.final_level < 0 OR NEW.final_level > 999 THEN
    RAISE EXCEPTION 'Replay validation failed: invalid final_level (%).', NEW.final_level;
  END IF;
  IF NEW.duration_seconds IS NULL OR NEW.duration_seconds < 0 OR NEW.duration_seconds > 86400 THEN
    RAISE EXCEPTION 'Replay validation failed: invalid duration_seconds (%).', NEW.duration_seconds;
  END IF;
  IF NEW.pps IS NULL OR NEW.pps < 0 OR NEW.pps > 30 THEN
    RAISE EXCEPTION 'Replay validation failed: invalid pps (%).', NEW.pps;
  END IF;
  IF NEW.apm IS NULL OR NEW.apm < 0 OR NEW.apm > 1000 THEN
    RAISE EXCEPTION 'Replay validation failed: invalid apm (%).', NEW.apm;
  END IF;
  IF NEW.actions_count IS NULL OR NEW.actions_count < 1 OR NEW.actions_count > 1000000 THEN
    RAISE EXCEPTION 'Replay validation failed: invalid actions_count (%).', NEW.actions_count;
  END IF;
  IF NEW.compressed_actions IS NULL OR length(NEW.compressed_actions) < 4 OR length(NEW.compressed_actions) > 5000000 THEN
    RAISE EXCEPTION 'Replay validation failed: compressed_actions size out of range (%).', length(NEW.compressed_actions);
  END IF;
  IF NEW.checksum IS NULL OR length(NEW.checksum) < 4 OR length(NEW.checksum) > 256 THEN
    RAISE EXCEPTION 'Replay validation failed: invalid checksum';
  END IF;
  IF NEW.seed IS NULL OR length(NEW.seed) < 1 OR length(NEW.seed) > 256 THEN
    RAISE EXCEPTION 'Replay validation failed: invalid seed';
  END IF;
  IF NEW.game_mode IS NULL OR NEW.game_mode NOT IN (
    'sprint', 'sprint40', '40lines', 'sprint_40', 'sprint100',
    'ultra2min', 'ultra', 'timeAttack2', 'timeAttack', 'timeAttack5',
    'marathon', 'zen', 'master', 'practice', 'endless', 'promotion',
    '1v1', 'team', 'team_battle', 'ranked', 'tournament', 'battle',
    'bot_battle', 'custom', '4w', '4wide'
  ) THEN
    RAISE EXCEPTION 'Replay validation failed: unknown game_mode (%).', NEW.game_mode;
  END IF;
  IF NEW.duration_seconds > 0 AND (NEW.actions_count::numeric / NEW.duration_seconds) > 200 THEN
    RAISE EXCEPTION 'Replay validation failed: action rate implausible (% per second).',
      round(NEW.actions_count::numeric / NEW.duration_seconds, 2);
  END IF;
  IF NEW.place_actions_count IS NOT NULL AND (NEW.place_actions_count < 0 OR NEW.place_actions_count > 500000) THEN
    RAISE EXCEPTION 'Replay validation failed: invalid place_actions_count';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.validate_replay_insert() FROM anon, authenticated, public;
