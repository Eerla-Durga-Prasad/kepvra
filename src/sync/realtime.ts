import type { RealtimeChannel } from '@supabase/supabase-js';
import { db } from '../db/database';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { syncEngine } from './syncEngine';
import type { Household, HouseholdInvitation, HouseholdMember, Item, Meal } from './types';

export type RealtimeConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'error';

export interface RealtimeHouseholdCallbacks {
  onMembersChanged?: () => void | Promise<void>;
  onMembershipRevoked?: () => void | Promise<void>;
  onHouseholdChanged?: (household: Household) => void | Promise<void>;
  onInvitationsChanged?: () => void | Promise<void>;
  onItemsChanged?: () => void | Promise<void>;
  onMealsChanged?: () => void | Promise<void>;
}

type PresenceListener = (onlineUserIds: Set<string>) => void;
type ConnectionStateListener = (state: RealtimeConnectionState) => void;

/**
 * Pure helper to compute active online user IDs from Supabase Realtime Presence state.
 * Keeps a user online if at least one active tab/session exists, and marks them
 * offline as soon as all their Presence sessions leave or disconnect.
 */
export function extractOnlineUserIdsFromPresenceState(
  presenceState: Record<string, Array<Record<string, unknown>>>
): Set<string> {
  const online = new Set<string>();
  for (const [key, metas] of Object.entries(presenceState || {})) {
    if (!Array.isArray(metas) || metas.length === 0) continue;
    for (const meta of metas) {
      const uid = typeof meta?.user_id === 'string' && meta.user_id ? meta.user_id : key;
      if (uid) {
        online.add(uid);
      }
    }
  }
  return online;
}

class RealtimeCoordinator {
  private channel: RealtimeChannel | null = null;
  private activeHouseholdId: string | null = null;
  private activeUserId: string | null = null;
  private callbacks: RealtimeHouseholdCallbacks = {};
  private onlineUserIds: Set<string> = new Set();
  private connectionState: RealtimeConnectionState = 'disconnected';
  private presenceListeners: Set<PresenceListener> = new Set();
  private stateListeners: Set<ConnectionStateListener> = new Set();
  private isIntentionalDisconnect: boolean = false;
  private legacyInitialized: boolean = false;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', () => this.handleBrowserOffline());
      window.addEventListener('online', () => this.handleBrowserOnline());
      window.addEventListener('beforeunload', () => {
        if (this.channel) {
          void this.channel.untrack();
        }
      });
    }
  }

  /**
   * Backward-compatible init helper kept for unit tests / non-Supabase fallback.
   */
  public init(): void {
    if (this.legacyInitialized) return;
    this.legacyInitialized = true;
  }

  public getConnectionState(): RealtimeConnectionState {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'offline';
    }
    return this.connectionState;
  }

  public getOnlineUserIds(): Set<string> {
    return new Set(this.onlineUserIds);
  }

  public isUserOnline(userId: string): boolean {
    if (!userId) return false;
    return this.onlineUserIds.has(userId);
  }

  public subscribePresence(listener: PresenceListener): () => void {
    this.presenceListeners.add(listener);
    listener(new Set(this.onlineUserIds));
    return () => {
      this.presenceListeners.delete(listener);
    };
  }

  public subscribeConnectionState(listener: ConnectionStateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.getConnectionState());
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private notifyPresence(): void {
    const snapshot = new Set(this.onlineUserIds);
    this.presenceListeners.forEach((cb) => cb(snapshot));
  }

  private setConnectionState(next: RealtimeConnectionState): void {
    this.connectionState = next;
    this.stateListeners.forEach((cb) => cb(this.getConnectionState()));
  }

  private handleBrowserOffline(): void {
    // Immediately clear online users locally when network drops
    this.onlineUserIds = new Set();
    this.notifyPresence();
    this.setConnectionState('offline');
  }

  private handleBrowserOnline(): void {
    if (this.activeHouseholdId && this.activeUserId) {
      const hhId = this.activeHouseholdId;
      const uid = this.activeUserId;
      const cbs = this.callbacks;
      this.setConnectionState('reconnecting');
      void this.disconnect().then(() => this.connectHousehold(hhId, uid, cbs));
    } else {
      this.stateListeners.forEach((cb) => cb(this.getConnectionState()));
    }
  }

  private syncPresenceFromChannel(): void {
    if (!this.channel) {
      this.onlineUserIds = new Set();
      this.notifyPresence();
      return;
    }
    const rawState = this.channel.presenceState() as Record<string, Array<Record<string, unknown>>>;
    this.onlineUserIds = extractOnlineUserIdsFromPresenceState(rawState);
    this.notifyPresence();
  }

  /**
   * Connects to household-scoped Postgres Changes + Realtime Presence channel.
   */
  public async connectHousehold(
    householdId: string,
    userId: string,
    callbacks: RealtimeHouseholdCallbacks
  ): Promise<void> {
    if (!householdId || !userId) {
      await this.disconnect();
      return;
    }

    this.callbacks = callbacks;

    if (
      this.channel &&
      this.activeHouseholdId === householdId &&
      this.activeUserId === userId &&
      (this.connectionState === 'connected' || this.connectionState === 'connecting')
    ) {
      return;
    }

    await this.disconnect();

    this.isIntentionalDisconnect = false;
    this.activeHouseholdId = householdId;
    this.activeUserId = userId;
    this.onlineUserIds = new Set();
    this.notifyPresence();

    if (!isSupabaseConfigured || !supabase) {
      this.setConnectionState('disconnected');
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setConnectionState('offline');
      return;
    }

    this.setConnectionState('connecting');

    const channel = supabase.channel(`household:${householdId}`, {
      config: {
        presence: {
          key: userId,
        },
      },
    });

    this.channel = channel;

    channel
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'household_members',
          filter: `household_id=eq.${householdId}`,
        },
        async (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldRow = (payload.old || {}) as Record<string, unknown>;
            const deletedMemberId = oldRow.id ? String(oldRow.id) : '';
            const deletedUserId = oldRow.user_id ? String(oldRow.user_id) : '';
            const localMember = deletedMemberId
              ? await db.household_members.get(deletedMemberId)
              : undefined;

            if (deletedMemberId) {
              await db.household_members.delete(deletedMemberId);
            }

            if (deletedUserId === userId || localMember?.user_id === userId) {
              await this.callbacks.onMembershipRevoked?.();
              return;
            }
            await this.callbacks.onMembersChanged?.();
            return;
          }

          const row = (payload.new || {}) as Record<string, unknown>;
          if (!row.id) return;
          const name = String(row.name || 'Member');
          const parts = name.trim().split(/\s+/).filter(Boolean);
          const fallbackInitials =
            parts.length >= 2
              ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
              : name.slice(0, 2).toUpperCase() || 'KM';

          const member: HouseholdMember = {
            id: String(row.id),
            household_id: String(row.household_id || householdId),
            user_id: String(row.user_id),
            name,
            role: row.role === 'Owner' ? 'Owner' : 'Member',
            avatar_url: row.avatar_url ? String(row.avatar_url) : undefined,
            initials: row.initials ? String(row.initials) : fallbackInitials,
            created_at: String(row.created_at || new Date().toISOString()),
          };

          await db.household_members.put(member);
          await this.callbacks.onMembersChanged?.();
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'households',
          filter: `id=eq.${householdId}`,
        },
        async (payload) => {
          const row = (payload.new || {}) as Record<string, unknown>;
          if (!row.id) return;
          const updated: Household = {
            id: String(row.id),
            name: String(row.name || 'My Household'),
            created_at: String(row.created_at || new Date().toISOString()),
          };
          await db.households.put(updated);
          await this.callbacks.onHouseholdChanged?.(updated);
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'household_invitations',
          filter: `household_id=eq.${householdId}`,
        },
        async (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as Record<string, unknown>)?.id;
            if (oldId) await db.household_invitations.delete(String(oldId));
          } else {
            const row = (payload.new || {}) as Record<string, unknown>;
            if (row.id) {
              const existing = await db.household_invitations.get(String(row.id));
              const invite: HouseholdInvitation = {
                id: String(row.id),
                household_id: String(row.household_id || householdId),
                inviter_id: String(row.inviter_id || ''),
                token: existing?.token || '',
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
              };
              await db.household_invitations.put(invite);
            }
          }
          await this.callbacks.onInvitationsChanged?.();
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'items',
          filter: `household_id=eq.${householdId}`,
        },
        async (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as Record<string, unknown>)?.id;
            if (oldId) await db.items.delete(String(oldId));
          } else if (payload.new) {
            await syncEngine.handleIncomingRemoteItem(payload.new as Item);
          }
          await this.callbacks.onItemsChanged?.();
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'meals',
          filter: `household_id=eq.${householdId}`,
        },
        async (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as Record<string, unknown>)?.id;
            if (oldId) await db.meals.delete(String(oldId));
          } else {
            const row = (payload.new || {}) as Record<string, unknown>;
            if (row.id) {
              const meal: Meal = {
                id: String(row.id),
                household_id: String(row.household_id || householdId),
                week_start: String(row.week_start),
                day_of_week: row.day_of_week as Meal['day_of_week'],
                meal_type: row.meal_type as Meal['meal_type'],
                recipe_id: row.recipe_id ? String(row.recipe_id) : undefined,
                title: String(row.title),
                image_url: String(row.image_url || ''),
                notes: row.notes ? String(row.notes) : undefined,
                created_at: String(row.created_at || new Date().toISOString()),
                date: row.date ? String(row.date) : undefined,
                servings: typeof row.servings === 'number' ? row.servings : undefined,
                calories_per_serving:
                  typeof row.calories_per_serving === 'number'
                    ? row.calories_per_serving
                    : undefined,
              };
              await db.meals.put(meal);
            }
          }
          await this.callbacks.onMealsChanged?.();
        }
      )
      .on('presence', { event: 'sync' }, () => {
        if (this.channel !== channel) return;
        this.syncPresenceFromChannel();
      })
      .on('presence', { event: 'join' }, () => {
        if (this.channel !== channel) return;
        this.syncPresenceFromChannel();
      })
      .on('presence', { event: 'leave' }, () => {
        if (this.channel !== channel) return;
        this.syncPresenceFromChannel();
      })
      .subscribe(async (status) => {
        if (this.channel !== channel) return;

        if (status === 'SUBSCRIBED') {
          this.setConnectionState('connected');
          try {
            await channel.track({
              user_id: userId,
              session_id: syncEngine.getClientId(),
              online_at: new Date().toISOString(),
            });
          } catch (err) {
            console.warn('Presence track failed:', err);
          }
          this.syncPresenceFromChannel();
        } else if (status === 'CHANNEL_ERROR') {
          this.onlineUserIds = new Set();
          this.notifyPresence();
          this.setConnectionState(
            typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error'
          );
        } else if (status === 'TIMED_OUT') {
          this.onlineUserIds = new Set();
          this.notifyPresence();
          this.setConnectionState(
            typeof navigator !== 'undefined' && navigator.onLine === false
              ? 'offline'
              : 'reconnecting'
          );
        } else if (status === 'CLOSED') {
          this.onlineUserIds = new Set();
          this.notifyPresence();
          if (this.isIntentionalDisconnect) {
            this.setConnectionState('disconnected');
          } else {
            this.setConnectionState(
              typeof navigator !== 'undefined' && navigator.onLine === false
                ? 'offline'
                : 'reconnecting'
            );
          }
        }
      });
  }

  public async disconnect(): Promise<void> {
    this.isIntentionalDisconnect = true;
    const ch = this.channel;
    this.channel = null;
    this.activeHouseholdId = null;
    this.activeUserId = null;
    this.onlineUserIds = new Set();
    this.notifyPresence();

    if (ch && isSupabaseConfigured && supabase) {
      try {
        await ch.untrack();
      } catch {
        // Ignore untrack failures during teardown
      }
      try {
        await supabase.removeChannel(ch);
      } catch {
        // Ignore channel removal errors during teardown
      }
    }

    this.setConnectionState('disconnected');
  }

  public broadcastItemUpdate(_item: Item): void {
    // Postgres changes automatically sync household updates via `household:<id>` channel.
  }

  public async simulateHouseholdMemberUpdate(
    targetItem: Item,
    memberName: string,
    overrideUpdates: Partial<Item>
  ): Promise<void> {
    const simulatedRemoteItem: Item = {
      ...targetItem,
      ...overrideUpdates,
      updated_at: new Date(Date.now() + 5000).toISOString(),
      updated_by: memberName.toLowerCase(),
      field_metadata: {
        ...targetItem.field_metadata,
      },
    };

    if (overrideUpdates.name !== undefined) {
      simulatedRemoteItem.field_metadata.name = {
        value: overrideUpdates.name,
        updated_at: simulatedRemoteItem.updated_at,
        updated_by: memberName.toLowerCase(),
      };
    }

    if (overrideUpdates.quantity !== undefined) {
      simulatedRemoteItem.field_metadata.quantity = {
        value: overrideUpdates.quantity,
        updated_at: simulatedRemoteItem.updated_at,
        updated_by: memberName.toLowerCase(),
      };
    }

    await syncEngine.handleIncomingRemoteItem(simulatedRemoteItem);
  }
}

export const realtimeCoordinator = new RealtimeCoordinator();
