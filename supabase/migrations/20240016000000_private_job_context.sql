-- =============================================================================
-- CutTheCrap Hiring Platform — Private Job Context
-- Requirement 27
--
-- Adds private_job_context to roles table (hirer-only, never exposed to candidates)
-- Adds cv_relevance_score to review_queue for auditability
-- =============================================================================

-- Private job context on roles — hirer-only field, never in candidate API responses
ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS private_job_context TEXT,
  ADD COLUMN IF NOT EXISTS private_job_context_encrypted BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN roles.private_job_context IS
  'Free text (500-1000 chars) describing ideal candidate, technical environment, '
  'and seniority signals. Used only by the matching engine for CV relevance scoring. '
  'NEVER exposed to candidates under any circumstance. Requirement 27.4';

COMMENT ON COLUMN roles.private_job_context_encrypted IS
  'Flag indicating the field is treated as sensitive. '
  'Column-level encryption to be applied at the infrastructure layer. Requirement 27.4';

-- CV relevance score on review_queue — stores Claude scoring result for auditability
ALTER TABLE review_queue
  ADD COLUMN IF NOT EXISTS cv_relevance_score NUMERIC(5,2);

COMMENT ON COLUMN review_queue.cv_relevance_score IS
  'Claude-computed relevance score (0.00-1.00) comparing candidate CV extracted data '
  'against the role private_job_context. Defaults to 0.50 (neutral) when either '
  'private_job_context or candidate CV data is absent. Requirement 27.8, 27.9';
