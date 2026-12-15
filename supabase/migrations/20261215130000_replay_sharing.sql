-- Replay sharing + owner management policies and verification awareness.

ALTER TABLE public.compressed_replays
  ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS share_token text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_compressed_replays_share_token
  ON public.compressed_replays(share_token) WHERE share_token IS NOT NULL;

-- Owners can delete their replays (ReplayBrowser delete button was a no-op).
DROP POLICY IF EXISTS "Users can delete their own replays" ON public.compressed_replays;
CREATE POLICY "Users can delete their own replays"
  ON public.compressed_replays FOR DELETE
  USING (user_id = auth.uid());

-- Owners can toggle public sharing. They cannot change verified scores or
-- verification flags through this policy (enforced with a trigger below).
DROP POLICY IF EXISTS "Users can update own replay sharing" ON public.compressed_replays;
CREATE POLICY "Users can update own replay sharing"
  ON public.compressed_replays FOR UPDATE
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.protect_replay_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _is_service boolean := (auth.role() = 'service_role');
BEGIN
  IF _is_service THEN
    RETURN NEW;
  END IF;
  -- Clients may only toggle sharing fields; everything else must stay intact.
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.compressed_actions IS DISTINCT FROM OLD.compressed_actions
     OR NEW.final_score IS DISTINCT FROM OLD.final_score
     OR NEW.final_lines IS DISTINCT FROM OLD.final_lines
     OR NEW.final_level IS DISTINCT FROM OLD.final_level
     OR NEW.duration_seconds IS DISTINCT FROM OLD.duration_seconds
     OR NEW.pps IS DISTINCT FROM OLD.pps
     OR NEW.apm IS DISTINCT FROM OLD.apm
     OR NEW.checksum IS DISTINCT FROM OLD.checksum
     OR NEW.is_verified IS DISTINCT FROM OLD.is_verified
     OR NEW.is_featured IS DISTINCT FROM OLD.is_featured
     OR NEW.is_world_record IS DISTINCT FROM OLD.is_world_record
     OR NEW.leaderboard_rank IS DISTINCT FROM OLD.leaderboard_rank
     OR NEW.is_personal_best IS DISTINCT FROM OLD.is_personal_best
     OR NEW.seed IS DISTINCT FROM OLD.seed
     OR NEW.game_mode IS DISTINCT FROM OLD.game_mode THEN
    RAISE EXCEPTION 'Replay integrity fields cannot be modified by clients';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_replay_integrity ON public.compressed_replays;
CREATE TRIGGER trg_protect_replay_integrity
  BEFORE UPDATE ON public.compressed_replays
  FOR EACH ROW EXECUTE FUNCTION public.protect_replay_integrity();

-- Public share links: anyone (including anonymous visitors) may read a replay
-- that the owner explicitly shared via share_token.
DROP POLICY IF EXISTS "Shared replays are viewable" ON public.compressed_replays;
CREATE POLICY "Shared replays are viewable"
  ON public.compressed_replays FOR SELECT
  USING (is_public = true AND share_token IS NOT NULL);