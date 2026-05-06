-- Migration 20240031: Ghost Job Flag Decay + Consequence Tiers
-- Requirements: 38.10 (enhanced)
--
-- 1. Create ghost_job_flag_events table to track individual flag timestamps
-- 2. Add consequence tier columns to hirers
-- 3. Migrate existing ghost_job_flag_count into individual rows

-- ---------------------------------------------------------------------------
-- 1. ghost_job_flag_events — individual flag timestamps for decay calculation
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ghost_job_flag_events (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id   UUID        NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  role_id    UUID        NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  flagged_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ghost_job_flag_events_hirer
  ON ghost_job_flag_events (hirer_id);

CREATE INDEX IF NOT EXISTS idx_ghost_job_flag_events_flagged_at
  ON ghost_job_flag_events (flagged_at);

-- ---------------------------------------------------------------------------
-- 2. Add consequence tier columns to hirers
-- ---------------------------------------------------------------------------
ALTER TABLE hirers
  ADD COLUMN IF NOT EXISTS roles_suspended BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS account_review_required BOOLEAN NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- 3. Migrate existing ghost_job_flag_count into ghost_job_flag_events
--    Assumes all existing flags happened at hirer created_at (worst case —
--    they're old, so they'll decay faster under the new system).
-- ---------------------------------------------------------------------------
INSERT INTO ghost_job_flag_events (hirer_id, role_id, flagged_at)
SELECT
  h.id AS hirer_id,
  (SELECT r.id FROM roles r WHERE r.hirer_id = h.id ORDER BY r.posted_at ASC LIMIT 1) AS role_id,
  h.created_at AS flagged_at
FROM hirers h
WHERE h.ghost_job_flag_count > 0
  AND EXISTS (SELECT 1 FROM roles r WHERE r.hirer_id = h.id);

-- For hirers with ghost_job_flag_count > 1, insert additional rows
-- (one row per flag count, all at created_at)
DO $$
DECLARE
  rec RECORD;
  i INTEGER;
  first_role_id UUID;
BEGIN
  FOR rec IN SELECT id, ghost_job_flag_count, created_at FROM hirers WHERE ghost_job_flag_count > 1 LOOP
    SELECT r.id INTO first_role_id FROM roles r WHERE r.hirer_id = rec.id ORDER BY r.posted_at ASC LIMIT 1;
    IF first_role_id IS NOT NULL THEN
      FOR i IN 2..rec.ghost_job_flag_count LOOP
        INSERT INTO ghost_job_flag_events (hirer_id, role_id, flagged_at)
        VALUES (rec.id, first_role_id, rec.created_at);
      END LOOP;
    END IF;
  END LOOP;
END $$;
