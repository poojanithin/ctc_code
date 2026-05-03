-- =============================================================================
-- CutTheCrap Hiring Platform — Assessment Integrity
-- Requirement 33
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Assessments table — integrity tracking fields
-- ---------------------------------------------------------------------------
ALTER TABLE assessments
  ADD COLUMN IF NOT EXISTS integrity_score TEXT
    CHECK (integrity_score IN ('high_integrity', 'medium_integrity', 'review_recommended')),
  ADD COLUMN IF NOT EXISTS decoy_response TEXT,
  ADD COLUMN IF NOT EXISTS decoy_flag BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gaze_flag_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS audio_flag_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS screenshot_attempts INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN assessments.integrity_score IS
  'Overall assessment integrity: high_integrity / medium_integrity / review_recommended. '
  'Shown to hirers as an indicator alongside MCQ score. Never auto-disqualifies. Requirement 33.';

COMMENT ON COLUMN assessments.decoy_response IS
  'Candidate answer to the decoy question. Used as one signal in integrity scoring. Requirement 33.';

COMMENT ON COLUMN assessments.decoy_flag IS
  'True if decoy response pattern is consistent with AI generation (fast + specific option). Requirement 33.';

COMMENT ON COLUMN assessments.screenshot_attempts IS
  'Number of screenshot attempts detected during assessment. Requirement 33.';

-- ---------------------------------------------------------------------------
-- 2. Question bank — decoy question flag
-- ---------------------------------------------------------------------------
ALTER TABLE question_bank
  ADD COLUMN IF NOT EXISTS is_decoy BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN question_bank.is_decoy IS
  'True for decoy questions — deliberately ambiguous, no clearly correct answer. '
  'Used to detect AI-assisted cheating. Candidates never know which question is a decoy. Requirement 33.';

-- Index for fast decoy question lookup
CREATE INDEX IF NOT EXISTS idx_question_bank_decoy
  ON question_bank (is_decoy)
  WHERE is_decoy = true;
