-- Canonical account type table.
-- This prevents access decisions from being inferred from candidates/hirers rows.

CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_type TEXT NOT NULL CHECK (account_type IN ('candidate', 'hirer', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_auth_user_id ON profiles(auth_user_id);
CREATE INDEX IF NOT EXISTS idx_profiles_account_type ON profiles(account_type);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS profiles_select_own ON profiles;
CREATE POLICY profiles_select_own
  ON profiles
  FOR SELECT
  USING (auth_user_id = auth.uid());

DROP POLICY IF EXISTS profiles_insert_own ON profiles;
CREATE POLICY profiles_insert_own
  ON profiles
  FOR INSERT
  WITH CHECK (
    auth_user_id = auth.uid()
    AND account_type IN ('candidate', 'hirer')
  );

-- Backfill existing users with only one account surface.
INSERT INTO profiles (auth_user_id, account_type)
SELECT c.auth_user_id, 'candidate'
FROM candidates c
LEFT JOIN hirers h ON h.auth_user_id = c.auth_user_id
WHERE h.id IS NULL
ON CONFLICT (auth_user_id) DO NOTHING;

INSERT INTO profiles (auth_user_id, account_type)
SELECT h.auth_user_id, 'hirer'
FROM hirers h
LEFT JOIN candidates c ON c.auth_user_id = h.auth_user_id
WHERE c.id IS NULL
ON CONFLICT (auth_user_id) DO NOTHING;

-- Mixed legacy accounts are resolved from auth metadata when present.
INSERT INTO profiles (auth_user_id, account_type)
SELECT u.id, 'candidate'
FROM auth.users u
JOIN candidates c ON c.auth_user_id = u.id
JOIN hirers h ON h.auth_user_id = u.id
WHERE u.raw_user_meta_data->>'role' = 'candidate'
ON CONFLICT (auth_user_id) DO NOTHING;

INSERT INTO profiles (auth_user_id, account_type)
SELECT u.id, 'hirer'
FROM auth.users u
JOIN candidates c ON c.auth_user_id = u.id
JOIN hirers h ON h.auth_user_id = u.id
WHERE u.raw_user_meta_data->>'role' = 'hirer'
ON CONFLICT (auth_user_id) DO NOTHING;

COMMENT ON TABLE profiles IS
  'Canonical account type for auth users. Route guards use this table instead of inferring account type from candidates/hirers rows.';
