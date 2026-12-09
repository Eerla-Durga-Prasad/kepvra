import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { db } from '../db/database';
import { HouseholdInvitation, HouseholdMember } from '../sync/types';
import { generateUUID } from '../sync/outbox';

export interface InvitationDetails {
  valid: boolean;
  reason?: string;
  household_id?: string;
  household_name?: string;
  inviter_name?: string;
  invited_name?: string;
  role?: 'Owner' | 'Member';
  max_uses?: number;
  use_count?: number;
  expires_at?: string;
}

export interface AcceptInvitationResult {
  success: boolean;
  already_member?: boolean;
  error?: string;
  household_id?: string;
  household_name?: string;
  role?: 'Owner' | 'Member';
}

/**
 * Resolves the canonical public app URL based on environment or window location.
 * Never hardcodes localhost or fixed slugs.
 */
export function getAppBaseUrl(): string {
  const envUrl = import.meta.env.VITE_APP_URL;
  if (envUrl && typeof envUrl === 'string' && envUrl.trim()) {
    return envUrl.trim().replace(/\/$/, '');
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/$/, '');
  }

  return 'https://kept.app';
}

/**
 * Generates a cryptographically strong, unguessable random token.
 */
export function generateSecureToken(): string {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return `${Date.now()}_${Math.random().toString(36).substring(2, 15)}_${Math.random().toString(36).substring(2, 15)}`;
}

/**
 * Computes SHA-256 hash of the token for secure database storage and lookup.
 */
export async function hashToken(token: string): Promise<string> {
  const trimmed = token.trim();
  if (typeof crypto !== 'undefined' && crypto.subtle && crypto.subtle.digest) {
    try {
      const msgBuffer = new TextEncoder().encode(trimmed);
      const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      // Fallback below
    }
  }

  // Pure JS DJB2/FNV-like deterministic fallback if WebCrypto subtle is unavailable in test runner
  let hash = 0x811c9dc5;
  for (let i = 0; i < trimmed.length; i++) {
    hash ^= trimmed.charCodeAt(i);
    hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
  }
  return `hash_${Math.abs(hash).toString(16)}_${trimmed.substring(0, 8)}`;
}

export class InvitationService {
  /**
   * Generates a new invitation for a household.
   */
  public async createInvitation(params: {
    householdId: string;
    inviterId: string;
    role?: 'Owner' | 'Member';
    expiresInDays?: number;
    maxUses?: number;
    invitedName?: string;
  }): Promise<{
    token: string;
    inviteUrl: string;
    expiresAt: string;
    id: string;
  }> {
    const {
      householdId,
      inviterId,
      role = 'Member',
      expiresInDays = 7,
      maxUses = 1,
      invitedName,
    } = params;

    if (!householdId) {
      throw new Error('Household ID is required to create an invitation.');
    }

    const token = generateSecureToken();
    const tokenHash = await hashToken(token);
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString();
    const now = new Date().toISOString();
    const id = generateUUID();

    if (isSupabaseConfigured && supabase) {
      let { data, error } = await supabase.rpc('create_household_invitation', {
        p_household_id: householdId,
        p_token_hash: tokenHash,
        p_role: role,
        p_expires_in_days: expiresInDays,
        p_max_uses: maxUses,
        p_invited_name: invitedName?.trim() || null,
      });

      // Graceful fallback if the remote SQL RPC is still on the 4-argument signature
      if (error && error.message?.includes('p_max_uses')) {
        const fallbackRes = await supabase.rpc('create_household_invitation', {
          p_household_id: householdId,
          p_token_hash: tokenHash,
          p_role: role,
          p_expires_in_days: expiresInDays,
        });
        data = fallbackRes.data;
        error = fallbackRes.error;
      }

      if (error) {
        throw new Error(`Failed to create cloud invitation: ${error.message}`);
      }

      const returnedId = (data as { id?: string })?.id || id;
      const returnedExpiresAt = (data as { expires_at?: string })?.expires_at || expiresAt;

      await db.household_invitations.put({
        id: returnedId,
        household_id: householdId,
        inviter_id: inviterId,
        token,
        token_hash: tokenHash,
        invited_name: invitedName?.trim() || undefined,
        role,
        status: 'pending',
        max_uses: maxUses,
        use_count: 0,
        expires_at: returnedExpiresAt,
        created_at: now,
      });

      return {
        id: returnedId,
        token,
        inviteUrl: `${getAppBaseUrl()}/join?token=${token}`,
        expiresAt: returnedExpiresAt,
      };
    }

    // Local / Offline Simulation Mode (Dexie)
    const invitationRecord: HouseholdInvitation = {
      id,
      household_id: householdId,
      inviter_id: inviterId,
      token,
      token_hash: tokenHash,
      invited_name: invitedName?.trim() || undefined,
      role,
      status: 'pending',
      max_uses: maxUses,
      use_count: 0,
      expires_at: expiresAt,
      created_at: now,
    };

    await db.household_invitations.put(invitationRecord);

    return {
      id,
      token,
      inviteUrl: `${getAppBaseUrl()}/join?token=${token}`,
      expiresAt,
    };
  }

  public async listInvitations(householdId: string): Promise<HouseholdInvitation[]> {
    if (!householdId) return [];

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('household_invitations')
        .select('*')
        .eq('household_id', householdId)
        .order('created_at', { ascending: false });

      if (!error && data) {
        const localExisting = await db.household_invitations
          .where('household_id')
          .equals(householdId)
          .toArray();
        const localTokenMap = new Map(
          localExisting.filter((i) => i.token).map((i) => [i.id, i.token])
        );

        const mapped: HouseholdInvitation[] = data.map((row) => ({
          id: String(row.id),
          household_id: String(row.household_id),
          inviter_id: String(row.inviter_id),
          token: localTokenMap.get(String(row.id)) || '',
          token_hash: String(row.token_hash || ''),
          invited_name: row.invited_name ? String(row.invited_name) : undefined,
          role: row.role === 'Owner' ? 'Owner' : 'Member',
          status: (row.status as HouseholdInvitation['status']) || 'pending',
          max_uses: typeof row.max_uses === 'number' ? row.max_uses : 1,
          use_count: typeof row.use_count === 'number' ? row.use_count : 0,
          expires_at: String(row.expires_at),
          created_at: String(row.created_at),
          accepted_at: row.accepted_at ? String(row.accepted_at) : undefined,
          accepted_by: row.accepted_by ? String(row.accepted_by) : undefined,
        }));
        await db.household_invitations.bulkPut(mapped);
        return mapped;
      }
    }

    return await db.household_invitations
      .where('household_id')
      .equals(householdId)
      .toArray();
  }

  public async revokeInvitation(
    invitationId: string
  ): Promise<{ success: boolean; error?: string }> {
    if (!invitationId) {
      return { success: false, error: 'Missing invitation ID' };
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('revoke_household_invitation', {
        p_invitation_id: invitationId,
      });

      if (error) {
        // Fallback to direct owner RLS update if custom RPC isn't deployed yet
        const { error: updateErr } = await supabase
          .from('household_invitations')
          .update({ status: 'revoked' })
          .eq('id', invitationId);
        if (updateErr) {
          return { success: false, error: updateErr.message };
        }
      } else if ((data as { success?: boolean; error?: string })?.success === false) {
        return {
          success: false,
          error: (data as { error?: string }).error || 'Could not revoke invitation',
        };
      }
    }

    await db.household_invitations.update(invitationId, { status: 'revoked' });
    return { success: true };
  }

  /**
   * Retrieves an existing pending invitation link or generates a fresh one.
   */
  public async getOrCreateActiveInviteLink(householdId: string, inviterId: string): Promise<string> {
    const now = new Date().toISOString();

    if (isSupabaseConfigured && supabase) {
      // In cloud mode, because token_hash is stored as a one-way cryptographic hash
      // to protect link integrity, we generate a fresh link when the owner requests to share.
      const fresh = await this.createInvitation({ householdId, inviterId });
      return fresh.inviteUrl;
    }

    // Local Dexie search
    const existing = await db.household_invitations
      .where('household_id')
      .equals(householdId)
      .filter((inv) => inv.status === 'pending' && inv.expires_at > now)
      .first();

    if (existing && existing.token) {
      return `${getAppBaseUrl()}/join?token=${existing.token}`;
    }

    const created = await this.createInvitation({ householdId, inviterId });
    return created.inviteUrl;
  }

  /**
   * Validates invitation token and retrieves public details for the invitee screen.
   */
  public async getInvitationInfo(token: string): Promise<InvitationDetails> {
    if (!token || !token.trim()) {
      return { valid: false, reason: 'missing_token' };
    }

    const cleanToken = token.trim();
    const tokenHash = await hashToken(cleanToken);

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('get_invitation_info', {
        p_token_hash: tokenHash,
      });

      if (error) {
        return { valid: false, reason: error.message };
      }

      return data as InvitationDetails;
    }

    // Local Dexie validation
    const now = new Date().toISOString();
    const inv = await db.household_invitations
      .filter((i) => i.token === cleanToken || i.token_hash === tokenHash)
      .first();

    if (!inv) {
      return { valid: false, reason: 'not_found' };
    }

    if (inv.status === 'revoked') {
      return { valid: false, reason: 'revoked' };
    }

    if (inv.status === 'accepted' || (inv.max_uses && (inv.use_count ?? 0) >= inv.max_uses)) {
      return { valid: false, reason: 'already_accepted' };
    }

    if (inv.expires_at <= now) {
      await db.household_invitations.update(inv.id, { status: 'expired' });
      return { valid: false, reason: 'expired' };
    }

    const household = await db.households.get(inv.household_id);
    const inviter = await db.household_members
      .where('user_id')
      .equals(inv.inviter_id)
      .first();

    return {
      valid: true,
      household_id: inv.household_id,
      household_name: household?.name || 'Shared Household',
      inviter_name: inviter?.name || 'Household Owner',
      invited_name: inv.invited_name,
      role: inv.role,
      max_uses: inv.max_uses ?? 1,
      use_count: inv.use_count ?? 0,
      expires_at: inv.expires_at,
    };
  }

  /**
   * Accepts invitation for the authenticated user and creates their household membership record.
   */
  public async acceptInvitation(params: {
    token: string;
    userId: string;
    memberName: string;
    avatarUrl?: string;
  }): Promise<AcceptInvitationResult> {
    const { token, userId, memberName, avatarUrl } = params;
    const cleanToken = token.trim();
    const tokenHash = await hashToken(cleanToken);

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('accept_household_invitation', {
        p_token_hash: tokenHash,
        p_member_name: memberName,
        p_avatar_url: avatarUrl || null,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      return data as AcceptInvitationResult;
    }

    // Local / Offline Simulation mode acceptance
    const now = new Date().toISOString();
    const inv = await db.household_invitations
      .filter((i) => i.token === cleanToken || i.token_hash === tokenHash)
      .first();

    if (!inv) {
      return { success: false, error: 'Invalid invitation link.' };
    }

    if (inv.expires_at <= now) {
      await db.household_invitations.update(inv.id, { status: 'expired' });
      return { success: false, error: 'This invitation has expired.' };
    }

    if (inv.status === 'revoked') {
      return { success: false, error: 'This invitation has been revoked.' };
    }

    // Check if user is already a member
    const existing = await db.household_members
      .where('household_id')
      .equals(inv.household_id)
      .filter((m) => m.user_id === userId)
      .first();

    const household = await db.households.get(inv.household_id);
    const householdName = household?.name || 'Shared Household';

    if (existing) {
      return {
        success: true,
        already_member: true,
        household_id: inv.household_id,
        household_name: householdName,
        role: existing.role,
      };
    }

    const maxUses = inv.max_uses ?? 1;
    const currentUses = inv.use_count ?? 0;

    if (inv.status !== 'pending' || currentUses >= maxUses) {
      return { success: false, error: 'This invitation has already been used.' };
    }

    const trimmedName = memberName.trim() || 'Family Member';
    const initials = trimmedName
      .split(/\s+/)
      .map((p) => p[0])
      .join('')
      .toUpperCase()
      .substring(0, 2) || 'FM';

    const newMember: HouseholdMember = {
      id: generateUUID(),
      household_id: inv.household_id,
      user_id: userId,
      name: trimmedName,
      role: inv.role,
      avatar_url: avatarUrl,
      initials,
      created_at: now,
    };

    const nextUses = currentUses + 1;
    const exhausted = nextUses >= maxUses;

    await db.transaction('rw', [db.household_members, db.household_invitations], async () => {
      await db.household_members.add(newMember);
      await db.household_invitations.update(inv.id, {
        status: exhausted ? 'accepted' : 'pending',
        use_count: nextUses,
        accepted_at: now,
        accepted_by: userId,
      });
    });

    return {
      success: true,
      already_member: false,
      household_id: inv.household_id,
      household_name: householdName,
      role: inv.role,
    };
  }
}

export const invitationService = new InvitationService();
