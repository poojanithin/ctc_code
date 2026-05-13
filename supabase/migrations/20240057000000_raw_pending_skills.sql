-- Preserve free-text skills without polluting canonical matching fields.
-- Canonical arrays remain the primary exact-match fields.

ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS pending_skills TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS pending_secondary_skills TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS raw_skills_text TEXT,
  ADD COLUMN IF NOT EXISTS raw_secondary_skills_text TEXT;

ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS pending_required_skills TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS pending_nice_to_have_skills TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS raw_required_skills_text TEXT,
  ADD COLUMN IF NOT EXISTS raw_nice_to_have_skills_text TEXT;

ALTER TABLE suggested_skills
  ADD COLUMN IF NOT EXISTS suggested_by_role UUID REFERENCES roles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'unknown';

CREATE INDEX IF NOT EXISTS idx_suggested_skills_source
  ON suggested_skills (source, status, frequency DESC);

COMMENT ON COLUMN candidates.pending_skills IS
  'Free-text primary skills that did not map to canonical skills yet.';
COMMENT ON COLUMN candidates.pending_secondary_skills IS
  'Free-text secondary skills that did not map to canonical skills yet.';
COMMENT ON COLUMN roles.pending_required_skills IS
  'Free-text required role skills that did not map to canonical skills yet.';
COMMENT ON COLUMN roles.pending_nice_to_have_skills IS
  'Free-text nice-to-have role skills that did not map to canonical skills yet.';

CREATE OR REPLACE FUNCTION get_candidate_swipe_roles(
  p_candidate_id UUID,
  p_limit INT DEFAULT 30
)
RETURNS TABLE (
  id UUID,
  title TEXT,
  category TEXT,
  work_preference TEXT,
  city TEXT,
  country TEXT,
  salary_min NUMERIC,
  salary_max NUMERIC,
  currency TEXT,
  required_skills TEXT[],
  week_one TEXT,
  experience_needed TEXT,
  visa_sponsorship_available BOOLEAN,
  relocation_support_available BOOLEAN,
  posted_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  match_score NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
AS $$
DECLARE
  v_candidate_embedding VECTOR(1536);
BEGIN
  SELECT c.embedding INTO v_candidate_embedding
  FROM candidates c
  WHERE c.id = p_candidate_id;

  IF v_candidate_embedding IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    r.id, r.title, r.category, r.work_preference, r.city, r.country,
    r.salary_min, r.salary_max, r.currency,
    array_cat(COALESCE(r.required_skills, '{}'), COALESCE(r.pending_required_skills, '{}')) AS required_skills,
    r.week_one,
    r.experience_needed, r.visa_sponsorship_available,
    r.relocation_support_available, r.posted_at, r.expires_at,
    ROUND((1 - (v_candidate_embedding <=> r.jd_embedding))::NUMERIC, 4) AS match_score
  FROM roles r
  WHERE r.is_active = true
    AND r.expires_at > now()
    AND r.jd_embedding IS NOT NULL
    AND r.id NOT IN (
      SELECT a.role_id FROM applications a WHERE a.candidate_id = p_candidate_id
    )
    AND (1 - (v_candidate_embedding <=> r.jd_embedding)) >= r.similarity_threshold
  ORDER BY match_score DESC, r.posted_at DESC
  LIMIT p_limit;
END;
$$;
