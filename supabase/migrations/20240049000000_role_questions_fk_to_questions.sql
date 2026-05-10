-- Migration: Change role_questions FK from question_bank to questions table
-- The questions table is the canonical source for all MCQ questions (platform + hirer custom).
-- The question_bank table is deprecated/redundant.

-- Drop the old FK constraint
ALTER TABLE role_questions
  DROP CONSTRAINT IF EXISTS role_questions_question_id_fkey;

-- Add new FK pointing to questions table
ALTER TABLE role_questions
  ADD CONSTRAINT role_questions_question_id_fkey
  FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE;
