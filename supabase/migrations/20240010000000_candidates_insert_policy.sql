-- Allow candidates to insert their own row (first-time profile creation)
-- The auth_user_id must match the authenticated user's ID.
CREATE POLICY candidates_insert_own
  ON candidates
  FOR INSERT
  TO authenticated
  WITH CHECK (auth_user_id = auth.uid());
