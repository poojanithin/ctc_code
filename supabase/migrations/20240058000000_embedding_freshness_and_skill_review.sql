-- Track embedding freshness explicitly so matching never uses stale vectors silently.

ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS embedding_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (embedding_status IN ('pending', 'ready', 'failed')),
  ADD COLUMN IF NOT EXISTS embedding_source_hash TEXT,
  ADD COLUMN IF NOT EXISTS embedding_generated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS embedding_error TEXT,
  ADD COLUMN IF NOT EXISTS embedding_document_version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS jd_embedding_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (jd_embedding_status IN ('pending', 'ready', 'failed')),
  ADD COLUMN IF NOT EXISTS jd_embedding_source_hash TEXT,
  ADD COLUMN IF NOT EXISTS jd_embedding_generated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS jd_embedding_error TEXT,
  ADD COLUMN IF NOT EXISTS jd_embedding_document_version INTEGER NOT NULL DEFAULT 1;

UPDATE candidates
SET embedding_status = CASE WHEN embedding IS NOT NULL THEN 'ready' ELSE 'pending' END
WHERE embedding_status IS NULL OR embedding_status = 'pending';

UPDATE roles
SET jd_embedding_status = CASE WHEN jd_embedding IS NOT NULL THEN 'ready' ELSE 'pending' END
WHERE jd_embedding_status IS NULL OR jd_embedding_status = 'pending';

ALTER TABLE suggested_skills
  ADD COLUMN IF NOT EXISTS canonical_skill TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_candidates_embedding_status
  ON candidates (embedding_status);

CREATE INDEX IF NOT EXISTS idx_roles_jd_embedding_status
  ON roles (jd_embedding_status);

CREATE INDEX IF NOT EXISTS idx_suggested_skills_review
  ON suggested_skills (status, frequency DESC, created_at DESC);

-- The candidate role feed must only use fresh embeddings.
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
  WHERE c.id = p_candidate_id
    AND c.embedding_status = 'ready';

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
    AND r.jd_embedding_status = 'ready'
    AND r.id NOT IN (
      SELECT a.role_id FROM applications a WHERE a.candidate_id = p_candidate_id
    )
    AND (1 - (v_candidate_embedding <=> r.jd_embedding)) >= r.similarity_threshold
  ORDER BY match_score DESC, r.posted_at DESC
  LIMIT p_limit;
END;
$$;
