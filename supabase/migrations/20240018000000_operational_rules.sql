-- =============================================================================
-- CutTheCrap Hiring Platform — Operational Rules Schema
-- Requirement 31
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Repost tracking on roles
-- ---------------------------------------------------------------------------
ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS reposted_from UUID REFERENCES roles(id),
  ADD COLUMN IF NOT EXISTS repost_count INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN roles.reposted_from IS
  'UUID of the original role this was reposted from. NULL for original posts.';

COMMENT ON COLUMN roles.repost_count IS
  'Number of times this role has been reposted. Incremented on each repost.';

-- ---------------------------------------------------------------------------
-- 2. Assessment technical issue reports
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS assessment_reports (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id     UUID        NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  role_id          UUID        NOT NULL REFERENCES roles(id),
  assessment_id    UUID        NOT NULL REFERENCES assessments(id),
  issue_description TEXT       NOT NULL,
  status           TEXT        NOT NULL DEFAULT 'pending'
                               CHECK (status IN ('pending','reviewed','resolved','rejected')),
  admin_notes      TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_assessment_reports_candidate
  ON assessment_reports (candidate_id);

CREATE INDEX IF NOT EXISTS idx_assessment_reports_status
  ON assessment_reports (status, created_at DESC);

COMMENT ON TABLE assessment_reports IS
  'Technical issue reports submitted by candidates for specific role assessments. '
  'Only verified technical faults qualify for assessment resets. '
  'No appeals against scoring decisions. Requirement 31.';
