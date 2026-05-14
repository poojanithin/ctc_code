-- Add hard gates to the candidate role feed before vector similarity scoring.
-- This keeps the public RPC return shape unchanged while filtering obvious
-- mismatches before the expensive embedding threshold check.

CREATE OR REPLACE FUNCTION candidate_feed_experience_band_index(p_band TEXT)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_band
    WHEN '0-2' THEN 0
    WHEN '3-5' THEN 1
    WHEN '6-10' THEN 2
    WHEN '10+' THEN 3
    ELSE NULL
  END;
$$;

CREATE OR REPLACE FUNCTION candidate_feed_normalize_skill(p_skill TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT trim(regexp_replace(
    regexp_replace(lower(coalesce(p_skill, '')), '[._/]+', ' ', 'g'),
    '[^a-z0-9+#-]+',
    ' ',
    'g'
  ));
$$;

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
BEGIN
  RETURN QUERY
  WITH candidate_data AS MATERIALIZED (
    SELECT
      c.id,
      c.role_category,
      c.skills,
      c.secondary_skills,
      c.pending_skills,
      c.pending_secondary_skills,
      c.work_preference,
      c.city,
      c.country,
      c.region,
      c.location_flexibility,
      c.requires_visa_sponsorship,
      c.years_experience,
      c.embedding,
      candidate_feed_normalize_skill(concat_ws(
        ' ',
        c.raw_skills_text,
        c.raw_secondary_skills_text,
        c.what_you_want_next,
        c.extracted_projects::TEXT,
        c.extracted_experience_timeline::TEXT,
        c.category_fields::TEXT
      )) AS candidate_search_text
    FROM candidates c
    WHERE c.id = p_candidate_id
      AND c.is_active = true
      AND c.profile_complete = true
      AND c.embedding_status = 'ready'
      AND c.embedding IS NOT NULL
  ),
  base_roles AS MATERIALIZED (
    SELECT
      r.*,
      c.embedding AS candidate_embedding,
      c.skills AS candidate_primary_skills,
      c.secondary_skills AS candidate_secondary_skills,
      c.pending_skills AS candidate_pending_skills,
      c.pending_secondary_skills AS candidate_pending_secondary_skills,
      c.candidate_search_text
    FROM roles r
    CROSS JOIN candidate_data c
    WHERE r.is_active = true
      AND r.expires_at > now()
      AND r.jd_embedding IS NOT NULL
      AND r.jd_embedding_status = 'ready'
      AND lower(r.category) = lower(c.role_category)
      AND NOT EXISTS (
        SELECT 1
        FROM applications a
        WHERE a.candidate_id = p_candidate_id
          AND a.role_id = r.id
      )
      AND (
        c.work_preference IS NULL
        OR r.work_preference IS NULL
        OR lower(r.work_preference) = 'remote'
        OR (
          lower(r.work_preference) = 'hybrid'
          AND lower(c.work_preference) IN ('hybrid', 'on-site', 'onsite')
        )
        OR (
          lower(r.work_preference) IN ('on-site', 'onsite')
          AND (
            lower(c.work_preference) IN ('on-site', 'onsite')
            OR c.location_flexibility IN ('same_country', 'same_region', 'anywhere')
          )
        )
      )
      AND (
        r.visa_sponsorship_available = true
        OR c.requires_visa_sponsorship IS NULL
        OR c.requires_visa_sponsorship = false
      )
      AND (
        r.who_can_apply IS NULL
        OR r.who_can_apply = 'anyone'
        OR (
          r.who_can_apply = 'same_region'
          AND (
            lower(c.region) = lower(r.region)
            OR c.location_flexibility IN ('same_region', 'anywhere')
          )
        )
        OR (
          r.who_can_apply = 'same_country'
          AND (
            lower(c.country) = lower(r.country)
            OR c.location_flexibility IN ('same_country', 'same_region', 'anywhere')
          )
        )
        OR (
          r.who_can_apply = 'local_only'
          AND lower(c.city) = lower(r.city)
        )
      )
      AND (
        candidate_feed_experience_band_index(c.years_experience) IS NULL
        OR candidate_feed_experience_band_index(r.experience_needed) IS NULL
        OR candidate_feed_experience_band_index(c.years_experience) >= candidate_feed_experience_band_index(r.experience_needed) - 1
      )
  ),
  skill_gated_roles AS MATERIALIZED (
    SELECT br.*
    FROM base_roles br
    CROSS JOIN LATERAL (
      SELECT
        array_cat(COALESCE(br.required_skills, '{}'), COALESCE(br.pending_required_skills, '{}')) AS required_skill_set,
        array_cat(
          array_cat(COALESCE(br.required_skills, '{}'), COALESCE(br.pending_required_skills, '{}')),
          array_cat(COALESCE(br.nice_to_have_skills, '{}'), COALESCE(br.pending_nice_to_have_skills, '{}'))
        ) AS match_skill_set,
        array_cat(
          array_cat(COALESCE(br.candidate_primary_skills, '{}'), COALESCE(br.candidate_secondary_skills, '{}')),
          array_cat(COALESCE(br.candidate_pending_skills, '{}'), COALESCE(br.candidate_pending_secondary_skills, '{}'))
        ) AS candidate_skill_set
    ) skill_sets
    CROSS JOIN LATERAL (
      SELECT COUNT(DISTINCT candidate_feed_normalize_skill(role_skill))::INTEGER AS overlap_count
      FROM unnest(skill_sets.match_skill_set) AS role_skill
      WHERE candidate_feed_normalize_skill(role_skill) <> ''
        AND (
          EXISTS (
            SELECT 1
            FROM unnest(skill_sets.candidate_skill_set) AS candidate_skill
            WHERE candidate_feed_normalize_skill(candidate_skill) = candidate_feed_normalize_skill(role_skill)
          )
          OR (
            br.candidate_search_text <> ''
            AND br.candidate_search_text LIKE '%' || candidate_feed_normalize_skill(role_skill) || '%'
          )
        )
    ) skill_overlap
    WHERE skill_overlap.overlap_count >= LEAST(2, GREATEST(1, cardinality(skill_sets.required_skill_set)))
  )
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
    ROUND((1 - (r.candidate_embedding <=> r.jd_embedding))::NUMERIC, 4) AS match_score
  FROM skill_gated_roles r
  WHERE (1 - (r.candidate_embedding <=> r.jd_embedding)) >= COALESCE(r.similarity_threshold, 0.60)
  ORDER BY match_score DESC, r.posted_at DESC
  LIMIT p_limit;
END;
$$;
