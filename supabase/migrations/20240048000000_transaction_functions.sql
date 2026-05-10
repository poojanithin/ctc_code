-- Transaction functions for atomic role + questions and match + relay creation.

-- 1. create_role_with_questions: atomically inserts a role and its questions.
CREATE OR REPLACE FUNCTION create_role_with_questions(
  role_data JSONB,
  question_ids UUID[]
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  new_role_id UUID;
  q_id UUID;
BEGIN
  -- Insert the role from JSONB payload
  INSERT INTO roles
  SELECT * FROM jsonb_populate_record(NULL::roles, role_data)
  RETURNING id INTO new_role_id;

  -- Insert each question association
  FOREACH q_id IN ARRAY question_ids LOOP
    INSERT INTO role_questions (role_id, question_id)
    VALUES (new_role_id, q_id);
  END LOOP;

  RETURN new_role_id;
END;
$$;

-- 2. create_match_with_relay: atomically inserts a match and its relay.
CREATE OR REPLACE FUNCTION create_match_with_relay(
  match_data JSONB,
  relay_data JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  new_match_id UUID;
BEGIN
  -- Insert the match from JSONB payload
  INSERT INTO matches
  SELECT * FROM jsonb_populate_record(NULL::matches, match_data)
  RETURNING id INTO new_match_id;

  -- Insert the relay, injecting the new match_id
  INSERT INTO match_relays
  SELECT * FROM jsonb_populate_record(NULL::match_relays, relay_data || jsonb_build_object('match_id', new_match_id));

  RETURN new_match_id;
END;
$$;
