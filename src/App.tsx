import React, { useState, useEffect, useCallback } from 'react';
import { db } from './db/database';
import {
  Item,
  CategoryType,
  Household as HouseholdType,
  HouseholdInvitation,
  HouseholdMember,
  GroceryList,
  Recipe,
  Meal,
  RecipeIngredient,
  DayOfWeek,
  MealType,
} from './sync/types';
import { syncEngine, SyncEngineStatus } from './sync/syncEngine';
import { realtimeCoordinator, type RealtimeConnectionState } from './sync/realtime';
import { initializeDatabaseSeed } from './lib/seedData';
import { householdService, clearLocalHouseholdCache, extractInitials } from './services/householdService';
import {
  invitationService,
  PENDING_INVITE_STORAGE_KEY,
  persistPendingInviteFromRedirect,
} from './services/invitationService';
import { enqueueOutboxOperation, generateUUID } from './sync/outbox';
import { applyLocalItemUpdate } from './sync/conflictResolver';
import { detectGroceryCategory } from './lib/groceryCategorizer';
import { AuthFlow } from './components/AuthFlow';
import { EmailVerificationView } from './components/EmailVerificationView';
import { ResetPasswordView } from './components/ResetPasswordView';
import { KeptAuthUser, getStoredProfile, saveProfileForUser, signOutCurrentUser } from './lib/auth';
import { isSupabaseConfigured, supabase } from './lib/supabase';

// Components
import { Sidebar, NavTab } from './components/Sidebar';
import { MobileNav } from './components/MobileNav';
import { AddItemSheet } from './components/AddItemSheet';
import { SyncModal } from './components/SyncModal';
import { HouseholdModal } from './components/HouseholdModal';
import { JoinHouseholdView } from './components/JoinHouseholdView';
import { MobileSplashScreen } from './components/MobileSplashScreen';
import { KepvraLogo } from './components/KepvraLogo';

// Pages
import { Groceries } from './pages/Groceries';
import { Home } from './pages/Home';
import { Meals } from './pages/Meals';
import { Recipes } from './pages/Recipes';
import { HouseholdPage } from './pages/Household';
import { Settings } from './pages/Settings';
import { MobileGroceryView } from './pages/MobileGroceryView';

export const AUTH_ONLY_PATHS = new Set(['login', 'signin', 'signup', 'create-account', 'register']);

export function resolveAuthViewFromPath(pathname: string): 'signin' | 'signup' {
  const trimmedPath = pathname.toLowerCase().replace(/^\/|\/$/g, '');
  if (trimmedPath === 'signup' || trimmedPath === 'create-account' || trimmedPath === 'register') {
    return 'signup';
  }
  return 'signin';
}

export function normalizeUrlAfterAuth(): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const trimmedPath = window.location.pathname.toLowerCase().replace(/^\/|\/$/g, '');
  if (AUTH_ONLY_PATHS.has(trimmedPath)) {
    window.history.replaceState(null, '', '/');
  } else if (window.location.hash.includes('access_token=') || window.location.search.includes('code=')) {
    const cleanParams = new URLSearchParams(window.location.search);
    ['code', 'state', 'type', 'error', 'error_code', 'error_description'].forEach((param) =>
      cleanParams.delete(param)
    );
    const cleanQuery = cleanParams.toString();
    const cleanUrl = cleanQuery
      ? `${window.location.pathname}?${cleanQuery}`
      : window.location.pathname;
    window.history.replaceState(null, '', cleanUrl);
  }
}

export const App: React.FC = () => {
  // Helpers to resolve tab and invite tokens from current URL location
  const getTabFromLocation = (): NavTab => {
    if (typeof window === 'undefined') return 'groceries';
    const path = window.location.pathname.toLowerCase().replace(/^\/|\/$/g, '');
    if (path === 'household') return 'household';
    if (path === 'home') return 'home';
    if (path === 'meals') return 'meals';
    if (path === 'recipes') return 'recipes';
    if (path === 'settings') return 'settings';
    return 'groceries';
  };

  const getInviteTokenFromLocation = (): string | null => {
    if (typeof window === 'undefined') return null;
    const searchParams = new URLSearchParams(window.location.search);
    const tokenParam = searchParams.get('token') || searchParams.get('invite');
    if (tokenParam !== null) return tokenParam.trim();
    if (window.location.pathname.startsWith('/join')) {
      const match = window.location.pathname.match(/\/join\/([^/?#]+)/);
      if (match && match[1]) {
        return decodeURIComponent(match[1]).trim();
      }
      return ''; // Route /join without specific token
    }
    return null;
  };

  // Navigation & View state
  const [currentTab, setCurrentTab] = useState<NavTab>(getTabFromLocation);

  // Modals
  const [isAddItemOpen, setIsAddItemOpen] = useState(false);
  const [addItemCategory, setAddItemCategory] = useState<CategoryType>('Produce');
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [isHouseholdModalOpen, setIsHouseholdModalOpen] = useState(false);

  // Data state
  const [household, setHousehold] = useState<HouseholdType | null>(null);
  const [lists, setLists] = useState<GroceryList[]>([]);
  const [invitations, setInvitations] = useState<HouseholdInvitation[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [meals, setMeals] = useState<Meal[]>([]);
  const [currentMember, setCurrentMember] = useState<HouseholdMember | null>(null);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [realtimeState, setRealtimeState] = useState<RealtimeConnectionState>(
    realtimeCoordinator.getConnectionState()
  );
  const [realtimeError, setRealtimeError] = useState<string | null>(
    realtimeCoordinator.getConnectionError()
  );

  // Auth state
  const [authUser, setAuthUser] = useState<KeptAuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isDataReady, setIsDataReady] = useState(false);
  const [splashMinElapsed, setSplashMinElapsed] = useState(false);
  const [splashDismissed, setSplashDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    // Skip splash dwell for deep-linked verification / recovery / invite flows or desktop
    const path = window.location.pathname.toLowerCase();
    const hash = window.location.hash.toLowerCase();
    const search = window.location.search.toLowerCase();
    const isDeepLink =
      path.startsWith('/auth/') ||
      path.startsWith('/reset-password') ||
      path.startsWith('/join') ||
      hash.includes('type=recovery') ||
      hash.includes('type=signup') ||
      search.includes('type=recovery') ||
      search.includes('code=') ||
      search.includes('token=') ||
      search.includes('invite=');
    return isDeepLink || window.innerWidth >= 768;
  });
  const [splashExiting, setSplashExiting] = useState(false);
  const [authView, setAuthView] = useState<'signin' | 'signup' | 'reset-password'>(() => {
    if (typeof window !== 'undefined') {
      return resolveAuthViewFromPath(window.location.pathname);
    }
    return 'signin';
  });

  // Recovery & Email Confirmation active states
  const [isRecoveryActive, setIsRecoveryActive] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname.toLowerCase();
    const hash = window.location.hash.toLowerCase();
    const search = window.location.search.toLowerCase();
    return (
      path.startsWith('/reset-password') ||
      hash.includes('type=recovery') ||
      search.includes('type=recovery') ||
      search.includes('next=/reset-password')
    );
  });

  const [isEmailConfirmationActive, setIsEmailConfirmationActive] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname.toLowerCase();
    const hash = window.location.hash.toLowerCase();
    const search = window.location.search.toLowerCase();
    const isRecovery =
      path.startsWith('/reset-password') ||
      hash.includes('type=recovery') ||
      search.includes('type=recovery') ||
      search.includes('next=/reset-password');
    if (isRecovery) return false;

    return (
      path.startsWith('/auth/callback') ||
      path.startsWith('/auth/verified') ||
      hash.includes('type=signup') ||
      hash.includes('type=email_change') ||
      (search.includes('code=') && !search.includes('next=/reset-password'))
    );
  });

  // Sync state
  const [syncStatus, setSyncStatus] = useState<SyncEngineStatus>(syncEngine.getStatus());

  // Invitation token detection from URL
  const [inviteToken, setInviteToken] = useState<string | null>(() => {
    const fromUrl = getInviteTokenFromLocation();
    if (fromUrl) {
      try {
        window.sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, fromUrl);
      } catch {
        // Ignore storage failures
      }
      return fromUrl;
    }
    return null;
  });

  const restorePendingInviteIfAny = useCallback((): string | null => {
    const urlToken = getInviteTokenFromLocation();
    if (urlToken) return urlToken;

    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      const redirectParam = searchParams.get('redirect');
      const redirectToken = persistPendingInviteFromRedirect(redirectParam);
      if (redirectToken) return redirectToken;
      try {
        const stored = window.sessionStorage.getItem(PENDING_INVITE_STORAGE_KEY);
        if (stored) return stored.trim();
      } catch {
        // Ignore storage failures
      }
    }
    return null;
  }, []);

  const handleSignOut = useCallback(async () => {
    await realtimeCoordinator.disconnect();
    setAuthUser(null);
    setAuthView('signin');
    setHousehold(null);
    setLists([]);
    setInvitations([]);
    setMembers([]);
    setCurrentMember(null);
    setItems([]);
    setMeals([]);
    setOnlineUserIds(new Set());
    syncEngine.setCurrentUserId('');
    await clearLocalHouseholdCache();
    if (supabase) {
      try {
        await signOutCurrentUser();
      } catch {
        // Ignore sign-out failures
      }
    }
  }, []);

  // URL synchronization
  const handleSelectTab = (tab: NavTab) => {
    setCurrentTab(tab);
    if (typeof window !== 'undefined' && window.history?.pushState) {
      const targetPath = tab === 'groceries' ? '/' : `/${tab}`;
      if (window.location.pathname !== targetPath) {
        window.history.pushState(null, '', targetPath);
      }
    }
  };

  useEffect(() => {
    const handleUrlChange = () => {
      setInviteToken(getInviteTokenFromLocation());
      setCurrentTab(getTabFromLocation());
      const path = window.location.pathname.toLowerCase();
      const trimmedPath = path.replace(/^\/|\/$/g, '');
      const hash = window.location.hash.toLowerCase();
      const search = window.location.search.toLowerCase();

      if (trimmedPath === 'signup' || trimmedPath === 'create-account' || trimmedPath === 'register') {
        setAuthView('signup');
      } else if (trimmedPath === 'login' || trimmedPath === 'signin') {
        setAuthView('signin');
      }

      const recoveryFound =
        path.startsWith('/reset-password') ||
        hash.includes('type=recovery') ||
        search.includes('type=recovery') ||
        search.includes('next=/reset-password');

      setIsRecoveryActive(recoveryFound);

      if (!recoveryFound) {
        setIsEmailConfirmationActive(
          path.startsWith('/auth/callback') ||
          path.startsWith('/auth/verified') ||
          hash.includes('type=signup') ||
          hash.includes('type=email_change') ||
          (search.includes('code=') && !search.includes('next=/reset-password'))
        );
      }
    };

    window.addEventListener('popstate', handleUrlChange);
    return () => window.removeEventListener('popstate', handleUrlChange);
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setAuthReady(true);
      return;
    }

    const supabaseClient = supabase;
    let isMounted = true;

    const hydrateSession = async () => {
      try {
        const { data: { session }, error } = await supabaseClient.auth.getSession();
        if (error) throw error;

        if (session?.user) {
          const user: KeptAuthUser = {
            id: session.user.id,
            email: session.user.email,
            phone: session.user.phone,
            full_name: session.user.user_metadata?.full_name ?? session.user.user_metadata?.name ?? null,
            avatar_url: session.user.user_metadata?.avatar_url ?? null,
          };

          if (isMounted) {
            // Only set authUser as normal application user if not in an active recovery or confirmation flow
            if (!isRecoveryActive && !isEmailConfirmationActive) {
              setAuthUser(user);
              syncEngine.setCurrentUserId(user.id);

              // Clean tokens or auth-only route paths from URL once authenticated
              normalizeUrlAfterAuth();

              const pendingInvite = restorePendingInviteIfAny();
              if (pendingInvite) {
                setInviteToken((prev) => prev ?? pendingInvite);
              }
            }
          }
        }
      } catch {
        if (isMounted) {
          setAuthUser(null);
        }
      } finally {
        if (isMounted) {
          setAuthReady(true);
        }
      }
    };

    hydrateSession();
    const { data: authListener } = supabaseClient.auth.onAuthStateChange((event, session) => {
      if (!isMounted) return;

      if (event === 'PASSWORD_RECOVERY') {
        setIsRecoveryActive(true);
        return;
      }

      if (event === 'SIGNED_OUT') {
        void realtimeCoordinator.disconnect();
        setAuthUser(null);
        setIsRecoveryActive(false);
        setHousehold(null);
        setLists([]);
        setInvitations([]);
        setMembers([]);
        setCurrentMember(null);
        setItems([]);
        setMeals([]);
        setOnlineUserIds(new Set());
        syncEngine.setCurrentUserId('');
        return;
      }

      if (session?.user) {
        const user: KeptAuthUser = {
          id: session.user.id,
          email: session.user.email,
          phone: session.user.phone,
          full_name: session.user.user_metadata?.full_name ?? session.user.user_metadata?.name ?? null,
          avatar_url: session.user.user_metadata?.avatar_url ?? null,
        };

        // Don't auto-enter dashboard if user is currently resetting password or on email confirmation page
        if (!isRecoveryActive && !isEmailConfirmationActive) {
          setAuthUser(user);
          syncEngine.setCurrentUserId(user.id);

          normalizeUrlAfterAuth();

          const pendingInvite = restorePendingInviteIfAny();
          if (pendingInvite) {
            setInviteToken((prev) => prev ?? pendingInvite);
          }
        }
        return;
      }

      setAuthUser(null);
    });

    return () => {
      isMounted = false;
      authListener.subscription.unsubscribe();
    };
  }, [isRecoveryActive, isEmailConfirmationActive]);

  // Load data from Supabase (when authenticated) or Dexie
  const reloadFromDexie = useCallback(async () => {
    const [loadedHouseholds, loadedLists, loadedInvites, loadedItems, loadedMembers, loadedRecipes, loadedMeals] =
      await Promise.all([
        db.households.toArray(),
        db.lists.toArray(),
        db.household_invitations.toArray(),
        db.items.toArray(),
        db.household_members.toArray(),
        db.recipes.toArray(),
        db.meals.toArray(),
      ]);

    setHousehold(loadedHouseholds[0] || null);
    setLists(loadedLists);
    setInvitations(loadedInvites);
    setItems(loadedItems);
    setMembers(loadedMembers);
    setRecipes(loadedRecipes);
    setMeals(loadedMeals);

    const activeUserId = authUser?.id || syncEngine.getCurrentUserId();
    if (loadedMembers.length > 0) {
      const authenticatedMember =
        (activeUserId ? loadedMembers.find((m) => m.user_id === activeUserId) : null) ||
        (!isSupabaseConfigured ? loadedMembers.find((m) => m.role === 'Owner') || loadedMembers[0] : null);

      setCurrentMember(authenticatedMember || null);
      if (authenticatedMember && !syncEngine.getCurrentUserId()) {
        syncEngine.setCurrentUserId(authenticatedMember.user_id);
      }
    } else {
      setCurrentMember(null);
    }
  }, [authUser?.id]);

  const refreshAllData = useCallback(async () => {
    await initializeDatabaseSeed();
    const loadedRecipes = await db.recipes.toArray();
    setRecipes(loadedRecipes);

    if (isSupabaseConfigured && supabase) {
      const uid = authUser?.id || syncEngine.getCurrentUserId();
      if (!uid) {
        setHousehold(null);
        setLists([]);
        setInvitations([]);
        setMembers([]);
        setCurrentMember(null);
        setItems([]);
        setMeals([]);
        return;
      }

      const result = await householdService.fetchAuthorizedHousehold(uid);
      if (result.status === 'ok') {
        const snap = result.snapshot;
        setHousehold(snap.household);
        setLists(snap.lists);
        setInvitations(snap.invitations);
        setMembers(snap.members);
        setCurrentMember(snap.activeMember);
        setItems(snap.items);
        setMeals(snap.meals);
        const [pendingCnt, failedCnt] = await Promise.all([
          syncEngine.getPendingCount(),
          syncEngine.getFailedCount(),
        ]);
        if ((pendingCnt > 0 || failedCnt > 0) && syncEngine.isEffectivelyOnline()) {
          void syncEngine.flushOutbox();
        } else {
          syncEngine.refreshStatus();
        }
        return;
      }

      if (result.status === 'no_household') {
        setHousehold(null);
        setLists([]);
        setInvitations([]);
        setMembers([]);
        setCurrentMember(null);
        setItems([]);
        setMeals([]);
        await realtimeCoordinator.disconnect();
        return;
      }

      if (result.status === 'offline_fallback' && result.snapshot) {
        const snap = result.snapshot;
        setHousehold(snap.household);
        setLists(snap.lists);
        setInvitations(snap.invitations);
        setMembers(snap.members);
        setCurrentMember(snap.activeMember);
        setItems(snap.items);
        setMeals(snap.meals);
        const [pendingCnt, failedCnt] = await Promise.all([
          syncEngine.getPendingCount(),
          syncEngine.getFailedCount(),
        ]);
        if ((pendingCnt > 0 || failedCnt > 0) && syncEngine.isEffectivelyOnline()) {
          void syncEngine.flushOutbox();
        } else {
          syncEngine.refreshStatus();
        }
        return;
      }

      setHousehold(null);
      setLists([]);
      setInvitations([]);
      setMembers([]);
      setCurrentMember(null);
      setItems([]);
      setMeals([]);
      return;
    }

    await reloadFromDexie();
  }, [authUser?.id, reloadFromDexie]);

  const handleAuthenticated = useCallback(
    async (user: KeptAuthUser) => {
      setAuthUser(user);
      const profile = getStoredProfile(user.id) ?? {};
      saveProfileForUser(user.id, {
        full_name: user.full_name || profile.full_name,
        avatar_url: user.avatar_url || profile.avatar_url,
      });
      syncEngine.setCurrentUserId(user.id);
      normalizeUrlAfterAuth();

      const pendingInvite = restorePendingInviteIfAny();
      if (pendingInvite) {
        setInviteToken(pendingInvite);
      }

      await refreshAllData();
    },
    [refreshAllData, restorePendingInviteIfAny]
  );

  // Initial load & sync listeners
  useEffect(() => {
    let unsubscribeSync: (() => void) | undefined;
    let unsubscribePresence: (() => void) | undefined;
    let unsubscribeRealtimeState: (() => void) | undefined;
    let unsubscribeRealtimeError: (() => void) | undefined;

    const setup = async () => {
      try {
        await refreshAllData();
        realtimeCoordinator.init();

        unsubscribeSync = syncEngine.subscribe((status) => {
          setSyncStatus(status);
          db.items.toArray().then(setItems);
        });
        unsubscribePresence = realtimeCoordinator.subscribePresence((onlineIds) => {
          setOnlineUserIds(onlineIds);
        });
        unsubscribeRealtimeState = realtimeCoordinator.subscribeConnectionState((state) => {
          setRealtimeState(state);
        });
        unsubscribeRealtimeError = realtimeCoordinator.subscribeConnectionError((err) => {
          setRealtimeError(err);
        });
      } finally {
        setIsDataReady(true);
      }
    };

    setup();

    return () => {
      if (unsubscribeSync) unsubscribeSync();
      if (unsubscribePresence) unsubscribePresence();
      if (unsubscribeRealtimeState) unsubscribeRealtimeState();
      if (unsubscribeRealtimeError) unsubscribeRealtimeError();
    };
  }, [refreshAllData]);

  // Household-scoped Supabase Realtime + Presence connection lifecycle
  const activeHouseholdIdForRealtime =
    household?.id || currentMember?.household_id || members[0]?.household_id || '';
  const authenticatedUserId = authUser?.id || '';
  const hasVerifiedMembership = Boolean(
    authenticatedUserId &&
      activeHouseholdIdForRealtime &&
      members.some(
        (m) =>
          m.user_id === authenticatedUserId &&
          m.household_id === activeHouseholdIdForRealtime
      )
  );

  useEffect(() => {
    if (!isSupabaseConfigured || !authenticatedUserId || !hasVerifiedMembership) {
      void realtimeCoordinator.disconnect();
      return;
    }

    void realtimeCoordinator.connectHousehold(activeHouseholdIdForRealtime, authenticatedUserId, {
      onMembersChanged: async () => {
        await reloadFromDexie();
      },
      onMembershipRevoked: async () => {
        await clearLocalHouseholdCache();
        await realtimeCoordinator.disconnect();
        setHousehold(null);
        setLists([]);
        setInvitations([]);
        setMembers([]);
        setCurrentMember(null);
        setItems([]);
        setMeals([]);
        setCurrentTab('household');
      },
      onHouseholdChanged: async (updated) => {
        setHousehold(updated);
      },
      onItemsChanged: async () => {
        const latestItems = await db.items
          .where('household_id')
          .equals(activeHouseholdIdForRealtime)
          .toArray();
        setItems(latestItems);
      },
      onMealsChanged: async () => {
        const latestMeals = await db.meals
          .where('household_id')
          .equals(activeHouseholdIdForRealtime)
          .toArray();
        setMeals(latestMeals);
      },
    });

    return () => {
      void realtimeCoordinator.disconnect();
    };
  }, [activeHouseholdIdForRealtime, authenticatedUserId, hasVerifiedMembership, reloadFromDexie]);

  // Brief settle & smooth fade-out for the mobile KEPVRA splash screen
  useEffect(() => {
    if (splashDismissed) return;
    const timer = window.setTimeout(() => {
      setSplashMinElapsed(true);
    }, 850);
    return () => window.clearTimeout(timer);
  }, [splashDismissed]);

  useEffect(() => {
    if (splashDismissed) return;
    if (authReady && isDataReady && splashMinElapsed) {
      setSplashExiting(true);
      const fadeTimer = window.setTimeout(() => {
        setSplashDismissed(true);
      }, 360);
      return () => window.clearTimeout(fadeTimer);
    }
  }, [authReady, isDataReady, splashMinElapsed, splashDismissed]);

  // Item Mutations (Offline-First via syncEngine)
  const handleToggleCheck = async (itemId: string, currentChecked: boolean) => {
    const updated = await syncEngine.mutateItem(itemId, {
      checked: !currentChecked,
    });
    setItems((prev) => prev.map((i) => (i.id === itemId ? updated : i)));
    realtimeCoordinator.broadcastItemUpdate(updated);
  };

  const handleUpdateQuantity = async (itemId: string, newQuantity: string) => {
    const updated = await syncEngine.mutateItem(itemId, {
      quantity: newQuantity,
    });
    setItems((prev) => prev.map((i) => (i.id === itemId ? updated : i)));
    realtimeCoordinator.broadcastItemUpdate(updated);
  };

  const handleDeleteItem = async (itemId: string) => {
    const now = new Date().toISOString();
    const updated = await syncEngine.mutateItem(itemId, {
      deleted_at: now,
    });
    setItems((prev) => prev.map((i) => (i.id === itemId ? updated : i)));
    realtimeCoordinator.broadcastItemUpdate(updated);
  };

  const handleCreateItem = async (newItem: {
    name: string;
    quantity: string;
    category: CategoryType;
    addToMealPlan: boolean;
    household_id?: string;
    assigned_to_user_id?: string;
  }) => {
    const householdId =
      newItem.household_id ||
      household?.id ||
      currentMember?.household_id ||
      members[0]?.household_id ||
      (isSupabaseConfigured ? '' : 'h_default_household_01');

    if (!householdId) {
      handleSelectTab('household');
      return;
    }

    const activeListId = lists[0]?.id || (isSupabaseConfigured ? householdId : 'l_main_kitchen_list_01');

    const created = await syncEngine.createItem({
      household_id: householdId,
      list_id: activeListId,
      name: newItem.name,
      quantity: newItem.quantity,
      category: newItem.category,
      checked: false,
      deleted_at: null,
    });

    setItems((prev) => [...prev, created]);
    realtimeCoordinator.broadcastItemUpdate(created);
  };

  const handleRemoveAllItems = async () => {
    const activeHouseholdId =
      household?.id ||
      currentMember?.household_id ||
      members[0]?.household_id ||
      (isSupabaseConfigured ? '' : 'h_default_household_01');

    // Only target active grocery items belonging to the currently selected household list
    const itemsToRemove = items.filter(
      (item) =>
        !item.deleted_at &&
        (!item.household_id || item.household_id === activeHouseholdId)
    );

    if (itemsToRemove.length === 0) return;

    const now = new Date().toISOString();
    const currentUserId = syncEngine.getCurrentUserId();
    const clientId = syncEngine.getClientId();
    const isOnline = syncEngine.isEffectivelyOnline();

    const updatedItems: Item[] = [];

    await db.transaction('rw', db.items, db.outbox_operations, async () => {
      for (const item of itemsToRemove) {
        const updated = applyLocalItemUpdate(item, { deleted_at: now }, currentUserId);
        updated.sync_status = isOnline ? 'pending' : 'offline';
        await db.items.put(updated);
        await enqueueOutboxOperation(
          'items',
          updated.id,
          'UPDATE',
          {
            deleted_at: now,
            updated_at: updated.updated_at,
            updated_by: updated.updated_by,
            field_metadata: updated.field_metadata,
          },
          clientId
        );
        updatedItems.push(updated);
      }
    });

    // Update state immediately
    setItems((prev) =>
      prev.map((i) => {
        const u = updatedItems.find((x) => x.id === i.id);
        return u || i;
      })
    );

    // Broadcast update
    for (const u of updatedItems) {
      realtimeCoordinator.broadcastItemUpdate(u);
    }

    if (isOnline) {
      syncEngine.flushOutbox();
    }
  };

  // Recipe actions
  const handleAddIngredientToList = async (name: string, quantity: string) => {
    const detected = detectGroceryCategory(name);
    await handleCreateItem({
      name,
      quantity,
      category: detected.category || 'Pantry',
      addToMealPlan: false,
    });
  };

  const handleAddAllIngredientsToList = async (ingredients: RecipeIngredient[]) => {
    for (const ing of ingredients) {
      const detected = detectGroceryCategory(ing.name);
      await handleCreateItem({
        name: ing.name,
        quantity: ing.quantity,
        category: detected.category || 'Produce',
        addToMealPlan: false,
      });
    }
  };

  // Meal Planner actions
  const handleSaveMeal = async (params: {
    existingMealId?: string;
    household_id: string;
    date: string;
    week_start: string;
    day_of_week: DayOfWeek;
    meal_type: MealType;
    title: string;
    image_url: string;
    recipe_id?: string;
    servings?: number;
    calories_per_serving?: number;
  }) => {
    const resolvedHouseholdId =
      household?.id || currentMember?.household_id || members[0]?.household_id || params.household_id;
    const clientId = syncEngine.getClientId();
    if (params.existingMealId) {
      const existing = await db.meals.get(params.existingMealId);
      const updated: Meal = {
        ...(existing || {}),
        id: params.existingMealId,
        household_id: resolvedHouseholdId,
        date: params.date,
        week_start: params.week_start,
        day_of_week: params.day_of_week,
        meal_type: params.meal_type,
        title: params.title,
        image_url: params.image_url,
        recipe_id: params.recipe_id,
        servings: params.servings !== undefined ? params.servings : (existing?.servings ?? 1),
        calories_per_serving: params.calories_per_serving !== undefined ? params.calories_per_serving : existing?.calories_per_serving,
        created_at: existing?.created_at || new Date().toISOString(),
      };
      if (!params.recipe_id) {
        delete updated.recipe_id;
      }

      await db.transaction('rw', db.meals, db.outbox_operations, async () => {
        await db.meals.put(updated);
        await enqueueOutboxOperation(
          'meals',
          updated.id,
          'UPDATE',
          { ...updated },
          clientId
        );
      });

      setMeals((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } else {
      const newMeal: Meal = {
        id: generateUUID(),
        household_id: resolvedHouseholdId,
        date: params.date,
        week_start: params.week_start,
        day_of_week: params.day_of_week,
        meal_type: params.meal_type,
        title: params.title,
        image_url: params.image_url,
        recipe_id: params.recipe_id,
        servings: params.servings ?? 1,
        calories_per_serving: params.calories_per_serving,
        created_at: new Date().toISOString(),
      };
      if (!params.recipe_id) {
        delete newMeal.recipe_id;
      }

      await db.transaction('rw', db.meals, db.outbox_operations, async () => {
        await db.meals.put(newMeal);
        await enqueueOutboxOperation(
          'meals',
          newMeal.id,
          'INSERT',
          { ...newMeal },
          clientId
        );
      });

      setMeals((prev) => [...prev, newMeal]);
    }

    if (syncEngine.isEffectivelyOnline()) {
      syncEngine.flushOutbox();
    }
  };

  const handleDeleteMeal = async (mealId: string) => {
    const clientId = syncEngine.getClientId();
    await db.transaction('rw', db.meals, db.outbox_operations, async () => {
      await db.meals.delete(mealId);
      await enqueueOutboxOperation(
        'meals',
        mealId,
        'DELETE',
        { id: mealId },
        clientId
      );
    });

    setMeals((prev) => prev.filter((m) => m.id !== mealId));

    if (syncEngine.isEffectivelyOnline()) {
      syncEngine.flushOutbox();
    }
  };

  const handleAddMeal = async (newMeal: Omit<Meal, 'id' | 'created_at'>) => {
    const mealWithId: Meal = {
      ...newMeal,
      id: `m_${Date.now()}`,
      created_at: new Date().toISOString(),
    };
    await db.meals.add(mealWithId);
    setMeals((prev) => [...prev, mealWithId]);
  };

  const handleBatchSaveMeals = async (newMeals: Meal[]) => {
    const clientId = syncEngine.getClientId();
    await db.transaction('rw', db.meals, db.outbox_operations, async () => {
      await db.meals.bulkPut(newMeals);
      for (const m of newMeals) {
        await enqueueOutboxOperation(
          'meals',
          m.id,
          'INSERT',
          { ...m },
          clientId
        );
      }
    });

    setMeals((prev) => {
      const existingIds = new Set(prev.map((m) => m.id));
      const toAdd = newMeals.filter((m) => !existingIds.has(m.id));
      return [...prev, ...toAdd];
    });

    if (syncEngine.isEffectivelyOnline()) {
      syncEngine.flushOutbox();
    }
  };

  // Household Member Add (local demo fallback only)
  const handleAddHouseholdMember = async (name: string, role: 'Owner' | 'Member') => {
    if (isSupabaseConfigured) return;
    const targetHouseholdId = household?.id || currentMember?.household_id || members[0]?.household_id;
    if (!targetHouseholdId) return;

    const newMem: HouseholdMember = {
      id: `m_${Date.now()}`,
      household_id: targetHouseholdId,
      user_id: name.toLowerCase().replace(/\s+/g, '_'),
      name,
      role,
      initials: extractInitials(name),
      created_at: new Date().toISOString(),
    };

    await db.household_members.add(newMem);
    setMembers((prev) => [...prev, newMem]);
    setIsHouseholdModalOpen(false);
  };

  // Household Member Profile Update
  const handleUpdateHouseholdMember = async (updated: HouseholdMember) => {
    if (isSupabaseConfigured && supabase) {
      const res = await householdService.updateMemberProfile(updated);
      if (res.success) {
        const normalized = { ...updated, initials: extractInitials(updated.name) };
        setMembers((prev) => prev.map((m) => (m.id === normalized.id ? normalized : m)));
        if (currentMember?.id === normalized.id) {
          setCurrentMember(normalized);
        }
      }
      return;
    }

    const clientId = syncEngine.getClientId();
    await db.transaction('rw', db.household_members, db.outbox_operations, async () => {
      await db.household_members.put(updated);
      await enqueueOutboxOperation(
        'household_members',
        updated.id,
        'UPDATE',
        { ...updated },
        clientId
      );
    });

    setMembers((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    if (currentMember?.id === updated.id) {
      setCurrentMember(updated);
    }
  };

  const handleRemoveHouseholdMember = async (memberId: string) => {
    const res = await householdService.removeMember(memberId);
    if (res.success) {
      setMembers((prev) => prev.filter((m) => m.id !== memberId));
    }
    return res;
  };

  const handleCreateHousehold = async (householdName: string, ownerName: string) => {
    const res = await householdService.createHousehold(
      householdName,
      ownerName,
      authUser?.avatar_url || undefined
    );
    if (res.success) {
      await refreshAllData();
    }
    return res;
  };

  const handleRevokeInvitation = async (invitationId: string) => {
    try {
      const res = await invitationService.revokeInvitation(invitationId);
      if (res.success) {
        setInvitations((prev) =>
          prev.map((inv) => (inv.id === invitationId ? { ...inv, status: 'revoked' } : inv))
        );
      }
      return res;
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Could not revoke invitation.',
      };
    }
  };

  const refreshInvitationsList = async () => {
    const hhId = household?.id || currentMember?.household_id || members[0]?.household_id;
    if (!hhId) return;
    const latest = await invitationService.listInvitations(hhId);
    setInvitations(latest);
  };

  const activeGroceryCount = items.filter((i) => !i.deleted_at && !i.checked).length;

  if (!authReady) {
    return (
      <>
        {!splashDismissed && <MobileSplashScreen isExiting={splashExiting} />}
        <div className="min-h-screen bg-cream-100 flex items-center justify-center px-4">
          <div className="rounded-3xl border border-borderWarm bg-white p-8 text-center shadow-card max-w-sm w-full space-y-4">
            <KepvraLogo variant="splash" showTagline={true} className="mx-auto max-w-[225px]" />
            <div className="flex items-center justify-center gap-2 pt-1">
              <div className="w-4 h-4 rounded-full border-2 border-borderWarm border-t-terracotta-500 animate-spin" />
              <p className="font-serif text-lg text-ink-900">Preparing your household space…</p>
            </div>
          </div>
        </div>
      </>
    );
  }

  // 1. Dedicated Email Confirmation Callback & Verification screen
  if (isEmailConfirmationActive) {
    return (
      <EmailVerificationView
        onVerificationComplete={async (user) => {
          setIsEmailConfirmationActive(false);
          const pendingInvite = restorePendingInviteIfAny();
          await handleAuthenticated(user);
          if (pendingInvite) {
            setInviteToken(pendingInvite);
            if (typeof window !== 'undefined' && window.history?.replaceState) {
              window.history.replaceState({}, '', `/join?token=${encodeURIComponent(pendingInvite)}`);
            }
          } else if (typeof window !== 'undefined' && window.history?.replaceState) {
            window.history.replaceState({}, '', '/');
          }
        }}
        onNavigateToSignIn={() => {
          setIsEmailConfirmationActive(false);
          setAuthUser(null);
          setAuthView('signin');
          if (typeof window !== 'undefined' && window.history?.replaceState) {
            window.history.replaceState({}, '', '/');
          }
        }}
      />
    );
  }

  // 2. Dedicated Password Reset Page
  if (isRecoveryActive || (typeof window !== 'undefined' && window.location.pathname.startsWith('/reset-password'))) {
    return (
      <ResetPasswordView
        isRecoverySessionValid={isRecoveryActive}
        onPasswordResetComplete={() => {
          setIsRecoveryActive(false);
          setAuthUser(null);
          setAuthView('signin');
          if (typeof window !== 'undefined' && window.history?.replaceState) {
            window.history.replaceState({}, '', '/');
          }
        }}
        onNavigateToSignIn={() => {
          setIsRecoveryActive(false);
          setAuthUser(null);
          setAuthView('signin');
          if (typeof window !== 'undefined' && window.history?.replaceState) {
            window.history.replaceState({}, '', '/');
          }
        }}
      />
    );
  }

  if (!authUser) {
    return (
      <>
        {!splashDismissed && <MobileSplashScreen isExiting={splashExiting} />}
        <AuthFlow key={authView} onAuthenticated={handleAuthenticated} initialView={authView} />
      </>
    );
  }

  if (inviteToken !== null) {
    return (
      <JoinHouseholdView
        token={inviteToken}
        onJoinSuccess={async () => {
          await refreshAllData();
          if (typeof window !== 'undefined' && window.history?.replaceState) {
            window.history.replaceState({}, '', '/household');
          }
          setInviteToken(null);
          setCurrentTab('household');
        }}
        onCancel={() => {
          if (typeof window !== 'undefined') {
            try {
              window.sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
            } catch {
              // Ignore storage failures
            }
            if (window.history?.replaceState) {
              window.history.replaceState({}, '', '/household');
            }
          }
          setInviteToken(null);
          setCurrentTab('household');
        }}
      />
    );
  }

  const fallbackMemberProfile: HouseholdMember = {
    id: `temp_${authUser.id}`,
    user_id: authUser.id,
    household_id: household?.id || '',
    name: authUser.full_name || (authUser.email ? authUser.email.split('@')[0] : 'Member'),
    initials: extractInitials(
      authUser.full_name || (authUser.email ? authUser.email.split('@')[0] : 'Member')
    ),
    avatar_url: authUser.avatar_url || undefined,
    role: 'Member',
    created_at: '',
  };

  const resolvedCurrentMember = currentMember || members.find((m) => m.user_id === authUser.id) || fallbackMemberProfile;
  const isOwner = resolvedCurrentMember.role === 'Owner' && Boolean(household?.id || currentMember?.household_id);

  return (
    <div className="min-h-screen bg-cream-100 flex flex-col font-sans text-ink-900">
      {!splashDismissed && <MobileSplashScreen isExiting={splashExiting} />}
      {/* Main Responsive Application Layout */}
      <div className="flex-1 flex max-w-[1700px] w-full mx-auto min-h-screen">
        {/* Left Desktop Sidebar (hidden on mobile, flex on md+) */}
        <Sidebar
          currentTab={currentTab}
          onSelectTab={handleSelectTab}
          members={members}
          onInviteMember={() => setIsHouseholdModalOpen(true)}
          onOpenSyncModal={() => setIsSyncModalOpen(true)}
          isOnline={syncStatus.isOnline}
          pendingCount={syncStatus.pendingCount}
          syncStatus={syncStatus}
          realtimeState={realtimeState}
          onlineUserIds={onlineUserIds}
          currentAuthUserId={authUser.id}
          isOwner={isOwner}
        />

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 bg-cream-100 overflow-y-auto pb-24 md:pb-8">
          {currentTab === 'groceries' && (
            <>
              {/* Mobile Grocery View (< 768px) */}
              <div className="block md:hidden">
                <MobileGroceryView
                  items={items}
                  onBack={() => handleSelectTab('home')}
                  onToggleCheck={handleToggleCheck}
                  onUpdateQuantity={handleUpdateQuantity}
                  onDeleteItem={handleDeleteItem}
                  onRemoveAll={handleRemoveAllItems}
                  onOpenAddItem={(cat) => {
                    if (cat) setAddItemCategory(cat);
                    setIsAddItemOpen(true);
                  }}
                  onOpenSyncModal={() => setIsSyncModalOpen(true)}
                  syncStatus={syncStatus}
                />
              </div>

              {/* Desktop / Tablet Groceries View (>= 768px) */}
              <div className="hidden md:block">
                <Groceries
                  items={items}
                  onToggleCheck={handleToggleCheck}
                  onUpdateQuantity={handleUpdateQuantity}
                  onDeleteItem={handleDeleteItem}
                  onRemoveAll={handleRemoveAllItems}
                  onOpenAddItem={(cat) => {
                    if (cat) setAddItemCategory(cat);
                    setIsAddItemOpen(true);
                  }}
                  onOpenSyncModal={() => setIsSyncModalOpen(true)}
                />
              </div>
            </>
          )}

          {currentTab === 'home' && (
            <Home
              currentMember={resolvedCurrentMember}
              items={items}
              meals={meals}
              onNavigate={handleSelectTab}
              onOpenSyncModal={() => setIsSyncModalOpen(true)}
              syncStatus={syncStatus}
              realtimeState={realtimeState}
              onlineUserIds={onlineUserIds}
            />
          )}

          {currentTab === 'meals' && (
            <Meals
              meals={meals}
              recipes={recipes}
              onSaveMeal={handleSaveMeal}
              onDeleteMeal={handleDeleteMeal}
              onAddMeal={handleAddMeal}
              onBatchSaveMeals={handleBatchSaveMeals}
            />
          )}

          {currentTab === 'recipes' && (
            <Recipes
              recipes={recipes}
              items={items}
              onAddIngredientToList={handleAddIngredientToList}
              onAddAllIngredientsToList={handleAddAllIngredientsToList}
            />
          )}

          {currentTab === 'household' && (
            <HouseholdPage
              household={household}
              members={members}
              currentMember={resolvedCurrentMember}
              currentAuthUserId={authUser.id}
              onlineUserIds={onlineUserIds}
              realtimeState={realtimeState}
              syncStatus={syncStatus}
              invitations={invitations}
              onOpenInviteModal={() => setIsHouseholdModalOpen(true)}
              onUpdateMember={handleUpdateHouseholdMember}
              onRemoveMember={handleRemoveHouseholdMember}
              onRevokeInvitation={handleRevokeInvitation}
              onInvitationCreated={refreshInvitationsList}
              onCreateHousehold={handleCreateHousehold}
              onJoinWithToken={(token) => setInviteToken(token)}
            />
          )}

          {currentTab === 'settings' && (
            <Settings
              currentMember={resolvedCurrentMember}
              members={members}
              onSelectMember={setCurrentMember}
              onRefreshAllData={refreshAllData}
              onSignOut={handleSignOut}
            />
          )}
        </main>

        {/* Mobile bottom navigation (visible on mobile <md, hidden on md+) */}
        <MobileNav
          currentTab={currentTab}
          onSelectTab={handleSelectTab}
          groceryBadgeCount={activeGroceryCount}
        />
      </div>

      {/* Add Item Bottom-Sheet / Modal */}
      <AddItemSheet
        isOpen={isAddItemOpen}
        onClose={() => setIsAddItemOpen(false)}
        onAddItem={handleCreateItem}
        defaultCategory={addItemCategory}
        members={members}
        currentMember={resolvedCurrentMember}
      />

      {/* Sync Status Screen / Modal */}
      <SyncModal
        isOpen={isSyncModalOpen}
        onClose={() => setIsSyncModalOpen(false)}
        syncStatus={syncStatus}
        realtimeState={realtimeState}
        realtimeError={realtimeError}
        items={items}
      />

      {/* Household Invite Member Modal */}
      <HouseholdModal
        isOpen={isHouseholdModalOpen}
        onClose={() => setIsHouseholdModalOpen(false)}
        members={members}
        householdId={household?.id || currentMember?.household_id || members[0]?.household_id}
        householdName={household?.name}
        currentAuthUserId={authUser.id}
        isOwner={isOwner}
        onlineUserIds={onlineUserIds}
        invitations={invitations}
        onRevokeInvitation={handleRevokeInvitation}
        onInvitationCreated={refreshInvitationsList}
        onAddMember={handleAddHouseholdMember}
      />
    </div>
  );
};
