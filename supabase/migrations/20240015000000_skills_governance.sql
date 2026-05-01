-- =============================================================================
-- CutTheCrap Hiring Platform — Skills Governance
-- Requirement 25
--
-- 1. Add suggested_skills table for tracking unrecognised skills from CV extraction
-- 2. Add AI/modern skills to the skills_lookup table
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. suggested_skills — tracks raw skills discarded during CV extraction
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS suggested_skills (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  raw_skill    TEXT        NOT NULL,
  suggested_by UUID        REFERENCES candidates(id) ON DELETE SET NULL,
  frequency    INTEGER     NOT NULL DEFAULT 1,
  status       TEXT        NOT NULL DEFAULT 'pending'
                           CHECK (status IN ('pending','approved','rejected')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (raw_skill)
);

-- RLS: no direct access — managed by service role only
ALTER TABLE suggested_skills ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE suggested_skills IS
  'Tracks raw skills extracted from CVs that did not match any canonical skill. '
  'When frequency reaches 5, admin is notified to review and potentially approve. '
  'Requirement 25.8, 25.9, 25.10';

CREATE INDEX IF NOT EXISTS idx_suggested_skills_status
  ON suggested_skills (status, frequency DESC);

-- ---------------------------------------------------------------------------
-- 2. Add AI and modern skills to skills_lookup
-- Requirement 25.12
-- ---------------------------------------------------------------------------
INSERT INTO skills (name, category) VALUES
  ('RAG Systems',              'Engineering'),
  ('LLM Pipelines',            'Engineering'),
  ('Prompt Engineering',       'Engineering'),
  ('Vector Databases',         'Engineering'),
  ('Fine-tuning',              'Engineering'),
  ('LangChain',                'Engineering'),
  ('Claude API',               'Engineering'),
  ('OpenAI API',               'Engineering'),
  ('Multi-Agent Architecture', 'Engineering'),
  ('Hugging Face',             'Engineering')
ON CONFLICT (name) DO NOTHING;
