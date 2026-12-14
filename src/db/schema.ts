// Database schema contracts and Supabase Postgres SQL definitions for Kept

export const SUPABASE_SQL_SCHEMA = `
-- Enable UUID generation
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Households table
CREATE TABLE IF NOT EXISTS households (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Household Members table
CREATE TABLE IF NOT EXISTS household_members (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Owner', 'Member')),
  avatar_url TEXT,
  initials TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_household_members_household_user UNIQUE (household_id, user_id)
);

-- Grocery Lists table
CREATE TABLE IF NOT EXISTS lists (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Main Kitchen List',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Items table with field-level metadata
CREATE TABLE IF NOT EXISTS items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  list_id UUID NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  name TEXT NOT NULL,
  quantity TEXT NOT NULL,
  category TEXT NOT NULL,
  checked BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  field_metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- Recipes table
CREATE TABLE IF NOT EXISTS recipes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  prep_time TEXT NOT NULL,
  serves TEXT NOT NULL,
  difficulty TEXT NOT NULL,
  description TEXT NOT NULL,
  image_url TEXT NOT NULL,
  category TEXT NOT NULL,
  ingredients JSONB NOT NULL DEFAULT '[]'::jsonb,
  instructions JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Meals planner table
CREATE TABLE IF NOT EXISTS meals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  day_of_week TEXT NOT NULL,
  meal_type TEXT NOT NULL CHECK (meal_type IN ('Breakfast', 'Lunch', 'Dinner')),
  recipe_id UUID REFERENCES recipes(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  image_url TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Household Invitations table
CREATE TABLE IF NOT EXISTS household_invitations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  inviter_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'Member' CHECK (role IN ('Member', 'Owner')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  max_uses INT NOT NULL DEFAULT 1,
  use_count INT NOT NULL DEFAULT 0,
  invited_name TEXT,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ,
  accepted_by UUID
);

-- Enable Row Level Security (RLS)
ALTER TABLE households ENABLE ROW LEVEL SECURITY;
ALTER TABLE household_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE household_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE items ENABLE ROW LEVEL SECURITY;
ALTER TABLE recipes ENABLE ROW LEVEL SECURITY;
ALTER TABLE meals ENABLE ROW LEVEL SECURITY;

-- Household Member Isolation RLS Policy Examples:
CREATE POLICY "Household members can view items"
  ON items FOR SELECT
  USING (
    household_id IN (
      SELECT household_id FROM household_members WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Household members can insert/update items"
  ON items FOR ALL
  USING (
    household_id IN (
      SELECT household_id FROM household_members WHERE user_id = auth.uid()
    )
  );

-- Household Invitations RLS Policies
DROP POLICY IF EXISTS "Household members can view invitations" ON household_invitations;
CREATE POLICY "Household owners can view invitations"
  ON household_invitations FOR SELECT
  USING (
    household_id IN (
      SELECT household_id
      FROM household_members
      WHERE user_id = auth.uid() AND role = 'Owner'
    )
  );

DROP POLICY IF EXISTS "Household owners can insert invitations" ON household_invitations;
DROP POLICY IF EXISTS "Household owners can update invitations" ON household_invitations;
REVOKE ALL ON TABLE household_invitations FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION get_household_invitations(p_household_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT is_household_owner(p_household_id) THEN
    RAISE EXCEPTION 'Only household owners can view invitations';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', inv.id,
        'household_id', inv.household_id,
        'inviter_id', inv.inviter_id,
        'invited_name', inv.invited_name,
        'role', inv.role,
        'status', CASE
          WHEN inv.status = 'pending' AND inv.expires_at <= NOW() THEN 'expired'
          ELSE inv.status
        END,
        'max_uses', inv.max_uses,
        'use_count', inv.use_count,
        'expires_at', inv.expires_at,
        'created_at', inv.created_at,
        'accepted_at', inv.accepted_at,
        'accepted_by', inv.accepted_by
      )
      ORDER BY inv.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM household_invitations inv
  WHERE inv.household_id = p_household_id;

  RETURN v_result;
END;
$$;

DO $$
DECLARE
  v_function REGPROCEDURE;
BEGIN
  FOR v_function IN
    SELECT p.oid::REGPROCEDURE
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'create_household_invitation',
        'get_invitation_info',
        'accept_household_invitation'
      )
  LOOP
    EXECUTE format('DROP FUNCTION %s', v_function);
  END LOOP;
END;
$$;

-- Security Definer RPC: create_household_invitation
CREATE FUNCTION create_household_invitation(
  p_household_id UUID,
  p_raw_token TEXT,
  p_role TEXT DEFAULT 'Member',
  p_expires_in_days INT DEFAULT 7,
  p_max_uses INT DEFAULT 1,
  p_invited_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_inviter_role TEXT;
  v_invitation_id UUID;
  v_expires_at TIMESTAMPTZ;
  v_days INT;
  v_uses INT;
  v_token_hash TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT role INTO v_inviter_role
  FROM household_members
  WHERE household_id = p_household_id AND user_id = auth.uid();

  IF v_inviter_role IS NULL OR v_inviter_role <> 'Owner' THEN
    RAISE EXCEPTION 'Only household owners can generate invitations';
  END IF;

  IF p_role IS NOT NULL AND p_role <> 'Member' THEN
    RAISE EXCEPTION 'Household invitations can only grant the Member role';
  END IF;

  v_token_hash := private.compute_invitation_token_hash(p_raw_token);
  v_days := LEAST(GREATEST(COALESCE(p_expires_in_days, 7), 1), 30);
  v_uses := LEAST(GREATEST(COALESCE(p_max_uses, 1), 1), 25);
  v_expires_at := NOW() + make_interval(days => v_days);

  INSERT INTO household_invitations (
    household_id,
    inviter_id,
    token_hash,
    role,
    status,
    expires_at,
    max_uses,
    use_count,
    invited_name
  ) VALUES (
    p_household_id,
    auth.uid(),
    v_token_hash,
    'Member',
    'pending',
    v_expires_at,
    v_uses,
    0,
    NULLIF(TRIM(COALESCE(p_invited_name, '')), '')
  )
  RETURNING id INTO v_invitation_id;

  RETURN jsonb_build_object(
    'id', v_invitation_id,
    'household_id', p_household_id,
    'expires_at', v_expires_at,
    'max_uses', v_uses,
    'status', 'pending',
    'role', 'Member'
  );
END;
$$;

-- Security Definer RPC: get_invitation_info (Token validation for invitee screen)
CREATE FUNCTION get_invitation_info(p_raw_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_token_hash TEXT;
  v_inv RECORD;
  v_household RECORD;
  v_inviter RECORD;
BEGIN
  BEGIN
    v_token_hash := private.compute_invitation_token_hash(p_raw_token);
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'not_found');
  END;

  SELECT * INTO v_inv
  FROM household_invitations
  WHERE token_hash = v_token_hash;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'not_found');
  END IF;

  IF v_inv.status = 'revoked' THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'revoked');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    UPDATE household_invitations SET status = 'expired'
    WHERE id = v_inv.id AND status = 'pending';
    RETURN jsonb_build_object('valid', false, 'reason', 'expired');
  END IF;

  IF v_inv.status = 'accepted' OR v_inv.use_count >= v_inv.max_uses THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'already_accepted');
  END IF;

  IF v_inv.status <> 'pending' THEN
    RETURN jsonb_build_object('valid', false, 'reason', v_inv.status);
  END IF;

  IF v_inv.role <> 'Member' THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'forbidden_role');
  END IF;

  SELECT name INTO v_household FROM households WHERE id = v_inv.household_id;
  SELECT name INTO v_inviter FROM household_members WHERE user_id = v_inv.inviter_id AND household_id = v_inv.household_id LIMIT 1;

  RETURN jsonb_build_object(
    'valid', true,
    'household_id', v_inv.household_id,
    'household_name', COALESCE(v_household.name, 'Household'),
    'inviter_name', COALESCE(v_inviter.name, 'Family Member'),
    'role', 'Member',
    'max_uses', v_inv.max_uses,
    'use_count', v_inv.use_count,
    'expires_at', v_inv.expires_at
  );
END;
$$;

-- Security Definer RPC: accept_household_invitation
CREATE FUNCTION accept_household_invitation(
  p_raw_token TEXT,
  p_member_name TEXT DEFAULT NULL,
  p_avatar_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_token_hash TEXT;
  v_inv RECORD;
  v_user_id UUID;
  v_existing_member RECORD;
  v_name TEXT;
  v_initials TEXT;
  v_household RECORD;
  v_member_id UUID;
  v_next_use_count INT;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to accept invitation';
  END IF;

  BEGIN
    v_token_hash := private.compute_invitation_token_hash(p_raw_token);
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid invitation link');
  END;

  SELECT * INTO v_inv
  FROM household_invitations
  WHERE token_hash = v_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid invitation');
  END IF;

  IF v_inv.status = 'revoked' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation has been revoked');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    UPDATE household_invitations SET status = 'expired'
    WHERE id = v_inv.id AND status = 'pending';
    RETURN jsonb_build_object('success', false, 'error', 'Invitation has expired');
  END IF;

  IF v_inv.role <> 'Member' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Owner-role invitations are not permitted');
  END IF;

  SELECT * INTO v_existing_member
  FROM household_members
  WHERE household_id = v_inv.household_id AND user_id = v_user_id;

  IF FOUND THEN
    SELECT name INTO v_household FROM households WHERE id = v_inv.household_id;
    RETURN jsonb_build_object(
      'success', true,
      'already_member', true,
      'household_id', v_inv.household_id,
      'household_name', v_household.name,
      'role', v_existing_member.role
    );
  END IF;

  IF v_inv.status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation is no longer active');
  END IF;

  IF v_inv.use_count >= v_inv.max_uses THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation has already been used');
  END IF;

  v_name := TRIM(COALESCE(p_member_name, ''));
  IF v_name = '' THEN
    v_name := COALESCE(NULLIF(TRIM(v_inv.invited_name), ''), 'Family Member');
  END IF;

  v_initials := UPPER(SUBSTRING(v_name FROM 1 FOR 2));

  INSERT INTO household_members (
    household_id,
    user_id,
    name,
    role,
    avatar_url,
    initials,
    created_at
  ) VALUES (
    v_inv.household_id,
    v_user_id,
    v_name,
    'Member',
    p_avatar_url,
    v_initials,
    NOW()
  )
  ON CONFLICT (household_id, user_id) DO NOTHING
  RETURNING id INTO v_member_id;

  IF v_member_id IS NULL THEN
    SELECT * INTO v_existing_member
    FROM household_members
    WHERE household_id = v_inv.household_id AND user_id = v_user_id;

    SELECT name INTO v_household FROM households WHERE id = v_inv.household_id;
    RETURN jsonb_build_object(
      'success', true,
      'already_member', true,
      'household_id', v_inv.household_id,
      'household_name', v_household.name,
      'role', v_existing_member.role
    );
  END IF;

  v_next_use_count := v_inv.use_count + 1;
  UPDATE household_invitations
  SET use_count = v_next_use_count,
      status = CASE WHEN v_next_use_count >= v_inv.max_uses THEN 'accepted' ELSE 'pending' END,
      accepted_at = NOW(),
      accepted_by = v_user_id
  WHERE id = v_inv.id;

  SELECT name INTO v_household FROM households WHERE id = v_inv.household_id;

  RETURN jsonb_build_object(
    'success', true,
    'already_member', false,
    'household_id', v_inv.household_id,
    'household_name', v_household.name,
    'role', 'Member'
  );
END;
$$;

REVOKE ALL ON TABLE household_invitations FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION get_household_invitations(UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION create_household_invitation(UUID, TEXT, TEXT, INT, INT, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION get_invitation_info(TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION accept_household_invitation(TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION get_household_invitations(UUID)
  TO authenticated;
GRANT EXECUTE ON FUNCTION create_household_invitation(UUID, TEXT, TEXT, INT, INT, TEXT)
  TO authenticated;
GRANT EXECUTE ON FUNCTION get_invitation_info(TEXT)
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION accept_household_invitation(TEXT, TEXT, TEXT)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
`;
