-- =============================================================================
-- CutTheCrapp — Candidate QA history
-- Stores grounded ask-agent conversations for hirers without exposing identity.
-- =============================================================================

CREATE TABLE candidate_qa_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id UUID NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  candidate_id UUID REFERENCES candidates(id) ON DELETE SET NULL,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('candidate_qa', 'pool_search')),
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  matched_candidates UUID[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (mode = 'candidate_qa' AND candidate_id IS NOT NULL)
    OR (mode = 'pool_search')
  )
);

CREATE INDEX idx_candidate_qa_history_hirer_role_created
  ON candidate_qa_history(hirer_id, role_id, created_at DESC);

CREATE INDEX idx_candidate_qa_history_hirer_candidate
  ON candidate_qa_history(hirer_id, candidate_id);

ALTER TABLE candidate_qa_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY hirer_sees_own_qa
  ON candidate_qa_history
  FOR SELECT
  TO authenticated
  USING (hirer_id = get_hirer_id_for_user());

CREATE POLICY hirer_can_insert_qa
  ON candidate_qa_history
  FOR INSERT
  TO authenticated
  WITH CHECK (hirer_id = get_hirer_id_for_user());
