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

export const PENDING_INVITE_STORAGE_KEY = 'kepvra_pending_invite_token';

export function persistPendingInviteFromRedirect(redirect: string | null): string | null {
  if (!redirect || typeof window === 'undefined') return null;

  try {
    const parsed = new URL(redirect, window.location.origin);
    if (parsed.origin !== window.location.origin || parsed.pathname !== '/join') return null;

    const token = parsed.searchParams.get('token') || parsed.searchParams.get('invite');
    if (!token?.trim()) return null;

    try {
      window.sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, token.trim());
    } catch {
      // The callback URL remains available to restore the token if storage is unavailable.
    }
    return token.trim();
  } catch {
    return null;
  }
}

/**
 * Resolves the active application origin for invitation and auth redirect URLs.
 * Prefers the live browser origin (`window.location.origin`) so localhost, Vercel
 * Preview, and production environments always target their matching backend.
 */
export function getAppBaseUrl(): string {
  if (
    typeof window !== 'undefined' &&
    window.location?.origin &&
    window.location.origin !== 'null'
  ) {
    return window.location.origin.replace(/\/$/, '');
  }

  const envUrl = import.meta.env.VITE_APP_URL;
  if (envUrl && typeof envUrl === 'string' && envUrl.trim()) {
    return envUrl.trim().replace(/\/$/, '');
  }

  return '';
}

export function normalizeInvitationMetadataRows(
  rows: unknown,
  localExisting: HouseholdInvitation[] = []
): HouseholdInvitation[] {
  if (!Array.isArray(rows)) return [];
  const localTokenMap = new Map(
    localExisting.filter((i) => i.token).map((i) => [i.id, i.token])
  );

  return rows.map((raw) => {
    const row = (raw ?? {}) as Record<string, unknown>;
    const id = String(row.id);
    return {
      id,
      household_id: String(row.household_id),
      inviter_id: String(row.inviter_id),
      token: localTokenMap.get(id) || '',
      token_hash: '',
      invited_name: row.invited_name ? String(row.invited_name) : undefined,
      role: row.role === 'Owner' ? 'Owner' : 'Member',
      status: (row.status as HouseholdInvitation['status']) || 'pending',
      max_uses: typeof row.max_uses === 'number' ? row.max_uses : 1,
      use_count: typeof row.use_count === 'number' ? row.use_count : 0,
      expires_at: String(row.expires_at),
      created_at: String(row.created_at),
      accepted_at: row.accepted_at ? String(row.accepted_at) : undefined,
      accepted_by: row.accepted_by ? String(row.accepted_by) : undefined,
    };
  });
}

/**
 * Generates a cryptographically strong, unguessable random token.
 */
export function generateSecureToken(): string {
  if (typeof crypto === 'undefined' || !crypto.getRandomValues) {
    throw new Error('Secure invitation links require a cryptographically secure browser.');
  }

  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Computes SHA-256 hash of the token for secure database storage and lookup.
 */
export async function hashToken(token: string): Promise<string> {
  const trimmed = token.trim();
  if (!trimmed) {
    throw new Error('Invitation token is required.');
  }
  if (typeof crypto === 'undefined' || !crypto.subtle?.digest) {
    throw new Error('Secure invitation validation requires Web Crypto.');
  }

  const msgBuffer = new TextEncoder().encode(trimmed);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export class InvitationService {
  // In-memory peppered index for offline simulation mode only (never stored in Dexie or sent to Supabase)
  private readonly localSimulationPepper = generateSecureToken();
  private readonly localHashToInviteId = new Map<string, string>();
  private readonly activeInviteTokens = new Map<
    string,
    { inviterId: string; token: string; expiresAt: string }
  >();

  private async computeLocalPepperedHash(rawToken: string): Promise<string> {
    return hashToken(`${this.localSimulationPepper}:${rawToken.trim()}`);
  }

  /**
   * Generates a new invitation for a household.
   */
  public async createInvitation(params: {
    householdId: string;
    inviterId: string;
    role?: 'Member';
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

    if ((role as string) !== 'Member') {
      throw new Error('Household invitations can only grant the Member role.');
    }

    const token = generateSecureToken();
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString();
    const now = new Date().toISOString();
    const id = generateUUID();

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('create_household_invitation', {
        p_household_id: householdId,
        p_raw_token: token,
        p_role: role,
        p_expires_in_days: expiresInDays,
        p_max_uses: maxUses,
        p_invited_name: invitedName?.trim() || null,
      });

      if (error) {
        throw new Error(`Failed to create cloud invitation: ${error.message}`);
      }

      const response = data as {
        id?: string;
        expires_at?: string;
        max_uses?: number;
      } | null;
      if (!response?.id || !response.expires_at) {
        throw new Error('Invitation service returned an incomplete response.');
      }

      const returnedId = response.id;
      const returnedExpiresAt = response.expires_at;

      await db.household_invitations.put({
        id: returnedId,
        household_id: householdId,
        inviter_id: inviterId,
        token: '',
        token_hash: '',
        invited_name: invitedName?.trim() || undefined,
        role: 'Member',
        status: 'pending',
        max_uses: response.max_uses ?? maxUses,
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

    // Local / Offline Simulation Mode (Dexie): keep peppered digest only in memory
    const localPepperedHash = await this.computeLocalPepperedHash(token);
    this.localHashToInviteId.set(localPepperedHash, id);

    const invitationRecord: HouseholdInvitation = {
      id,
      household_id: householdId,
      inviter_id: inviterId,
      token: '',
      token_hash: '',
      invited_name: invitedName?.trim() || undefined,
      role: 'Member',
      status: 'pending',
      max_uses: maxUses,
      use_count: 0,
      expires_at: expiresAt,
      created_at: now,
    };

    await db.household_invitations.put(invitationRecord);
    this.activeInviteTokens.set(householdId, {
      inviterId,
      token,
      expiresAt,
    });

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
      const { data, error } = await supabase.rpc('get_household_invitations', {
        p_household_id: householdId,
      });

      if (error) {
        throw new Error(`Failed to list household invitations: ${error.message}`);
      }

      const localExisting = await db.household_invitations
        .where('household_id')
        .equals(householdId)
        .toArray();
      const mapped = normalizeInvitationMetadataRows(data, localExisting);
      if (mapped.length > 0) {
        await db.household_invitations.bulkPut(mapped);
      }
      return mapped;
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
        return { success: false, error: error.message };
      }
      const response = data as { success?: boolean; error?: string } | null;
      if (!response?.success) {
        return {
          success: false,
          error: response?.error || 'Could not revoke invitation',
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
      const active = this.activeInviteTokens.get(householdId);
      if (active && active.inviterId === inviterId && active.expiresAt > now) {
        const info = await this.getInvitationInfo(active.token);
        if (info.valid) {
          return `${getAppBaseUrl()}/join?token=${encodeURIComponent(active.token)}`;
        }
        this.activeInviteTokens.delete(householdId);
      }

      const created = await this.createInvitation({ householdId, inviterId });
      this.activeInviteTokens.set(householdId, {
        inviterId,
        token: created.token,
        expiresAt: created.expiresAt,
      });
      return created.inviteUrl;
    }

    const active = this.activeInviteTokens.get(householdId);
    if (active && active.inviterId === inviterId && active.expiresAt > now) {
      const info = await this.getInvitationInfo(active.token);
      if (info.valid) {
        return `${getAppBaseUrl()}/join?token=${encodeURIComponent(active.token)}`;
      }
      this.activeInviteTokens.delete(householdId);
    }

    const created = await this.createInvitation({ householdId, inviterId });
    this.activeInviteTokens.set(householdId, {
      inviterId,
      token: created.token,
      expiresAt: created.expiresAt,
    });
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

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('get_invitation_info', {
        p_raw_token: cleanToken,
      });

      if (error) {
        return { valid: false, reason: error.message };
      }

      return data as InvitationDetails;
    }

    // Local simulation validation via in-memory peppered digest
    const now = new Date().toISOString();
    const localPepperedHash = await this.computeLocalPepperedHash(cleanToken);
    const invId = this.localHashToInviteId.get(localPepperedHash);
    const inv = invId ? await db.household_invitations.get(invId) : undefined;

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
      role: 'Member',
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

    if (!cleanToken) {
      return { success: false, error: 'Invalid invitation link.' };
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('accept_household_invitation', {
        p_raw_token: cleanToken,
        p_member_name: memberName,
        p_avatar_url: avatarUrl || null,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      return data as AcceptInvitationResult;
    }

    // Local / Offline Simulation mode acceptance via in-memory peppered digest
    const now = new Date().toISOString();
    const localPepperedHash = await this.computeLocalPepperedHash(cleanToken);
    const invId = this.localHashToInviteId.get(localPepperedHash);
    const inv = invId ? await db.household_invitations.get(invId) : undefined;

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
      role: 'Member',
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
      role: 'Member',
    };
  }
}

export const invitationService = new InvitationService();
