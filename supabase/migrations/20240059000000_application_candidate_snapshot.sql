-- Freeze candidate scoring inputs at application time so later profile edits do
-- not rewrite already submitted role assessments or hirer review queue scoring.

ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS candidate_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS candidate_snapshot_created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS candidate_snapshot_version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS candidate_embedding_snapshot VECTOR(1536),
  ADD COLUMN IF NOT EXISTS candidate_embedding_source_hash TEXT,
  ADD COLUMN IF NOT EXISTS candidate_embedding_model_version TEXT;

CREATE INDEX IF NOT EXISTS idx_applications_candidate_snapshot_ready
  ON applications (role_id, candidate_id)
  WHERE candidate_snapshot IS NOT NULL;

COMMENT ON COLUMN applications.candidate_snapshot IS
  'Frozen candidate profile/scoring inputs captured when the candidate applies to a role. Used for existing application/review_queue scoring so later profile edits affect future applications only.';

COMMENT ON COLUMN applications.candidate_embedding_snapshot IS
  'Frozen candidate embedding copied at application time. Role edits compare against this vector for existing unreviewed review queue rows.';

UPDATE applications a
SET
  candidate_snapshot = jsonb_build_object(
    'role_category', c.role_category,
    'skills', COALESCE(c.skills, '{}'),
    'pending_skills', COALESCE(c.pending_skills, '{}'),
    'secondary_skills', COALESCE(c.secondary_skills, '{}'),
    'pending_secondary_skills', COALESCE(c.pending_secondary_skills, '{}'),
    'work_preference', c.work_preference,
    'city', c.city,
    'country', c.country,
    'region', c.region,
    'location_flexibility', c.location_flexibility,
    'requires_visa_sponsorship', c.requires_visa_sponsorship,
    'years_experience', c.years_experience,
    'profile_complete', c.profile_complete,
    'last_active_at', c.last_active_at,
    'selectivity_score', c.selectivity_score,
    'extracted_projects', COALESCE(c.extracted_projects, '[]'::jsonb),
    'extracted_scale', c.extracted_scale,
    'extracted_experience_timeline', COALESCE(c.extracted_experience_timeline, '[]'::jsonb),
    'leadership_signals', c.leadership_signals,
    'embedding_status', c.embedding_status,
    'embedding_source_hash', c.embedding_source_hash,
    'embedding_model_version', c.embedding_model_version
  ),
  candidate_snapshot_created_at = COALESCE(a.candidate_snapshot_created_at, a.applied_at),
  candidate_snapshot_version = 1,
  candidate_embedding_snapshot = c.embedding,
  candidate_embedding_source_hash = c.embedding_source_hash,
  candidate_embedding_model_version = c.embedding_model_version
FROM candidates c
WHERE a.candidate_id = c.id
  AND a.candidate_yes = true
  AND a.candidate_snapshot IS NULL;
