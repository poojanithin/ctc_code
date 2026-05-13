-- Scalable platform assessment engine.
-- Packs are import/source groupings. Candidate-specific attempts are the
-- delivery unit. Existing role_questions remains for compatibility.

CREATE TABLE IF NOT EXISTS role_families (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  aliases TEXT[] NOT NULL DEFAULT '{}',
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS role_family_skills (
  role_family_id UUID NOT NULL REFERENCES role_families(id) ON DELETE CASCADE,
  skill_id UUID NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  weight NUMERIC(5,2) NOT NULL DEFAULT 1,
  is_core BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role_family_id, skill_id)
);

CREATE TABLE IF NOT EXISTS role_adjacency (
  role_family_id UUID NOT NULL REFERENCES role_families(id) ON DELETE CASCADE,
  adjacent_role_family_id UUID NOT NULL REFERENCES role_families(id) ON DELETE CASCADE,
  weight NUMERIC(5,2) NOT NULL DEFAULT 0.25,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role_family_id, adjacent_role_family_id),
  CHECK (role_family_id <> adjacent_role_family_id)
);

CREATE TABLE IF NOT EXISTS assessment_import_sources (
  id TEXT PRIMARY KEY,
  role_family_id UUID REFERENCES role_families(id) ON DELETE SET NULL,
  role_name TEXT NOT NULL,
  level TEXT NOT NULL,
  theme TEXT,
  source_file TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','review')),
  metadata JSONB NOT NULL DEFAULT '{}',
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS assessment_scenarios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_pack_id TEXT REFERENCES assessment_import_sources(id) ON DELETE CASCADE,
  source_scenario_id TEXT NOT NULL,
  role_family_id UUID REFERENCES role_families(id) ON DELETE SET NULL,
  level TEXT NOT NULL,
  title TEXT NOT NULL,
  context TEXT NOT NULL,
  scenario_order INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','review')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_pack_id, source_scenario_id)
);

ALTER TABLE questions
  ADD COLUMN IF NOT EXISTS role_family_id UUID REFERENCES role_families(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assessment_scenario_id UUID REFERENCES assessment_scenarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_pack_id TEXT REFERENCES assessment_import_sources(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_question_id TEXT,
  ADD COLUMN IF NOT EXISTS level TEXT,
  ADD COLUMN IF NOT EXISTS difficulty TEXT CHECK (difficulty IS NULL OR difficulty IN ('easy','medium','hard')),
  ADD COLUMN IF NOT EXISTS question_order INTEGER,
  ADD COLUMN IF NOT EXISTS transition_text TEXT,
  ADD COLUMN IF NOT EXISTS explanation TEXT,
  ADD COLUMN IF NOT EXISTS scoring_dimensions TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS risk_areas TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS depends_on_previous BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS weight NUMERIC(5,2) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_platform BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_questions_role_family_level
  ON questions (role_family_id, level, status)
  WHERE source = 'platform';

CREATE INDEX IF NOT EXISTS idx_questions_assessment_scenario
  ON questions (assessment_scenario_id, question_order);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'questions_source_pack_question_unique'
  ) THEN
    ALTER TABLE questions
      ADD CONSTRAINT questions_source_pack_question_unique
      UNIQUE (source_pack_id, source_question_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS question_skills (
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  skill_id UUID NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  weight NUMERIC(5,2) NOT NULL DEFAULT 1,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (question_id, skill_id)
);

CREATE INDEX IF NOT EXISTS idx_question_skills_skill_id ON question_skills (skill_id);

CREATE TABLE IF NOT EXISTS assessment_blueprints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_family_id UUID NOT NULL REFERENCES role_families(id) ON DELETE CASCADE,
  level TEXT NOT NULL,
  question_count INTEGER NOT NULL DEFAULT 9 CHECK (question_count > 0),
  scenario_count_min INTEGER NOT NULL DEFAULT 2 CHECK (scenario_count_min > 0),
  scenario_count_max INTEGER NOT NULL DEFAULT 3 CHECK (scenario_count_max >= scenario_count_min),
  difficulty_mix JSONB NOT NULL DEFAULT '{}',
  skill_distribution JSONB NOT NULL DEFAULT '{}',
  scoring_dimensions TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (role_family_id, level)
);

CREATE TABLE IF NOT EXISTS candidate_assessment_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  role_family_id UUID REFERENCES role_families(id) ON DELETE SET NULL,
  blueprint_id UUID REFERENCES assessment_blueprints(id) ON DELETE SET NULL,
  attempt_number INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','submitted','invalidated')),
  selection_reasoning JSONB NOT NULL DEFAULT '{}',
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (assessment_id, attempt_number)
);

CREATE INDEX IF NOT EXISTS idx_candidate_assessment_attempts_candidate_role
  ON candidate_assessment_attempts (candidate_id, role_id, status);

CREATE TABLE IF NOT EXISTS attempt_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL REFERENCES candidate_assessment_attempts(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
  display_order INTEGER NOT NULL,
  scenario_order INTEGER,
  source_pack_id TEXT,
  selection_reasoning JSONB NOT NULL DEFAULT '{}',
  scenario_title TEXT,
  scenario_context TEXT,
  transition_text TEXT,
  question_text TEXT NOT NULL,
  option_a TEXT NOT NULL,
  option_b TEXT NOT NULL,
  option_c TEXT NOT NULL,
  option_d TEXT NOT NULL,
  correct_answer TEXT NOT NULL CHECK (correct_answer IN ('A','B','C','D')),
  explanation TEXT,
  difficulty TEXT,
  scoring_dimensions TEXT[] NOT NULL DEFAULT '{}',
  risk_areas TEXT[] NOT NULL DEFAULT '{}',
  skill_ids UUID[] NOT NULL DEFAULT '{}',
  weight NUMERIC(5,2) NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, display_order),
  UNIQUE (attempt_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_attempt_questions_attempt_order
  ON attempt_questions (attempt_id, display_order);

CREATE TABLE IF NOT EXISTS candidate_assessment_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL REFERENCES candidate_assessment_attempts(id) ON DELETE CASCADE,
  attempt_question_id UUID NOT NULL REFERENCES attempt_questions(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
  selected_answer TEXT CHECK (selected_answer IS NULL OR selected_answer IN ('A','B','C','D')),
  correct_answer TEXT NOT NULL CHECK (correct_answer IN ('A','B','C','D')),
  is_correct BOOLEAN NOT NULL DEFAULT false,
  time_seconds NUMERIC,
  answered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (attempt_question_id)
);

CREATE TABLE IF NOT EXISTS question_usage_stats (
  question_id UUID PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  total_shown INTEGER NOT NULL DEFAULT 0,
  total_correct INTEGER NOT NULL DEFAULT 0,
  total_incorrect INTEGER NOT NULL DEFAULT 0,
  last_shown_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE role_questions
  ADD COLUMN IF NOT EXISTS legacy_attachment BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE role_questions
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE role_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_family_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_adjacency ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessment_import_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessment_scenarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessment_blueprints ENABLE ROW LEVEL SECURITY;
ALTER TABLE candidate_assessment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE attempt_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE candidate_assessment_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_usage_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_questions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS candidate_attempts_select_own ON candidate_assessment_attempts;
CREATE POLICY candidate_attempts_select_own
  ON candidate_assessment_attempts
  FOR SELECT
  USING (candidate_id IN (SELECT id FROM candidates WHERE auth_user_id = auth.uid()));

DROP POLICY IF EXISTS attempt_questions_select_own_candidate ON attempt_questions;
DROP POLICY IF EXISTS candidate_answers_select_own ON candidate_assessment_answers;
