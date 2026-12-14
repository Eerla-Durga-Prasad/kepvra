import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Household, HouseholdInvitation, HouseholdMember } from '../sync/types';

const { cloudState, rpcMock } = vi.hoisted(() => {
  const state = {
    invitations: [] as Array<Record<string, unknown>>,
    members: [] as Array<Record<string, unknown>>,
    household: {
      id: 'hh_staging_1',
      name: 'Prasad Kitchen',
      created_at: '2026-12-10T00:00:00.000Z',
    },
    currentUserId: 'usr_owner',
    rawTokenToInviteId: new Map<string, string>(),
    directTableQueries: [] as string[],
  };

  const rpc = vi.fn(async (fnName: string, args: Record<string, unknown>) => {
    if (fnName === 'create_household_invitation') {
      if ('p_token_hash' in args || !('p_raw_token' in args)) {
        return { data: null, error: { message: 'Expected p_raw_token without p_token_hash' } };
      }

      const rawToken = String(args.p_raw_token || '');
      const id = `inv_${state.invitations.length + 1}`;
      const createdAt = new Date().toISOString();
      const expiresAt = new Date(
        Date.now() + Number(args.p_expires_in_days || 7) * 86400_000
      ).toISOString();
      const record = {
        id,
        household_id: args.p_household_id,
        inviter_id: state.currentUserId,
        invited_name: args.p_invited_name ?? null,
        role: 'Member',
        status: 'pending',
        max_uses: Number(args.p_max_uses || 1),
        use_count: 0,
        expires_at: expiresAt,
        created_at: createdAt,
        accepted_at: null,
        accepted_by: null,
      };
      state.invitations.push(record);
      state.rawTokenToInviteId.set(rawToken, id);
      return { data: record, error: null };
    }

    if (fnName === 'get_household_invitations') {
      const caller = state.members.find(
        (m) => m.household_id === args.p_household_id && m.user_id === state.currentUserId
      );
      if (!caller || caller.role !== 'Owner') {
        return { data: null, error: { message: 'Only household owners can view invitations' } };
      }
      const rows = state.invitations.filter((inv) => inv.household_id === args.p_household_id);
      return { data: rows, error: null };
    }

    if (fnName === 'get_invitation_info') {
      if ('p_token_hash' in args || !('p_raw_token' in args)) {
        return { data: { valid: false, reason: 'invalid_args' }, error: null };
      }

      const inviteId = state.rawTokenToInviteId.get(String(args.p_raw_token || ''));
      const inv = state.invitations.find((i) => i.id === inviteId);
      if (!inv) {
        return { data: { valid: false, reason: 'not_found' }, error: null };
      }
      return {
        data: {
          valid: true,
          household_id: inv.household_id,
          household_name: state.household.name,
          inviter_name: 'Owner',
          invited_name: inv.invited_name ?? undefined,
          role: 'Member',
          max_uses: inv.max_uses,
          use_count: inv.use_count,
          expires_at: inv.expires_at,
        },
        error: null,
      };
    }

    if (fnName === 'accept_household_invitation') {
      if ('p_token_hash' in args || !('p_raw_token' in args)) {
        return { data: { success: false, error: 'Expected p_raw_token' }, error: null };
      }

      const inviteId = state.rawTokenToInviteId.get(String(args.p_raw_token || ''));
      const inv = state.invitations.find((i) => i.id === inviteId);
      if (!inv) {
        return { data: { success: false, error: 'Invalid invitation link' }, error: null };
      }

      const memberName = String(args.p_member_name || 'Family Member');
      const existing = state.members.find(
        (m) => m.household_id === inv.household_id && m.user_id === state.currentUserId
      );
      if (!existing) {
        state.members.push({
          id: `mem_${state.members.length + 1}`,
          household_id: inv.household_id,
          user_id: state.currentUserId,
          name: memberName,
          role: 'Member',
          initials: memberName.slice(0, 2).toUpperCase(),
          created_at: new Date().toISOString(),
        });
      }
      inv.use_count = Number(inv.use_count || 0) + 1;
      inv.status = Number(inv.use_count) >= Number(inv.max_uses) ? 'accepted' : 'pending';
      inv.accepted_at = new Date().toISOString();
      inv.accepted_by = state.currentUserId;

      return {
        data: {
          success: true,
          already_member: Boolean(existing),
          household_id: inv.household_id,
          household_name: state.household.name,
          role: 'Member',
        },
        error: null,
      };
    }

    return { data: null, error: { message: `Unexpected RPC: ${fnName}` } };
  });

  return { cloudState: state, rpcMock: rpc };
});

const dexieInvitations: HouseholdInvitation[] = [];
const dexieMembers: HouseholdMember[] = [];
const dexieHouseholds: Household[] = [];

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    rpc: rpcMock,
    from: (table: string) => {
      if (table === 'household_invitations') {
        cloudState.directTableQueries.push(table);
        throw new Error('permission denied for table household_invitations');
      }

      const state = { filters: [] as Array<[string, unknown]>, isSingle: false };
      const execute = async () => {
        let rows: Array<Record<string, unknown>> = [];
        if (table === 'households') rows = [cloudState.household as unknown as Record<string, unknown>];
        if (table === 'household_members') rows = [...cloudState.members];
        for (const [k, v] of state.filters) {
          rows = rows.filter((r) => r[k] === v);
        }
        return { data: state.isSingle ? rows[0] || null : rows, error: null };
      };

      const chain = {
        select: () => chain,
        eq: (k: string, v: unknown) => {
          state.filters.push([k, v]);
          return chain;
        },
        order: () => chain,
        limit: () => execute(),
        maybeSingle: () => {
          state.isSingle = true;
          return execute();
        },
        then: (
          onFulfilled?: (val: { data: unknown; error: null }) => unknown,
          onRejected?: (err: unknown) => unknown
        ) => execute().then(onFulfilled, onRejected),
      };
      return chain;
    },
  },
}));

vi.mock('../db/database', () => {
  const makeWhere = <T extends Record<string, unknown>>(arr: T[]) => ({
    equals: (val: unknown) => ({
      toArray: async () => arr.filter((r) => Object.values(r).includes(val)),
    }),
    anyOf: (vals: unknown[]) => ({
      toArray: async () => arr.filter((r) => vals.includes(r.status)),
    }),
  });

  return {
    db: {
      households: {
        get: async (id: string) => dexieHouseholds.find((h) => h.id === id),
        put: async (h: Household) => {
          dexieHouseholds.push(h);
        },
        clear: async () => {
          dexieHouseholds.length = 0;
        },
      },
      household_members: {
        where: () => makeWhere(dexieMembers as unknown as Array<Record<string, unknown>>),
        bulkPut: async (rows: HouseholdMember[]) => {
          dexieMembers.push(...rows);
        },
        toArray: async () => dexieMembers,
        clear: async () => {
          dexieMembers.length = 0;
        },
      },
      household_invitations: {
        get: async (id: string) => dexieInvitations.find((i) => i.id === id),
        put: async (inv: HouseholdInvitation) => {
          const idx = dexieInvitations.findIndex((x) => x.id === inv.id);
          if (idx >= 0) dexieInvitations[idx] = inv;
          else dexieInvitations.push(inv);
        },
        bulkPut: async (rows: HouseholdInvitation[]) => {
          for (const inv of rows) {
            const idx = dexieInvitations.findIndex((x) => x.id === inv.id);
            if (idx >= 0) dexieInvitations[idx] = inv;
            else dexieInvitations.push(inv);
          }
        },
        where: () => makeWhere(dexieInvitations as unknown as Array<Record<string, unknown>>),
        clear: async () => {
          dexieInvitations.length = 0;
        },
      },
      lists: {
        where: () => ({ equals: () => ({ toArray: async () => [] }) }),
        bulkPut: async () => undefined,
        clear: async () => undefined,
      },
      items: {
        where: () => ({ equals: () => ({ toArray: async () => [] }) }),
        bulkPut: async () => undefined,
        clear: async () => undefined,
      },
      meals: {
        where: () => ({ equals: () => ({ toArray: async () => [] }) }),
        bulkPut: async () => undefined,
        clear: async () => undefined,
      },
      outbox_operations: {
        where: () => ({ anyOf: () => ({ toArray: async () => [] }) }),
        clear: async () => undefined,
      },
      transaction: async (_mode: unknown, _tables: unknown, fn: () => Promise<unknown>) => await fn(),
    },
  };
});

import { InvitationService, getAppBaseUrl } from '../services/invitationService';
import { HouseholdService } from '../services/householdService';

describe('Cloud Invitation Origin, RPC Permissions & Join Flow', () => {
  let invitationService: InvitationService;
  let householdService: HouseholdService;

  beforeEach(() => {
    cloudState.invitations.length = 0;
    cloudState.rawTokenToInviteId.clear();
    cloudState.directTableQueries.length = 0;
    dexieInvitations.length = 0;
    dexieMembers.length = 0;
    dexieHouseholds.length = 0;
    cloudState.currentUserId = 'usr_owner';
    cloudState.members = [
      {
        id: 'mem_owner',
        household_id: cloudState.household.id,
        user_id: 'usr_owner',
        name: 'Durga Prasad',
        role: 'Owner',
        initials: 'DP',
        created_at: '2026-12-10T00:00:00.000Z',
      },
    ];
    rpcMock.mockClear();
    invitationService = new InvitationService();
    householdService = new HouseholdService();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('uses current browser origin on localhost and Vercel Preview even when VITE_APP_URL is set', () => {
    vi.stubEnv('VITE_APP_URL', 'https://kept-seven-drab.vercel.app/');

    vi.stubGlobal('window', { location: { origin: 'http://localhost:5173' } });
    expect(getAppBaseUrl()).toBe('http://localhost:5173');

    vi.stubGlobal('window', {
      location: { origin: 'https://kept-preview-git-staging.vercel.app' },
    });
    expect(getAppBaseUrl()).toBe('https://kept-preview-git-staging.vercel.app');
  });

  it('completes localhost invite generation, Member join, shared household view, and Owner invitation list via get_household_invitations RPC without direct table selects', async () => {
    vi.stubEnv('VITE_APP_URL', 'https://kept-seven-drab.vercel.app/');
    vi.stubGlobal('window', { location: { origin: 'http://localhost:5173' } });

    // 1 & 2. Owner generates invitation on localhost and link uses localhost origin
    const created = await invitationService.createInvitation({
      householdId: cloudState.household.id,
      inviterId: 'usr_owner',
      role: 'Member',
      invitedName: 'Amma',
    });
    expect(created.inviteUrl).toBe(`http://localhost:5173/join?token=${created.token}`);
    expect(rpcMock).toHaveBeenCalledWith(
      'create_household_invitation',
      expect.objectContaining({
        p_household_id: cloudState.household.id,
        p_raw_token: created.token,
        p_role: 'Member',
      })
    );

    // 3 & 4. Member opens the link, logs in, previews, and accepts using p_raw_token
    cloudState.currentUserId = 'usr_amma';
    const preview = await invitationService.getInvitationInfo(created.token);
    expect(preview.valid).toBe(true);
    expect(preview.household_name).toBe('Prasad Kitchen');

    const accepted = await invitationService.acceptInvitation({
      token: created.token,
      userId: 'usr_amma',
      memberName: 'Amma',
    });
    expect(accepted.success).toBe(true);
    expect(accepted.household_id).toBe(cloudState.household.id);

    // 5. Member sees Owner (and does not hit household_invitations directly or fail permissions)
    const memberSnapshotRes = await householdService.fetchAuthorizedHousehold('usr_amma');
    expect(memberSnapshotRes.status).toBe('ok');
    if (memberSnapshotRes.status === 'ok') {
      expect(memberSnapshotRes.snapshot.members.map((m) => m.name)).toEqual([
        'Durga Prasad',
        'Amma',
      ]);
      expect(memberSnapshotRes.snapshot.invitations).toEqual([]);
    }

    // 5 & 6. Owner sees Member and loads invitation list via get_household_invitations RPC cleanly
    cloudState.currentUserId = 'usr_owner';
    const ownerSnapshotRes = await householdService.fetchAuthorizedHousehold('usr_owner');
    expect(ownerSnapshotRes.status).toBe('ok');
    if (ownerSnapshotRes.status === 'ok') {
      expect(ownerSnapshotRes.snapshot.members.map((m) => m.name)).toEqual([
        'Durga Prasad',
        'Amma',
      ]);
      expect(ownerSnapshotRes.snapshot.invitations).toHaveLength(1);
      expect(ownerSnapshotRes.snapshot.invitations[0].token_hash).toBe('');
    }

    const listed = await invitationService.listInvitations(cloudState.household.id);
    expect(listed).toHaveLength(1);
    expect(listed[0].status).toBe('accepted');
    expect(listed[0].token_hash).toBe('');
    expect(cloudState.directTableQueries).toEqual([]);
  });
});
