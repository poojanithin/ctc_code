-- =============================================================================
-- Fix: Remove fallback from get_candidate_swipe_roles
-- If candidate has no embedding → return empty (they need to complete profile)
-- If role has no jd_embedding → excluded (shouldn't happen, private_job_context is mandatory)
-- =============================================================================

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
  -- Get candidate embedding
  SELECT c.embedding INTO v_candidate_embedding
  FROM candidates c
  WHERE c.id = p_candidate_id;

  -- No embedding = no roles shown. Candidate must complete profile first.
  IF v_candidate_embedding IS NULL THEN
    RETURN;
  END IF;

  -- Return roles ranked by cosine similarity, filtered by threshold.
  -- Only roles WITH jd_embedding are included (private_job_context is mandatory).
  RETURN QUERY
  SELECT
    r.id, r.title, r.category, r.work_preference, r.city, r.country,
    r.salary_min, r.salary_max, r.required_skills, r.week_one,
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
