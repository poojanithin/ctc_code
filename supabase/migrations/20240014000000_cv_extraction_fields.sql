-- =============================================================================
-- CutTheCrap Hiring Platform — CV Extraction Fields
-- Requirement 23
--
-- Adds structured CV extraction fields to the candidates table.
-- No existing columns are modified. All new columns have safe defaults.
-- The raw PDF is never stored — only extracted structured data.
-- =============================================================================

ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS cv_version              INTEGER     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cv_cooldown_until       TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS extracted_projects      JSONB       NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS extracted_scale         TEXT,
  ADD COLUMN IF NOT EXISTS extracted_experience_timeline JSONB NOT NULL DEFAULT '[]';

COMMENT ON COLUMN candidates.cv_version IS
  'Incremented each time a CV is uploaded and extracted. 0 = no CV uploaded.';

COMMENT ON COLUMN candidates.cv_cooldown_until IS
  'When set and > now(), the candidate is excluded from new role queues. '
  'Set to now() + 48 hours on each CV re-upload. Requirement 23.6';

COMMENT ON COLUMN candidates.extracted_projects IS
  'Array of {description: string, scale: string|null} extracted from CV. '
  'No company names. Requirement 23.3';

COMMENT ON COLUMN candidates.extracted_scale IS
  'Largest system built — one line, extracted from CV. Requirement 23.3';

COMMENT ON COLUMN candidates.extracted_experience_timeline IS
  'Array of {domain: string, years: number} — no company names. Requirement 23.3';

-- Index for matching engine cooldown check
CREATE INDEX IF NOT EXISTS idx_candidates_cv_cooldown
  ON candidates (cv_cooldown_until)
  WHERE cv_cooldown_until IS NOT NULL;
