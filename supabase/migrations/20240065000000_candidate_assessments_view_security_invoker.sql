-- Make the candidate-safe assessment view run with the querying user's
-- privileges instead of the view owner's privileges.
--
-- This resolves Supabase's "Security Definer View" lint finding while keeping
-- the same safe column list and candidate ownership filter.

CREATE OR REPLACE VIEW public.candidate_assessments_view
WITH (security_invoker = true)
AS
SELECT
  id,
  candidate_id,
  role_id,
  -- mcq_score intentionally excluded
  mcq_completed_at,
  mcq_invalidated,
  tab_flag_count,
  -- voice_score intentionally excluded
  -- voice_summary intentionally excluded
  -- voice_red_flags intentionally excluded
  voice_completed_at,
  voice_job_id,
  voice_failed,
  is_complete,
  is_valid,
  speed_flagged,
  created_at,
  updated_at
FROM public.assessments
WHERE candidate_id = public.get_candidate_id_for_user();

COMMENT ON VIEW public.candidate_assessments_view IS
  'Candidate-safe assessment view. Runs as security_invoker so base-table RLS is evaluated for the querying user while score and voice-analysis fields stay hidden.';
