import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// ============================================================================
// SipCash Shared Supabase Schema Types (Strictly Scoped by `merchant_slug`)
// ============================================================================

export type SipCashPosProvider = "none" | "square" | "clover";
export type SipCashPlanTier = "standard" | "plus";
export type SipCashSyrupPricingMode =
  | "per_syrup"
  | "first_n_free"
  | "all_free";

export const SIPCASH_TABLES = {
  merchants: "merchants",
  menuItems: "menu_items",
  modifierGroups: "modifier_groups",
  modifiers: "modifiers",
  menuItemModifierGroups: "menu_item_modifier_groups",
} as const;

/**
 * `public.merchants`
 * Stores shop identity, POS OAuth credentials, Square category mapping, and syrup rules.
 * Primary tenant key referenced by child tables is `slug` (lowercase kebab-case).
 */
export interface SipCashMerchantRow {
  id: string;
  slug: string;
  name: string;
  business_name: string | null;
  description: string | null;
  location: string | null;
  contact_email?: string | null;
  phone_number?: string | null;
  plan_tier?: SipCashPlanTier;
  barmaid_register_ui_enabled?: boolean;
  barmaid_register_ui_staged?: boolean;
  logo_url?: string | null;
  logo_dark_url?: string | null;
  pwa_icon_url?: string | null;
  background_color?: string | null;
  brand_color_primary?: string;
  brand_color_accent?: string;
  show_powered_by?: boolean;
  theme_mode?: "light" | "dark";
  storefront_template?:
    | "light"
    | "dark_trailer"
    | "dark_brand_band"
    | "dark_clean";
  winback_sms_enabled?: boolean;
  pos_provider: SipCashPosProvider;
  pos_merchant_id: string | null;
  pos_location_id: string | null;
  pos_access_token?: string | null;
  pos_refresh_token?: string | null;
  pos_connected_at?: string | null;
  square_category_map: Record<string, string>;
  syrup_pricing_mode: SipCashSyrupPricingMode;
  free_syrups_included: number;
  extra_syrup_price_cents: number;
  sales_tax_rate?: number | null;
  ach_enabled?: boolean;
  is_accepting_orders?: boolean;
  pickup_instructions?: string | null;
  created_at: string;
}

export interface SipCashMerchantUpsert {
  id?: string;
  slug: string;
  name: string;
  business_name?: string | null;
  description?: string | null;
  location?: string | null;
  contact_email?: string | null;
  phone_number?: string | null;
  plan_tier?: SipCashPlanTier;
  barmaid_register_ui_enabled?: boolean;
  barmaid_register_ui_staged?: boolean;
  logo_url?: string | null;
  logo_dark_url?: string | null;
  pwa_icon_url?: string | null;
  background_color?: string | null;
  brand_color_primary?: string;
  brand_color_accent?: string;
  show_powered_by?: boolean;
  theme_mode?: "light" | "dark";
  storefront_template?:
    | "light"
    | "dark_trailer"
    | "dark_brand_band"
    | "dark_clean";
  winback_sms_enabled?: boolean;
  pos_provider?: SipCashPosProvider;
  pos_merchant_id?: string | null;
  pos_location_id?: string | null;
  pos_access_token?: string | null;
  pos_refresh_token?: string | null;
  pos_connected_at?: string | null;
  square_category_map?: Record<string, string>;
  syrup_pricing_mode?: SipCashSyrupPricingMode;
  free_syrups_included?: number;
  extra_syrup_price_cents?: number;
  sales_tax_rate?: number | null;
  ach_enabled?: boolean;
  is_accepting_orders?: boolean;
  pickup_instructions?: string | null;
}

/**
 * `public.menu_items`
 * Drinks, food, and retail items per merchant. All prices are integer cents (`price_cents`).
 * Note: Square ITEM ID is stored in `square_id` and primary ITEM_VARIATION ID in `square_variation_id`.
 */
export interface SipCashMenuItemRow {
  id: string;
  merchant_id: string | null;
  merchant_slug: string;
  name: string;
  description: string | null;
  category: string;
  price_cents: number;
  image_url: string | null;
  is_available: boolean;
  square_id: string | null;
  square_variation_id: string | null;
  created_at: string;
}

export interface SipCashMenuItemInsert {
  id?: string;
  merchant_id?: string | null;
  merchant_slug: string;
  name: string;
  description?: string | null;
  category: string;
  price_cents: number;
  image_url?: string | null;
  is_available?: boolean;
  square_id?: string | null;
  square_variation_id?: string | null;
}

/**
 * `public.modifier_groups`
 * Reusable customization and cup-size sets (e.g., "Hot Cup Sizes", "Milk & Dairy Choices", "Flavor Syrups").
 * Square MODIFIER_LIST ID is stored in `square_id`.
 */
export interface SipCashModifierGroupRow {
  id: string;
  merchant_id?: string | null;
  merchant_slug: string;
  name: string;
  is_required: boolean;
  min_selections: number;
  max_selections: number;
  square_id: string | null;
}

export interface SipCashModifierGroupInsert {
  id?: string;
  merchant_id?: string | null;
  merchant_slug: string;
  name: string;
  is_required: boolean;
  min_selections: number;
  max_selections: number;
  square_id?: string | null;
}

/**
 * `public.modifiers`
 * Individual choices inside a `modifier_groups` row (e.g., "16 oz", "Oat Milk", "Vanilla").
 * Add-on pricing is stored in integer cents (`price_delta_cents`).
 * Square MODIFIER ID is stored in `square_id`.
 */
export interface SipCashModifierRow {
  id: string;
  modifier_group_id: string;
  merchant_id?: string | null;
  merchant_slug: string;
  name: string;
  price_delta_cents: number;
  is_available: boolean;
  square_id: string | null;
}

export interface SipCashModifierInsert {
  id?: string;
  modifier_group_id: string;
  merchant_id?: string | null;
  merchant_slug: string;
  name: string;
  price_delta_cents: number;
  is_available?: boolean;
  square_id?: string | null;
}

/**
 * `public.menu_item_modifier_groups`
 * Many-to-many junction table linking `menu_items` to `modifier_groups` in `display_order`.
 */
export interface SipCashMenuItemModifierGroupRow {
  id: string;
  merchant_slug: string;
  menu_item_id: string;
  modifier_group_id: string;
  display_order: number | null;
}

export interface SipCashMenuItemModifierGroupInsert {
  id?: string;
  merchant_slug: string;
  menu_item_id: string;
  modifier_group_id: string;
  display_order?: number | null;
}

// Convenient table-named type aliases
export type MerchantRow = SipCashMerchantRow;
export type MenuItemRow = SipCashMenuItemRow;
export type ModifierGroupRow = SipCashModifierGroupRow;
export type ModifierRow = SipCashModifierRow;
export type MenuItemModifierGroupRow = SipCashMenuItemModifierGroupRow;

// ============================================================================
// Server-Only Supabase Service-Role Admin Client
// ============================================================================

let cachedAdminClient: SupabaseClient | null = null;

export function isSupabaseAdminConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return Boolean(url && serviceKey);
}

/**
 * Creates a fresh server-only Supabase admin client authenticated with `SUPABASE_SERVICE_ROLE_KEY`.
 * Bypasses RLS — callers MUST strictly filter all queries and mutations by lowercase `merchant_slug`.
 */
export function createSupabaseAdminClient(): SupabaseClient {
  if (typeof window !== "undefined") {
    throw new Error(
      "createSupabaseAdminClient() is server-only and must never be called in the browser."
    );
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables."
    );
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

/**
 * Returns a memoized server-only Supabase `service_role` admin client.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (!cachedAdminClient) {
    cachedAdminClient = createSupabaseAdminClient();
  }
  return cachedAdminClient;
}
