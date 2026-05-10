-- =============================================================================
-- Swipe Stack Vector Filter
-- Returns roles ranked by cosine similarity to the candidate's embedding.
-- Only returns roles above the role's similarity_threshold.
-- Excludes roles already applied to, expired, or inactive.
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

  -- If candidate has no embedding, fall back to returning all active roles
  -- (sorted by posted_at desc) so they still see something
  IF v_candidate_embedding IS NULL THEN
    RETURN QUERY
    SELECT
      r.id, r.title, r.category, r.work_preference, r.city, r.country,
      r.salary_min, r.salary_max, r.required_skills, r.week_one,
      r.experience_needed, r.visa_sponsorship_available,
      r.relocation_support_available, r.posted_at, r.expires_at,
      0.0::NUMERIC AS match_score
    FROM roles r
    WHERE r.is_active = true
      AND r.expires_at > now()
      AND r.id NOT IN (
        SELECT a.role_id FROM applications a WHERE a.candidate_id = p_candidate_id
      )
    ORDER BY r.posted_at DESC
    LIMIT p_limit;
    RETURN;
  END IF;

  -- Return roles ranked by cosine similarity, filtered by threshold
  RETURN QUERY
  SELECT
    r.id, r.title, r.category, r.work_preference, r.city, r.country,
    r.salary_min, r.salary_max, r.required_skills, r.week_one,
    r.experience_needed, r.visa_sponsorship_available,
    r.relocation_support_available, r.posted_at, r.expires_at,
    CASE
      WHEN r.jd_embedding IS NOT NULL THEN
        ROUND((1 - (v_candidate_embedding <=> r.jd_embedding))::NUMERIC, 4)
      ELSE 0.0
    END AS match_score
  FROM roles r
  WHERE r.is_active = true
    AND r.expires_at > now()
    AND r.id NOT IN (
      SELECT a.role_id FROM applications a WHERE a.candidate_id = p_candidate_id
    )
    AND (
      -- If role has embedding, filter by similarity threshold
      (r.jd_embedding IS NOT NULL AND (1 - (v_candidate_embedding <=> r.jd_embedding)) >= r.similarity_threshold)
      -- If role has no embedding (shouldn't happen if private_job_context is mandatory),
      -- still show it as fallback
      OR r.jd_embedding IS NULL
    )
  ORDER BY match_score DESC, r.posted_at DESC
  LIMIT p_limit;
END;
$$;

COMMENT ON FUNCTION get_candidate_swipe_roles IS
  'Returns roles for a candidate swipe stack, ranked by vector cosine similarity. '
  'Only includes roles where similarity >= role.similarity_threshold. '
  'Falls back to all active roles if candidate has no embedding.';
