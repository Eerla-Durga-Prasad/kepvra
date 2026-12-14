-- Migration: 20261210_p0_invitation_security.sql
-- Purpose: P0 Invitation Security Remediation
--   1. Store server-side HMAC pepper in locked-down `private` schema (never exposed to browser clients).
--   2. Restrict `household_invitations` table access so ordinary Members cannot read credentials or `token_hash`.
--   3. Remove `household_invitations` from `supabase_realtime` replication (no `token_hash` broadcasts).
--   4. Provide Owner-only `get_household_invitations` RPC returning safe metadata only (without `token_hash`).
--   5. Rework `create_household_invitation`, `get_invitation_info`, and `accept_household_invitation`
--      to accept raw tokens and validate via server-side HMAC-SHA256 before lookup (stolen DB hashes fail).
--   6. Enforce Member-only invitation roles server-side (prevent Owner escalation via invitations).
--   7. Preserve expiry, max_uses, use_count, revocation, and atomic `FOR UPDATE` single/multi-use locking.
--
-- Non-destructive & Forward-only: Preserves all existing households, members, items, meals, recipes,
-- and existing invitation history without DROP TABLE, TRUNCATE, bulk DELETE, or CASCADE.

-- 1. Private schema & server-side pepper configuration (inaccessible to anon/authenticated roles)
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS private.invitation_config (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id = TRUE),
  pepper TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
REVOKE ALL ON TABLE private.invitation_config FROM PUBLIC, anon, authenticated;
ALTER TABLE private.invitation_config ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  SET LOCAL search_path = public, private, extensions;
  INSERT INTO private.invitation_config (id, pepper)
  VALUES (
    TRUE,
    COALESCE(
      NULLIF(current_setting('app.invitation_pepper', true), ''),
      encode(gen_random_bytes(32), 'hex')
    )
  )
  ON CONFLICT (id) DO NOTHING;
END $$;
-- Internal server-side token hashing helper (HMAC-SHA256 with server pepper)
CREATE OR REPLACE FUNCTION private.compute_invitation_token_hash(p_raw_token TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_pepper TEXT;
  v_clean_token TEXT;
BEGIN
  v_clean_token := TRIM(COALESCE(p_raw_token, ''));
  IF length(v_clean_token) < 32 THEN
    RAISE EXCEPTION 'Invalid invitation token format';
  END IF;

  SELECT COALESCE(
    NULLIF(current_setting('app.invitation_pepper', true), ''),
    pepper
  )
  INTO v_pepper
  FROM private.invitation_config
  WHERE id = TRUE;

  IF v_pepper IS NULL OR length(v_pepper) < 16 THEN
    RAISE EXCEPTION 'Invitation pepper secret is not configured';
  END IF;

  RETURN encode(
    hmac(convert_to(v_clean_token, 'utf8'), convert_to(v_pepper, 'utf8'), 'sha256'),
    'hex'
  );
END;
$$;
REVOKE ALL ON FUNCTION private.compute_invitation_token_hash(TEXT) FROM PUBLIC, anon, authenticated;
-- 2. Remove `household_invitations` from Realtime publication so `token_hash` is never broadcast
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'household_invitations'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.household_invitations;
  END IF;
END $$;
-- 3. Lock down direct table access & RLS policies on `household_invitations`
-- All legitimate reads/writes go strictly through authorized SECURITY DEFINER RPCs.
DROP POLICY IF EXISTS "Household members can view invitations" ON public.household_invitations;
DROP POLICY IF EXISTS "Only household owners can view invitations" ON public.household_invitations;
CREATE POLICY "Only household owners can view invitations"
  ON public.household_invitations FOR SELECT
  USING (is_household_owner(household_id));
DROP POLICY IF EXISTS "Household owners can insert invitations" ON public.household_invitations;
CREATE POLICY "Household owners can insert invitations"
  ON public.household_invitations FOR INSERT
  WITH CHECK (is_household_owner(household_id) AND role = 'Member');
DROP POLICY IF EXISTS "Household owners can update invitations" ON public.household_invitations;
CREATE POLICY "Household owners can update invitations"
  ON public.household_invitations FOR UPDATE
  USING (is_household_owner(household_id))
  WITH CHECK (is_household_owner(household_id));
DROP POLICY IF EXISTS "Household owners can delete invitations" ON public.household_invitations;
CREATE POLICY "Household owners can delete invitations"
  ON public.household_invitations FOR DELETE
  USING (is_household_owner(household_id));
-- Prevent direct browser SELECT/INSERT/UPDATE/DELETE queries from ever reading `token_hash`
REVOKE ALL ON TABLE public.household_invitations FROM PUBLIC, anon, authenticated;
-- 4. Drop superseded RPC signatures cleanly without CASCADE before creating raw-token RPCs
DROP FUNCTION IF EXISTS public.create_household_invitation(UUID, TEXT, TEXT, INT);
DROP FUNCTION IF EXISTS public.create_household_invitation(UUID, TEXT, TEXT, INT, INT, TEXT);
DROP FUNCTION IF EXISTS public.get_invitation_info(TEXT);
DROP FUNCTION IF EXISTS public.accept_household_invitation(TEXT, TEXT, TEXT);
-- 5. Owner-only RPC: get_household_invitations (safe metadata only — NEVER exposes token_hash)
CREATE OR REPLACE FUNCTION public.get_household_invitations(p_household_id UUID)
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
  FROM public.household_invitations inv
  WHERE inv.household_id = p_household_id;

  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_household_invitations(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_household_invitations(UUID) TO authenticated;
-- 6. Owner-only RPC: create_household_invitation
-- Accepts raw CSPRNG token from Owner, hashes server-side with pepper, enforces Member-only role.
CREATE OR REPLACE FUNCTION public.create_household_invitation(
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
  v_created_at TIMESTAMPTZ;
  v_days INT;
  v_uses INT;
  v_token_hash TEXT;
  v_clean_name TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT role INTO v_inviter_role
  FROM public.household_members
  WHERE household_id = p_household_id AND user_id = auth.uid();

  IF v_inviter_role IS NULL OR v_inviter_role <> 'Owner' THEN
    RAISE EXCEPTION 'Only household owners can generate invitations';
  END IF;

  -- Strictly block Owner-role invitation creation (prevent privilege escalation)
  IF COALESCE(p_role, 'Member') <> 'Member' THEN
    RAISE EXCEPTION 'Owner-role invitations are not permitted';
  END IF;

  v_token_hash := private.compute_invitation_token_hash(p_raw_token);
  v_days := LEAST(GREATEST(COALESCE(p_expires_in_days, 7), 1), 30);
  v_uses := LEAST(GREATEST(COALESCE(p_max_uses, 1), 1), 25);
  v_created_at := NOW();
  v_expires_at := v_created_at + (v_days || ' days')::INTERVAL;
  v_clean_name := NULLIF(TRIM(COALESCE(p_invited_name, '')), '');

  INSERT INTO public.household_invitations (
    household_id,
    inviter_id,
    token_hash,
    role,
    status,
    expires_at,
    max_uses,
    use_count,
    invited_name,
    created_at
  ) VALUES (
    p_household_id,
    auth.uid(),
    v_token_hash,
    'Member',
    'pending',
    v_expires_at,
    v_uses,
    0,
    v_clean_name,
    v_created_at
  )
  RETURNING id INTO v_invitation_id;

  -- Return safe metadata only (never token_hash)
  RETURN jsonb_build_object(
    'id', v_invitation_id,
    'household_id', p_household_id,
    'inviter_id', auth.uid(),
    'invited_name', v_clean_name,
    'role', 'Member',
    'status', 'pending',
    'max_uses', v_uses,
    'use_count', 0,
    'expires_at', v_expires_at,
    'created_at', v_created_at
  );
END;
$$;
REVOKE ALL ON FUNCTION public.create_household_invitation(UUID, TEXT, TEXT, INT, INT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_household_invitation(UUID, TEXT, TEXT, INT, INT, TEXT) TO authenticated;
-- 7. Public Invite Preview RPC: get_invitation_info
-- Accepts raw token only; hashes with server pepper so stolen DB hashes never match.
CREATE OR REPLACE FUNCTION public.get_invitation_info(p_raw_token TEXT)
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
  FROM public.household_invitations
  WHERE token_hash = v_token_hash;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'not_found');
  END IF;

  IF v_inv.status = 'revoked' THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'revoked');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    UPDATE public.household_invitations SET status = 'expired' WHERE id = v_inv.id;
    RETURN jsonb_build_object('valid', false, 'reason', 'expired');
  END IF;

  IF v_inv.status = 'accepted' OR COALESCE(v_inv.use_count, 0) >= COALESCE(v_inv.max_uses, 1) THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'already_accepted');
  END IF;

  IF v_inv.status <> 'pending' THEN
    RETURN jsonb_build_object('valid', false, 'reason', v_inv.status);
  END IF;

  IF v_inv.role <> 'Member' THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'forbidden_role');
  END IF;

  SELECT name INTO v_household FROM public.households WHERE id = v_inv.household_id;
  SELECT name INTO v_inviter
  FROM public.household_members
  WHERE user_id = v_inv.inviter_id AND household_id = v_inv.household_id
  LIMIT 1;

  RETURN jsonb_build_object(
    'valid', true,
    'household_name', COALESCE(v_household.name, 'Household'),
    'inviter_name', COALESCE(v_inviter.name, 'Family Member'),
    'invited_name', v_inv.invited_name,
    'role', v_inv.role,
    'max_uses', COALESCE(v_inv.max_uses, 1),
    'use_count', COALESCE(v_inv.use_count, 0),
    'expires_at', v_inv.expires_at
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_invitation_info(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_invitation_info(TEXT) TO anon, authenticated;
-- 8. Authenticated Acceptance RPC: accept_household_invitation
-- Validates raw token with server pepper, acquires FOR UPDATE row lock for concurrency safety,
-- enforces expiry, revocation, max_uses, Member-only role, and prevents duplicate memberships.
CREATE OR REPLACE FUNCTION public.accept_household_invitation(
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
  v_new_use_count INT;
  v_next_status TEXT;
  v_updated_id UUID;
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

  -- Lock invitation row to prevent concurrent acceptance exceeding max_uses
  SELECT * INTO v_inv
  FROM public.household_invitations
  WHERE token_hash = v_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid invitation link');
  END IF;

  IF v_inv.status = 'revoked' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation has been revoked');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    UPDATE public.household_invitations SET status = 'expired' WHERE id = v_inv.id;
    RETURN jsonb_build_object('success', false, 'error', 'Invitation has expired');
  END IF;

  IF v_inv.role <> 'Member' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Owner-role invitations are not permitted');
  END IF;

  -- Prevent duplicate household membership
  SELECT * INTO v_existing_member
  FROM public.household_members
  WHERE household_id = v_inv.household_id AND user_id = v_user_id;

  IF FOUND THEN
    SELECT name INTO v_household FROM public.households WHERE id = v_inv.household_id;
    RETURN jsonb_build_object(
      'success', true,
      'already_member', true,
      'household_id', v_inv.household_id,
      'household_name', v_household.name,
      'role', v_existing_member.role
    );
  END IF;

  IF v_inv.status <> 'pending' OR COALESCE(v_inv.use_count, 0) >= COALESCE(v_inv.max_uses, 1) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation has already been used');
  END IF;

  v_name := TRIM(COALESCE(p_member_name, ''));
  IF v_name = '' THEN
    v_name := COALESCE(NULLIF(TRIM(v_inv.invited_name), ''), 'Family Member');
  END IF;

  v_initials := UPPER(SUBSTRING(v_name FROM 1 FOR 2));

  v_new_use_count := COALESCE(v_inv.use_count, 0) + 1;
  v_next_status := CASE
    WHEN v_new_use_count >= COALESCE(v_inv.max_uses, 1) THEN 'accepted'
    ELSE 'pending'
  END;

  UPDATE public.household_invitations
  SET use_count = v_new_use_count,
      status = v_next_status,
      accepted_at = NOW(),
      accepted_by = v_user_id
  WHERE id = v_inv.id
    AND status = 'pending'
    AND COALESCE(use_count, 0) < COALESCE(max_uses, 1)
  RETURNING id INTO v_updated_id;

  IF v_updated_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation has already been used');
  END IF;

  INSERT INTO public.household_members (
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
  ON CONFLICT (household_id, user_id) DO NOTHING;

  SELECT name INTO v_household FROM public.households WHERE id = v_inv.household_id;

  RETURN jsonb_build_object(
    'success', true,
    'already_member', false,
    'household_id', v_inv.household_id,
    'household_name', v_household.name,
    'role', 'Member'
  );
END;
$$;
REVOKE ALL ON FUNCTION public.accept_household_invitation(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_household_invitation(TEXT, TEXT, TEXT) TO authenticated;
-- Tighten permissions on revoke_household_invitation as well
REVOKE ALL ON FUNCTION public.revoke_household_invitation(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_household_invitation(UUID) TO authenticated;
