-- CutTheCrap — model training data foundation
-- Phase 1 only: collect frozen assessment features and labelled training examples.
-- This migration does not change live matching/ranking behavior.

ALTER TABLE assessments
  ADD COLUMN IF NOT EXISTS transcript_word_count INTEGER,
  ADD COLUMN IF NOT EXISTS unique_word_ratio NUMERIC,
  ADD COLUMN IF NOT EXISTS first_person_ratio NUMERIC,
  ADD COLUMN IF NOT EXISTS numbers_mentioned INTEGER,
  ADD COLUMN IF NOT EXISTS hedge_word_ratio NUMERIC,
  ADD COLUMN IF NOT EXISTS sentence_count INTEGER,
  ADD COLUMN IF NOT EXISTS avg_sentence_length NUMERIC,
  ADD COLUMN IF NOT EXISTS sentence_length_variance NUMERIC,
  ADD COLUMN IF NOT EXISTS opening_filler BOOLEAN,
  ADD COLUMN IF NOT EXISTS transcript_embedding VECTOR(1536),
  ADD COLUMN IF NOT EXISTS transcript_embedding_model TEXT,
  ADD COLUMN IF NOT EXISTS transcript_jd_similarity NUMERIC,
  ADD COLUMN IF NOT EXISTS transcript_mcq_consistency NUMERIC,
  ADD COLUMN IF NOT EXISTS words_per_minute NUMERIC,
  ADD COLUMN IF NOT EXISTS pause_count INTEGER,
  ADD COLUMN IF NOT EXISTS avg_pause_duration_ms NUMERIC,
  ADD COLUMN IF NOT EXISTS longest_pause_ms INTEGER,
  ADD COLUMN IF NOT EXISTS pause_before_numbers INTEGER,
  ADD COLUMN IF NOT EXISTS transcript_features_extracted_at TIMESTAMPTZ;

COMMENT ON COLUMN assessments.transcript_embedding IS
  'Frozen text-embedding-3-small vector for the raw voice transcript. Generated once at voice submission time.';

COMMENT ON COLUMN assessments.transcript_jd_similarity IS
  'Cosine similarity between transcript_embedding and roles.jd_embedding. Used for training data only in Phase 1.';

COMMENT ON COLUMN assessments.transcript_mcq_consistency IS
  'Cosine similarity between transcript_embedding and the candidate MCQ answer text embedding. Used for training data only in Phase 1.';

CREATE TABLE IF NOT EXISTS training_examples (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  hirer_id UUID NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  feature_version TEXT NOT NULL DEFAULT 'v1',
  feature_names TEXT[] NOT NULL,
  features JSONB NOT NULL,
  hirer_decision INTEGER CHECK (hirer_decision IN (0, 1)),
  candidate_decision INTEGER CHECK (candidate_decision IN (0, 1)),
  mutual_match INTEGER CHECK (mutual_match IN (0, 1)),
  outcome INTEGER CHECK (outcome IN (0, 1)),
  time_spent_ms INTEGER CHECK (time_spent_ms IS NULL OR time_spent_ms >= 0),
  rank_position INTEGER CHECK (rank_position IS NULL OR rank_position >= 0),
  cards_seen_before INTEGER CHECK (cards_seen_before IS NULL OR cards_seen_before >= 0),
  rules_engine_score NUMERIC,
  used_in_training BOOLEAN NOT NULL DEFAULT false,
  extracted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (application_id)
);

ALTER TABLE training_examples ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_training_examples_role
  ON training_examples(role_id);

CREATE INDEX IF NOT EXISTS idx_training_examples_hirer_decision
  ON training_examples(hirer_decision)
  WHERE hirer_decision IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_training_examples_unused
  ON training_examples(used_in_training, extracted_at)
  WHERE used_in_training = false;

COMMENT ON TABLE training_examples IS
  'Service-role-only feature store for model training. No PII or demographic fields. Live ranking does not read this table in Phase 1.';
