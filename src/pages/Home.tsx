import React, { useMemo } from 'react';
import { ShoppingBag, CalendarDays, BookOpen, ArrowRight, CheckCircle2, Clock, RefreshCw, AlertCircle, WifiOff } from 'lucide-react';
import { HouseholdMember, Item, Meal, MealType, DayOfWeek } from '../sync/types';
import { NavTab } from '../components/Sidebar';
import { SyncEngineStatus } from '../sync/syncEngine';
import type { RealtimeConnectionState } from '../sync/realtime';
import { getTruthfulSyncDisplay } from '../sync/syncStatusHelper';
import { cn } from '../lib/utils';
import { KepvraLogo } from '../components/KepvraLogo';

interface HomeProps {
  currentMember: HouseholdMember;
  items: Item[];
  meals: Meal[];
  onNavigate: (tab: NavTab) => void;
  onOpenSyncModal: () => void;
  syncStatus?: SyncEngineStatus;
  realtimeState?: RealtimeConnectionState;
  onlineUserIds?: Set<string>;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export const Home: React.FC<HomeProps> = ({
  currentMember,
  items,
  meals,
  onNavigate,
  onOpenSyncModal,
  syncStatus,
  realtimeState,
  onlineUserIds,
}) => {
  const syncDisplay = getTruthfulSyncDisplay(syncStatus, realtimeState);
  const isCurrentUserOnline = onlineUserIds ? onlineUserIds.has(currentMember.user_id) : false;
  const activeItems = items.filter((i) => !i.deleted_at);
  const remainingCount = activeItems.filter((i) => !i.checked).length;

  const currentWeekLabel = useMemo(() => {
    const today = new Date();
    const day = today.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() + diff);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    const monMonth = monday.toLocaleDateString('en-US', { month: 'short' });
    const sunMonth = sunday.toLocaleDateString('en-US', { month: 'short' });
    if (monMonth === sunMonth) {
      return `This week (${monMonth} ${monday.getDate()} – ${sunday.getDate()})`;
    }
    return `This week (${monMonth} ${monday.getDate()} – ${sunMonth} ${sunday.getDate()})`;
  }, []);

  // Today's Kitchen Plan: always display in exact order: 1. Breakfast, 2. Lunch, 3. Dinner
  const kitchenPlanMeals = useMemo(() => {
    const today = new Date();
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, '0');
    const d = String(today.getDate()).padStart(2, '0');
    const todayStr = `${y}-${m}-${d}`;
    const days: DayOfWeek[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const todayDayOfWeek = days[today.getDay()];

    const mealOrder: MealType[] = ['Breakfast', 'Lunch', 'Dinner'];
    const result: Meal[] = [];

    for (const type of mealOrder) {
      const found =
        meals.find((meal) => meal.meal_type === type && meal.date === todayStr) ||
        meals.find((meal) => meal.meal_type === type && meal.day_of_week === todayDayOfWeek) ||
        meals.find((meal) => meal.meal_type === type);
      if (found) {
        result.push(found);
      }
    }

    if (result.length === 0) {
      return [...meals]
        .sort((a, b) => {
          const idxA = mealOrder.indexOf(a.meal_type);
          const idxB = mealOrder.indexOf(b.meal_type);
          return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
        })
        .slice(0, 3);
    }

    return result;
  }, [meals]);

  return (
    <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-10 pt-5 sm:pt-7 lg:py-8 pb-[calc(1.75rem+env(safe-area-inset-bottom,0px))] md:pb-8 animate-fadeIn overflow-x-hidden box-border">
      {/* Mobile & Desktop Brand & Profile Header */}
      <div className="flex items-center justify-between gap-3 pb-4 sm:pb-6 mb-5 sm:mb-7 border-b border-borderWarm min-w-0">
        <div className="min-w-0 shrink-0">
          <KepvraLogo variant="compact" className="md:hidden" />
          <KepvraLogo variant="full" className="hidden md:flex max-w-[136px]" />
        </div>

        {/* Right side: Compact Synced Indicator + User Avatar */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0 min-w-0">
          {/* Synced Status Badge */}
          <button
            type="button"
            onClick={onOpenSyncModal}
            className="group flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-full border border-borderWarm bg-white hover:border-borderWarm-dark transition-all text-ink-700 shadow-subtle cursor-pointer select-none max-w-[148px] sm:max-w-none"
            title="Sync status & outbox"
          >
            <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', syncDisplay.dotClass)} />
            <span className="text-[11px] font-medium text-ink-700 truncate">
              {syncDisplay.shortLabel}
            </span>
            <RefreshCw
              className={cn(
                'w-2.5 h-2.5 text-ink-400 group-hover:rotate-180 transition-transform duration-300 shrink-0',
                syncStatus?.isSyncing && 'animate-spin'
              )}
            />
          </button>

          {/* Small user avatar */}
          <button
            type="button"
            onClick={() => onNavigate('household')}
            className="relative group cursor-pointer shrink-0"
            title="Household Profile"
          >
            {currentMember.avatar_url ? (
              <img
                src={currentMember.avatar_url}
                alt={currentMember.name}
                className="w-9 h-9 rounded-full object-cover border-2 border-borderWarm group-hover:border-terracotta-400 transition-colors"
              />
            ) : (
              <div className="w-9 h-9 rounded-full bg-cream-200 border border-borderWarm flex items-center justify-center text-xs font-serif font-medium text-ink-800">
                {currentMember.initials}
              </div>
            )}
            {isCurrentUserOnline && (
              <span
                title="Online"
                className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-botanical-500 border-2 border-white"
              />
            )}
          </button>
        </div>
      </div>

      {/* Greeting section */}
      <div className="mb-6 sm:mb-8">
        <h1 className="font-serif text-[26px] sm:text-4xl lg:text-[44px] font-medium tracking-tight text-ink-900 leading-[1.15] break-words">
          {getGreeting()}, {currentMember.name}
        </h1>
        <p className="font-serif italic text-sm sm:text-lg text-ink-600 mt-1.5 sm:mt-2 font-normal">
          Simplify Home. Organize Life.
        </p>
      </div>

      {/* Primary Feature Shortcut Cards:
          - Mobile (<640px) & compact Sidebar Tablet (768-1023px): Full-width balanced horizontal cards (no clipping/cramping)
          - Wide Mobile / Landscape (640-767px) & Desktop (1024px+): Balanced 3-column card row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-1 lg:grid-cols-3 gap-3 sm:gap-4 md:gap-3.5 lg:gap-5 mb-6 sm:mb-9">
        {/* Groceries Card */}
        <button
          type="button"
          onClick={() => onNavigate('groceries')}
          className="group w-full min-w-0 bg-white rounded-2xl border border-borderWarm p-4 sm:p-5 md:p-4 lg:p-6 shadow-card hover:shadow-subtle hover:border-terracotta-300 transition-all text-left flex flex-row sm:flex-col md:flex-row lg:flex-col items-center sm:items-start md:items-center lg:items-start justify-between gap-3.5 sm:gap-5 md:gap-4 lg:gap-6 sm:min-h-[160px] md:min-h-0 lg:min-h-[176px] cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-terracotta-50 border border-terracotta-100 flex items-center justify-center text-terracotta-600 group-hover:bg-terracotta-500 group-hover:text-white transition-colors shrink-0">
            <ShoppingBag className="w-5 h-5 stroke-[1.7]" />
          </div>
          <div className="flex-1 sm:w-full md:flex-1 lg:w-full flex items-center sm:items-end md:items-center lg:items-end justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <h2 className="font-serif text-lg sm:text-xl lg:text-2xl font-medium text-ink-900 group-hover:text-terracotta-600 transition-colors leading-snug truncate">
                Groceries
              </h2>
              <p className="text-xs text-ink-500 mt-0.5 sm:mt-1 truncate">
                {remainingCount} items remaining
              </p>
            </div>
            <ArrowRight className="w-4 h-4 text-ink-400 group-hover:text-terracotta-600 group-hover:translate-x-1 transition-all shrink-0 sm:mb-0.5" />
          </div>
        </button>

        {/* Meal Planner Card */}
        <button
          type="button"
          onClick={() => onNavigate('meals')}
          className="group w-full min-w-0 bg-white rounded-2xl border border-borderWarm p-4 sm:p-5 md:p-4 lg:p-6 shadow-card hover:shadow-subtle hover:border-botanical-300 transition-all text-left flex flex-row sm:flex-col md:flex-row lg:flex-col items-center sm:items-start md:items-center lg:items-start justify-between gap-3.5 sm:gap-5 md:gap-4 lg:gap-6 sm:min-h-[160px] md:min-h-0 lg:min-h-[176px] cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-botanical-50 border border-botanical-100 flex items-center justify-center text-botanical-600 group-hover:bg-botanical-600 group-hover:text-white transition-colors shrink-0">
            <CalendarDays className="w-5 h-5 stroke-[1.7]" />
          </div>
          <div className="flex-1 sm:w-full md:flex-1 lg:w-full flex items-center sm:items-end md:items-center lg:items-end justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <h2 className="font-serif text-lg sm:text-xl lg:text-2xl font-medium text-ink-900 group-hover:text-botanical-700 transition-colors leading-snug truncate">
                Meal Planner
              </h2>
              <p className="text-xs text-ink-500 mt-0.5 sm:mt-1 truncate">
                {currentWeekLabel}
              </p>
            </div>
            <ArrowRight className="w-4 h-4 text-ink-400 group-hover:text-botanical-700 group-hover:translate-x-1 transition-all shrink-0 sm:mb-0.5" />
          </div>
        </button>

        {/* Recipes Card */}
        <button
          type="button"
          onClick={() => onNavigate('recipes')}
          className="group w-full min-w-0 bg-white rounded-2xl border border-borderWarm p-4 sm:p-5 md:p-4 lg:p-6 shadow-card hover:shadow-subtle hover:border-amber-300 transition-all text-left flex flex-row sm:flex-col md:flex-row lg:flex-col items-center sm:items-start md:items-center lg:items-start justify-between gap-3.5 sm:gap-5 md:gap-4 lg:gap-6 sm:min-h-[160px] md:min-h-0 lg:min-h-[176px] cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-100 flex items-center justify-center text-amber-700 group-hover:bg-amber-600 group-hover:text-white transition-colors shrink-0">
            <BookOpen className="w-5 h-5 stroke-[1.7]" />
          </div>
          <div className="flex-1 sm:w-full md:flex-1 lg:w-full flex items-center sm:items-end md:items-center lg:items-end justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <h2 className="font-serif text-lg sm:text-xl lg:text-2xl font-medium text-ink-900 group-hover:text-amber-800 transition-colors leading-snug truncate">
                Recipes
              </h2>
              <p className="text-xs text-ink-500 mt-0.5 sm:mt-1 truncate">
                Save and cook
              </p>
            </div>
            <ArrowRight className="w-4 h-4 text-ink-400 group-hover:text-amber-700 group-hover:translate-x-1 transition-all shrink-0 sm:mb-0.5" />
          </div>
        </button>
      </div>

      {/* Household kitchen spotlight */}
      <div className="bg-cream-card rounded-2xl border border-borderWarm p-4 sm:p-6 shadow-card space-y-3.5 sm:space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-borderWarm-subtle gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <Clock className="w-4 h-4 text-terracotta-500 shrink-0" />
            <h3 className="font-serif text-lg sm:text-xl font-medium text-ink-900 truncate">
              Today's Kitchen Plan
            </h3>
          </div>
          <button
            type="button"
            onClick={onOpenSyncModal}
            className={cn(
              'text-xs font-medium flex items-center gap-1.5 hover:underline cursor-pointer shrink-0',
              syncDisplay.kind === 'offline' || syncDisplay.kind === 'connecting'
                ? 'text-ink-600'
                : syncDisplay.kind === 'error' || syncDisplay.kind === 'reconnecting'
                ? 'text-amber-700'
                : syncDisplay.kind === 'pending' || syncDisplay.kind === 'syncing'
                ? 'text-terracotta-600'
                : 'text-botanical-700'
            )}
          >
            {syncDisplay.kind === 'syncing' ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Syncing changes...</span>
              </>
            ) : syncDisplay.kind === 'error' ? (
              <>
                <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                <span>Sync error (tap to view)</span>
              </>
            ) : syncDisplay.kind === 'pending' ? (
              <>
                <span className="w-2 h-2 rounded-full bg-terracotta-500 animate-pulse" />
                <span>{syncDisplay.householdLabel}</span>
              </>
            ) : syncDisplay.kind === 'offline' ? (
              <>
                <WifiOff className="w-3.5 h-3.5 text-ink-500" />
                <span>Offline (saved locally)</span>
              </>
            ) : syncDisplay.kind === 'connecting' || syncDisplay.kind === 'reconnecting' ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-ink-500" />
                <span>{syncDisplay.householdLabel}</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-botanical-600" />
                <span>All devices in sync</span>
              </>
            )}
          </button>
        </div>

        <div className="kitchen-plan-grid grid grid-cols-1 lg:grid-cols-3 gap-3 lg:gap-4">
          {kitchenPlanMeals.length === 0 ? (
            <button
              type="button"
              onClick={() => onNavigate('meals')}
              className="lg:col-span-3 p-4 rounded-xl bg-cream-50 hover:bg-cream-100 border border-borderWarm text-left text-xs sm:text-sm text-ink-500 flex items-center justify-between gap-3 transition-colors cursor-pointer"
            >
              <span>No meals scheduled yet. Tap to plan Breakfast, Lunch, or Dinner.</span>
              <ArrowRight className="w-4 h-4 text-ink-400 shrink-0" />
            </button>
          ) : (
            kitchenPlanMeals.map((m) => (
              <div
                key={m.id}
                onClick={() => onNavigate('meals')}
                className="group p-3 sm:p-3.5 rounded-xl bg-cream-50 hover:bg-cream-100 border border-borderWarm transition-all cursor-pointer flex items-center gap-3 min-w-0"
              >
                <img
                  src={m.image_url}
                  alt={m.title}
                  className="w-12 h-12 rounded-lg object-cover border border-borderWarm shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <span className="text-[11px] uppercase tracking-wider text-ink-500 font-medium block leading-tight">
                    {m.meal_type}
                  </span>
                  <span className="text-sm font-medium text-ink-900 line-clamp-1 group-hover:text-terracotta-600 transition-colors mt-0.5 block">
                    {m.title}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
