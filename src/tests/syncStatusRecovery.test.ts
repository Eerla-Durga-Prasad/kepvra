import { describe, it, expect, beforeEach, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { HouseholdMember, Item, Meal, OutboxOperation } from '../sync/types';

const { mockState, supabaseMock } = vi.hoisted(() => {
  const state = {
    outbox: [] as OutboxOperation[],
    items: [] as Item[],
    failNextUpsert: false,
    upsertErrorMessage: 'Network timeout while saving item',
    channelCallbacks: [] as Array<(status: string, err?: unknown) => void | Promise<void>>,
    removedChannels: 0,
  };

  const client = {
    from: () => ({
      upsert: async () => {
        if (state.failNextUpsert) {
          return { error: new Error(state.upsertErrorMessage) };
        }
        return { error: null };
      },
      update: () => ({
        eq: async () => {
          if (state.failNextUpsert) {
            return { error: new Error(state.upsertErrorMessage) };
          }
          return { error: null };
        },
      }),
      delete: () => ({
        eq: async () => ({ error: null }),
      }),
    }),
    channel: vi.fn(() => {
      const ch: Record<string, unknown> = {
        on: () => ch,
        track: vi.fn(async () => undefined),
        untrack: vi.fn(async () => undefined),
        presenceState: () => ({}),
        subscribe: (cb: (status: string, err?: unknown) => void | Promise<void>) => {
          state.channelCallbacks.push(cb);
          return ch;
        },
      };
      return ch;
    }),
    removeChannel: vi.fn(async () => {
      state.removedChannels += 1;
    }),
  };

  return { mockState: state, supabaseMock: client };
});

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: supabaseMock,
}));

vi.mock('../db/database', () => {
  const applyUpdates = <T extends Record<string, unknown>>(arr: T[], id: string, patch: Partial<T>) => {
    const found = arr.find((x) => x.id === id);
    if (found) Object.assign(found, patch);
  };

  return {
    db: {
      items: {
        get: async (id: string) => mockState.items.find((x) => x.id === id),
        put: async (item: Item) => {
          const idx = mockState.items.findIndex((x) => x.id === item.id);
          if (idx >= 0) mockState.items[idx] = { ...item };
          else mockState.items.push({ ...item });
        },
        update: async (id: string, patch: Partial<Item>) => {
          applyUpdates(mockState.items as unknown as Array<Record<string, unknown>>, id, patch as Record<string, unknown>);
        },
      },
      outbox_operations: {
        get: async (id: string) => mockState.outbox.find((x) => x.id === id),
        add: async (op: OutboxOperation) => {
          mockState.outbox.push({ ...op });
        },
        put: async (op: OutboxOperation) => {
          const idx = mockState.outbox.findIndex((x) => x.id === op.id);
          if (idx >= 0) mockState.outbox[idx] = { ...op };
          else mockState.outbox.push({ ...op });
        },
        update: async (id: string, patch: Partial<OutboxOperation>) => {
          applyUpdates(
            mockState.outbox as unknown as Array<Record<string, unknown>>,
            id,
            patch as Record<string, unknown>
          );
        },
        delete: async (id: string) => {
          const idx = mockState.outbox.findIndex((x) => x.id === id);
          if (idx >= 0) mockState.outbox.splice(idx, 1);
        },
        clear: async () => {
          mockState.outbox.length = 0;
        },
        toArray: async () => [...mockState.outbox],
        where: (field: string) => ({
          equals: (val: unknown) => {
            const matching = () =>
              mockState.outbox.filter((op) => (op as unknown as Record<string, unknown>)[field] === val);
            return {
              count: async () => matching().length,
              toArray: async () => matching(),
              sortBy: async () =>
                [...matching()].sort((a, b) => a.created_at.localeCompare(b.created_at)),
              filter: (fn: (op: OutboxOperation) => boolean) => ({
                first: async () => matching().find(fn),
                count: async () => matching().filter(fn).length,
              }),
            };
          },
        }),
      },
      transaction: async (...args: unknown[]) => {
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return await fn();
      },
    },
  };
});

import { SyncEngine, type SyncEngineStatus } from '../sync/syncEngine';
import { getTruthfulSyncDisplay } from '../sync/syncStatusHelper';
import { realtimeCoordinator } from '../sync/realtime';
import { Home } from '../pages/Home';
import { HouseholdPage } from '../pages/Household';
import { SyncModal } from '../components/SyncModal';

describe('Sync Status Source-of-Truth & Recovery Regression Suite', () => {
  let engine: SyncEngine;

  beforeEach(async () => {
    mockState.outbox.length = 0;
    mockState.items.length = 0;
    mockState.failNextUpsert = false;
    mockState.channelCallbacks.length = 0;
    mockState.removedChannels = 0;
    await realtimeCoordinator.disconnect();
    engine = new SyncEngine();
    engine.setCurrentUserId('usr_owner');
  });

  it('reports Synced when connected with an empty outbox queue', async () => {
    let latest: SyncEngineStatus | null = null;
    const unsub = engine.subscribe((s) => {
      latest = s;
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(latest).not.toBeNull();
    expect(latest!.isOnline).toBe(true);
    expect(latest!.pendingCount).toBe(0);
    expect(latest!.failedCount).toBe(0);
    expect(latest!.lastError).toBeNull();

    const display = getTruthfulSyncDisplay(latest!, 'connected');
    expect(display.kind).toBe('synced');
    expect(display.shortLabel).toBe('Synced');
    unsub();
  });

  it('transitions from Sync error to Synced after failed operation retries and recovers', async () => {
    let latest: SyncEngineStatus | null = null;
    const unsub = engine.subscribe((s) => {
      latest = s;
    });

    // 1. Genuine outbox failure puts queue in failed state + error badge
    mockState.failNextUpsert = true;
    await engine.createItem({
      household_id: 'hh_1',
      list_id: 'list_1',
      name: 'Organic Milk',
      quantity: '1 carton',
      category: 'Dairy',
      checked: false,
      deleted_at: null,
    });
    await new Promise((r) => setTimeout(r, 20));

    expect(latest!.failedCount).toBe(1);
    expect(latest!.lastError).toContain('Network timeout');
    expect(getTruthfulSyncDisplay(latest!, 'connected').kind).toBe('error');

    // 2. Retry succeeds -> clears lastError, clears failedCount, reports Synced
    mockState.failNextUpsert = false;
    await engine.flushOutbox();

    expect(latest!.failedCount).toBe(0);
    expect(latest!.pendingCount).toBe(0);
    expect(latest!.lastError).toBeNull();
    expect(getTruthfulSyncDisplay(latest!, 'connected').kind).toBe('synced');
    unsub();
  });

  it('clears stale error when outbox recovers externally or is cleared, and stays Synced across refresh', async () => {
    let latest: SyncEngineStatus | null = null;
    const unsub = engine.subscribe((s) => {
      latest = s;
    });

    mockState.failNextUpsert = true;
    await engine.createItem({
      household_id: 'hh_1',
      list_id: 'list_1',
      name: 'Bananas',
      quantity: '6',
      category: 'Produce',
      checked: false,
      deleted_at: null,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(getTruthfulSyncDisplay(latest!, 'connected').kind).toBe('error');

    // Genuine failed operation remains visible after simulated refresh before recovery
    const unrecoveredEngine = new SyncEngine();
    let unrecoveredStatus: SyncEngineStatus | null = null;
    const unsubUnrecovered = unrecoveredEngine.subscribe((s) => {
      unrecoveredStatus = s;
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(unrecoveredStatus!.failedCount).toBe(1);
    expect(unrecoveredStatus!.lastError).toContain('Network timeout');
    expect(getTruthfulSyncDisplay(unrecoveredStatus!, 'connected').kind).toBe('error');
    unsubUnrecovered();

    // Simulate another tab clearing/completing Dexie outbox operations
    mockState.outbox.length = 0;
    engine.refreshStatus();
    await new Promise((r) => setTimeout(r, 10));

    expect(latest!.failedCount).toBe(0);
    expect(latest!.lastError).toBeNull();
    expect(getTruthfulSyncDisplay(latest!, 'connected').kind).toBe('synced');

    // Simulating app refresh (brand-new SyncEngine instance) does not restore obsolete error
    const refreshedEngine = new SyncEngine();
    let refreshedStatus: SyncEngineStatus | null = null;
    const unsubRefreshed = refreshedEngine.subscribe((s) => {
      refreshedStatus = s;
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(refreshedStatus!.lastError).toBeNull();
    expect(refreshedStatus!.failedCount).toBe(0);
    expect(getTruthfulSyncDisplay(refreshedStatus!, 'connected').kind).toBe('synced');

    unsub();
    unsubRefreshed();
  });

  it('reports Pending/Offline distinctly when offline changes exist', async () => {
    let latest: SyncEngineStatus | null = null;
    const unsub = engine.subscribe((s) => {
      latest = s;
    });

    // Offline state
    engine.setSimulatedOffline(true);
    await engine.createItem({
      household_id: 'hh_1',
      list_id: 'list_1',
      name: 'Rice',
      quantity: '5kg',
      category: 'Pantry',
      checked: false,
      deleted_at: null,
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(latest!.isOnline).toBe(false);
    expect(latest!.pendingCount).toBe(1);
    expect(getTruthfulSyncDisplay(latest!, 'connected').kind).toBe('offline');
    expect(getTruthfulSyncDisplay(latest!, 'connected').shortLabel).toBe('Offline');

    // Online with pending operation (before flush finishes)
    expect(
      getTruthfulSyncDisplay({ ...latest!, isOnline: true }, 'connected').kind
    ).toBe('pending');
    expect(
      getTruthfulSyncDisplay({ ...latest!, isOnline: true }, 'connected').shortLabel
    ).toBe('1 pending');
    unsub();
  });

  it('recovers Realtime connection state after transient CHANNEL_ERROR -> SUBSCRIBED', async () => {
    await realtimeCoordinator.connectHousehold('hh_1', 'usr_owner', {});
    expect(mockState.channelCallbacks.length).toBe(1);

    // Transient error sets error state & error message
    await mockState.channelCallbacks[0]('CHANNEL_ERROR', new Error('Transient socket drop'));
    expect(realtimeCoordinator.getConnectionState()).toBe('error');
    expect(realtimeCoordinator.getConnectionError()).toBe('Transient socket drop');

    // Subsequent SUBSCRIBED clears error & restores connected state
    await mockState.channelCallbacks[0]('SUBSCRIBED');
    expect(realtimeCoordinator.getConnectionState()).toBe('connected');
    expect(realtimeCoordinator.getConnectionError()).toBeNull();
  });

  it('renders identical Synced and Sync error statuses across Home, Household, and Sync Diagnostics', () => {
    const owner: HouseholdMember = {
      id: 'mem_1',
      household_id: 'hh_1',
      user_id: 'usr_owner',
      name: 'Durga Prasad',
      role: 'Owner',
      initials: 'DP',
      created_at: '2026-12-10T00:00:00.000Z',
    };
    const meals: Meal[] = [];

    const healthyStatus: SyncEngineStatus = {
      isOnline: true,
      isSimulatedOffline: false,
      isSyncing: false,
      pendingCount: 0,
      failedCount: 0,
      lastSyncedAt: '2026-12-13T09:00:00.000Z',
      lastError: null,
      conflictHistory: [],
    };

    const renderViews = (status: SyncEngineStatus, rtState: 'connected' | 'error', rtErr?: string) => ({
      homeHtml: renderToStaticMarkup(
        React.createElement(Home, {
          currentMember: owner,
          items: [],
          meals,
          onNavigate: vi.fn(),
          onOpenSyncModal: vi.fn(),
          syncStatus: status,
          realtimeState: rtState,
        })
      ),
      householdHtml: renderToStaticMarkup(
        React.createElement(HouseholdPage, {
          household: { id: 'hh_1', name: 'Home', created_at: owner.created_at },
          members: [owner],
          currentMember: owner,
          currentAuthUserId: owner.user_id,
          onOpenInviteModal: vi.fn(),
          syncStatus: status,
          realtimeState: rtState,
        })
      ),
      modalHtml: renderToStaticMarkup(
        React.createElement(SyncModal, {
          isOpen: true,
          onClose: vi.fn(),
          syncStatus: status,
          realtimeState: rtState,
          realtimeError: rtErr ?? null,
          items: [],
        })
      ),
    });

    // 1. Healthy: all three show Synced / Connected
    const syncedViews = renderViews(healthyStatus, 'connected');
    expect(syncedViews.homeHtml).toContain('Synced');
    expect(syncedViews.householdHtml).toContain('Connected • Synced');
    expect(syncedViews.modalHtml).toContain('Connected');
    expect(syncedViews.modalHtml).toContain('All changes synced');

    // 2. Realtime error (with empty outbox): ALL THREE report Sync error (never Synced in Diagnostics)
    const rtErrorViews = renderViews(healthyStatus, 'error', 'Channel authorization rejected');
    expect(rtErrorViews.homeHtml).toContain('Sync error');
    expect(rtErrorViews.householdHtml).toContain('Sync error');
    expect(rtErrorViews.modalHtml).toContain('Sync error');
    expect(rtErrorViews.modalHtml).not.toContain('All changes synced');
    expect(rtErrorViews.modalHtml).toContain('Channel authorization rejected');

    // 3. Failed outbox op: ALL THREE report Sync error
    const outboxErrorViews = renderViews(
      { ...healthyStatus, failedCount: 1, lastError: 'Permission denied' },
      'connected'
    );
    expect(outboxErrorViews.homeHtml).toContain('Sync error');
    expect(outboxErrorViews.householdHtml).toContain('Sync error');
    expect(outboxErrorViews.modalHtml).toContain('Sync error');
    expect(outboxErrorViews.modalHtml).toContain('Permission denied');
  });
});
