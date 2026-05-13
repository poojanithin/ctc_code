-- Ensure get_candidate_swipe_roles returns exactly the declared table shape.
-- Postgres does not implicitly widen INTEGER role salary columns to NUMERIC
-- inside RETURNS TABLE functions.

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
    r.id::UUID,
    r.title::TEXT,
    r.category::TEXT,
    r.work_preference::TEXT,
    r.city::TEXT,
    r.country::TEXT,
    r.salary_min::NUMERIC,
    r.salary_max::NUMERIC,
    r.currency::TEXT,
    array_cat(COALESCE(r.required_skills, '{}'), COALESCE(r.pending_required_skills, '{}'))::TEXT[] AS required_skills,
    r.week_one::TEXT,
    r.experience_needed::TEXT,
    r.visa_sponsorship_available::BOOLEAN,
    r.relocation_support_available::BOOLEAN,
    r.posted_at::TIMESTAMPTZ,
    r.expires_at::TIMESTAMPTZ,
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
