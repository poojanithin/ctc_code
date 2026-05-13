-- Remove legacy/redundant assessment and matching storage now that the
-- platform question-pack flow and canonical structured matching fields are live.

-- Rename stored structured-fit score away from the old CV-relevance name.
ALTER TABLE review_queue
  ADD COLUMN IF NOT EXISTS structured_fit_score NUMERIC(5,2);

UPDATE review_queue
SET structured_fit_score = COALESCE(structured_fit_score, cv_relevance_score)
WHERE structured_fit_score IS NULL
  AND cv_relevance_score IS NOT NULL;

COMMENT ON COLUMN review_queue.structured_fit_score IS
  'Deterministic structured profile-role fit score (0.00-1.00). Computed from domain, skills, scale, seniority, trajectory, and leadership fields.';

ALTER TABLE review_queue
  DROP COLUMN IF EXISTS cv_relevance_score;

-- Hirer-specific MCQ attachments are obsolete. Platform questions are selected
-- per candidate assessment attempt from the ontology-backed questions table.
DROP FUNCTION IF EXISTS create_role_with_questions(JSONB, UUID[]);
DROP TABLE IF EXISTS role_questions CASCADE;
DROP TABLE IF EXISTS question_bank CASCADE;

-- Canonical role requirement fields replace this legacy JSON blob.
ALTER TABLE roles
  DROP COLUMN IF EXISTS scoring_rubric;

-- This flag was never true column-level encryption; private context handling is
-- enforced by access paths and non-exposure to candidate APIs.
ALTER TABLE roles
  DROP COLUMN IF EXISTS private_job_context_encrypted;

-- Canonical candidate fields replace these legacy extraction artifacts.
ALTER TABLE candidates
  DROP COLUMN IF EXISTS extracted_scale,
  DROP COLUMN IF EXISTS leadership_signals;
