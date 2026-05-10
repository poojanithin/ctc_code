-- =============================================================================
-- CutTheCrapp — Secondary Skills Column
--
-- Adds optional secondary_skills to candidates table.
-- Secondary skills represent breadth/context — displayed to hirers as
-- lower-priority supporting info. Does NOT affect matching (matching uses
-- candidates.skills only).
-- =============================================================================

ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS secondary_skills TEXT[] NOT NULL DEFAULT '{}';

-- Constraint: max 10 secondary skills
ALTER TABLE candidates
  ADD CONSTRAINT candidates_secondary_skills_max_10
  CHECK (array_length(secondary_skills, 1) IS NULL OR array_length(secondary_skills, 1) <= 10);
