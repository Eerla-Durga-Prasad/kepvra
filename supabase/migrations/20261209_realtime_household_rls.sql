-- Migration: 20261209_realtime_household_rls.sql
-- Purpose: Complete Real-Time Household Membership, Secure Invitation Usage/Expiry,
--          Role/Profile Security Policies, and Supabase Realtime + Presence Support.
-- Safe & Idempotent: Preserves all existing households, members, lists, items, meals, recipes.

-- 1. Extend household_invitations with explicit usage tracking (additive only)
ALTER TABLE household_invitations
  ADD COLUMN IF NOT EXISTS max_uses INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS use_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS invited_name TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_household_invitations_max_uses'
  ) THEN
    ALTER TABLE household_invitations
      ADD CONSTRAINT chk_household_invitations_max_uses CHECK (max_uses >= 1 AND use_count >= 0);
  END IF;
END $$;

-- 2. Harden RLS Policies on household_members
-- Prevent arbitrary household joins or role self-promotion from browser clients.
DROP POLICY IF EXISTS "Users can insert their own membership or owners can add members" ON household_members;
DROP POLICY IF EXISTS "Only owners or security definer functions can insert members" ON household_members;
CREATE POLICY "Only owners or security definer functions can insert members"
  ON household_members FOR INSERT
  WITH CHECK (
    auth.uid() IS NOT NULL AND is_household_owner(household_id)
  );

DROP POLICY IF EXISTS "Members can update their own profile or owner can update" ON household_members;
CREATE POLICY "Members can update their own profile or owner can update"
  ON household_members FOR UPDATE
  USING (user_id = auth.uid() OR is_household_owner(household_id))
  WITH CHECK (user_id = auth.uid() OR is_household_owner(household_id));

-- Trigger to strictly prevent privilege escalation / household reassignment during UPDATE
CREATE OR REPLACE FUNCTION public.enforce_household_member_update_security()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID;
  v_caller_is_owner BOOLEAN;
BEGIN
  v_caller_id := auth.uid();

  -- Allow service-role or security definer context when auth.uid() is managed appropriately
  IF v_caller_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Never allow moving a membership row to another household or user
  IF NEW.household_id <> OLD.household_id OR NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'Cannot reassign household_id or user_id on membership record';
  END IF;

  IF NEW.role <> OLD.role THEN
    SELECT is_household_owner(OLD.household_id) INTO v_caller_is_owner;
    IF NOT COALESCE(v_caller_is_owner, FALSE) THEN
      RAISE EXCEPTION 'Only household owners can change member roles';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_household_member_update_security ON household_members;
CREATE TRIGGER trg_enforce_household_member_update_security
  BEFORE UPDATE ON household_members
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_household_member_update_security();

-- Only owners can revoke/delete invitations via RLS as well
DROP POLICY IF EXISTS "Household owners can delete invitations" ON household_invitations;
CREATE POLICY "Household owners can delete invitations"
  ON household_invitations FOR DELETE
  USING (is_household_owner(household_id));

-- 3. Security Definer RPC: create_household_with_owner
-- Atomically creates a household, sets caller as Owner, and provisions a default grocery list.
CREATE OR REPLACE FUNCTION public.create_household_with_owner(
  p_household_name TEXT,
  p_owner_name TEXT DEFAULT NULL,
  p_avatar_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_existing RECORD;
  v_household_id UUID;
  v_member_id UUID;
  v_list_id UUID;
  v_hh_name TEXT;
  v_name TEXT;
  v_initials TEXT;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to create a household';
  END IF;

  -- Return existing household cleanly if user is already an owner/member
  SELECT hm.household_id, hm.id AS member_id, hm.role, h.name AS household_name
  INTO v_existing
  FROM household_members hm
  JOIN households h ON h.id = hm.household_id
  WHERE hm.user_id = v_user_id
  ORDER BY hm.created_at ASC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_exists', true,
      'household_id', v_existing.household_id,
      'household_name', v_existing.household_name,
      'member_id', v_existing.member_id,
      'role', v_existing.role
    );
  END IF;

  v_hh_name := NULLIF(TRIM(COALESCE(p_household_name, '')), '');
  IF v_hh_name IS NULL THEN
    v_hh_name := 'My Household';
  END IF;

  v_name := NULLIF(TRIM(COALESCE(p_owner_name, '')), '');
  IF v_name IS NULL THEN
    v_name := 'Household Owner';
  END IF;

  v_initials := UPPER(SUBSTRING(v_name FROM 1 FOR 2));

  INSERT INTO households (name)
  VALUES (v_hh_name)
  RETURNING id INTO v_household_id;

  INSERT INTO household_members (
    household_id,
    user_id,
    name,
    role,
    avatar_url,
    initials
  ) VALUES (
    v_household_id,
    v_user_id,
    v_name,
    'Owner',
    p_avatar_url,
    v_initials
  )
  RETURNING id INTO v_member_id;

  INSERT INTO lists (household_id, name)
  VALUES (v_household_id, 'Main Kitchen List')
  RETURNING id INTO v_list_id;

  RETURN jsonb_build_object(
    'success', true,
    'already_exists', false,
    'household_id', v_household_id,
    'household_name', v_hh_name,
    'member_id', v_member_id,
    'list_id', v_list_id,
    'role', 'Owner'
  );
END;
$$;

-- 4. Updated create_household_invitation with expiry & max_uses restrictions
-- Drop obsolete 4-argument overload safely (without CASCADE) so 4-arg and 6-arg RPC calls never collide.
-- The 6-argument replacement retains DEFAULTs on trailing params, preserving 4-arg caller compatibility.
DROP FUNCTION IF EXISTS public.create_household_invitation(UUID, TEXT, TEXT, INT);

CREATE OR REPLACE FUNCTION public.create_household_invitation(
  p_household_id UUID,
  p_token_hash TEXT,
  p_role TEXT DEFAULT 'Member',
  p_expires_in_days INT DEFAULT 7,
  p_max_uses INT DEFAULT 1,
  p_invited_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inviter_role TEXT;
  v_invitation_id UUID;
  v_expires_at TIMESTAMPTZ;
  v_days INT;
  v_uses INT;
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

  IF p_role <> 'Member' AND p_role <> 'Owner' THEN
    p_role := 'Member';
  END IF;

  v_days := LEAST(GREATEST(COALESCE(p_expires_in_days, 7), 1), 30);
  v_uses := LEAST(GREATEST(COALESCE(p_max_uses, 1), 1), 25);
  v_expires_at := NOW() + (v_days || ' days')::INTERVAL;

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
    p_token_hash,
    p_role,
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
    'status', 'pending'
  );
END;
$$;

-- 5. Updated get_invitation_info (checks expiry, revoked, and usage exhaustion)
CREATE OR REPLACE FUNCTION public.get_invitation_info(p_token_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv RECORD;
  v_household RECORD;
  v_inviter RECORD;
BEGIN
  SELECT * INTO v_inv
  FROM household_invitations
  WHERE token_hash = p_token_hash;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'not_found');
  END IF;

  IF v_inv.status = 'revoked' THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'revoked');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    UPDATE household_invitations SET status = 'expired' WHERE id = v_inv.id;
    RETURN jsonb_build_object('valid', false, 'reason', 'expired');
  END IF;

  IF v_inv.status = 'accepted' OR v_inv.use_count >= COALESCE(v_inv.max_uses, 1) THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'already_accepted');
  END IF;

  IF v_inv.status <> 'pending' THEN
    RETURN jsonb_build_object('valid', false, 'reason', v_inv.status);
  END IF;

  SELECT name INTO v_household FROM households WHERE id = v_inv.household_id;
  SELECT name INTO v_inviter FROM household_members WHERE user_id = v_inv.inviter_id AND household_id = v_inv.household_id LIMIT 1;

  RETURN jsonb_build_object(
    'valid', true,
    'household_id', v_inv.household_id,
    'household_name', COALESCE(v_household.name, 'Household'),
    'inviter_name', COALESCE(v_inviter.name, 'Family Member'),
    'invited_name', v_inv.invited_name,
    'role', v_inv.role,
    'expires_at', v_inv.expires_at
  );
END;
$$;

-- 6. Updated accept_household_invitation (enforces usage limits & prevents duplicates)
CREATE OR REPLACE FUNCTION public.accept_household_invitation(
  p_token_hash TEXT,
  p_member_name TEXT DEFAULT NULL,
  p_avatar_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv RECORD;
  v_user_id UUID;
  v_existing_member RECORD;
  v_name TEXT;
  v_initials TEXT;
  v_household RECORD;
  v_new_use_count INT;
  v_next_status TEXT;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to accept invitation';
  END IF;

  -- Lock invitation row to prevent concurrent over-use
  SELECT * INTO v_inv
  FROM household_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid invitation link');
  END IF;

  IF v_inv.status = 'revoked' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation has been revoked');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    UPDATE household_invitations SET status = 'expired' WHERE id = v_inv.id;
    RETURN jsonb_build_object('success', false, 'error', 'Invitation has expired');
  END IF;

  -- Prevent duplicate household membership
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

  IF v_inv.status <> 'pending' OR v_inv.use_count >= COALESCE(v_inv.max_uses, 1) THEN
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
    v_inv.role,
    p_avatar_url,
    v_initials,
    NOW()
  );

  v_new_use_count := COALESCE(v_inv.use_count, 0) + 1;
  v_next_status := CASE WHEN v_new_use_count >= COALESCE(v_inv.max_uses, 1) THEN 'accepted' ELSE 'pending' END;

  UPDATE household_invitations
  SET use_count = v_new_use_count,
      status = v_next_status,
      accepted_at = NOW(),
      accepted_by = v_user_id
  WHERE id = v_inv.id;

  SELECT name INTO v_household FROM households WHERE id = v_inv.household_id;

  RETURN jsonb_build_object(
    'success', true,
    'already_member', false,
    'household_id', v_inv.household_id,
    'household_name', v_household.name,
    'role', v_inv.role
  );
END;
$$;

-- 7. Owner-only RPCs: remove_household_member & revoke_household_invitation
CREATE OR REPLACE FUNCTION public.remove_household_member(p_member_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target RECORD;
  v_caller_id UUID;
  v_owner_count INT;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_target FROM household_members WHERE id = p_member_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Member not found');
  END IF;

  IF NOT is_household_owner(v_target.household_id) THEN
    RAISE EXCEPTION 'Only household owners can remove members';
  END IF;

  IF v_target.role = 'Owner' THEN
    SELECT COUNT(*) INTO v_owner_count
    FROM household_members
    WHERE household_id = v_target.household_id AND role = 'Owner';
    IF v_owner_count <= 1 THEN
      RETURN jsonb_build_object('success', false, 'error', 'Cannot remove the last household Owner');
    END IF;
  END IF;

  DELETE FROM household_members WHERE id = p_member_id;

  RETURN jsonb_build_object('success', true, 'removed_member_id', p_member_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_household_invitation(p_invitation_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_inv FROM household_invitations WHERE id = p_invitation_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation not found');
  END IF;

  IF NOT is_household_owner(v_inv.household_id) THEN
    RAISE EXCEPTION 'Only household owners can revoke invitations';
  END IF;

  UPDATE household_invitations
  SET status = 'revoked'
  WHERE id = p_invitation_id AND status = 'pending';

  RETURN jsonb_build_object('success', true, 'revoked_id', p_invitation_id);
END;
$$;

-- 8. Configure REPLICA IDENTITY FULL & supabase_realtime publication
-- Required so INSERT, UPDATE, and DELETE events with household_id filters deliver complete row filters
ALTER TABLE households REPLICA IDENTITY FULL;
ALTER TABLE household_members REPLICA IDENTITY FULL;
ALTER TABLE household_invitations REPLICA IDENTITY FULL;
ALTER TABLE items REPLICA IDENTITY FULL;
ALTER TABLE meals REPLICA IDENTITY FULL;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOR tbl IN SELECT unnest(ARRAY['households', 'household_members', 'household_invitations', 'lists', 'items', 'recipes', 'meals'])
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
      END IF;
    END LOOP;
  END IF;
END $$;
