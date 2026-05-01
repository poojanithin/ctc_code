-- =============================================================================
-- CutTheCrap Hiring Platform — Add mcq_answers column to assessments
-- Requirements: 3.7 (store MCQ answers for audit trail)
-- =============================================================================

-- Add mcq_answers JSONB column to store the candidate's submitted answers.
-- This is used for audit purposes and is never exposed to the candidate.
-- The column stores a map of { question_id: 'A'|'B'|'C'|'D' }.
ALTER TABLE assessments
  ADD COLUMN IF NOT EXISTS mcq_answers JSONB;
