-- Drop RLS policies first (use the actual policy names from migration 20240002)
DROP POLICY IF EXISTS voice_questions_select_own ON voice_questions;
DROP POLICY IF EXISTS voice_questions_insert_own ON voice_questions;
DROP POLICY IF EXISTS voice_questions_update_own ON voice_questions;
DROP POLICY IF EXISTS voice_questions_delete_own ON voice_questions;
DROP POLICY IF EXISTS role_voice_questions_select_own ON role_voice_questions;
DROP POLICY IF EXISTS role_voice_questions_insert_own ON role_voice_questions;
DROP POLICY IF EXISTS role_voice_questions_delete_own ON role_voice_questions;

-- Drop join table first (has FK to voice_questions)
DROP TABLE IF EXISTS role_voice_questions;

-- Drop voice questions table
DROP TABLE IF EXISTS voice_questions;

-- Ensure voice_question column exists with constraint
ALTER TABLE roles ADD COLUMN IF NOT EXISTS voice_question TEXT;
ALTER TABLE roles DROP CONSTRAINT IF EXISTS voice_question_max_length;
ALTER TABLE roles ADD CONSTRAINT voice_question_max_length CHECK (char_length(voice_question) <= 150);
