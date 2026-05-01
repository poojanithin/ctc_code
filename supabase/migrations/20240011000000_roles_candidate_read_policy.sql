-- Allow candidates to read active roles (for the swipe stack)
-- Candidates can see all active roles — company name is hidden in the UI
CREATE POLICY roles_candidates_read_active
  ON roles
  FOR SELECT
  TO authenticated
  USING (is_active = true);
