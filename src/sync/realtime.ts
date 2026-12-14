import type { RealtimeChannel } from '@supabase/supabase-js';
import { db } from '../db/database';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { syncEngine } from './syncEngine';
import type { Household, HouseholdMember, Item, Meal } from './types';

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
  onItemsChanged?: () => void | Promise<void>;
  onMealsChanged?: () => void | Promise<void>;
}

type PresenceListener = (onlineUserIds: Set<string>) => void;
type ConnectionStateListener = (state: RealtimeConnectionState) => void;
type ConnectionErrorListener = (error: string | null) => void;

const MAX_RECONNECT_ATTEMPTS = 5;

/**
 * Pure helper to compute active online user IDs from Supabase Realtime Presence state.
 * Presence keys are the authenticated user IDs configured by the channel owner.
 * Metadata is deliberately ignored so a client cannot report another user online.
 */
export function extractOnlineUserIdsFromPresenceState(
  presenceState: Record<string, Array<Record<string, unknown>>>
): Set<string> {
  const online = new Set<string>();
  for (const [key, metas] of Object.entries(presenceState || {})) {
    if (key && Array.isArray(metas) && metas.length > 0) online.add(key);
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
  private connectionError: string | null = null;
  private presenceListeners: Set<PresenceListener> = new Set();
  private stateListeners: Set<ConnectionStateListener> = new Set();
  private errorListeners: Set<ConnectionErrorListener> = new Set();
  private isIntentionalDisconnect: boolean = false;
  private legacyInitialized: boolean = false;
  private connectGeneration: number = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt: number = 0;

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

  public getConnectionError(): string | null {
    if (this.getConnectionState() === 'offline') {
      return null;
    }
    return this.connectionError;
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

  public subscribeConnectionError(listener: ConnectionErrorListener): () => void {
    this.errorListeners.add(listener);
    listener(this.getConnectionError());
    return () => {
      this.errorListeners.delete(listener);
    };
  }

  private notifyPresence(): void {
    const snapshot = new Set(this.onlineUserIds);
    this.presenceListeners.forEach((cb) => cb(snapshot));
  }

  private setConnectionError(next: string | null): void {
    this.connectionError = next;
    const current = this.getConnectionError();
    this.errorListeners.forEach((cb) => cb(current));
  }

  private setConnectionState(next: RealtimeConnectionState): void {
    this.connectionState = next;
    this.stateListeners.forEach((cb) => cb(this.getConnectionState()));
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(
    householdId: string,
    userId: string,
    callbacks: RealtimeHouseholdCallbacks,
    generation: number
  ): void {
    if (this.isIntentionalDisconnect || this.connectGeneration !== generation) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (this.reconnectAttempt >= MAX_RECONNECT_ATTEMPTS) return;

    this.clearReconnectTimer();
    const delayMs = Math.min(2000 * Math.pow(2, this.reconnectAttempt), 30000);
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.isIntentionalDisconnect || this.connectGeneration !== generation) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void this.connectHousehold(householdId, userId, callbacks);
    }, delayMs);
  }

  public async retryConnection(): Promise<void> {
    if (!this.activeHouseholdId || !this.activeUserId) return;
    this.reconnectAttempt = 0;
    this.clearReconnectTimer();
    await this.connectHousehold(this.activeHouseholdId, this.activeUserId, this.callbacks);
  }

  private handleBrowserOffline(): void {
    // Immediately clear online users locally when network drops
    this.clearReconnectTimer();
    this.onlineUserIds = new Set();
    this.notifyPresence();
    this.setConnectionError(null);
    this.setConnectionState('offline');
  }

  private handleBrowserOnline(): void {
    if (this.activeHouseholdId && this.activeUserId) {
      const hhId = this.activeHouseholdId;
      const uid = this.activeUserId;
      const cbs = this.callbacks;
      this.reconnectAttempt = 0;
      this.clearReconnectTimer();
      this.setConnectionError(null);
      this.setConnectionState('reconnecting');
      void this.connectHousehold(hhId, uid, cbs);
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

    const generation = ++this.connectGeneration;
    this.clearReconnectTimer();
    await this.teardownActiveChannel();

    if (this.connectGeneration !== generation) {
      return;
    }

    this.isIntentionalDisconnect = false;
    this.activeHouseholdId = householdId;
    this.activeUserId = userId;
    this.onlineUserIds = new Set();
    this.notifyPresence();

    if (!isSupabaseConfigured || !supabase) {
      this.setConnectionError(null);
      this.setConnectionState('disconnected');
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setConnectionError(null);
      this.setConnectionState('offline');
      return;
    }

    this.setConnectionState('connecting');

    const channel = supabase.channel(`household:${householdId}`, {
      config: {
        private: true,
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
      .subscribe(async (status, err) => {
        if (this.channel !== channel || this.connectGeneration !== generation) return;

        if (status === 'SUBSCRIBED') {
          this.reconnectAttempt = 0;
          this.clearReconnectTimer();
          this.setConnectionError(null);
          this.setConnectionState('connected');
          try {
            await channel.track({
              session_id: syncEngine.getClientId(),
              online_at: new Date().toISOString(),
            });
          } catch (trackErr) {
            console.warn('Presence track failed:', trackErr);
          }
          this.syncPresenceFromChannel();
        } else if (status === 'CHANNEL_ERROR') {
          this.onlineUserIds = new Set();
          this.notifyPresence();
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            this.setConnectionError(null);
            this.setConnectionState('offline');
          } else {
            const errMsg =
              err instanceof Error && err.message
                ? err.message
                : typeof err === 'string' && err
                ? err
                : 'Realtime channel subscription failed.';
            this.setConnectionError(errMsg);
            this.setConnectionState('error');
            this.scheduleReconnect(householdId, userId, callbacks, generation);
          }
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
            this.setConnectionError(null);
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

  private async teardownActiveChannel(): Promise<void> {
    this.isIntentionalDisconnect = true;
    const ch = this.channel;
    this.channel = null;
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
  }

  public async disconnect(): Promise<void> {
    this.connectGeneration += 1;
    this.reconnectAttempt = 0;
    this.clearReconnectTimer();
    this.activeHouseholdId = null;
    this.activeUserId = null;
    await this.teardownActiveChannel();
    this.setConnectionError(null);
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
