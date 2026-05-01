-- =============================================================================
-- Skills lookup table
-- Provides a curated, searchable list of skills for role posting and
-- candidate profiles. Hirers and candidates can also add custom skills
-- not in this list — the UI allows free-text entry with autocomplete.
-- =============================================================================

CREATE TABLE skills (
  id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'General'
);

-- RLS: public read, no direct writes (managed via migrations or admin)
ALTER TABLE skills ENABLE ROW LEVEL SECURITY;

CREATE POLICY "skills_public_read" ON skills
  FOR SELECT USING (true);

-- ---------------------------------------------------------------------------
-- Seed data — curated skill list by category
-- ---------------------------------------------------------------------------

INSERT INTO skills (name, category) VALUES
  -- Engineering
  ('TypeScript', 'Engineering'),
  ('JavaScript', 'Engineering'),
  ('Python', 'Engineering'),
  ('Go', 'Engineering'),
  ('Java', 'Engineering'),
  ('Rust', 'Engineering'),
  ('C++', 'Engineering'),
  ('Ruby', 'Engineering'),
  ('Swift', 'Engineering'),
  ('Kotlin', 'Engineering'),
  ('React', 'Engineering'),
  ('React Native', 'Engineering'),
  ('Vue', 'Engineering'),
  ('Angular', 'Engineering'),
  ('Next.js', 'Engineering'),
  ('Node.js', 'Engineering'),
  ('GraphQL', 'Engineering'),
  ('REST APIs', 'Engineering'),
  ('PostgreSQL', 'Engineering'),
  ('MySQL', 'Engineering'),
  ('MongoDB', 'Engineering'),
  ('Redis', 'Engineering'),
  ('AWS', 'Engineering'),
  ('GCP', 'Engineering'),
  ('Azure', 'Engineering'),
  ('Docker', 'Engineering'),
  ('Kubernetes', 'Engineering'),
  ('Terraform', 'Engineering'),
  ('CI/CD', 'Engineering'),
  ('System Design', 'Engineering'),
  -- Design
  ('Figma', 'Design'),
  ('Sketch', 'Design'),
  ('Adobe XD', 'Design'),
  ('Framer', 'Design'),
  ('Prototyping', 'Design'),
  ('User Research', 'Design'),
  ('Wireframing', 'Design'),
  ('Design Systems', 'Design'),
  ('Motion Design', 'Design'),
  ('Brand Design', 'Design'),
  -- Product
  ('Product Strategy', 'Product'),
  ('Roadmapping', 'Product'),
  ('A/B Testing', 'Product'),
  ('Analytics', 'Product'),
  ('User Stories', 'Product'),
  ('Agile', 'Product'),
  ('Scrum', 'Product'),
  ('OKRs', 'Product'),
  ('Stakeholder Management', 'Product'),
  ('Prioritisation', 'Product'),
  -- Marketing
  ('SEO', 'Marketing'),
  ('Content Marketing', 'Marketing'),
  ('Paid Ads', 'Marketing'),
  ('Email Marketing', 'Marketing'),
  ('Social Media', 'Marketing'),
  ('Growth Hacking', 'Marketing'),
  ('Copywriting', 'Marketing'),
  ('Brand Strategy', 'Marketing'),
  ('Performance Marketing', 'Marketing'),
  ('CRM', 'Marketing'),
  -- Operations
  ('Project Management', 'Operations'),
  ('Process Improvement', 'Operations'),
  ('Notion', 'Operations'),
  ('Jira', 'Operations'),
  ('Asana', 'Operations'),
  ('Salesforce', 'Operations'),
  ('Data Analysis', 'Operations'),
  ('Excel', 'Operations'),
  ('SQL', 'Operations'),
  ('Vendor Management', 'Operations'),
  -- Finance
  ('Financial Modelling', 'Finance'),
  ('FP&A', 'Finance'),
  ('Accounting', 'Finance'),
  ('Fundraising', 'Finance'),
  ('Due Diligence', 'Finance'),
  ('Valuation', 'Finance'),
  ('Excel', 'Finance'),
  ('Budgeting', 'Finance'),
  ('Investor Relations', 'Finance'),
  ('M&A', 'Finance')
ON CONFLICT (name) DO NOTHING;
