-- Questions table for MCQ question bank
CREATE TABLE IF NOT EXISTS questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  text TEXT NOT NULL,
  option_a TEXT NOT NULL,
  option_b TEXT NOT NULL,
  option_c TEXT NOT NULL,
  option_d TEXT NOT NULL,
  correct_answer TEXT NOT NULL CHECK (correct_answer IN ('A','B','C','D')),
  tags TEXT[] NOT NULL DEFAULT '{}',
  source TEXT NOT NULL CHECK (source IN ('platform', 'hirer_custom')),
  hirer_id UUID REFERENCES hirers(id) NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'pending_review', 'approved', 'rejected')) DEFAULT 'active',
  rejection_reason TEXT,
  usage_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_questions_source ON questions (source);
CREATE INDEX IF NOT EXISTS idx_questions_tags ON questions USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_questions_hirer_id ON questions (hirer_id) WHERE hirer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_questions_status ON questions (status);
