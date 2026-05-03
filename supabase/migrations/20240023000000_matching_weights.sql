-- Migration 20240023: Hirer-Configurable Matching Weights
-- Requirements: 36.1-36.15
--
-- Adds weight columns to roles table for per-role matching weight configuration.
-- Adds criterion score columns to review_queue for storing raw Claude scores.
-- Existing roles get default weights (25, 20, 25, 20, 10) via column defaults.

-- ---------------------------------------------------------------------------
-- 1. Add weight columns to roles table
-- ---------------------------------------------------------------------------
ALTER TABLE roles
  ADD COLUMN weight_domain_relevance SMALLINT NOT NULL DEFAULT 25,
  ADD COLUMN weight_scale_match SMALLINT NOT NULL DEFAULT 20,
  ADD COLUMN weight_skills_depth SMALLINT NOT NULL DEFAULT 25,
  ADD COLUMN weight_seniority_signals SMALLINT NOT NULL DEFAULT 20,
  ADD COLUMN weight_trajectory SMALLINT NOT NULL DEFAULT 10,
  ADD COLUMN matching_formula_confirmed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN matching_formula_confirmed_at TIMESTAMPTZ;

-- ---------------------------------------------------------------------------
-- 2. Add CHECK constraint ensuring weights sum to 100
-- ---------------------------------------------------------------------------
ALTER TABLE roles
  ADD CONSTRAINT weights_sum_100 CHECK (
    weight_domain_relevance +
    weight_scale_match +
    weight_skills_depth +
    weight_seniority_signals +
    weight_trajectory = 100
  );

-- ---------------------------------------------------------------------------
-- 3. Add criterion score columns to review_queue
-- ---------------------------------------------------------------------------
ALTER TABLE review_queue
  ADD COLUMN score_domain_relevance SMALLINT,
  ADD COLUMN score_scale_match SMALLINT,
  ADD COLUMN score_skills_depth SMALLINT,
  ADD COLUMN score_seniority_signals SMALLINT,
  ADD COLUMN score_trajectory SMALLINT;
