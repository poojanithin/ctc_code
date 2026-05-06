-- Add leadership_signals JSONB column to candidates table
ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS leadership_signals JSONB DEFAULT '{
    "team_size_managed": 0,
    "hired_team": false,
    "cross_functional": false,
    "budget_ownership": false,
    "mentoring": false,
    "stakeholder_management": false
  }'::jsonb;

COMMENT ON COLUMN candidates.leadership_signals IS
  'Structured leadership signals extracted from CV at onboarding. '
  'Used by deterministic rules engine for leadership dimension scoring.';
