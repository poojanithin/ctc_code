-- =============================================================================
-- CutTheCrap Hiring Platform — RLS Policies Migration
-- Requirements: 17.1, 17.2, 17.3, 17.4
-- =============================================================================

-- =============================================================================
-- HELPER FUNCTIONS (SECURITY DEFINER)
-- These run with the privileges of the function owner (postgres/service role),
-- not the calling user. They are the safe way to look up the caller's own IDs
-- without exposing the underlying tables to direct cross-user queries.
-- =============================================================================

-- Returns the candidates.id for the currently authenticated user.
-- Used in policies to avoid repeated correlated subqueries.
CREATE OR REPLACE FUNCTION get_candidate_id_for_user()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id
  FROM   candidates
  WHERE  auth_user_id = auth.uid()
  LIMIT  1;
$$;

-- Returns the hirers.id for the currently authenticated user.
CREATE OR REPLACE FUNCTION get_hirer_id_for_user()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id
  FROM   hirers
  WHERE  auth_user_id = auth.uid()
  LIMIT  1;
$$;

-- =============================================================================
-- CANDIDATE IDENTITY JOIN GUARD
-- The ONLY way a hirer can access candidate_identity data.
-- Returns (last_name, contact_email) only when:
--   1. The calling hirer owns the role (hirer_id on roles matches their hirers.id)
--   2. There is an application for that candidate+role with matched = true
-- Returns NULL in all other cases.
-- =============================================================================

CREATE TYPE candidate_identity_reveal AS (
  last_name     TEXT,
  contact_email TEXT
);

CREATE OR REPLACE FUNCTION get_candidate_identity_for_hirer(
  p_candidate_id UUID,
  p_role_id      UUID
)
RETURNS candidate_identity_reveal
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hirer_id UUID;
  v_role_hirer_id UUID;
  v_matched BOOLEAN;
  v_result candidate_identity_reveal;
BEGIN
  -- Resolve the calling user's hirer id
  SELECT id INTO v_hirer_id
  FROM   hirers
  WHERE  auth_user_id = auth.uid()
  LIMIT  1;

  IF v_hirer_id IS NULL THEN
    RETURN NULL;
  END IF;

  -- Verify the calling hirer owns the role
  SELECT hirer_id INTO v_role_hirer_id
  FROM   roles
  WHERE  id = p_role_id
  LIMIT  1;

  IF v_role_hirer_id IS DISTINCT FROM v_hirer_id THEN
    RETURN NULL;
  END IF;

  -- Check that a matched application exists for this candidate+role
  SELECT matched INTO v_matched
  FROM   applications
  WHERE  candidate_id = p_candidate_id
    AND  role_id      = p_role_id
  LIMIT  1;

  IF v_matched IS NOT TRUE THEN
    RETURN NULL;
  END IF;

  -- All checks passed — return identity data
  SELECT last_name, contact_email
  INTO   v_result.last_name, v_result.contact_email
  FROM   candidate_identity
  WHERE  candidate_id = p_candidate_id
  LIMIT  1;

  RETURN v_result;
END;
$$;

-- =============================================================================
-- ENABLE ROW LEVEL SECURITY ON ALL TABLES
-- =============================================================================

ALTER TABLE candidates            ENABLE ROW LEVEL SECURITY;
ALTER TABLE candidate_identity    ENABLE ROW LEVEL SECURITY;
ALTER TABLE hirers                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_bank          ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_questions         ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_questions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_voice_questions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_score_jobs       ENABLE ROW LEVEL SECURITY;
ALTER TABLE applications           ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessments            ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches                ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_queue           ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs             ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_tokens            ENABLE ROW LEVEL SECURITY;

-- =============================================================================
-- candidates
-- Candidates: read and update own row only.
-- Hirers: no direct access.
-- =============================================================================

CREATE POLICY candidates_select_own
  ON candidates
  FOR SELECT
  TO authenticated
  USING (auth_user_id = auth.uid());

CREATE POLICY candidates_update_own
  ON candidates
  FOR UPDATE
  TO authenticated
  USING  (auth_user_id = auth.uid())
  WITH CHECK (auth_user_id = auth.uid());

-- =============================================================================
-- candidate_identity
-- Candidates: read and update own row only (via candidate_id → candidates).
-- Hirers: NO direct access — must use get_candidate_identity_for_hirer().
-- =============================================================================

CREATE POLICY candidate_identity_select_own
  ON candidate_identity
  FOR SELECT
  TO authenticated
  USING (candidate_id = get_candidate_id_for_user());

CREATE POLICY candidate_identity_update_own
  ON candidate_identity
  FOR UPDATE
  TO authenticated
  USING  (candidate_id = get_candidate_id_for_user())
  WITH CHECK (candidate_id = get_candidate_id_for_user());

-- =============================================================================
-- hirers
-- Hirers: read and update own row only.
-- Candidates: no access.
-- =============================================================================

CREATE POLICY hirers_select_own
  ON hirers
  FOR SELECT
  TO authenticated
  USING (auth_user_id = auth.uid());

CREATE POLICY hirers_update_own
  ON hirers
  FOR UPDATE
  TO authenticated
  USING  (auth_user_id = auth.uid())
  WITH CHECK (auth_user_id = auth.uid());

-- =============================================================================
-- roles
-- Candidates: SELECT active roles (for swipe stack).
-- Hirers: SELECT/INSERT/UPDATE own roles.
-- =============================================================================

-- Candidates can see all active, non-expired roles
CREATE POLICY roles_select_active_for_candidates
  ON roles
  FOR SELECT
  TO authenticated
  USING (
    is_active = true
    AND expires_at > now()
    -- Only candidates (users who have a candidates row) can use this policy
    AND get_candidate_id_for_user() IS NOT NULL
  );

-- Hirers can see all their own roles (active or not)
CREATE POLICY roles_select_own_for_hirers
  ON roles
  FOR SELECT
  TO authenticated
  USING (hirer_id = get_hirer_id_for_user());

CREATE POLICY roles_insert_own
  ON roles
  FOR INSERT
  TO authenticated
  WITH CHECK (hirer_id = get_hirer_id_for_user());

CREATE POLICY roles_update_own
  ON roles
  FOR UPDATE
  TO authenticated
  USING  (hirer_id = get_hirer_id_for_user())
  WITH CHECK (hirer_id = get_hirer_id_for_user());

-- =============================================================================
-- question_bank
-- Hirers: full CRUD on own questions.
-- Candidates: no access.
-- =============================================================================

CREATE POLICY question_bank_select_own
  ON question_bank
  FOR SELECT
  TO authenticated
  USING (hirer_id = get_hirer_id_for_user());

CREATE POLICY question_bank_insert_own
  ON question_bank
  FOR INSERT
  TO authenticated
  WITH CHECK (hirer_id = get_hirer_id_for_user());

CREATE POLICY question_bank_update_own
  ON question_bank
  FOR UPDATE
  TO authenticated
  USING  (hirer_id = get_hirer_id_for_user())
  WITH CHECK (hirer_id = get_hirer_id_for_user());

CREATE POLICY question_bank_delete_own
  ON question_bank
  FOR DELETE
  TO authenticated
  USING (hirer_id = get_hirer_id_for_user());

-- =============================================================================
-- voice_questions
-- Hirers: full CRUD on own voice questions.
-- Candidates: no access.
-- =============================================================================

CREATE POLICY voice_questions_select_own
  ON voice_questions
  FOR SELECT
  TO authenticated
  USING (hirer_id = get_hirer_id_for_user());

CREATE POLICY voice_questions_insert_own
  ON voice_questions
  FOR INSERT
  TO authenticated
  WITH CHECK (hirer_id = get_hirer_id_for_user());

CREATE POLICY voice_questions_update_own
  ON voice_questions
  FOR UPDATE
  TO authenticated
  USING  (hirer_id = get_hirer_id_for_user())
  WITH CHECK (hirer_id = get_hirer_id_for_user());

CREATE POLICY voice_questions_delete_own
  ON voice_questions
  FOR DELETE
  TO authenticated
  USING (hirer_id = get_hirer_id_for_user());

-- =============================================================================
-- role_questions
-- Hirers: SELECT/INSERT/DELETE for own roles.
-- Candidates: no access.
-- =============================================================================

CREATE POLICY role_questions_select_own
  ON role_questions
  FOR SELECT
  TO authenticated
  USING (
    role_id IN (
      SELECT id FROM roles WHERE hirer_id = get_hirer_id_for_user()
    )
  );

CREATE POLICY role_questions_insert_own
  ON role_questions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    role_id IN (
      SELECT id FROM roles WHERE hirer_id = get_hirer_id_for_user()
    )
  );

CREATE POLICY role_questions_delete_own
  ON role_questions
  FOR DELETE
  TO authenticated
  USING (
    role_id IN (
      SELECT id FROM roles WHERE hirer_id = get_hirer_id_for_user()
    )
  );

-- =============================================================================
-- role_voice_questions
-- Hirers: SELECT/INSERT/DELETE for own roles.
-- Candidates: no access.
-- =============================================================================

CREATE POLICY role_voice_questions_select_own
  ON role_voice_questions
  FOR SELECT
  TO authenticated
  USING (
    role_id IN (
      SELECT id FROM roles WHERE hirer_id = get_hirer_id_for_user()
    )
  );

CREATE POLICY role_voice_questions_insert_own
  ON role_voice_questions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    role_id IN (
      SELECT id FROM roles WHERE hirer_id = get_hirer_id_for_user()
    )
  );

CREATE POLICY role_voice_questions_delete_own
  ON role_voice_questions
  FOR DELETE
  TO authenticated
  USING (
    role_id IN (
      SELECT id FROM roles WHERE hirer_id = get_hirer_id_for_user()
    )
  );

-- =============================================================================
-- applications
-- Candidates: SELECT own rows; INSERT own rows.
-- Hirers: SELECT rows for own roles.
-- No UPDATE/DELETE for either — mutations go through edge functions (service role).
-- =============================================================================

-- Candidates see their own applications
CREATE POLICY applications_select_own_candidate
  ON applications
  FOR SELECT
  TO authenticated
  USING (candidate_id = get_candidate_id_for_user());

-- Candidates can insert their own applications
CREATE POLICY applications_insert_own_candidate
  ON applications
  FOR INSERT
  TO authenticated
  WITH CHECK (candidate_id = get_candidate_id_for_user());

-- Hirers see applications for their own roles
CREATE POLICY applications_select_own_hirer
  ON applications
  FOR SELECT
  TO authenticated
  USING (
    role_id IN (
      SELECT id FROM roles WHERE hirer_id = get_hirer_id_for_user()
    )
  );

-- =============================================================================
-- assessments
-- Candidates: SELECT own rows — score fields (mcq_score, voice_score,
--   voice_summary, voice_red_flags) are hidden via a security-definer view
--   (see below). The RLS policy grants row-level access; column exclusion is
--   enforced by directing candidates to the view rather than the base table.
-- Hirers: SELECT rows for own roles (full columns including scores).
-- No INSERT/UPDATE/DELETE for either — mutations go through edge functions.
-- =============================================================================

-- Candidates can see their own assessment rows (column restriction via view)
CREATE POLICY assessments_select_own_candidate
  ON assessments
  FOR SELECT
  TO authenticated
  USING (candidate_id = get_candidate_id_for_user());

-- Hirers can see assessments for their own roles (full columns)
CREATE POLICY assessments_select_own_hirer
  ON assessments
  FOR SELECT
  TO authenticated
  USING (
    role_id IN (
      SELECT id FROM roles WHERE hirer_id = get_hirer_id_for_user()
    )
  );

-- ---------------------------------------------------------------------------
-- Candidate-safe assessment view (hides score fields from candidates)
-- Candidates MUST query this view; the base table is accessible via RLS but
-- the application layer (edge functions) should direct candidates here.
-- The view is SECURITY DEFINER so it bypasses RLS on the base table and
-- returns only the safe columns.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW candidate_assessments_view
WITH (security_invoker = false)
AS
SELECT
  id,
  candidate_id,
  role_id,
  -- mcq_score          intentionally excluded
  mcq_completed_at,
  mcq_invalidated,
  tab_flag_count,
  -- voice_score        intentionally excluded
  -- voice_summary      intentionally excluded
  -- voice_red_flags    intentionally excluded
  voice_completed_at,
  voice_job_id,
  voice_failed,
  is_complete,
  is_valid,
  speed_flagged,
  created_at,
  updated_at
FROM assessments
WHERE candidate_id = get_candidate_id_for_user();

-- =============================================================================
-- matches
-- Candidates: SELECT own matches (candidate_id matches own candidates.id).
-- Hirers: SELECT own matches (hirer_id matches own hirers.id).
-- =============================================================================

CREATE POLICY matches_select_own_candidate
  ON matches
  FOR SELECT
  TO authenticated
  USING (candidate_id = get_candidate_id_for_user());

CREATE POLICY matches_select_own_hirer
  ON matches
  FOR SELECT
  TO authenticated
  USING (hirer_id = get_hirer_id_for_user());

-- =============================================================================
-- review_queue
-- Hirers: SELECT rows for own roles only.
-- Candidates: no access.
-- =============================================================================

CREATE POLICY review_queue_select_own_hirer
  ON review_queue
  FOR SELECT
  TO authenticated
  USING (
    role_id IN (
      SELECT id FROM roles WHERE hirer_id = get_hirer_id_for_user()
    )
  );

-- =============================================================================
-- push_tokens
-- Candidates: SELECT, INSERT, DELETE own tokens.
-- Hirers: no access.
-- =============================================================================

CREATE POLICY push_tokens_select_own
  ON push_tokens
  FOR SELECT
  TO authenticated
  USING (candidate_id = get_candidate_id_for_user());

CREATE POLICY push_tokens_insert_own
  ON push_tokens
  FOR INSERT
  TO authenticated
  WITH CHECK (candidate_id = get_candidate_id_for_user());

CREATE POLICY push_tokens_delete_own
  ON push_tokens
  FOR DELETE
  TO authenticated
  USING (candidate_id = get_candidate_id_for_user());

-- =============================================================================
-- BLOCKED TABLES — service role only
-- voice_score_jobs and audit_logs have RLS enabled (above) with NO policies
-- for the 'authenticated' role. This means all authenticated user access is
-- denied by default. Only the service role (which bypasses RLS) can read or
-- write these tables.
-- No policies are created here intentionally — absence of policy = deny.
-- =============================================================================

-- voice_score_jobs: no policies → authenticated users get no access
-- audit_logs:       no policies → authenticated users get no access

-- =============================================================================
-- GRANT EXECUTE on helper functions to authenticated role
-- =============================================================================

GRANT EXECUTE ON FUNCTION get_candidate_id_for_user()   TO authenticated;
GRANT EXECUTE ON FUNCTION get_hirer_id_for_user()        TO authenticated;
GRANT EXECUTE ON FUNCTION get_candidate_identity_for_hirer(UUID, UUID) TO authenticated;
