-- Voice question mandatory for new roles
-- Adds voice_question TEXT column directly on roles table
-- Existing roles with NULL are not retroactively invalidated
-- New roles must have a voice question set before posting

ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS voice_question TEXT;

-- Enforce max length at DB level for new entries
ALTER TABLE roles
  ADD CONSTRAINT voice_question_max_length
  CHECK (voice_question IS NULL OR char_length(voice_question) <= 150);

-- Note: NOT NULL constraint is NOT added retroactively.
-- Existing roles keep their current state.
-- The application layer enforces voice_question presence for new posts.
