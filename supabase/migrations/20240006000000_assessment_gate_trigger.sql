-- =============================================================================
-- CutTheCrap Hiring Platform — Assessment Gate Trigger
-- Requirements: 5.1, 5.2, 5.3
-- =============================================================================
-- This migration implements the assessment gate enforcement layer.
-- When both MCQ and voice assessments are complete and valid, a row is
-- inserted into `assessment_gate_events`. The matching engine polls this
-- table asynchronously to decide when to add a candidate to the review_queue.
--
-- The gate check is: is_complete = true AND is_valid = true
--                    AND mcq_invalidated = false AND voice_failed = false
--
-- The trigger fires AFTER UPDATE on assessments, only when is_complete
-- transitions from false → true (WHEN clause prevents redundant re-fires).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. assessment_gate_events table
--    Stores one row per (candidate, role) pair that has passed the gate.
--    The matching engine reads rows where processed = false, inserts the
--    candidate into review_queue (if eligible), then sets processed = true.
--    The UNIQUE constraint prevents duplicate gate events for the same pair.
-- ---------------------------------------------------------------------------
CREATE TABLE assessment_gate_events (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id  UUID        NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  role_id       UUID        NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  passed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed     BOOLEAN     NOT NULL DEFAULT false,
  UNIQUE (candidate_id, role_id)
);

CREATE INDEX idx_assessment_gate_events_unprocessed
  ON assessment_gate_events (processed, passed_at)
  WHERE processed = false;

-- ---------------------------------------------------------------------------
-- 2. RLS — service role only
--    No policies are created for the 'authenticated' role.
--    Absence of policy = deny for all authenticated users.
--    Only the service role (which bypasses RLS) can read or write this table.
-- ---------------------------------------------------------------------------
ALTER TABLE assessment_gate_events ENABLE ROW LEVEL SECURITY;

-- No policies intentionally — authenticated users get no access.
-- The matching engine edge function runs as the service role.

-- ---------------------------------------------------------------------------
-- 3. check_assessment_gate() trigger function
--    Fires AFTER UPDATE on assessments when is_complete transitions false→true.
--    Validates all gate conditions and, if met, upserts a row into
--    assessment_gate_events so the matching engine can pick it up.
--
--    This function does NOT insert directly into review_queue — that is the
--    matching engine's responsibility. The gate function only signals readiness.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION check_assessment_gate()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- All four conditions must be true for the candidate to pass the gate:
  --   is_complete     = true  (both MCQ and voice are done)
  --   is_valid        = true  (overall assessment is valid)
  --   mcq_invalidated = false (MCQ was not invalidated by tab flags)
  --   voice_failed    = false (voice scoring did not permanently fail)
  IF NEW.is_complete    = true
     AND NEW.is_valid        = true
     AND NEW.mcq_invalidated = false
     AND NEW.voice_failed    = false
  THEN
    -- Upsert: if the pair already has a gate event (e.g. from a previous
    -- valid completion), update passed_at and reset processed to false so
    -- the matching engine re-evaluates the candidate.
    INSERT INTO assessment_gate_events (candidate_id, role_id, passed_at, processed)
    VALUES (NEW.candidate_id, NEW.role_id, now(), false)
    ON CONFLICT (candidate_id, role_id)
    DO UPDATE SET
      passed_at = EXCLUDED.passed_at,
      processed = false;
  END IF;

  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. assessment_gate_check trigger
--    Fires AFTER UPDATE on assessments, once per row, only when is_complete
--    transitions from false to true. The WHEN clause prevents the trigger
--    from firing on unrelated updates (e.g. score updates after completion).
-- ---------------------------------------------------------------------------
CREATE TRIGGER assessment_gate_check
  AFTER UPDATE ON assessments
  FOR EACH ROW
  WHEN (NEW.is_complete = true AND OLD.is_complete = false)
  EXECUTE FUNCTION check_assessment_gate();
