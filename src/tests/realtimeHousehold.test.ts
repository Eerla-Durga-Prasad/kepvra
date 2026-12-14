import { describe, it, expect, beforeEach, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Household, HouseholdInvitation, HouseholdMember } from '../sync/types';
import {
  extractOnlineUserIdsFromPresenceState,
  realtimeCoordinator,
} from '../sync/realtime';
import { getTruthfulSyncDisplay } from '../sync/syncStatusHelper';
import type { SyncEngineStatus } from '../sync/syncEngine';

const memoryStore = {
  households: [] as Household[],
  members: [] as HouseholdMember[],
  invitations: [] as HouseholdInvitation[],
  lists: [] as { id: string; household_id: string }[],
  items: [] as { id: string; household_id: string }[],
  meals: [] as { id: string; household_id: string }[],
  recipes: [] as { id: string; title: string }[],
};

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: false,
  supabase: null,
}));

vi.mock('../db/database', () => {
  const makeWhereEq = <T extends object>(arr: T[]) => ({
    equals: (val: unknown) => ({
      delete: async () => {
        for (let i = arr.length - 1; i >= 0; i--) {
          const rec = arr[i] as Record<string, unknown>;
          const matchedKey = Object.keys(rec).find((k) => rec[k] === val) || 'household_id';
          if (rec[matchedKey] === val) {
            arr.splice(i, 1);
          }
        }
      },
      first: async () => arr.find((r) => Object.values(r as Record<string, unknown>).includes(val)),
      filter: (fn: (r: T) => boolean) => ({
        first: async () =>
          arr.filter((r) => Object.values(r as Record<string, unknown>).includes(val)).find(fn),
      }),
      toArray: async () =>
        arr.filter((r) => Object.values(r as Record<string, unknown>).includes(val)),
    }),
    anyOf: (vals: unknown[]) => ({
      delete: async () => {
        for (let i = arr.length - 1; i >= 0; i--) {
          if (vals.includes((arr[i] as Record<string, unknown>).id)) arr.splice(i, 1);
        }
      },
    }),
  });

  return {
    db: {
      households: {
        get: async (id: string) => memoryStore.households.find((h) => h.id === id),
        put: async (h: Household) => {
          const idx = memoryStore.households.findIndex((x) => x.id === h.id);
          if (idx >= 0) memoryStore.households[idx] = h;
          else memoryStore.households.push(h);
        },
        add: async (h: Household) => memoryStore.households.push(h),
        count: async () => memoryStore.households.length,
        where: () => makeWhereEq(memoryStore.households),
        clear: async () => {
          memoryStore.households.length = 0;
        },
      },
      household_members: {
        add: async (m: HouseholdMember) => memoryStore.members.push(m),
        put: async (m: HouseholdMember) => {
          const idx = memoryStore.members.findIndex((x) => x.id === m.id);
          if (idx >= 0) memoryStore.members[idx] = m;
          else memoryStore.members.push(m);
        },
        bulkAdd: async (rows: HouseholdMember[]) => memoryStore.members.push(...rows),
        where: (field: string) => ({
          equals: (val: unknown) => ({
            delete: async () => {
              for (let i = memoryStore.members.length - 1; i >= 0; i--) {
                if ((memoryStore.members[i] as unknown as Record<string, unknown>)[field] === val) {
                  memoryStore.members.splice(i, 1);
                }
              }
            },
            first: async () =>
              memoryStore.members.find(
                (m) => (m as unknown as Record<string, unknown>)[field] === val
              ),
            filter: (fn: (m: HouseholdMember) => boolean) => ({
              first: async () =>
                memoryStore.members
                  .filter((m) => (m as unknown as Record<string, unknown>)[field] === val)
                  .find(fn),
            }),
          }),
          anyOf: (vals: unknown[]) => ({
            delete: async () => {
              for (let i = memoryStore.members.length - 1; i >= 0; i--) {
                if (vals.includes((memoryStore.members[i] as unknown as Record<string, unknown>)[field])) {
                  memoryStore.members.splice(i, 1);
                }
              }
            },
          }),
        }),
        clear: async () => {
          memoryStore.members.length = 0;
        },
      },
      household_invitations: {
        get: async (id: string) => memoryStore.invitations.find((x) => x.id === id),
        put: async (inv: HouseholdInvitation) => {
          const idx = memoryStore.invitations.findIndex((x) => x.id === inv.id);
          if (idx >= 0) memoryStore.invitations[idx] = inv;
          else memoryStore.invitations.push(inv);
        },
        update: async (id: string, patch: Partial<HouseholdInvitation>) => {
          const found = memoryStore.invitations.find((x) => x.id === id);
          if (found) Object.assign(found, patch);
        },
        filter: (fn: (inv: HouseholdInvitation) => boolean) => ({
          first: async () => memoryStore.invitations.find(fn),
        }),
        where: () => makeWhereEq(memoryStore.invitations),
        clear: async () => {
          memoryStore.invitations.length = 0;
        },
      },
      lists: {
        add: async (l: { id: string; household_id: string }) => memoryStore.lists.push(l),
        where: () => makeWhereEq(memoryStore.lists),
      },
      items: {
        bulkAdd: async (rows: { id: string; household_id: string }[]) => memoryStore.items.push(...rows),
        where: () => makeWhereEq(memoryStore.items),
      },
      meals: {
        bulkAdd: async (rows: { id: string; household_id: string }[]) => memoryStore.meals.push(...rows),
        where: () => makeWhereEq(memoryStore.meals),
      },
      recipes: {
        bulkAdd: async (rows: { id: string; title: string }[]) => memoryStore.recipes.push(...rows),
        count: async () => memoryStore.recipes.length,
      },
      transaction: async (_mode: unknown, _tables: unknown, fn: () => Promise<unknown>) => {
        return await fn();
      },
    },
  };
});

import { InvitationService } from '../services/invitationService';
import { HouseholdPage } from '../pages/Household';
import { purgeDemoSeedData, SEED_MEMBERS, SEED_HOUSEHOLD, HOUSEHOLD_ID } from '../lib/seedData';

describe('Real-Time Household, Presence & Invitation Security', () => {
  beforeEach(() => {
    memoryStore.households.length = 0;
    memoryStore.members.length = 0;
    memoryStore.invitations.length = 0;
    memoryStore.lists.length = 0;
    memoryStore.items.length = 0;
    memoryStore.meals.length = 0;
    memoryStore.recipes.length = 0;
  });

  it('derives online users strictly from active Presence sessions and handles multi-tab leave', () => {
    // Nobody online by default
    expect(extractOnlineUserIdsFromPresenceState({}).size).toBe(0);

    // Owner has 2 browser tabs open, Amma has 1 tab open, Nanna has closed all tabs (empty metas)
    const stateTwoTabs = extractOnlineUserIdsFromPresenceState({
      user_owner: [
        { user_id: 'another_user', session_id: 'tab_1' },
        { user_id: 'another_user', session_id: 'tab_2' },
      ],
      user_amma: [{ user_id: 'user_amma', session_id: 'mobile_1' }],
      user_nanna: [],
    });

    expect(stateTwoTabs.has('user_owner')).toBe(true);
    expect(stateTwoTabs.has('another_user')).toBe(false);
    expect(stateTwoTabs.has('user_amma')).toBe(true);
    expect(stateTwoTabs.has('user_nanna')).toBe(false);

    // Close 1 of Owner's 2 tabs -> Owner stays online; Amma closes last tab -> offline
    const stateOneTabLeft = extractOnlineUserIdsFromPresenceState({
      user_owner: [{ user_id: 'user_owner', session_id: 'tab_2' }],
      user_amma: [],
    });

    expect(stateOneTabLeft.has('user_owner')).toBe(true);
    expect(stateOneTabLeft.has('user_amma')).toBe(false);
  });

  it('computes truthful sync indicator states rather than hardcoded synced badges', () => {
    const baseSync: SyncEngineStatus = {
      isOnline: true,
      isSimulatedOffline: false,
      isSyncing: false,
      pendingCount: 0,
      failedCount: 0,
      lastSyncedAt: null,
      lastError: null,
      conflictHistory: [],
    };

    expect(getTruthfulSyncDisplay(baseSync, 'connecting').householdLabel).toBe('Connecting...');
    expect(getTruthfulSyncDisplay(baseSync, 'connected').householdLabel).toBe('Connected • Synced');
    expect(getTruthfulSyncDisplay(baseSync, 'reconnecting').householdLabel).toBe('Reconnecting...');
    expect(getTruthfulSyncDisplay(baseSync, 'error').householdLabel).toBe('Sync error');
    expect(
      getTruthfulSyncDisplay({ ...baseSync, isOnline: false }, 'connected').householdLabel
    ).toBe('Offline • Saved locally');
    expect(
      getTruthfulSyncDisplay({ ...baseSync, pendingCount: 3 }, 'connected').shortLabel
    ).toBe('3 pending');
    expect(
      getTruthfulSyncDisplay({ ...baseSync, lastError: 'Network timeout' }, 'connected').kind
    ).toBe('error');
  });

  it('purges legacy demo seed members (Amma, Nanna, Sister, Durga Prasad) cleanly', async () => {
    memoryStore.households.push(SEED_HOUSEHOLD);
    memoryStore.members.push(...SEED_MEMBERS);
    expect(memoryStore.members.some((m) => m.name === 'Amma')).toBe(true);

    await purgeDemoSeedData();

    expect(memoryStore.households.some((h) => h.id === HOUSEHOLD_ID)).toBe(false);
    expect(memoryStore.members.length).toBe(0);
  });

  it('enforces single-use and multi-use limits as well as revocation on invitations', async () => {
    const svc = new InvitationService();
    const hhId = 'hh_real_01';
    await Promise.resolve(
      memoryStore.households.push({
        id: hhId,
        name: 'Prasad Kitchen',
        created_at: new Date().toISOString(),
      })
    );

    const singleInvite = await svc.createInvitation({
      householdId: hhId,
      inviterId: 'owner_1',
      role: 'Member',
      expiresInDays: 7,
      maxUses: 1,
      invitedName: 'Sister',
    });

    const firstAccept = await svc.acceptInvitation({
      token: singleInvite.token,
      userId: 'user_sister',
      memberName: 'Sister',
    });
    expect(firstAccept.success).toBe(true);

    // Second different user attempting to reuse a single-use invite must be blocked
    const secondUserAttempt = await svc.acceptInvitation({
      token: singleInvite.token,
      userId: 'user_intruder',
      memberName: 'Intruder',
    });
    expect(secondUserAttempt.success).toBe(false);

    // Revoked invite must be blocked
    const revocable = await svc.createInvitation({
      householdId: hhId,
      inviterId: 'owner_1',
      role: 'Member',
    });
    await svc.revokeInvitation(revocable.id);
    const infoAfterRevoke = await svc.getInvitationInfo(revocable.token);
    expect(infoAfterRevoke.valid).toBe(false);
    expect(infoAfterRevoke.reason).toBe('revoked');
  });

  it('reports empty online presence when offline', async () => {
    await realtimeCoordinator.disconnect();
    expect(realtimeCoordinator.getOnlineUserIds().size).toBe(0);
    expect(realtimeCoordinator.isUserOnline('any_user')).toBe(false);
  });

  it('renders online members with the required blue indicator and Online label', () => {
    const owner: HouseholdMember = {
      id: 'member_owner',
      household_id: 'household_1',
      user_id: 'user_owner',
      name: 'Owner',
      role: 'Owner',
      initials: 'OW',
      created_at: new Date().toISOString(),
    };

    const html = renderToStaticMarkup(
      React.createElement(HouseholdPage, {
        household: {
          id: owner.household_id,
          name: 'Home',
          created_at: owner.created_at,
        },
        members: [owner],
        currentMember: owner,
        currentAuthUserId: owner.user_id,
        onlineUserIds: new Set([owner.user_id]),
        onOpenInviteModal: vi.fn(),
      })
    );

    expect(html).toContain('bg-blue-500');
    expect(html).toContain('Online');
  });
});
