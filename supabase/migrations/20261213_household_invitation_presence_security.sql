-- Align household invitation RPCs with the client, harden membership roles,
-- and scope private realtime/presence channels to household members.

BEGIN;

-- Ensure invitation usage/metadata columns exist even if 20261209 was not applied yet.
ALTER TABLE public.household_invitations
  ADD COLUMN IF NOT EXISTS max_uses INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS use_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS invited_name TEXT;

-- Preserve the original household creator separately from mutable membership roles.
ALTER TABLE public.households
  ADD COLUMN IF NOT EXISTS owner_user_id UUID;

UPDATE public.households h
SET owner_user_id = (
  SELECT hm.user_id
  FROM public.household_members hm
  WHERE hm.household_id = h.id
    AND hm.role = 'Owner'
  ORDER BY hm.created_at ASC, hm.id ASC
  LIMIT 1
)
WHERE h.owner_user_id IS NULL;

CREATE OR REPLACE FUNCTION public.prevent_household_creator_reassignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id THEN
    RAISE EXCEPTION 'The original household owner cannot be reassigned';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_household_creator_reassignment ON public.households;
CREATE TRIGGER trg_prevent_household_creator_reassignment
  BEFORE UPDATE OF owner_user_id ON public.households
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_household_creator_reassignment();

-- Do not permit browser clients to create memberships directly.
DROP POLICY IF EXISTS "Users can create households" ON public.households;
CREATE POLICY "Households are created by trusted functions"
  ON public.households
  FOR INSERT
  TO authenticated
  WITH CHECK (FALSE);

DROP POLICY IF EXISTS "Users can insert their own membership or owners can add members"
  ON public.household_members;
DROP POLICY IF EXISTS "Only owners or security definer functions can insert members"
  ON public.household_members;
CREATE POLICY "Household membership is created by trusted functions"
  ON public.household_members
  FOR INSERT
  TO authenticated
  WITH CHECK (FALSE);

-- Preserve member self-leave and owner removal; the trigger below protects
-- the original creator and last remaining Owner against either path.
DROP POLICY IF EXISTS "Owners can remove members or users can leave"
  ON public.household_members;
CREATE POLICY "Members can leave or household Owners can remove members"
  ON public.household_members
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid() OR public.is_household_owner(household_id));

CREATE OR REPLACE FUNCTION public.protect_household_owners()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_original_owner_id UUID;
  v_owner_count INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.role IS NOT DISTINCT FROM OLD.role THEN
      RETURN NEW;
    END IF;
  END IF;

  IF OLD.role <> 'Owner' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  PERFORM 1
  FROM public.households
  WHERE id = OLD.household_id
  FOR UPDATE;

  SELECT owner_user_id INTO v_original_owner_id
  FROM public.households
  WHERE id = OLD.household_id;

  IF OLD.user_id = v_original_owner_id THEN
    RAISE EXCEPTION 'The original household Owner cannot be removed or demoted';
  END IF;

  SELECT COUNT(*) INTO v_owner_count
  FROM public.household_members
  WHERE household_id = OLD.household_id
    AND role = 'Owner';

  IF v_owner_count <= 1 THEN
    RAISE EXCEPTION 'Cannot remove or demote the last household Owner';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_household_owner_delete ON public.household_members;
CREATE TRIGGER trg_protect_household_owner_delete
  BEFORE DELETE ON public.household_members
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_household_owners();

DROP TRIGGER IF EXISTS trg_protect_household_owner_role ON public.household_members;
CREATE TRIGGER trg_protect_household_owner_role
  BEFORE UPDATE OF role ON public.household_members
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_household_owners();

-- Ensure new household records identify their creator from creation onward.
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
  v_user_id UUID := auth.uid();
  v_existing RECORD;
  v_household_id UUID;
  v_member_id UUID;
  v_list_id UUID;
  v_name TEXT;
  v_household_name TEXT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to create a household';
  END IF;

  SELECT hm.household_id, hm.id AS member_id, hm.role, h.name AS household_name
  INTO v_existing
  FROM public.household_members hm
  JOIN public.households h ON h.id = hm.household_id
  WHERE hm.user_id = v_user_id
  ORDER BY hm.created_at ASC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', TRUE,
      'already_exists', TRUE,
      'household_id', v_existing.household_id,
      'household_name', v_existing.household_name,
      'member_id', v_existing.member_id,
      'role', v_existing.role
    );
  END IF;

  v_household_name := NULLIF(TRIM(COALESCE(p_household_name, '')), '');
  IF v_household_name IS NULL THEN
    v_household_name := 'My Household';
  END IF;

  v_name := NULLIF(TRIM(COALESCE(p_owner_name, '')), '');
  IF v_name IS NULL THEN
    v_name := 'Household Owner';
  END IF;

  INSERT INTO public.households (name, owner_user_id)
  VALUES (v_household_name, v_user_id)
  RETURNING id INTO v_household_id;

  INSERT INTO public.household_members (
    household_id, user_id, name, role, avatar_url, initials
  ) VALUES (
    v_household_id,
    v_user_id,
    v_name,
    'Owner',
    p_avatar_url,
    UPPER(SUBSTRING(v_name FROM 1 FOR 2))
  )
  RETURNING id INTO v_member_id;

  INSERT INTO public.lists (household_id, name)
  VALUES (v_household_id, 'Main Kitchen List')
  RETURNING id INTO v_list_id;

  RETURN jsonb_build_object(
    'success', TRUE,
    'already_exists', FALSE,
    'household_id', v_household_id,
    'household_name', v_household_name,
    'member_id', v_member_id,
    'list_id', v_list_id,
    'role', 'Owner'
  );
END;
$$;

-- Remove every existing overload of the invitation RPCs cleanly (without CASCADE)
-- so PostgREST resolves the canonical p_raw_token signatures unambiguously.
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

  IF NOT public.is_household_owner(p_household_id) THEN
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

CREATE FUNCTION public.create_household_invitation(
  p_household_id UUID,
  p_raw_token TEXT,
  p_role TEXT DEFAULT 'Member',
  p_expires_in_days INTEGER DEFAULT 7,
  p_max_uses INTEGER DEFAULT 1,
  p_invited_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_invitation_id UUID;
  v_expires_at TIMESTAMPTZ;
  v_created_at TIMESTAMPTZ;
  v_days INTEGER;
  v_uses INTEGER;
  v_token_hash TEXT;
  v_clean_name TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT public.is_household_owner(p_household_id) THEN
    RAISE EXCEPTION 'Only household Owners can generate invitations';
  END IF;

  IF p_role IS NOT NULL AND p_role <> 'Member' THEN
    RAISE EXCEPTION 'Household invitations can only grant the Member role';
  END IF;

  v_token_hash := private.compute_invitation_token_hash(p_raw_token);
  v_days := LEAST(GREATEST(COALESCE(p_expires_in_days, 7), 1), 30);
  v_uses := LEAST(GREATEST(COALESCE(p_max_uses, 1), 1), 25);
  v_created_at := NOW();
  v_expires_at := v_created_at + make_interval(days => v_days);
  v_clean_name := NULLIF(TRIM(COALESCE(p_invited_name, '')), '');

  INSERT INTO public.household_invitations (
    household_id, inviter_id, token_hash, role, status, expires_at,
    max_uses, use_count, invited_name, created_at
  ) VALUES (
    p_household_id, auth.uid(), v_token_hash, 'Member', 'pending', v_expires_at,
    v_uses, 0, v_clean_name, v_created_at
  )
  RETURNING id INTO v_invitation_id;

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

CREATE FUNCTION public.get_invitation_info(p_raw_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_token_hash TEXT;
  v_inv RECORD;
  v_household_name TEXT;
  v_inviter_name TEXT;
BEGIN
  BEGIN
    v_token_hash := private.compute_invitation_token_hash(p_raw_token);
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('valid', FALSE, 'reason', 'not_found');
  END;

  SELECT * INTO v_inv
  FROM public.household_invitations
  WHERE token_hash = v_token_hash;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', FALSE, 'reason', 'not_found');
  END IF;

  IF v_inv.status = 'revoked' THEN
    RETURN jsonb_build_object('valid', FALSE, 'reason', 'revoked');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    UPDATE public.household_invitations
    SET status = 'expired'
    WHERE id = v_inv.id AND status = 'pending';
    RETURN jsonb_build_object('valid', FALSE, 'reason', 'expired');
  END IF;

  IF v_inv.status = 'accepted' OR v_inv.use_count >= v_inv.max_uses THEN
    RETURN jsonb_build_object('valid', FALSE, 'reason', 'already_accepted');
  END IF;

  IF v_inv.status <> 'pending' THEN
    RETURN jsonb_build_object('valid', FALSE, 'reason', v_inv.status);
  END IF;

  IF v_inv.role <> 'Member' THEN
    RETURN jsonb_build_object('valid', FALSE, 'reason', 'forbidden_role');
  END IF;

  SELECT name INTO v_household_name
  FROM public.households
  WHERE id = v_inv.household_id;

  SELECT name INTO v_inviter_name
  FROM public.household_members
  WHERE user_id = v_inv.inviter_id
    AND household_id = v_inv.household_id
  LIMIT 1;

  RETURN jsonb_build_object(
    'valid', TRUE,
    'household_id', v_inv.household_id,
    'household_name', COALESCE(v_household_name, 'Household'),
    'inviter_name', COALESCE(v_inviter_name, 'Household Owner'),
    'invited_name', v_inv.invited_name,
    'role', 'Member',
    'max_uses', v_inv.max_uses,
    'use_count', v_inv.use_count,
    'expires_at', v_inv.expires_at
  );
END;
$$;

CREATE FUNCTION public.accept_household_invitation(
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
  v_user_id UUID := auth.uid();
  v_existing RECORD;
  v_household_name TEXT;
  v_member_name TEXT;
  v_member_id UUID;
  v_next_use_count INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to accept invitation';
  END IF;

  BEGIN
    v_token_hash := private.compute_invitation_token_hash(p_raw_token);
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Invalid invitation link');
  END;

  SELECT * INTO v_inv
  FROM public.household_invitations
  WHERE token_hash = v_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Invalid invitation link');
  END IF;

  IF v_inv.status = 'revoked' THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Invitation has been revoked');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    UPDATE public.household_invitations
    SET status = 'expired'
    WHERE id = v_inv.id AND status = 'pending';
    RETURN jsonb_build_object('success', FALSE, 'error', 'Invitation has expired');
  END IF;

  IF v_inv.role <> 'Member' THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Owner-role invitations are not permitted');
  END IF;

  SELECT hm.role, h.name AS household_name
  INTO v_existing
  FROM public.household_members hm
  JOIN public.households h ON h.id = hm.household_id
  WHERE hm.household_id = v_inv.household_id
    AND hm.user_id = v_user_id;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', TRUE,
      'already_member', TRUE,
      'household_id', v_inv.household_id,
      'household_name', v_existing.household_name,
      'role', v_existing.role
    );
  END IF;

  IF v_inv.status <> 'pending' OR v_inv.use_count >= v_inv.max_uses THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Invitation has already been used');
  END IF;

  v_member_name := NULLIF(TRIM(COALESCE(p_member_name, '')), '');
  IF v_member_name IS NULL THEN
    v_member_name := COALESCE(NULLIF(TRIM(v_inv.invited_name), ''), 'Family Member');
  END IF;

  INSERT INTO public.household_members (
    household_id, user_id, name, role, avatar_url, initials
  ) VALUES (
    v_inv.household_id,
    v_user_id,
    v_member_name,
    'Member',
    p_avatar_url,
    UPPER(SUBSTRING(v_member_name FROM 1 FOR 2))
  )
  ON CONFLICT (household_id, user_id) DO NOTHING
  RETURNING id INTO v_member_id;

  IF v_member_id IS NULL THEN
    SELECT hm.role, h.name AS household_name
    INTO v_existing
    FROM public.household_members hm
    JOIN public.households h ON h.id = hm.household_id
    WHERE hm.household_id = v_inv.household_id
      AND hm.user_id = v_user_id;

    RETURN jsonb_build_object(
      'success', TRUE,
      'already_member', TRUE,
      'household_id', v_inv.household_id,
      'household_name', v_existing.household_name,
      'role', v_existing.role
    );
  END IF;

  v_next_use_count := v_inv.use_count + 1;
  UPDATE public.household_invitations
  SET use_count = v_next_use_count,
      status = CASE WHEN v_next_use_count >= v_inv.max_uses THEN 'accepted' ELSE 'pending' END,
      accepted_at = NOW(),
      accepted_by = v_user_id
  WHERE id = v_inv.id;

  SELECT name INTO v_household_name
  FROM public.households
  WHERE id = v_inv.household_id;

  RETURN jsonb_build_object(
    'success', TRUE,
    'already_member', FALSE,
    'household_id', v_inv.household_id,
    'household_name', v_household_name,
    'role', 'Member'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_household_member(p_member_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target RECORD;
  v_original_owner_id UUID;
  v_owner_count INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT hm.*, h.owner_user_id
  INTO v_target
  FROM public.household_members hm
  JOIN public.households h ON h.id = hm.household_id
  WHERE hm.id = p_member_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Member not found');
  END IF;

  IF NOT public.is_household_owner(v_target.household_id) THEN
    RAISE EXCEPTION 'Only household Owners can remove members';
  END IF;

  IF v_target.user_id = v_target.owner_user_id THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'The original household Owner cannot be removed');
  END IF;

  PERFORM 1
  FROM public.households
  WHERE id = v_target.household_id
  FOR UPDATE;

  IF v_target.role = 'Owner' THEN
    SELECT COUNT(*) INTO v_owner_count
    FROM public.household_members
    WHERE household_id = v_target.household_id
      AND role = 'Owner';

    IF v_owner_count <= 1 THEN
      RETURN jsonb_build_object('success', FALSE, 'error', 'Cannot remove the last household Owner');
    END IF;
  END IF;

  DELETE FROM public.household_members
  WHERE id = p_member_id;

  RETURN jsonb_build_object('success', TRUE, 'removed_member_id', p_member_id);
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

  SELECT * INTO v_inv
  FROM public.household_invitations
  WHERE id = p_invitation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Invitation not found');
  END IF;

  IF NOT public.is_household_owner(v_inv.household_id) THEN
    RAISE EXCEPTION 'Only household Owners can revoke invitations';
  END IF;

  IF v_inv.status <> 'pending' THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Invitation is no longer active');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    UPDATE public.household_invitations SET status = 'expired' WHERE id = v_inv.id;
    RETURN jsonb_build_object('success', FALSE, 'error', 'Invitation has expired');
  END IF;

  UPDATE public.household_invitations
  SET status = 'revoked'
  WHERE id = p_invitation_id;

  RETURN jsonb_build_object('success', TRUE, 'revoked_id', p_invitation_id);
END;
$$;

-- Members may view their household but cannot read invitation token hashes.
DROP POLICY IF EXISTS "Household members can view invitations" ON public.household_invitations;
DROP POLICY IF EXISTS "Household owners can insert invitations" ON public.household_invitations;
DROP POLICY IF EXISTS "Household owners can update invitations" ON public.household_invitations;
DROP POLICY IF EXISTS "Household owners can delete invitations" ON public.household_invitations;
CREATE POLICY "Only household Owners can view invitations"
  ON public.household_invitations
  FOR SELECT
  TO authenticated
  USING (public.is_household_owner(household_id));

REVOKE ALL ON TABLE public.household_invitations FROM PUBLIC, anon, authenticated;

-- Only trusted RPCs can read or mutate invitations.
REVOKE ALL ON FUNCTION public.get_household_invitations(UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_household_invitation(UUID, TEXT, TEXT, INTEGER, INTEGER, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_invitation_info(TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.accept_household_invitation(TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remove_household_member(UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_household_invitation(UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_household_with_owner(TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_household_invitations(UUID)
  TO authenticated;

GRANT EXECUTE ON FUNCTION public.create_household_invitation(UUID, TEXT, TEXT, INTEGER, INTEGER, TEXT)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_invitation_info(TEXT)
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_household_invitation(TEXT, TEXT, TEXT)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_household_member(UUID)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_household_invitation(UUID)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_household_with_owner(TEXT, TEXT, TEXT)
  TO authenticated;

-- Keep invitation rows out of Postgres Changes payloads; the client refreshes
-- the sanitized owner-only invitation list after create/revoke operations.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'household_invitations'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.household_invitations;
  END IF;
END;
$$;

-- Private Realtime/Presence topics are accessible only to authenticated
-- members of the household named by the topic.
ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Household members can use household realtime"
  ON realtime.messages;
CREATE POLICY "Household members can use household realtime"
  ON realtime.messages
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.household_members hm
      WHERE hm.user_id = auth.uid()
        AND 'household:' || hm.household_id::TEXT = realtime.topic()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.household_members hm
      WHERE hm.user_id = auth.uid()
        AND 'household:' || hm.household_id::TEXT = realtime.topic()
    )
  );

DROP POLICY IF EXISTS "Household realtime membership boundary" ON realtime.messages;
CREATE POLICY "Household realtime membership boundary"
  ON realtime.messages
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (
    realtime.topic() NOT LIKE 'household:%'
    OR EXISTS (
      SELECT 1
      FROM public.household_members hm
      WHERE hm.user_id = auth.uid()
        AND 'household:' || hm.household_id::TEXT = realtime.topic()
    )
  )
  WITH CHECK (
    realtime.topic() NOT LIKE 'household:%'
    OR EXISTS (
      SELECT 1
      FROM public.household_members hm
      WHERE hm.user_id = auth.uid()
        AND 'household:' || hm.household_id::TEXT = realtime.topic()
    )
  );

-- Force PostgREST to reload the canonical named-argument RPC signature.
NOTIFY pgrst, 'reload schema';

COMMIT;
