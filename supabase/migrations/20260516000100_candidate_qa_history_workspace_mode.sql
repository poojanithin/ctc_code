-- =============================================================================
-- CutTheCrapp — Ask Agent workspace mode history support
-- Allows the global assistant to store workspace-level Q&A without a role.
-- =============================================================================

ALTER TABLE candidate_qa_history
  DROP CONSTRAINT candidate_qa_history_mode_check;

ALTER TABLE candidate_qa_history
  DROP CONSTRAINT candidate_qa_history_check;

ALTER TABLE candidate_qa_history
  ALTER COLUMN role_id DROP NOT NULL;

ALTER TABLE candidate_qa_history
  ADD CONSTRAINT candidate_qa_history_mode_check
  CHECK (mode IN ('candidate_qa', 'pool_search', 'workspace_qa'));

ALTER TABLE candidate_qa_history
  ADD CONSTRAINT candidate_qa_history_context_check
  CHECK (
    (mode = 'candidate_qa' AND candidate_id IS NOT NULL AND role_id IS NOT NULL)
    OR (mode = 'pool_search' AND role_id IS NOT NULL)
    OR (mode = 'workspace_qa')
  );
