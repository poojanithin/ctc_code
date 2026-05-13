-- Add canonical structured matching fields.
-- Existing columns remain for compatibility; these fields make role and
-- candidate requirements map one-to-one for deterministic scoring.

ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS domain_experience JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS scale_experience TEXT,
  ADD COLUMN IF NOT EXISTS leadership_level TEXT NOT NULL DEFAULT 'individual',
  ADD COLUMN IF NOT EXISTS trajectory_level TEXT NOT NULL DEFAULT 'ic_only';

ALTER TABLE candidates
  DROP CONSTRAINT IF EXISTS candidates_domain_experience_array,
  ADD CONSTRAINT candidates_domain_experience_array
    CHECK (jsonb_typeof(domain_experience) = 'array');

ALTER TABLE candidates
  DROP CONSTRAINT IF EXISTS candidates_scale_experience_check,
  ADD CONSTRAINT candidates_scale_experience_check
    CHECK (
      scale_experience IS NULL OR
      scale_experience IN ('early', 'growth', 'series_b', 'enterprise')
    );

ALTER TABLE candidates
  DROP CONSTRAINT IF EXISTS candidates_leadership_level_check,
  ADD CONSTRAINT candidates_leadership_level_check
    CHECK (leadership_level IN ('individual', 'tech_lead', 'manager', 'senior_leader'));

ALTER TABLE candidates
  DROP CONSTRAINT IF EXISTS candidates_trajectory_level_check,
  ADD CONSTRAINT candidates_trajectory_level_check
    CHECK (trajectory_level IN ('ic_only', 'ic_lead', 'ic_lead_head', 'founder_operator'));

UPDATE candidates
SET scale_experience = CASE
  WHEN scale_experience IS NOT NULL THEN scale_experience
  WHEN lower(coalesce(extracted_scale, '')) LIKE '%enterprise%' THEN 'enterprise'
  WHEN lower(coalesce(extracted_scale, '')) LIKE '%series b%' THEN 'series_b'
  WHEN lower(coalesce(extracted_scale, '')) LIKE '%series c%' THEN 'series_b'
  WHEN lower(coalesce(extracted_scale, '')) = 'series_b' THEN 'series_b'
  WHEN lower(coalesce(extracted_scale, '')) LIKE '%growth%' THEN 'growth'
  WHEN lower(coalesce(extracted_scale, '')) LIKE '%series a%' THEN 'growth'
  WHEN nullif(extracted_scale, '') IS NOT NULL THEN 'growth'
  ELSE NULL
END;

ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS domain_requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS scale_requirement TEXT NOT NULL DEFAULT 'growth',
  ADD COLUMN IF NOT EXISTS leadership_requirement TEXT NOT NULL DEFAULT 'individual',
  ADD COLUMN IF NOT EXISTS trajectory_requirement TEXT NOT NULL DEFAULT 'ic_lead';

ALTER TABLE roles
  DROP CONSTRAINT IF EXISTS roles_domain_requirements_array,
  ADD CONSTRAINT roles_domain_requirements_array
    CHECK (jsonb_typeof(domain_requirements) = 'array');

ALTER TABLE roles
  DROP CONSTRAINT IF EXISTS roles_scale_requirement_check,
  ADD CONSTRAINT roles_scale_requirement_check
    CHECK (scale_requirement IN ('early', 'growth', 'series_b', 'enterprise'));

ALTER TABLE roles
  DROP CONSTRAINT IF EXISTS roles_leadership_requirement_check,
  ADD CONSTRAINT roles_leadership_requirement_check
    CHECK (leadership_requirement IN ('individual', 'tech_lead', 'manager', 'senior_leader'));

ALTER TABLE roles
  DROP CONSTRAINT IF EXISTS roles_trajectory_requirement_check,
  ADD CONSTRAINT roles_trajectory_requirement_check
    CHECK (trajectory_requirement IN ('ic_only', 'ic_lead', 'ic_lead_head', 'founder_operator'));

UPDATE roles
SET
  scale_requirement = CASE
    WHEN scoring_rubric->>'scale' IN ('early', 'growth', 'series_b', 'enterprise')
      THEN scoring_rubric->>'scale'
    ELSE scale_requirement
  END,
  leadership_requirement = CASE
    WHEN scoring_rubric->>'leadership' IN ('individual', 'tech_lead', 'manager', 'senior_leader')
      THEN scoring_rubric->>'leadership'
    ELSE leadership_requirement
  END,
  trajectory_requirement = CASE
    WHEN scoring_rubric->>'trajectory' = 'founder' THEN 'founder_operator'
    WHEN scoring_rubric->>'trajectory' IN ('ic_only', 'ic_lead', 'ic_lead_head', 'founder_operator')
      THEN scoring_rubric->>'trajectory'
    ELSE trajectory_requirement
  END;

ALTER TABLE review_queue
  ADD COLUMN IF NOT EXISTS score_leadership SMALLINT,
  ADD COLUMN IF NOT EXISTS score_reasoning JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS evidence_similarity_score NUMERIC(5,4);

COMMENT ON COLUMN candidates.domain_experience IS
  'Canonical industry/problem-domain experience as [{domain, years}], used for deterministic domain relevance.';
COMMENT ON COLUMN candidates.scale_experience IS
  'Largest operating scale the candidate has worked at, independent of team leadership.';
COMMENT ON COLUMN candidates.leadership_level IS
  'Canonical candidate leadership level used for one-to-one leadership matching.';
COMMENT ON COLUMN candidates.trajectory_level IS
  'Canonical candidate career trajectory used for one-to-one trajectory matching.';
COMMENT ON COLUMN roles.domain_requirements IS
  'Canonical role domain requirements as [{domain, priority, required}], confirmed by the hirer.';
COMMENT ON COLUMN roles.scale_requirement IS
  'Canonical role scale requirement used for deterministic scale matching.';
COMMENT ON COLUMN roles.leadership_requirement IS
  'Canonical role leadership requirement used for one-to-one leadership matching.';
COMMENT ON COLUMN roles.trajectory_requirement IS
  'Canonical role trajectory requirement used for one-to-one trajectory matching.';
COMMENT ON COLUMN review_queue.score_reasoning IS
  'Structured deterministic scoring reasons for audit and hirer explanation.';
COMMENT ON COLUMN review_queue.evidence_similarity_score IS
  'Soft tie-breaker comparing role evidence to candidate project/impact evidence.';
