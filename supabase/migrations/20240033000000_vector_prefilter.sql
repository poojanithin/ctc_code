-- =============================================================================
-- Vector Similarity Pre-filter
-- Adds embedding columns and similarity threshold for vector-based candidate filtering
-- =============================================================================

-- Enable pgvector
CREATE EXTENSION IF NOT EXISTS vector;

-- Add embedding columns
ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS embedding VECTOR(1536),
  ADD COLUMN IF NOT EXISTS embedding_model_version TEXT;

ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS jd_embedding VECTOR(1536),
  ADD COLUMN IF NOT EXISTS embedding_model_version TEXT,
  ADD COLUMN IF NOT EXISTS similarity_threshold NUMERIC(4,2) NOT NULL DEFAULT 0.60;

ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS similarity_score NUMERIC(5,4),
  ADD COLUMN IF NOT EXISTS decision_id TEXT;

-- Index for vector similarity search
CREATE INDEX IF NOT EXISTS idx_candidates_embedding ON candidates USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- RPC function for computing cosine similarity between a candidate and role embedding
CREATE OR REPLACE FUNCTION compute_cosine_similarity(candidate_id_input UUID, role_id_input UUID)
RETURNS NUMERIC AS $$
DECLARE
  sim NUMERIC;
BEGIN
  SELECT 1 - (c.embedding <=> r.jd_embedding)
  INTO sim
  FROM candidates c, roles r
  WHERE c.id = candidate_id_input AND r.id = role_id_input
    AND c.embedding IS NOT NULL AND r.jd_embedding IS NOT NULL;
  RETURN sim;
END;
$$ LANGUAGE plpgsql STABLE;
