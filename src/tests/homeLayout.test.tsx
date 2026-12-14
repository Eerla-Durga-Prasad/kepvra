import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import { Home } from '../pages/Home';
import type { HouseholdMember, Item, Meal } from '../sync/types';
import type { SyncEngineStatus } from '../sync/syncEngine';

const member: HouseholdMember = {
  id: 'mem_1',
  household_id: 'hh_1',
  user_id: 'usr_1',
  name: 'Durga Prasad',
  role: 'Owner',
  initials: 'DP',
  created_at: '2026-12-01T00:00:00.000Z',
};

const syncStatus: SyncEngineStatus = {
  isOnline: true,
  isSimulatedOffline: false,
  isSyncing: false,
  pendingCount: 0,
  failedCount: 0,
  lastSyncedAt: '2026-12-14T08:00:00.000Z',
  lastError: null,
  conflictHistory: [],
};

describe('Home Screen Responsive Layout', () => {
  it('renders header, balanced shortcut cards, safe-area padding, and ordered kitchen plan meals without carousel clipping classes', () => {
    const items: Item[] = [
      {
        id: 'item_1',
        household_id: 'hh_1',
        list_id: 'list_1',
        client_id: 'dev_1',
        name: 'Tomatoes',
        quantity: '4',
        category: 'Produce',
        checked: false,
        updated_at: '2026-12-14T08:00:00.000Z',
        updated_by: 'usr_1',
        deleted_at: null,
        created_at: '2026-12-14T08:00:00.000Z',
        field_metadata: {},
        sync_status: 'synced',
      },
    ];

    const meals: Meal[] = [
      {
        id: 'meal_dinner',
        household_id: 'hh_1',
        week_start: '2026-12-14',
        day_of_week: 'Mon',
        meal_type: 'Dinner',
        title: 'Dal Rice',
        image_url: '/meals/dal.jpg',
        created_at: '2026-12-14T08:00:00.000Z',
      },
      {
        id: 'meal_breakfast',
        household_id: 'hh_1',
        week_start: '2026-12-14',
        day_of_week: 'Mon',
        meal_type: 'Breakfast',
        title: 'Idli & Chutney',
        image_url: '/meals/idli.jpg',
        created_at: '2026-12-14T08:00:00.000Z',
      },
      {
        id: 'meal_lunch',
        household_id: 'hh_1',
        week_start: '2026-12-14',
        day_of_week: 'Mon',
        meal_type: 'Lunch',
        title: 'Veg Biryani',
        image_url: '/meals/biryani.jpg',
        created_at: '2026-12-14T08:00:00.000Z',
      },
    ];

    const html = renderToStaticMarkup(
      <Home
        currentMember={member}
        items={items}
        meals={meals}
        onNavigate={vi.fn()}
        onOpenSyncModal={vi.fn()}
        syncStatus={syncStatus}
        realtimeState="connected"
      />
    );

    expect(html).not.toContain('home-feature-cards');
    expect(html).toContain('max-w-5xl');
    expect(html).toContain('grid-cols-1 lg:grid-cols-3');
    expect(html).toContain('safe-area-inset-bottom');
    expect(html).toContain('1 items remaining');
    expect(html).toContain('Groceries');
    expect(html).toContain('Meal Planner');
    expect(html).toContain('Recipes');

    // Ordered Breakfast -> Lunch -> Dinner in Today's Kitchen Plan
    const breakfastIdx = html.indexOf('Idli &amp; Chutney');
    const lunchIdx = html.indexOf('Veg Biryani');
    const dinnerIdx = html.indexOf('Dal Rice');
    expect(breakfastIdx).toBeGreaterThan(-1);
    expect(lunchIdx).toBeGreaterThan(breakfastIdx);
    expect(dinnerIdx).toBeGreaterThan(lunchIdx);
  });

  it('renders an empty-state action card when no meals are scheduled', () => {
    const html = renderToStaticMarkup(
      <Home
        currentMember={member}
        items={[]}
        meals={[]}
        onNavigate={vi.fn()}
        onOpenSyncModal={vi.fn()}
        syncStatus={syncStatus}
        realtimeState="connected"
      />
    );

    expect(html).toContain('No meals scheduled yet');
  });
});
