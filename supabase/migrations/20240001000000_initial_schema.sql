-- =============================================================================
-- CutTheCrap Hiring Platform — Initial Schema Migration
-- Requirements: 2.7, 10.1, 13.1, 16.1, 17.1, 21.3
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. candidates — no demographic fields
-- ---------------------------------------------------------------------------
CREATE TABLE candidates (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id      UUID        UNIQUE NOT NULL REFERENCES auth.users(id),
  first_name        TEXT        NOT NULL,
  role_category     TEXT        NOT NULL CHECK (role_category IN (
                                  'Engineering','Design','Product',
                                  'Marketing','Operations','Finance','Other'
                                )),
  years_experience  TEXT        NOT NULL CHECK (years_experience IN ('0-2','3-5','6-10','10+')),
  skills            TEXT[]      NOT NULL CHECK (array_length(skills, 1) BETWEEN 1 AND 5),
  what_you_want_next TEXT       NOT NULL,
  work_preference   TEXT        NOT NULL CHECK (work_preference IN ('Remote','Hybrid','On-site')),
  city              TEXT        NOT NULL,
  category_fields   JSONB       NOT NULL DEFAULT '{}',
  portfolio_url     TEXT,
  github_url        TEXT,
  linkedin_url      TEXT,
  profile_complete  BOOLEAN     NOT NULL DEFAULT false,
  is_active         BOOLEAN     NOT NULL DEFAULT true,
  last_active_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 2. candidate_identity — separate table, never joined unless matched=true
-- ---------------------------------------------------------------------------
CREATE TABLE candidate_identity (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id  UUID        UNIQUE NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  last_name     TEXT        NOT NULL,
  contact_email TEXT        NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 3. hirers
-- ---------------------------------------------------------------------------
CREATE TABLE hirers (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id  UUID        UNIQUE NOT NULL REFERENCES auth.users(id),
  company_name  TEXT        NOT NULL,
  company_size  TEXT        NOT NULL,
  industry      TEXT        NOT NULL,
  contact_email TEXT        NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 4. roles
-- ---------------------------------------------------------------------------
CREATE TABLE roles (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id            UUID        NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  title               TEXT        NOT NULL,
  category            TEXT        NOT NULL,
  week_one            TEXT        NOT NULL CHECK (char_length(week_one) <= 280),
  required_skills     TEXT[]      NOT NULL CHECK (array_length(required_skills, 1) BETWEEN 1 AND 8),
  nice_to_have_skills TEXT[]      CHECK (nice_to_have_skills IS NULL OR array_length(nice_to_have_skills, 1) <= 4),
  experience_needed   TEXT        NOT NULL,
  work_preference     TEXT        NOT NULL CHECK (work_preference IN ('Remote','Hybrid','On-site')),
  city                TEXT        NOT NULL,
  salary_min          INTEGER     NOT NULL,
  salary_max          INTEGER     NOT NULL,
  team_size           TEXT        NOT NULL,
  is_active           BOOLEAN     NOT NULL DEFAULT true,
  posted_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at          TIMESTAMPTZ NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 5. question_bank
-- ---------------------------------------------------------------------------
CREATE TABLE question_bank (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id       UUID        NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  question_text  TEXT        NOT NULL,
  option_a       TEXT        NOT NULL,
  option_b       TEXT        NOT NULL,
  option_c       TEXT        NOT NULL,
  option_d       TEXT        NOT NULL,
  correct_answer TEXT        NOT NULL CHECK (correct_answer IN ('A','B','C','D')),
  tag            TEXT        NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 6. role_questions — MCQ only, no question_type field
-- ---------------------------------------------------------------------------
CREATE TABLE role_questions (
  role_id     UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES question_bank(id),
  PRIMARY KEY (role_id, question_id)
);

-- ---------------------------------------------------------------------------
-- 7. voice_questions — separate concept from MCQ question_bank
-- ---------------------------------------------------------------------------
CREATE TABLE voice_questions (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id      UUID        NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  question_text TEXT        NOT NULL,
  tag           TEXT        NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 8. role_voice_questions — one voice question per role
-- ---------------------------------------------------------------------------
CREATE TABLE role_voice_questions (
  role_id           UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  voice_question_id UUID NOT NULL REFERENCES voice_questions(id),
  PRIMARY KEY (role_id, voice_question_id)
);

-- ---------------------------------------------------------------------------
-- 9. voice_score_jobs — job queue table (triggered by DB webhook, not pg_cron)
-- ---------------------------------------------------------------------------
CREATE TABLE voice_score_jobs (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id        UUID        NOT NULL REFERENCES candidates(id),
  role_id             UUID        NOT NULL REFERENCES roles(id),
  audio_storage_path  TEXT        NOT NULL,
  status              TEXT        NOT NULL DEFAULT 'queued' CHECK (
                                    status IN ('queued','processing','completed','failed')
                                  ),
  attempt_count       INTEGER     NOT NULL DEFAULT 0,
  last_error          TEXT,
  enqueued_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at          TIMESTAMPTZ,
  completed_at        TIMESTAMPTZ
);

-- ---------------------------------------------------------------------------
-- 10. applications
-- ---------------------------------------------------------------------------
CREATE TABLE applications (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id  UUID        NOT NULL REFERENCES candidates(id),
  role_id       UUID        NOT NULL REFERENCES roles(id),
  candidate_yes BOOLEAN,
  hirer_yes     BOOLEAN,
  status        TEXT        NOT NULL DEFAULT 'pending' CHECK (
                              status IN ('pending','matched','withdrawn','expired','rejected')
                            ),
  matched       BOOLEAN     NOT NULL DEFAULT false,
  applied_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, role_id)
);

-- ---------------------------------------------------------------------------
-- 11. assessments
-- ---------------------------------------------------------------------------
CREATE TABLE assessments (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id        UUID        NOT NULL REFERENCES candidates(id),
  role_id             UUID        NOT NULL REFERENCES roles(id),
  mcq_score           NUMERIC(5,2),
  mcq_completed_at    TIMESTAMPTZ,
  mcq_invalidated     BOOLEAN     NOT NULL DEFAULT false,
  tab_flag_count      INTEGER     NOT NULL DEFAULT 0,
  voice_score         NUMERIC(5,2),
  voice_summary       TEXT,
  voice_red_flags     TEXT[],
  voice_completed_at  TIMESTAMPTZ,
  voice_job_id        UUID        REFERENCES voice_score_jobs(id),
  voice_failed        BOOLEAN     NOT NULL DEFAULT false,
  is_complete         BOOLEAN     NOT NULL DEFAULT false,
  is_valid            BOOLEAN     NOT NULL DEFAULT false,
  speed_flagged       BOOLEAN     NOT NULL DEFAULT false,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, role_id)
);

-- ---------------------------------------------------------------------------
-- 12. matches
-- ---------------------------------------------------------------------------
CREATE TABLE matches (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  UUID        UNIQUE NOT NULL REFERENCES applications(id),
  candidate_id    UUID        NOT NULL REFERENCES candidates(id),
  role_id         UUID        NOT NULL REFERENCES roles(id),
  hirer_id        UUID        NOT NULL REFERENCES hirers(id),
  matched_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  anonymised_at   TIMESTAMPTZ,
  deleted_at      TIMESTAMPTZ
);

-- ---------------------------------------------------------------------------
-- 13. review_queue
-- ---------------------------------------------------------------------------
CREATE TABLE review_queue (
  id                    UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id               UUID        NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  candidate_id          UUID        NOT NULL REFERENCES candidates(id),
  rank                  INTEGER     NOT NULL,
  skills_overlap_count  INTEGER     NOT NULL,
  mcq_score             NUMERIC(5,2),
  voice_score           NUMERIC(5,2),
  selectivity_score     NUMERIC(5,2),
  profile_completeness  NUMERIC(5,2),
  last_active_at        TIMESTAMPTZ NOT NULL,
  hirer_reviewed        BOOLEAN     NOT NULL DEFAULT false,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (role_id, candidate_id)
);

-- ---------------------------------------------------------------------------
-- 14. audit_logs
-- ---------------------------------------------------------------------------
CREATE TABLE audit_logs (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  timestamp         TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id          UUID        NOT NULL,
  action_type       TEXT        NOT NULL,
  target_entity_id  UUID        NOT NULL,
  metadata          JSONB       NOT NULL DEFAULT '{}',
  expires_at        TIMESTAMPTZ NOT NULL  -- timestamp + 90 days, set by application layer
);

-- ---------------------------------------------------------------------------
-- 15. push_tokens
-- ---------------------------------------------------------------------------
CREATE TABLE push_tokens (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id  UUID        NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  token         TEXT        NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, token)
);

-- =============================================================================
-- Indexes
-- =============================================================================

-- candidates
CREATE INDEX idx_candidates_auth_user_id    ON candidates (auth_user_id);
CREATE INDEX idx_candidates_role_category   ON candidates (role_category);
CREATE INDEX idx_candidates_is_active       ON candidates (is_active);
CREATE INDEX idx_candidates_last_active_at  ON candidates (last_active_at);

-- roles
CREATE INDEX idx_roles_hirer_id   ON roles (hirer_id);
CREATE INDEX idx_roles_is_active  ON roles (is_active);
CREATE INDEX idx_roles_expires_at ON roles (expires_at);
CREATE INDEX idx_roles_category   ON roles (category);

-- applications
CREATE INDEX idx_applications_candidate_status ON applications (candidate_id, status);
CREATE INDEX idx_applications_role_id          ON applications (role_id);

-- assessments
CREATE INDEX idx_assessments_candidate_role ON assessments (candidate_id, role_id);

-- review_queue
CREATE INDEX idx_review_queue_role_rank          ON review_queue (role_id, rank);
CREATE INDEX idx_review_queue_role_hirer_reviewed ON review_queue (role_id, hirer_reviewed);

-- audit_logs
CREATE INDEX idx_audit_logs_actor_id   ON audit_logs (actor_id);
CREATE INDEX idx_audit_logs_expires_at ON audit_logs (expires_at);

-- voice_score_jobs
CREATE INDEX idx_voice_score_jobs_status_enqueued ON voice_score_jobs (status, enqueued_at);
