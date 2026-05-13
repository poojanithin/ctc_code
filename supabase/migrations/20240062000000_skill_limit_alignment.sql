-- =============================================================================
-- CutTheCrapp — Align Supporting Skill Limits
--
-- Role nice-to-have skills and candidate secondary skills are both capped at 8.
-- Primary/must-have fields keep their existing sharper limits:
--   - candidates.skills: max 5
--   - roles.required_skills: max 8
-- =============================================================================

ALTER TABLE roles
  DROP CONSTRAINT IF EXISTS roles_nice_to_have_skills_check,
  DROP CONSTRAINT IF EXISTS roles_nice_to_have_skills_max_8;

ALTER TABLE roles
  ADD CONSTRAINT roles_nice_to_have_skills_max_8
  CHECK (
    nice_to_have_skills IS NULL
    OR array_length(nice_to_have_skills, 1) IS NULL
    OR array_length(nice_to_have_skills, 1) <= 8
  );

ALTER TABLE candidates
  DROP CONSTRAINT IF EXISTS candidates_secondary_skills_max_10,
  DROP CONSTRAINT IF EXISTS candidates_secondary_skills_max_8;

ALTER TABLE candidates
  ADD CONSTRAINT candidates_secondary_skills_max_8
  CHECK (
    array_length(secondary_skills, 1) IS NULL
    OR array_length(secondary_skills, 1) <= 8
  );
