ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS scoring_rubric JSONB DEFAULT '{
    "seniority": "mid",
    "leadership": "individual",
    "trajectory": "ic_lead",
    "scale": "growth"
  }'::jsonb;

COMMENT ON COLUMN roles.scoring_rubric IS
  'Per-role rubric configuration for deterministic dimension scoring. '
  'Each key maps to a tier that defines what "good" looks like for this role.';
