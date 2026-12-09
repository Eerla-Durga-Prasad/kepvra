import { db } from '../db/database';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { DEMO_MEMBER_IDS, HOUSEHOLD_ID } from '../lib/seedData';
import { resolveItemConflict } from '../sync/conflictResolver';
import type {
  GroceryList,
  Household,
  HouseholdInvitation,
  HouseholdMember,
  Item,
  Meal,
} from '../sync/types';

export interface HouseholdSnapshot {
  household: Household | null;
  members: HouseholdMember[];
  activeMember: HouseholdMember | null;
  lists: GroceryList[];
  items: Item[];
  meals: Meal[];
  invitations: HouseholdInvitation[];
}

export type FetchHouseholdResult =
  | { status: 'ok'; snapshot: HouseholdSnapshot }
  | { status: 'no_household' }
  | { status: 'offline_fallback'; snapshot: HouseholdSnapshot | null; error?: string };

export function extractInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return 'KM';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export async function clearLocalHouseholdCache(): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.households,
      db.household_members,
      db.household_invitations,
      db.lists,
      db.items,
      db.meals,
      db.outbox_operations,
    ],
    async () => {
      await db.households.clear();
      await db.household_members.clear();
      await db.household_invitations.clear();
      await db.lists.clear();
      await db.items.clear();
      await db.meals.clear();
      await db.outbox_operations.clear();
    }
  );
}

async function readLocalSnapshot(userId: string): Promise<HouseholdSnapshot | null> {
  const allMembers = await db.household_members.toArray();
  const realMembers = allMembers.filter(
    (m) => m.household_id !== HOUSEHOLD_ID && !DEMO_MEMBER_IDS.includes(m.id)
  );
  if (realMembers.length === 0) return null;

  const activeMember = realMembers.find((m) => m.user_id === userId) || null;
  const householdId = activeMember?.household_id || realMembers[0]?.household_id;
  if (!householdId) return null;

  const [household, members, lists, items, meals, invitations] = await Promise.all([
    db.households.get(householdId),
    db.household_members.where('household_id').equals(householdId).toArray(),
    db.lists.where('household_id').equals(householdId).toArray(),
    db.items.where('household_id').equals(householdId).toArray(),
    db.meals.where('household_id').equals(householdId).toArray(),
    db.household_invitations.where('household_id').equals(householdId).toArray(),
  ]);

  return {
    household: household || null,
    members,
    activeMember,
    lists,
    items,
    meals,
    invitations,
  };
}

function normalizeRemoteItem(raw: Record<string, unknown>): Item {
  return {
    id: String(raw.id),
    household_id: String(raw.household_id),
    list_id: String(raw.list_id),
    client_id: String(raw.client_id || 'remote'),
    name: String(raw.name || ''),
    quantity: String(raw.quantity || '1'),
    category: (raw.category as Item['category']) || 'Pantry',
    checked: Boolean(raw.checked),
    updated_at: String(raw.updated_at || raw.created_at || new Date().toISOString()),
    updated_by: String(raw.updated_by || ''),
    deleted_at: raw.deleted_at ? String(raw.deleted_at) : null,
    created_at: String(raw.created_at || new Date().toISOString()),
    field_metadata:
      (raw.field_metadata as Item['field_metadata']) || {},
    sync_status: 'synced',
  };
}

function normalizeRemoteMember(raw: Record<string, unknown>): HouseholdMember {
  const name = String(raw.name || 'Member');
  return {
    id: String(raw.id),
    household_id: String(raw.household_id),
    user_id: String(raw.user_id),
    name,
    role: raw.role === 'Owner' ? 'Owner' : 'Member',
    avatar_url: raw.avatar_url ? String(raw.avatar_url) : undefined,
    initials: raw.initials ? String(raw.initials) : extractInitials(name),
    created_at: String(raw.created_at || new Date().toISOString()),
  };
}

export class HouseholdService {
  /**
   * Fetch all authorized household data for the authenticated userId from Supabase
   * and sync cleanly into Dexie while preserving unsynced outbox items.
   */
  public async fetchAuthorizedHousehold(userId: string): Promise<FetchHouseholdResult> {
    if (!userId) {
      return { status: 'no_household' };
    }

    if (!isSupabaseConfigured || !supabase) {
      const members = await db.household_members.toArray();
      if (members.length === 0) return { status: 'no_household' };
      const householdId = members[0].household_id;
      const [household, lists, items, meals, invitations] = await Promise.all([
        db.households.get(householdId),
        db.lists.where('household_id').equals(householdId).toArray(),
        db.items.where('household_id').equals(householdId).toArray(),
        db.meals.where('household_id').equals(householdId).toArray(),
        db.household_invitations.where('household_id').equals(householdId).toArray(),
      ]);
      return {
        status: 'ok',
        snapshot: {
          household: household || null,
          members,
          activeMember: members.find((m) => m.user_id === userId) || members[0] || null,
          lists,
          items,
          meals,
          invitations,
        },
      };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const local = await readLocalSnapshot(userId);
      return { status: 'offline_fallback', snapshot: local, error: 'Browser offline' };
    }

    try {
      const { data: myMemberships, error: membershipErr } = await supabase
        .from('household_members')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1);

      if (membershipErr) {
        const local = await readLocalSnapshot(userId);
        return {
          status: 'offline_fallback',
          snapshot: local,
          error: membershipErr.message,
        };
      }

      if (!myMemberships || myMemberships.length === 0) {
        await clearLocalHouseholdCache();
        return { status: 'no_household' };
      }

      const myMembership = normalizeRemoteMember(myMemberships[0] as Record<string, unknown>);
      const householdId = myMembership.household_id;

      const [hhRes, membersRes, listsRes, itemsRes, mealsRes, invitesRes] = await Promise.all([
        supabase.from('households').select('*').eq('id', householdId).maybeSingle(),
        supabase
          .from('household_members')
          .select('*')
          .eq('household_id', householdId)
          .order('created_at', { ascending: true }),
        supabase.from('lists').select('*').eq('household_id', householdId),
        supabase.from('items').select('*').eq('household_id', householdId),
        supabase.from('meals').select('*').eq('household_id', householdId),
        supabase
          .from('household_invitations')
          .select('*')
          .eq('household_id', householdId)
          .order('created_at', { ascending: false }),
      ]);

      if (membersRes.error) {
        const local = await readLocalSnapshot(userId);
        return {
          status: 'offline_fallback',
          snapshot: local,
          error: membersRes.error.message,
        };
      }

      const household: Household | null = hhRes.data
        ? {
            id: String(hhRes.data.id),
            name: String(hhRes.data.name || 'My Household'),
            created_at: String(hhRes.data.created_at || new Date().toISOString()),
          }
        : {
            id: householdId,
            name: 'My Household',
            created_at: new Date().toISOString(),
          };

      const members = (membersRes.data || []).map((row) =>
        normalizeRemoteMember(row as Record<string, unknown>)
      );
      const activeMember = members.find((m) => m.user_id === userId) || myMembership;

      const lists: GroceryList[] = (listsRes.data || []).map((row) => ({
        id: String(row.id),
        household_id: String(row.household_id),
        name: String(row.name || 'Main Kitchen List'),
        created_at: String(row.created_at || new Date().toISOString()),
      }));

      const remoteItems = (itemsRes.data || []).map((row) =>
        normalizeRemoteItem(row as Record<string, unknown>)
      );

      const remoteMeals: Meal[] = (mealsRes.data || []).map((row) => ({
        id: String(row.id),
        household_id: String(row.household_id),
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
          typeof row.calories_per_serving === 'number' ? row.calories_per_serving : undefined,
      }));

      const invitations: HouseholdInvitation[] = (invitesRes.data || []).map((row) => ({
        id: String(row.id),
        household_id: String(row.household_id),
        inviter_id: String(row.inviter_id),
        token: '',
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

      // Preserve any locally created or modified items/meals still waiting in the outbox
      const pendingOps = await db.outbox_operations
        .where('status')
        .anyOf(['pending', 'in_flight', 'failed'])
        .toArray();
      const pendingItemIds = new Set(
        pendingOps.filter((o) => o.entity_type === 'items').map((o) => o.entity_id)
      );
      const pendingMealIds = new Set(
        pendingOps.filter((o) => o.entity_type === 'meals').map((o) => o.entity_id)
      );

      const existingItems = await db.items.where('household_id').equals(householdId).toArray();
      const existingItemMap = new Map(existingItems.map((i) => [i.id, i]));
      const mergedItems: Item[] = [];
      const seenItemIds = new Set<string>();

      for (const remoteItem of remoteItems) {
        seenItemIds.add(remoteItem.id);
        const localItem = existingItemMap.get(remoteItem.id);
        if (localItem && pendingItemIds.has(remoteItem.id)) {
          const { merged } = resolveItemConflict(localItem, remoteItem);
          mergedItems.push({ ...merged, sync_status: localItem.sync_status });
        } else {
          mergedItems.push(remoteItem);
        }
      }

      for (const localItem of existingItems) {
        if (!seenItemIds.has(localItem.id) && pendingItemIds.has(localItem.id)) {
          mergedItems.push(localItem);
        }
      }

      const existingMeals = await db.meals.where('household_id').equals(householdId).toArray();
      const seenMealIds = new Set(remoteMeals.map((m) => m.id));
      const mergedMeals: Meal[] = [...remoteMeals];
      for (const localMeal of existingMeals) {
        if (!seenMealIds.has(localMeal.id) && pendingMealIds.has(localMeal.id)) {
          mergedMeals.push(localMeal);
        }
      }

      await db.transaction(
        'rw',
        [
          db.households,
          db.household_members,
          db.household_invitations,
          db.lists,
          db.items,
          db.meals,
        ],
        async () => {
          await db.households.clear();
          await db.households.put(household);

          await db.household_members.clear();
          if (members.length > 0) await db.household_members.bulkPut(members);

          await db.lists.clear();
          if (lists.length > 0) await db.lists.bulkPut(lists);

          await db.items.clear();
          if (mergedItems.length > 0) await db.items.bulkPut(mergedItems);

          await db.meals.clear();
          if (mergedMeals.length > 0) await db.meals.bulkPut(mergedMeals);

          // Keep local plaintext tokens if already generated on this device for pending invites
          const existingInvites = await db.household_invitations
            .where('household_id')
            .equals(householdId)
            .toArray();
          const localTokenById = new Map(
            existingInvites.filter((inv) => inv.token).map((inv) => [inv.id, inv.token])
          );
          await db.household_invitations.clear();
          if (invitations.length > 0) {
            await db.household_invitations.bulkPut(
              invitations.map((inv) => ({
                ...inv,
                token: localTokenById.get(inv.id) || inv.token,
              }))
            );
          }
        }
      );

      return {
        status: 'ok',
        snapshot: {
          household,
          members,
          activeMember,
          lists,
          items: mergedItems,
          meals: mergedMeals,
          invitations,
        },
      };
    } catch (err: unknown) {
      const local = await readLocalSnapshot(userId);
      return {
        status: 'offline_fallback',
        snapshot: local,
        error: err instanceof Error ? err.message : 'Network error',
      };
    }
  }

  /**
   * Explicitly create a new household for a user who does not belong to one yet.
   * Never runs silently during login or signup.
   */
  public async createHousehold(
    householdName: string,
    ownerName: string,
    avatarUrl?: string
  ): Promise<{ success: boolean; householdId?: string; error?: string }> {
    const cleanHousehold = householdName.trim() || 'My Kitchen';
    const cleanOwner = ownerName.trim() || 'Household Owner';

    if (!isSupabaseConfigured || !supabase) {
      return { success: false, error: 'Supabase is not configured.' };
    }

    try {
      const { data, error } = await supabase.rpc('create_household_with_owner', {
        p_household_name: cleanHousehold,
        p_owner_name: cleanOwner,
        p_avatar_url: avatarUrl ?? null,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      const payload = (data || {}) as { success?: boolean; household_id?: string; error?: string };
      if (!payload.household_id) {
        return { success: false, error: payload.error || 'Could not create household' };
      }

      return { success: true, householdId: payload.household_id };
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to create household',
      };
    }
  }

  public async removeMember(memberId: string): Promise<{ success: boolean; error?: string }> {
    if (!isSupabaseConfigured || !supabase) {
      await db.household_members.delete(memberId);
      return { success: true };
    }

    try {
      const { data, error } = await supabase.rpc('remove_household_member', {
        p_member_id: memberId,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      const res = (data || {}) as { success?: boolean; error?: string };
      if (res.success === false) {
        return { success: false, error: res.error || 'Failed to remove member' };
      }

      await db.household_members.delete(memberId);
      return { success: true };
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to remove member',
      };
    }
  }

  public async updateMemberProfile(
    member: HouseholdMember
  ): Promise<{ success: boolean; error?: string }> {
    const updated: HouseholdMember = {
      ...member,
      initials: extractInitials(member.name),
    };
    await db.household_members.put(updated);

    if (!isSupabaseConfigured || !supabase) {
      return { success: true };
    }

    try {
      const { error } = await supabase
        .from('household_members')
        .update({
          name: updated.name,
          initials: updated.initials,
          avatar_url: updated.avatar_url ?? null,
        })
        .eq('id', updated.id);

      if (error) {
        return { success: false, error: error.message };
      }
      return { success: true };
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to update profile',
      };
    }
  }

  public async updateMemberRole(
    memberId: string,
    role: 'Owner' | 'Member'
  ): Promise<{ success: boolean; error?: string }> {
    if (!isSupabaseConfigured || !supabase) {
      await db.household_members.update(memberId, { role });
      return { success: true };
    }

    try {
      const { error } = await supabase
        .from('household_members')
        .update({ role })
        .eq('id', memberId);

      if (error) {
        return { success: false, error: error.message };
      }

      await db.household_members.update(memberId, { role });
      return { success: true };
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to update role',
      };
    }
  }
}

export const householdService = new HouseholdService();
