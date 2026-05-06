ALTER TABLE assessments
  ADD COLUMN IF NOT EXISTS raw_transcript TEXT,
  ADD COLUMN IF NOT EXISTS filler_word_ratio NUMERIC(5,4);
