-- Enforce voice questions at the database layer for all roles.
-- The role-post edge function and hirer UI already require this; this prevents bypasses.

ALTER TABLE roles
  DROP CONSTRAINT IF EXISTS voice_question_max_length;

ALTER TABLE roles
  DROP CONSTRAINT IF EXISTS voice_question_required;

ALTER TABLE roles
  ADD CONSTRAINT voice_question_required
  CHECK (
    voice_question IS NOT NULL
    AND btrim(voice_question) <> ''
    AND char_length(voice_question) <= 150
  );
