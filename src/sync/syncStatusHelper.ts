import type { SyncEngineStatus } from './syncEngine';
import type { RealtimeConnectionState } from './realtime';

export interface TruthfulSyncDisplay {
  kind: 'offline' | 'error' | 'reconnecting' | 'connecting' | 'syncing' | 'pending' | 'synced';
  shortLabel: string;
  householdLabel: string;
  dotClass: string;
  pillTextClass: string;
  pillBgClass: string;
}

export function getTruthfulSyncDisplay(
  syncStatus?: SyncEngineStatus,
  realtimeState?: RealtimeConnectionState
): TruthfulSyncDisplay {
  const isOffline =
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    syncStatus?.isOnline === false ||
    realtimeState === 'offline';

  if (isOffline) {
    return {
      kind: 'offline',
      shortLabel: 'Offline',
      householdLabel: 'Offline • Saved locally',
      dotClass: 'bg-ink-400',
      pillTextClass: 'text-ink-700',
      pillBgClass: 'bg-cream-100 border-borderWarm',
    };
  }

  if (
    syncStatus?.lastError ||
    (syncStatus?.failedCount ?? 0) > 0 ||
    realtimeState === 'error'
  ) {
    return {
      kind: 'error',
      shortLabel: 'Sync error',
      householdLabel: 'Sync error',
      dotClass: 'bg-amber-600',
      pillTextClass: 'text-amber-800',
      pillBgClass: 'bg-amber-50 border-amber-200',
    };
  }

  if (syncStatus?.isSyncing) {
    return {
      kind: 'syncing',
      shortLabel: 'Syncing...',
      householdLabel: 'Syncing changes...',
      dotClass: 'bg-terracotta-500 animate-pulse',
      pillTextClass: 'text-terracotta-700',
      pillBgClass: 'bg-terracotta-50 border-terracotta-200',
    };
  }

  const pending = syncStatus?.pendingCount ?? 0;
  if (pending > 0) {
    return {
      kind: 'pending',
      shortLabel: `${pending} pending`,
      householdLabel: `${pending} pending change${pending === 1 ? '' : 's'}`,
      dotClass: 'bg-terracotta-500 animate-pulse',
      pillTextClass: 'text-terracotta-700',
      pillBgClass: 'bg-terracotta-50 border-terracotta-200',
    };
  }

  if (realtimeState === 'reconnecting') {
    return {
      kind: 'reconnecting',
      shortLabel: 'Reconnecting...',
      householdLabel: 'Reconnecting...',
      dotClass: 'bg-amber-500 animate-pulse',
      pillTextClass: 'text-amber-800',
      pillBgClass: 'bg-amber-50 border-amber-200',
    };
  }

  if (realtimeState === 'connecting') {
    return {
      kind: 'connecting',
      shortLabel: 'Connecting...',
      householdLabel: 'Connecting...',
      dotClass: 'bg-terracotta-400 animate-pulse',
      pillTextClass: 'text-ink-700',
      pillBgClass: 'bg-cream-100 border-borderWarm',
    };
  }

  if (realtimeState === 'connected') {
    return {
      kind: 'synced',
      shortLabel: 'Synced',
      householdLabel: 'Connected • Synced',
      dotClass: 'bg-botanical-600',
      pillTextClass: 'text-botanical-800',
      pillBgClass: 'bg-[#E8F5E9]/70 border-[#C8E6C9]',
    };
  }

  return {
    kind: 'connecting',
    shortLabel: 'Standby',
    householdLabel: 'Connecting...',
    dotClass: 'bg-ink-400',
    pillTextClass: 'text-ink-600',
    pillBgClass: 'bg-cream-100 border-borderWarm',
  };
}
