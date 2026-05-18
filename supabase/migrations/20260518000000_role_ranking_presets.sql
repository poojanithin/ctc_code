DO $$
BEGIN
  CREATE TYPE ranking_preset AS ENUM ('default', 'technical');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS ranking_preset ranking_preset NOT NULL DEFAULT 'default';

UPDATE roles
SET ranking_preset = CASE
  WHEN lower(category) IN ('engineering', 'data', 'ai', 'ai/ml', 'machine learning', 'data science')
    THEN 'technical'::ranking_preset
  ELSE 'default'::ranking_preset
END
WHERE ranking_preset = 'default';

COMMENT ON COLUMN roles.ranking_preset IS
  'Ranking weight preset used by the matching engine. default preserves existing weights; technical increases MCQ and project evidence influence for technical hiring.';
