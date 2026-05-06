-- =============================================================================
-- MCQ Breakdown
-- Adds mcq_breakdown JSONB column to assessments for per-question detail
-- =============================================================================

ALTER TABLE assessments
  ADD COLUMN IF NOT EXISTS mcq_breakdown JSONB;
