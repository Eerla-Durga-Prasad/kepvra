import { Item, Household, HouseholdMember, GroceryList, Recipe, Meal } from '../sync/types';
import { db } from '../db/database';
import { isSupabaseConfigured } from './supabase';

export const HOUSEHOLD_ID = 'h_default_household_01';
export const LIST_ID = 'l_main_kitchen_list_01';

export const SEED_HOUSEHOLD: Household = {
  id: HOUSEHOLD_ID,
  name: 'Prasad Household',
  created_at: '2026-09-01T08:00:00.000Z',
};

export const SEED_MEMBERS: HouseholdMember[] = [
  {
    id: 'm_durga',
    household_id: HOUSEHOLD_ID,
    user_id: 'durga_prasad',
    name: 'Durga Prasad',
    role: 'Owner',
    initials: 'DP',
    avatar_url: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=160&q=80',
    created_at: '2026-09-01T08:00:00.000Z',
  },
  {
    id: 'm_amma',
    household_id: HOUSEHOLD_ID,
    user_id: 'amma',
    name: 'Amma',
    role: 'Member',
    initials: 'A',
    avatar_url: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?auto=format&fit=crop&w=160&q=80',
    created_at: '2026-09-01T08:15:00.000Z',
  },
  {
    id: 'm_nanna',
    household_id: HOUSEHOLD_ID,
    user_id: 'nanna',
    name: 'Nanna',
    role: 'Member',
    initials: 'N',
    avatar_url: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=160&q=80',
    created_at: '2026-09-01T08:20:00.000Z',
  },
  {
    id: 'm_sister',
    household_id: HOUSEHOLD_ID,
    user_id: 'sister',
    name: 'Sister',
    role: 'Member',
    initials: 'S',
    avatar_url: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=160&q=80',
    created_at: '2026-09-01T08:25:00.000Z',
  },
];

export const SEED_LIST: GroceryList = {
  id: LIST_ID,
  household_id: HOUSEHOLD_ID,
  name: 'Everything for a happier kitchen',
  created_at: '2026-09-01T08:00:00.000Z',
};

const baseDate = '2026-09-22T10:00:00.000Z';

export const SEED_ITEMS: Item[] = [
  // Produce
  {
    id: 'item_produce_1',
    household_id: HOUSEHOLD_ID,
    list_id: LIST_ID,
    client_id: 'device_seed',
    name: 'Tomatoes',
    quantity: '6 pieces',
    category: 'Produce',
    checked: false,
    updated_at: '2026-09-22T10:14:00.000Z',
    updated_by: 'durga_prasad',
    deleted_at: null,
    created_at: baseDate,
    sync_status: 'pending',
    field_metadata: {
      name: { value: 'Tomatoes', updated_at: '2026-09-22T10:14:00.000Z', updated_by: 'durga_prasad' },
      quantity: { value: '6 pieces', updated_at: '2026-09-22T10:14:00.000Z', updated_by: 'durga_prasad' },
      category: { value: 'Produce', updated_at: '2026-09-22T10:14:00.000Z', updated_by: 'durga_prasad' },
      checked: { value: false, updated_at: '2026-09-22T10:14:00.000Z', updated_by: 'durga_prasad' },
    },
  },
  {
    id: 'item_produce_2',
    household_id: HOUSEHOLD_ID,
    list_id: LIST_ID,
    client_id: 'device_seed',
    name: 'Onions',
    quantity: '1 kg',
    category: 'Produce',
    checked: false,
    updated_at: '2026-09-22T10:02:00.000Z',
    updated_by: 'amma',
    deleted_at: null,
    created_at: baseDate,
    sync_status: 'synced',
    field_metadata: {
      name: { value: 'Onions', updated_at: '2026-09-22T10:02:00.000Z', updated_by: 'amma' },
      quantity: { value: '1 kg', updated_at: '2026-09-22T10:02:00.000Z', updated_by: 'amma' },
      category: { value: 'Produce', updated_at: '2026-09-22T10:02:00.000Z', updated_by: 'amma' },
      checked: { value: false, updated_at: '2026-09-22T10:02:00.000Z', updated_by: 'amma' },
    },
  },
  {
    id: 'item_produce_3',
    household_id: HOUSEHOLD_ID,
    list_id: LIST_ID,
    client_id: 'device_seed',
    name: 'Bananas',
    quantity: '6 pieces',
    category: 'Produce',
    checked: false,
    updated_at: '2026-09-22T10:03:00.000Z',
    updated_by: 'nanna',
    deleted_at: null,
    created_at: baseDate,
    sync_status: 'synced',
    field_metadata: {
      name: { value: 'Bananas', updated_at: '2026-09-22T10:03:00.000Z', updated_by: 'nanna' },
      quantity: { value: '6 pieces', updated_at: '2026-09-22T10:03:00.000Z', updated_by: 'nanna' },
      category: { value: 'Produce', updated_at: '2026-09-22T10:03:00.000Z', updated_by: 'nanna' },
      checked: { value: false, updated_at: '2026-09-22T10:03:00.000Z', updated_by: 'nanna' },
    },
  },
  {
    id: 'item_produce_4',
    household_id: HOUSEHOLD_ID,
    list_id: LIST_ID,
    client_id: 'device_seed',
    name: 'Spinach',
    quantity: '1 bunch',
    category: 'Produce',
    checked: false,
    updated_at: '2026-09-22T10:04:00.000Z',
    updated_by: 'sister',
    deleted_at: null,
    created_at: baseDate,
    sync_status: 'offline',
    field_metadata: {
      name: { value: 'Spinach', updated_at: '2026-09-22T10:04:00.000Z', updated_by: 'sister' },
      quantity: { value: '1 bunch', updated_at: '2026-09-22T10:04:00.000Z', updated_by: 'sister' },
      category: { value: 'Produce', updated_at: '2026-09-22T10:04:00.000Z', updated_by: 'sister' },
      checked: { value: false, updated_at: '2026-09-22T10:04:00.000Z', updated_by: 'sister' },
    },
  },

  // Dairy
  {
    id: 'item_dairy_1',
    household_id: HOUSEHOLD_ID,
    list_id: LIST_ID,
    client_id: 'device_seed',
    name: 'Milk',
    quantity: '2 litres',
    category: 'Dairy',
    checked: false,
    updated_at: '2026-09-22T10:05:00.000Z',
    updated_by: 'amma',
    deleted_at: null,
    created_at: baseDate,
    sync_status: 'synced',
    field_metadata: {
      name: { value: 'Milk', updated_at: '2026-09-22T10:05:00.000Z', updated_by: 'amma' },
      quantity: { value: '2 litres', updated_at: '2026-09-22T10:05:00.000Z', updated_by: 'amma' },
      category: { value: 'Dairy', updated_at: '2026-09-22T10:05:00.000Z', updated_by: 'amma' },
      checked: { value: false, updated_at: '2026-09-22T10:05:00.000Z', updated_by: 'amma' },
    },
  },
  {
    id: 'item_dairy_2',
    household_id: HOUSEHOLD_ID,
    list_id: LIST_ID,
    client_id: 'device_seed',
    name: 'Curd',
    quantity: '1 kg',
    category: 'Dairy',
    checked: false,
    updated_at: '2026-09-22T10:06:00.000Z',
    updated_by: 'durga_prasad',
    deleted_at: null,
    created_at: baseDate,
    sync_status: 'synced',
    field_metadata: {
      name: { value: 'Curd', updated_at: '2026-09-22T10:06:00.000Z', updated_by: 'durga_prasad' },
      quantity: { value: '1 kg', updated_at: '2026-09-22T10:06:00.000Z', updated_by: 'durga_prasad' },
      category: { value: 'Dairy', updated_at: '2026-09-22T10:06:00.000Z', updated_by: 'durga_prasad' },
      checked: { value: false, updated_at: '2026-09-22T10:06:00.000Z', updated_by: 'durga_prasad' },
    },
  },
  {
    id: 'item_dairy_3',
    household_id: HOUSEHOLD_ID,
    list_id: LIST_ID,
    client_id: 'device_seed',
    name: 'Cheese',
    quantity: '200 g',
    category: 'Dairy',
    checked: false,
    updated_at: '2026-09-22T10:07:00.000Z',
    updated_by: 'sister',
    deleted_at: null,
    created_at: baseDate,
    sync_status: 'synced',
    field_metadata: {
      name: { value: 'Cheese', updated_at: '2026-09-22T10:07:00.000Z', updated_by: 'sister' },
      quantity: { value: '200 g', updated_at: '2026-09-22T10:07:00.000Z', updated_by: 'sister' },
      category: { value: 'Dairy', updated_at: '2026-09-22T10:07:00.000Z', updated_by: 'sister' },
      checked: { value: false, updated_at: '2026-09-22T10:07:00.000Z', updated_by: 'sister' },
    },
  },
  {
    id: 'item_dairy_4',
    household_id: HOUSEHOLD_ID,
    list_id: LIST_ID,
    client_id: 'device_seed',
    name: 'Butter',
    quantity: '1 pack',
    category: 'Dairy',
    checked: false,
    updated_at: '2026-09-22T10:08:00.000Z',
    updated_by: 'nanna',
    deleted_at: null,
    created_at: baseDate,
    sync_status: 'synced',
    field_metadata: {
      name: { value: 'Butter', updated_at: '2026-09-22T10:08:00.000Z', updated_by: 'nanna' },
      quantity: { value: '1 pack', updated_at: '2026-09-22T10:08:00.000Z', updated_by: 'nanna' },
      category: { value: 'Dairy', updated_at: '2026-09-22T10:08:00.000Z', updated_by: 'nanna' },
      checked: { value: false, updated_at: '2026-09-22T10:08:00.000Z', updated_by: 'nanna' },
    },
  },

  // Pantry
  {
    id: 'item_pantry_1',
    household_id: HOUSEHOLD_ID,
    list_id: LIST_ID,
    client_id: 'device_seed',
    name: 'Rice',
    quantity: '5 kg',
    category: 'Pantry',
    checked: false,
    updated_at: '2026-09-22T10:09:00.000Z',
    updated_by: 'durga_prasad',
    deleted_at: null,
    created_at: baseDate,
    sync_status: 'synced',
    field_metadata: {
      name: { value: 'Rice', updated_at: '2026-09-22T10:09:00.000Z', updated_by: 'durga_prasad' },
      quantity: { value: '5 kg', updated_at: '2026-09-22T10:09:00.000Z', updated_by: 'durga_prasad' },
      category: { value: 'Pantry', updated_at: '2026-09-22T10:09:00.000Z', updated_by: 'durga_prasad' },
      checked: { value: false, updated_at: '2026-09-22T10:09:00.000Z', updated_by: 'durga_prasad' },
    },
  },
  {
    id: 'item_pantry_2',
    household_id: HOUSEHOLD_ID,
    list_id: LIST_ID,
    client_id: 'device_seed',
    name: 'Wheat Flour',
    quantity: '2 kg',
    category: 'Pantry',
    checked: false,
    updated_at: '2026-09-22T10:10:00.000Z',
    updated_by: 'amma',
    deleted_at: null,
    created_at: baseDate,
    sync_status: 'synced',
    field_metadata: {
      name: { value: 'Wheat Flour', updated_at: '2026-09-22T10:10:00.000Z', updated_by: 'amma' },
      quantity: { value: '2 kg', updated_at: '2026-09-22T10:10:00.000Z', updated_by: 'amma' },
      category: { value: 'Pantry', updated_at: '2026-09-22T10:10:00.000Z', updated_by: 'amma' },
      checked: { value: false, updated_at: '2026-09-22T10:10:00.000Z', updated_by: 'amma' },
    },
  },
  {
    id: 'item_pantry_3',
    household_id: HOUSEHOLD_ID,
    list_id: LIST_ID,
    client_id: 'device_seed',
    name: 'Olive Oil',
    quantity: '1 bottle',
    category: 'Pantry',
    checked: false,
    updated_at: '2026-09-22T10:11:00.000Z',
    updated_by: 'durga_prasad',
    deleted_at: null,
    created_at: baseDate,
    sync_status: 'synced',
    field_metadata: {
      name: { value: 'Olive Oil', updated_at: '2026-09-22T10:11:00.000Z', updated_by: 'durga_prasad' },
      quantity: { value: '1 bottle', updated_at: '2026-09-22T10:11:00.000Z', updated_by: 'durga_prasad' },
      category: { value: 'Pantry', updated_at: '2026-09-22T10:11:00.000Z', updated_by: 'durga_prasad' },
      checked: { value: false, updated_at: '2026-09-22T10:11:00.000Z', updated_by: 'durga_prasad' },
    },
  },
  {
    id: 'item_pantry_4',
    household_id: HOUSEHOLD_ID,
    list_id: LIST_ID,
    client_id: 'device_seed',
    name: 'Salt',
    quantity: '1 pack',
    category: 'Pantry',
    checked: false,
    updated_at: '2026-09-22T10:12:00.000Z',
    updated_by: 'nanna',
    deleted_at: null,
    created_at: baseDate,
    sync_status: 'synced',
    field_metadata: {
      name: { value: 'Salt', updated_at: '2026-09-22T10:12:00.000Z', updated_by: 'nanna' },
      quantity: { value: '1 pack', updated_at: '2026-09-22T10:12:00.000Z', updated_by: 'nanna' },
      category: { value: 'Pantry', updated_at: '2026-09-22T10:12:00.000Z', updated_by: 'nanna' },
      checked: { value: false, updated_at: '2026-09-22T10:12:00.000Z', updated_by: 'nanna' },
    },
  },
];

export const SEED_RECIPES: Recipe[] = [
  {
    id: 'rec_paneer_butter_masala',
    household_id: HOUSEHOLD_ID,
    title: 'Paneer Butter Masala',
    prep_time: '30 mins',
    serves: 'Serves 4',
    difficulty: 'Easy',
    description: 'A rich and creamy classic, perfect for weeknight dinners.',
    image_url: 'https://images.unsplash.com/photo-1631452180519-c014fe946bc7?auto=format&fit=crop&w=1200&q=80',
    category: 'Curries',
    ingredients: [
      { name: 'Paneer', quantity: '200 g', checked: false },
      { name: 'Tomatoes', quantity: '4', checked: false },
      { name: 'Onion', quantity: '2', checked: false },
      { name: 'Cream', quantity: '1/2 cup', checked: false },
      { name: 'Butter', quantity: '2 tbsp', checked: false },
      { name: 'Garam Masala', quantity: '1 tsp', checked: false },
      { name: 'Kasuri Methi', quantity: '1 tsp', checked: false },
    ],
    instructions: [
      'Puree the fresh tomatoes, ginger, and cashews into a smooth silky paste.',
      'Melt butter in a heavy-bottomed kadai, add whole spices and finely diced onions until translucent.',
      'Add tomato puree, turmeric, chili powder, and cook on low heat until oil starts separating.',
      'Gently fold in warm cream and cubed fresh paneer. Simmer for 5 minutes.',
      'Finish with crushed kasuri methi and fresh coriander. Serve piping hot with rotis or naan.',
    ],
    created_at: baseDate,
  },
  {
    id: 'rec_dal_tadka',
    household_id: HOUSEHOLD_ID,
    title: 'Comfort Dal Tadka',
    prep_time: '25 mins',
    serves: 'Serves 4',
    difficulty: 'Easy',
    description: 'Yellow lentils tempered with ghee, cumin seeds, garlic, and dried red chilies.',
    image_url: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=1200&q=80',
    category: 'Comfort',
    ingredients: [
      { name: 'Toor Dal', quantity: '1 cup', checked: false },
      { name: 'Ghee', quantity: '2 tbsp', checked: false },
      { name: 'Garlic cloves', quantity: '6', checked: false },
      { name: 'Cumin seeds', quantity: '1 tsp', checked: false },
    ],
    instructions: [
      'Pressure cook toor dal with turmeric and a pinch of salt until soft and mashable.',
      'Heat ghee in a pan, add cumin seeds, chopped garlic, green chilies, and hing.',
      'Pour the aromatic tempering over the simmering dal and garnish with fresh cilantro.',
    ],
    created_at: baseDate,
  },
  {
    id: 'rec_veg_biryani',
    household_id: HOUSEHOLD_ID,
    title: 'Hyderabadi Dum Biryani',
    prep_time: '50 mins',
    serves: 'Serves 6',
    difficulty: 'Medium',
    description: 'Fragrant basmati rice layered with spiced vegetables, saffron milk, and fried onions.',
    image_url: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=1200&q=80',
    category: 'Rice Dishes',
    ingredients: [
      { name: 'Basmati Rice', quantity: '2 cups', checked: false },
      { name: 'Mixed Vegetables', quantity: '2 cups', checked: false },
      { name: 'Biryani Spices', quantity: '2 tbsp', checked: false },
      { name: 'Saffron strands', quantity: '1 pinch', checked: false },
    ],
    instructions: [
      'Parboil soaked basmati rice with whole spices until 70% cooked.',
      'Sauté marinated vegetables in fragrant ghee with biryani masala and curd.',
      'Layer rice and vegetable gravy, sprinkle fried onions, mint, and saffron milk.',
      'Seal with foil and cook on low dum for 20 minutes.',
    ],
    created_at: baseDate,
  },
  {
    id: 'rec_masala_dosa',
    household_id: HOUSEHOLD_ID,
    title: 'Crispy Masala Dosa',
    prep_time: '20 mins',
    serves: 'Serves 4',
    difficulty: 'Medium',
    description: 'Golden, crispy fermented rice and lentil crepe stuffed with aromatic spiced potato masala.',
    image_url: 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?auto=format&fit=crop&w=1200&q=80',
    category: 'Breakfast',
    ingredients: [
      { name: 'Dosa Batter', quantity: '3 cups', checked: false },
      { name: 'Potatoes', quantity: '4 boiled', checked: false },
      { name: 'Mustard seeds', quantity: '1 tsp', checked: false },
      { name: 'Curry leaves', quantity: '1 sprig', checked: false },
    ],
    instructions: [
      'Prepare potato masala by tempering mustard seeds, curry leaves, onions, and turmeric.',
      'Spread thin layer of batter on a hot cast iron skillet with ghee.',
      'Cook until crisp and golden brown, spoon potato filling in center, and roll.',
    ],
    created_at: baseDate,
  },
];

export const SEED_MEALS: Meal[] = [
  // Breakfasts
  {
    id: 'm_mon_b',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Mon',
    meal_type: 'Breakfast',
    title: 'Oats & Fruits',
    image_url: 'https://images.unsplash.com/photo-1517673132405-a56a62b18caf?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_tue_b',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Tue',
    meal_type: 'Breakfast',
    title: 'Idli & Chutney',
    image_url: 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_wed_b',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Wed',
    meal_type: 'Breakfast',
    title: 'Poha',
    image_url: 'https://images.unsplash.com/photo-1626777552726-4a6b54c97e46?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_thu_b',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Thu',
    meal_type: 'Breakfast',
    title: 'Dosa',
    image_url: 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_fri_b',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Fri',
    meal_type: 'Breakfast',
    title: 'Upma',
    image_url: 'https://images.unsplash.com/photo-1626777552726-4a6b54c97e46?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_sat_b',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Sat',
    meal_type: 'Breakfast',
    title: 'Pancakes',
    image_url: 'https://images.unsplash.com/photo-1528207776546-365bb710ee93?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_sun_b',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Sun',
    meal_type: 'Breakfast',
    title: 'Smoothie Bowl',
    image_url: 'https://images.unsplash.com/photo-1590301157890-4810ed352733?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },

  // Lunches
  {
    id: 'm_mon_l',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Mon',
    meal_type: 'Lunch',
    title: 'Lemon Rice',
    image_url: 'https://images.unsplash.com/photo-1633964913295-ceb43826e7c9?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_tue_l',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Tue',
    meal_type: 'Lunch',
    title: 'Veg Biryani',
    image_url: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_wed_l',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Wed',
    meal_type: 'Lunch',
    title: 'Roti & Curry',
    image_url: 'https://images.unsplash.com/photo-1626777552726-4a6b54c97e46?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_thu_l',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Thu',
    meal_type: 'Lunch',
    title: 'Pasta',
    image_url: 'https://images.unsplash.com/photo-1621996346565-e3d5d6281691?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_fri_l',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Fri',
    meal_type: 'Lunch',
    title: 'Curd Rice',
    image_url: 'https://images.unsplash.com/photo-1633964913295-ceb43826e7c9?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_sat_l',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Sat',
    meal_type: 'Lunch',
    title: 'Pulao',
    image_url: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_sun_l',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Sun',
    meal_type: 'Lunch',
    title: 'Veg Biryani',
    image_url: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },

  // Dinners
  {
    id: 'm_mon_d',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Mon',
    meal_type: 'Dinner',
    title: 'Paneer Curry',
    image_url: 'https://images.unsplash.com/photo-1631452180519-c014fe946bc7?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_tue_d',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Tue',
    meal_type: 'Dinner',
    title: 'Dal Rice',
    image_url: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_wed_d',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Wed',
    meal_type: 'Dinner',
    title: 'Chicken Curry',
    image_url: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_thu_d',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Thu',
    meal_type: 'Dinner',
    title: 'Fried Rice',
    image_url: 'https://images.unsplash.com/photo-1603133872878-684f208fb84b?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_fri_d',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Fri',
    meal_type: 'Dinner',
    title: 'Chapati',
    image_url: 'https://images.unsplash.com/photo-1626777552726-4a6b54c97e46?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_sat_d',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Sat',
    meal_type: 'Dinner',
    title: 'Veg Soup',
    image_url: 'https://images.unsplash.com/photo-1547592166-23ac45744acd?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
  {
    id: 'm_sun_d',
    household_id: HOUSEHOLD_ID,
    week_start: '2026-09-22',
    day_of_week: 'Sun',
    meal_type: 'Dinner',
    title: 'Paneer Butter Masala',
    recipe_id: 'rec_paneer_butter_masala',
    image_url: 'https://images.unsplash.com/photo-1631452180519-c014fe946bc7?auto=format&fit=crop&w=400&q=80',
    created_at: baseDate,
  },
];

export const DEMO_MEMBER_IDS = ['m_durga', 'm_amma', 'm_nanna', 'm_sister'];
export const DEMO_USER_IDS = ['durga_prasad', 'amma', 'nanna', 'sister'];

export async function purgeDemoSeedData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.households, db.household_members, db.lists, db.items, db.meals, db.household_invitations],
    async () => {
      await db.households.where('id').equals(HOUSEHOLD_ID).delete();
      await db.household_members.where('household_id').equals(HOUSEHOLD_ID).delete();
      await db.household_members.where('id').anyOf(DEMO_MEMBER_IDS).delete();
      await db.lists.where('household_id').equals(HOUSEHOLD_ID).delete();
      await db.items.where('household_id').equals(HOUSEHOLD_ID).delete();
      await db.meals.where('household_id').equals(HOUSEHOLD_ID).delete();
      await db.household_invitations.where('household_id').equals(HOUSEHOLD_ID).delete();
    }
  );
}

export async function initializeDatabaseSeed(): Promise<void> {
  // Never seed fake household members (Durga Prasad, Amma, Nanna, Sister) when Supabase is active.
  if (isSupabaseConfigured) {
    await purgeDemoSeedData();
    const recipeCount = await db.recipes.count();
    if (recipeCount === 0) {
      await db.recipes.bulkAdd(SEED_RECIPES);
    }
    return;
  }

  const householdCount = await db.households.count();
  if (householdCount === 0) {
    await db.households.add(SEED_HOUSEHOLD);
    await db.household_members.bulkAdd(SEED_MEMBERS);
    await db.lists.add(SEED_LIST);
    await db.items.bulkAdd(SEED_ITEMS);
    await db.recipes.bulkAdd(SEED_RECIPES);
    await db.meals.bulkAdd(SEED_MEALS);
  }
}

export async function resetDatabaseToSeed(): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.households,
      db.household_members,
      db.lists,
      db.items,
      db.recipes,
      db.meals,
      db.outbox_operations,
    ],
    async () => {
      await db.households.clear();
      await db.household_members.clear();
      await db.lists.clear();
      await db.items.clear();
      await db.recipes.clear();
      await db.meals.clear();
      await db.outbox_operations.clear();

      await db.households.add(SEED_HOUSEHOLD);
      await db.household_members.bulkAdd(SEED_MEMBERS);
      await db.lists.add(SEED_LIST);
      await db.items.bulkAdd(SEED_ITEMS);
      await db.recipes.bulkAdd(SEED_RECIPES);
      await db.meals.bulkAdd(SEED_MEALS);
    }
  );
}
