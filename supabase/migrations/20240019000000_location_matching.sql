-- =============================================================================
-- CutTheCrap Hiring Platform — Visa, Relocation and Location Matching
-- Requirement 32
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Regions lookup table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS regions (
  country TEXT PRIMARY KEY,
  region  TEXT NOT NULL
);

-- Seed all countries with their regions
INSERT INTO regions (country, region) VALUES
  -- GCC
  ('UAE', 'GCC'), ('Saudi Arabia', 'GCC'), ('Qatar', 'GCC'),
  ('Kuwait', 'GCC'), ('Bahrain', 'GCC'), ('Oman', 'GCC'),
  -- MENA (GCC + additional)
  ('Egypt', 'MENA'), ('Jordan', 'MENA'), ('Lebanon', 'MENA'),
  ('Morocco', 'MENA'), ('Tunisia', 'MENA'), ('Iraq', 'MENA'),
  ('Libya', 'MENA'), ('Algeria', 'MENA'), ('Yemen', 'MENA'),
  ('Syria', 'MENA'), ('Palestine', 'MENA'),
  -- EU + associated
  ('Germany', 'EU'), ('France', 'EU'), ('Netherlands', 'EU'),
  ('Spain', 'EU'), ('Italy', 'EU'), ('Poland', 'EU'),
  ('Sweden', 'EU'), ('Denmark', 'EU'), ('Finland', 'EU'),
  ('Belgium', 'EU'), ('Austria', 'EU'), ('Portugal', 'EU'),
  ('Czech Republic', 'EU'), ('Romania', 'EU'), ('Hungary', 'EU'),
  ('Greece', 'EU'), ('Ireland', 'EU'), ('Slovakia', 'EU'),
  ('Croatia', 'EU'), ('Bulgaria', 'EU'), ('Lithuania', 'EU'),
  ('Latvia', 'EU'), ('Estonia', 'EU'), ('Slovenia', 'EU'),
  ('Luxembourg', 'EU'), ('Malta', 'EU'), ('Cyprus', 'EU'),
  -- EU-associated non-members
  ('UK', 'EU'), ('Norway', 'EU'), ('Switzerland', 'EU'), ('Iceland', 'EU'),
  -- APAC
  ('India', 'APAC'), ('Singapore', 'APAC'), ('Australia', 'APAC'),
  ('New Zealand', 'APAC'), ('Japan', 'APAC'), ('South Korea', 'APAC'),
  ('China', 'APAC'), ('Hong Kong', 'APAC'), ('Taiwan', 'APAC'),
  ('Thailand', 'APAC'), ('Vietnam', 'APAC'), ('Indonesia', 'APAC'),
  ('Malaysia', 'APAC'), ('Philippines', 'APAC'), ('Bangladesh', 'APAC'),
  ('Pakistan', 'APAC'), ('Sri Lanka', 'APAC'), ('Nepal', 'APAC'),
  -- Americas
  ('USA', 'Americas'), ('Canada', 'Americas'), ('Mexico', 'Americas'),
  ('Brazil', 'Americas'), ('Argentina', 'Americas'), ('Colombia', 'Americas'),
  ('Chile', 'Americas'), ('Peru', 'Americas'), ('Venezuela', 'Americas'),
  ('Ecuador', 'Americas'), ('Bolivia', 'Americas'), ('Uruguay', 'Americas'),
  -- Africa (non-MENA)
  ('Nigeria', 'Africa'), ('South Africa', 'Africa'), ('Kenya', 'Africa'),
  ('Ghana', 'Africa'), ('Ethiopia', 'Africa'), ('Tanzania', 'Africa'),
  ('Uganda', 'Africa'), ('Rwanda', 'Africa'), ('Senegal', 'Africa'),
  -- Other
  ('Turkey', 'Other'), ('Israel', 'Other'), ('Russia', 'Other'),
  ('Ukraine', 'Other'), ('Georgia', 'Other'), ('Armenia', 'Other')
ON CONFLICT (country) DO NOTHING;

-- RLS: public read
ALTER TABLE regions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "regions_public_read" ON regions FOR SELECT USING (true);

-- ---------------------------------------------------------------------------
-- 2. Candidates table — new location fields
-- ---------------------------------------------------------------------------
ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT 'UAE',
  ADD COLUMN IF NOT EXISTS region TEXT NOT NULL DEFAULT 'GCC',
  ADD COLUMN IF NOT EXISTS location_flexibility TEXT NOT NULL DEFAULT 'city_only'
    CHECK (location_flexibility IN ('city_only', 'same_country', 'same_region', 'anywhere')),
  ADD COLUMN IF NOT EXISTS requires_visa_sponsorship BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN candidates.country IS 'Candidate current country. Region auto-assigned from regions table.';
COMMENT ON COLUMN candidates.region IS 'Auto-assigned from country via regions lookup. Requirement 32.';
COMMENT ON COLUMN candidates.location_flexibility IS 'How far candidate is willing to relocate. Requirement 32.2.';
COMMENT ON COLUMN candidates.requires_visa_sponsorship IS 'Whether candidate needs visa sponsorship. Requirement 32.2.';

-- ---------------------------------------------------------------------------
-- 3. Roles table — new location fields
-- ---------------------------------------------------------------------------
ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT 'UAE',
  ADD COLUMN IF NOT EXISTS region TEXT NOT NULL DEFAULT 'GCC',
  ADD COLUMN IF NOT EXISTS who_can_apply TEXT NOT NULL DEFAULT 'anyone'
    CHECK (who_can_apply IN ('local_only', 'same_country', 'same_region', 'anyone')),
  ADD COLUMN IF NOT EXISTS visa_sponsorship_available BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS relocation_support_available BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN roles.country IS 'Role location country. Region auto-assigned from regions table.';
COMMENT ON COLUMN roles.region IS 'Auto-assigned from country via regions lookup. Requirement 32.';
COMMENT ON COLUMN roles.who_can_apply IS 'Location eligibility filter for this role. Requirement 32.3.';
COMMENT ON COLUMN roles.visa_sponsorship_available IS 'Whether hirer can sponsor visas. Requirement 32.3.';
COMMENT ON COLUMN roles.relocation_support_available IS 'Whether hirer offers relocation support. Requirement 32.3.';
