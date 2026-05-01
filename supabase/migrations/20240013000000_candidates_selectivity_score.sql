-- =============================================================================
-- CutTheCrap Hiring Platform — Add selectivity_score to candidates
-- Requirements: 13.2
--
-- The selectivity_score column was referenced in the matching engine but
-- missing from the initial schema. It is computed dynamically from the
-- applications table by the matching engine (not stored permanently) but
-- the column is needed for the fetchCandidate query to succeed.
--
-- Value is updated by the matching engine after each candidate swipe.
-- Default 0 = no swipes yet.
-- =============================================================================

ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS selectivity_score NUMERIC(5,2) NOT NULL DEFAULT 0;

COMMENT ON COLUMN candidates.selectivity_score IS
  'Cached selectivity score: 1 - (yes_swipes / total_swipes). '
  'Higher = more selective = ranked higher in review queue. '
  'Updated by the matching engine after each candidate swipe. '
  'Requirement 13.2';
