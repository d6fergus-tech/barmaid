import { NextRequest, NextResponse } from "next/server";
import { requireOperatorAuth } from "@/app/lib/operator-auth";
import { resolveEphemeralPosToken } from "@/app/lib/pos-token-store";
import { recordCatalogSyncAuditLog } from "@/app/lib/audit-log";
import {
  getSupabaseAdmin,
  isSupabaseAdminConfigured,
  SIPCASH_TABLES,
  type SipCashMerchantUpsert,
  type SipCashMenuItemInsert,
  type SipCashModifierGroupInsert,
  type SipCashModifierInsert,
  type SipCashMenuItemModifierGroupInsert,
} from "@/app/lib/supabase-admin";
import {
  toSlug,
  stripSizePrefix,
  normalizeCupSizeKey,
  extractItemVariations,
  deriveModifierPricingFromStage,
  resolveModifierOptionUpcharge,
  normalizeToCanonicalSipPassCategory,
  DEFAULT_SIZE_MATRIX,
  DEFAULT_MODIFIER_PRICING,
  type StoreProfileData,
  type StagedMenuItem,
  type StagedRetailItem,
  type StagedModifierOption,
  type BusinessRulesConfig,
  type PersistedGridTile,
  type PosAuthRecord,
  type CupSizeRule,
  type ModifierPricingRules,
} from "@/app/lib/pipeline-store";

export const dynamic = "force-dynamic";

export type CatalogDeployMode = "sipcash-only" | "square-and-sipcash";

export type SipCashExactCategory =
  | "Hot Espresso"
  | "Iced Coffee"
  | "Blended"
  | "Teas"
  | "Energy Drinks"
  | "Bakery";

const SIPCASH_EXACT_CATEGORIES: ReadonlySet<string> = new Set<SipCashExactCategory>([
  "Hot Espresso",
  "Iced Coffee",
  "Blended",
  "Teas",
  "Energy Drinks",
  "Bakery",
]);

const SQUARE_API_VERSION = "2025-01-23";
const MAX_SYNC_ITEMS = 500;
const MAX_SYNC_RETAIL_ITEMS = 500;
const MAX_SYNC_MODIFIERS = 500;
const MAX_MODIFIER_GROUPS = 50;
const MAX_OPTIONS_PER_GROUP = 200;
const MAX_STUDIO_PAGES = 25;
const MAX_ITEM_PRICE_CENTS = 100_000; // $1,000.00 upper sanity bound
const MAX_MODIFIER_DELTA_CENTS = 50_000; // $500.00 upper sanity bound
const STRICT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface RawSyncItemWithOptionalExactCat extends StagedMenuItem {
  sipCashCategory?: string;
  category?: string;
}

interface RawModifierWithOptionalDelta extends StagedModifierOption {
  price_delta_cents?: unknown;
  priceDeltaCents?: unknown;
  price?: unknown;
  upchargeDollars?: unknown;
}

interface CatalogSyncRequestBody {
  merchant_slug?: string;
  mode?: CatalogDeployMode;
  storeProfile?: Partial<StoreProfileData>;
  stagedItems?: RawSyncItemWithOptionalExactCat[];
  retailItems?: StagedRetailItem[];
  modifiers?: RawModifierWithOptionalDelta[];
  rulesConfig?: Partial<BusinessRulesConfig> | null;
  studioGridPages?: PersistedGridTile[][];
  posAuth?: Partial<PosAuthRecord> | null;
  squareAccessToken?: string;
}

interface NormalizedSyncItem {
  clientKey: string;
  name: string;
  description: string | null;
  sipCashCategory: SipCashExactCategory;
  isDrink: boolean;
  isHotDrink: boolean;
  basePriceCents: number;
  variations: Array<{
    sizeKey: string;
    displayLabel: string;
    priceCents: number;
  }>;
}

interface NormalizedModifierOption {
  clientKey: string;
  name: string;
  priceDeltaCents: number;
}

interface NormalizedModifierGroup {
  clientKey: string;
  name: string;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  uploadToSquareAsModifierList: boolean;
  options: NormalizedModifierOption[];
}

interface SquareExistingObjectMap {
  categoriesByName: Map<string, { id: string; version?: number }>;
  modifierListsByName: Map<
    string,
    {
      id: string;
      version?: number;
      modifiersByName: Map<string, { id: string; version?: number }>;
    }
  >;
  itemsByName: Map<
    string,
    {
      id: string;
      version?: number;
      variationsByName: Map<string, { id: string; version?: number }>;
    }
  >;
}

function formatSizeDisplayLabel(sizeKey: string): string {
  const match = /^(\d+)oz$/i.exec(sizeKey.trim());
  if (match) {
    return `${match[1]} oz`;
  }
  return sizeKey.trim();
}

function parseOzValue(sizeStr: string): number {
  const match = /(\d+)/.exec(sizeStr);
  return match ? parseInt(match[1], 10) : 999;
}

/**
 * Maps BarMaid's 6 canonical families (and item temperature cues) onto SipCash's
 * exact 6 storefront category names:
 * "Hot Espresso" | "Iced Coffee" | "Blended" | "Teas" | "Energy Drinks" | "Bakery"
 */
function mapToSipCashCategory(
  itemName: string,
  rawCategoryName?: string,
  classification?: string
): SipCashExactCategory {
  const trimmedCat = (rawCategoryName || "").trim();
  if (SIPCASH_EXACT_CATEGORIES.has(trimmedCat)) {
    return trimmedCat as SipCashExactCategory;
  }

  const { folderName } = normalizeToCanonicalSipPassCategory(
    itemName,
    rawCategoryName,
    classification
  );

  const combinedLower = `${itemName} ${trimmedCat}`.toLowerCase();
  const isIcedCoffeeCue =
    /\b(iced|cold\s*brew|nitro|shaken\s*espresso|cold\s*foam)\b/i.test(
      combinedLower
    ) &&
    !/\b(blended|frappe|frappuccino|smoothie|big\s*train|shake|freeze|frost|slush|tea|chai|matcha|lotus|energy|red\s*bull)\b/i.test(
      combinedLower
    );

  switch (folderName) {
    case "Energy & Lotus":
      return "Energy Drinks";
    case "Teas & Refreshers":
      return "Teas";
    case "Bakery & Food":
    case "Retail & Packaged":
      return "Bakery";
    case "Cold Bar & Blended":
      return isIcedCoffeeCue ? "Iced Coffee" : "Blended";
    case "Espresso Classics":
    default:
      return isIcedCoffeeCue ? "Iced Coffee" : "Hot Espresso";
  }
}

function isHotBeverageItem(
  itemName: string,
  sipCashCategory: SipCashExactCategory
): boolean {
  if (sipCashCategory === "Bakery") return false;
  if (sipCashCategory === "Hot Espresso") return true;
  if (
    sipCashCategory === "Iced Coffee" ||
    sipCashCategory === "Blended" ||
    sipCashCategory === "Energy Drinks"
  ) {
    return false;
  }
  // For "Teas", check whether the item is iced/refresher/lemonade vs hot tea/chai/matcha/london fog
  const lower = itemName.toLowerCase();
  if (
    /\b(iced|cold|refresher|lemonade|arnold\s*palmer|shaken|boba)\b/i.test(
      lower
    )
  ) {
    return false;
  }
  return true;
}

function computeMedianCents(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return Math.max(0, Math.round(sorted[mid]));
  }
  return Math.max(0, Math.round((sorted[mid - 1] + sorted[mid]) / 2));
}

function makeSafeKey(input: string, index: number): string {
  const slug = toSlug(input).replace(/-/g, "_").slice(0, 36);
  return `${slug || "obj"}_${index}`;
}

function getSquareBaseUrl(): string {
  const envMode = (process.env.SQUARE_ENVIRONMENT || "").trim().toLowerCase();
  if (envMode === "sandbox") {
    return "https://connect.squareupsandbox.com";
  }
  return "https://connect.squareup.com";
}

async function fetchExistingSquareCatalogMap(
  squareToken: string,
  warnings: string[]
): Promise<SquareExistingObjectMap> {
  const result: SquareExistingObjectMap = {
    categoriesByName: new Map(),
    modifierListsByName: new Map(),
    itemsByName: new Map(),
  };

  const baseUrl = getSquareBaseUrl();
  let cursor: string | null = null;
  let pageCount = 0;

  try {
    do {
      const url = new URL(`${baseUrl}/v2/catalog/list`);
      url.searchParams.set("types", "CATEGORY,MODIFIER_LIST,ITEM");
      if (cursor) {
        url.searchParams.set("cursor", cursor);
      }

      const res = await fetch(url.toString(), {
        method: "GET",
        headers: {
          "Square-Version": SQUARE_API_VERSION,
          Authorization: `Bearer ${squareToken}`,
          "Content-Type": "application/json",
        },
        cache: "no-store",
      });

      if (!res.ok) {
        throw new Error(
          `Square catalog read preflight returned HTTP ${res.status}.`
        );
      }

      const payload = (await res.json()) as {
        objects?: Array<{
          id: string;
          type: string;
          version?: number;
          is_deleted?: boolean;
          category_data?: { name?: string };
          modifier_list_data?: {
            name?: string;
            modifiers?: Array<{
              id: string;
              version?: number;
              is_deleted?: boolean;
              modifier_data?: { name?: string };
            }>;
          };
          item_data?: {
            name?: string;
            variations?: Array<{
              id: string;
              version?: number;
              is_deleted?: boolean;
              item_variation_data?: { name?: string };
            }>;
          };
        }>;
        cursor?: string;
      };

      for (const obj of payload.objects || []) {
        if (obj.is_deleted || !obj.id) continue;

        if (obj.type === "CATEGORY") {
          const nameKey = (obj.category_data?.name || "").trim().toLowerCase();
          if (nameKey && !result.categoriesByName.has(nameKey)) {
            result.categoriesByName.set(nameKey, {
              id: obj.id,
              version: obj.version,
            });
          }
        } else if (obj.type === "MODIFIER_LIST") {
          const nameKey = (obj.modifier_list_data?.name || "")
            .trim()
            .toLowerCase();
          if (nameKey && !result.modifierListsByName.has(nameKey)) {
            const modifiersByName = new Map<
              string,
              { id: string; version?: number }
            >();
            for (const m of obj.modifier_list_data?.modifiers || []) {
              if (m.is_deleted || !m.id) continue;
              const modKey = (m.modifier_data?.name || "").trim().toLowerCase();
              if (modKey && !modifiersByName.has(modKey)) {
                modifiersByName.set(modKey, { id: m.id, version: m.version });
              }
            }
            result.modifierListsByName.set(nameKey, {
              id: obj.id,
              version: obj.version,
              modifiersByName,
            });
          }
        } else if (obj.type === "ITEM") {
          const nameKey = stripSizePrefix(obj.item_data?.name || "")
            .trim()
            .toLowerCase();
          if (nameKey && !result.itemsByName.has(nameKey)) {
            const variationsByName = new Map<
              string,
              { id: string; version?: number }
            >();
            for (const v of obj.item_data?.variations || []) {
              if (v.is_deleted || !v.id) continue;
              const varRaw = (v.item_variation_data?.name || "").trim();
              const varKey = normalizeCupSizeKey(varRaw) || varRaw.toLowerCase();
              if (varKey && !variationsByName.has(varKey)) {
                variationsByName.set(varKey, { id: v.id, version: v.version });
              }
            }
            result.itemsByName.set(nameKey, {
              id: obj.id,
              version: obj.version,
              variationsByName,
            });
          }
        }
      }

      cursor =
        typeof payload.cursor === "string" && payload.cursor.trim()
          ? payload.cursor.trim()
          : null;
      pageCount += 1;
    } while (cursor && pageCount < 25);
  } catch (err: unknown) {
    const msg =
      err instanceof Error
        ? err.message
        : "Unable to pre-read existing Square catalog versions.";
    warnings.push(msg);
  }

  return result;
}

function validateRawSyncRequestPayload(
  body: CatalogSyncRequestBody
): string | null {
  if (body.stagedItems !== undefined && !Array.isArray(body.stagedItems)) {
    return "Invalid payload: 'stagedItems' must be an array.";
  }
  if (body.retailItems !== undefined && !Array.isArray(body.retailItems)) {
    return "Invalid payload: 'retailItems' must be an array.";
  }
  if (body.modifiers !== undefined && !Array.isArray(body.modifiers)) {
    return "Invalid payload: 'modifiers' must be an array.";
  }
  if (
    body.studioGridPages !== undefined &&
    !Array.isArray(body.studioGridPages)
  ) {
    return "Invalid payload: 'studioGridPages' must be an array.";
  }

  const rawItems = body.stagedItems || [];
  const rawRetail = body.retailItems || [];
  const rawModifiers = body.modifiers || [];
  const rawPages = body.studioGridPages || [];

  if (rawItems.length > MAX_SYNC_ITEMS) {
    return `Payload exceeds maximum stagedItems count (${rawItems.length} > ${MAX_SYNC_ITEMS}).`;
  }
  if (rawRetail.length > MAX_SYNC_RETAIL_ITEMS) {
    return `Payload exceeds maximum retailItems count (${rawRetail.length} > ${MAX_SYNC_RETAIL_ITEMS}).`;
  }
  if (rawModifiers.length > MAX_SYNC_MODIFIERS) {
    return `Payload exceeds maximum modifiers count (${rawModifiers.length} > ${MAX_SYNC_MODIFIERS}).`;
  }
  if (rawPages.length > MAX_STUDIO_PAGES) {
    return `Payload exceeds maximum studioGridPages count (${rawPages.length} > ${MAX_STUDIO_PAGES}).`;
  }

  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i];
    if (!item || typeof item !== "object") {
      return `Invalid stagedItems[${i}]: expected object.`;
    }
    if (item.included === false) continue;
    if (typeof item.name !== "string" || !item.name.trim()) {
      return `Invalid stagedItems[${i}]: non-empty string 'name' is required.`;
    }
    if (item.name.trim().length > 160) {
      return `Invalid stagedItems[${i}]: 'name' exceeds 160 characters.`;
    }
    const explicitCat = item.sipCashCategory ?? item.category;
    if (
      explicitCat !== undefined &&
      (typeof explicitCat !== "string" ||
        !SIPCASH_EXACT_CATEGORIES.has(explicitCat.trim()))
    ) {
      return `Invalid stagedItems[${i}] category '${String(
        explicitCat
      )}': must be one of ${Array.from(SIPCASH_EXACT_CATEGORIES).join(", ")}.`;
    }
    if (item.variations !== undefined) {
      if (!Array.isArray(item.variations)) {
        return `Invalid stagedItems[${i}].variations: expected array.`;
      }
      for (let vIdx = 0; vIdx < item.variations.length; vIdx++) {
        const v = item.variations[vIdx];
        if (
          !v ||
          typeof v.price !== "number" ||
          !Number.isFinite(v.price) ||
          v.price < 0 ||
          Math.round(v.price * 100) > MAX_ITEM_PRICE_CENTS
        ) {
          return `Invalid stagedItems[${i}].variations[${vIdx}].price: expected finite non-negative dollar amount <= $1000.00.`;
        }
      }
    }
  }

  for (let i = 0; i < rawRetail.length; i++) {
    const ret = rawRetail[i];
    if (!ret || typeof ret !== "object") {
      return `Invalid retailItems[${i}]: expected object.`;
    }
    if (ret.included === false) continue;
    if (typeof ret.name !== "string" || !ret.name.trim()) {
      return `Invalid retailItems[${i}]: non-empty string 'name' is required.`;
    }
    if (
      ret.suggestedPriceCents !== undefined &&
      (!Number.isInteger(ret.suggestedPriceCents) ||
        ret.suggestedPriceCents < 0 ||
        ret.suggestedPriceCents > MAX_ITEM_PRICE_CENTS)
    ) {
      return `Invalid retailItems[${i}].suggestedPriceCents: expected integer cents between 0 and ${MAX_ITEM_PRICE_CENTS}.`;
    }
    if (
      ret.unitCostCents !== undefined &&
      (!Number.isInteger(ret.unitCostCents) ||
        ret.unitCostCents < 0 ||
        ret.unitCostCents > MAX_ITEM_PRICE_CENTS)
    ) {
      return `Invalid retailItems[${i}].unitCostCents: expected integer cents between 0 and ${MAX_ITEM_PRICE_CENTS}.`;
    }
  }

  for (let i = 0; i < rawModifiers.length; i++) {
    const mod = rawModifiers[i];
    if (!mod || typeof mod !== "object") {
      return `Invalid modifiers[${i}]: expected object.`;
    }
    if (mod.included === false) continue;
    if (typeof mod.name !== "string" || !mod.name.trim()) {
      return `Invalid modifiers[${i}]: non-empty string 'name' is required.`;
    }
    if (mod.name.trim().length > 120) {
      return `Invalid modifiers[${i}]: 'name' exceeds 120 characters.`;
    }
    const directDelta =
      mod.price_delta_cents !== undefined
        ? mod.price_delta_cents
        : mod.priceDeltaCents;
    if (
      directDelta !== undefined &&
      (typeof directDelta !== "number" ||
        !Number.isInteger(directDelta) ||
        directDelta < 0 ||
        directDelta > MAX_MODIFIER_DELTA_CENTS)
    ) {
      return `Invalid modifiers[${i}].price_delta_cents: expected non-negative integer cents <= ${MAX_MODIFIER_DELTA_CENTS}.`;
    }
    if (
      mod.unitCostCents !== undefined &&
      (!Number.isInteger(mod.unitCostCents) ||
        mod.unitCostCents < 0 ||
        mod.unitCostCents > MAX_ITEM_PRICE_CENTS)
    ) {
      return `Invalid modifiers[${i}].unitCostCents: expected non-negative integer cents.`;
    }
    if (
      mod.upchargeDollars !== undefined &&
      (typeof mod.upchargeDollars !== "number" ||
        !Number.isFinite(mod.upchargeDollars) ||
        mod.upchargeDollars < 0 ||
        Math.round(mod.upchargeDollars * 100) > MAX_MODIFIER_DELTA_CENTS)
    ) {
      return `Invalid modifiers[${i}].upchargeDollars: expected finite non-negative amount.`;
    }
  }

  const mp = body.rulesConfig?.modifierPricing;
  if (mp !== undefined && mp !== null) {
    if (typeof mp !== "object") {
      return "Invalid rulesConfig.modifierPricing: expected object.";
    }
    for (const key of [
      "altMilkUpchargeDollars",
      "extraShotDollars",
      "syrupSauceAddOnDollars",
    ] as const) {
      const val = mp[key];
      if (
        val !== undefined &&
        (typeof val !== "number" ||
          !Number.isFinite(val) ||
          val < 0 ||
          Math.round(val * 100) > MAX_MODIFIER_DELTA_CENTS)
      ) {
        return `Invalid rulesConfig.modifierPricing.${key}: expected finite non-negative number.`;
      }
    }
  }

  return null;
}

function validateNormalizedCatalogBeforeUpsert(
  items: NormalizedSyncItem[],
  groups: NormalizedModifierGroup[]
): string | null {
  if (items.length === 0) {
    return "No active staged items or retail SKUs found to sync. Stage at least one menu item in Step 1 first.";
  }
  if (items.length > MAX_SYNC_ITEMS) {
    return `Normalized item count (${items.length}) exceeds maximum limit of ${MAX_SYNC_ITEMS}.`;
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item.name || item.name.length > 160) {
      return `Normalized item #${i + 1} has an invalid product name.`;
    }
    if (!SIPCASH_EXACT_CATEGORIES.has(item.sipCashCategory)) {
      return `Normalized item '${item.name}' has invalid category '${item.sipCashCategory}'.`;
    }
    if (
      !Number.isInteger(item.basePriceCents) ||
      item.basePriceCents < 0 ||
      item.basePriceCents > MAX_ITEM_PRICE_CENTS
    ) {
      return `Normalized item '${item.name}' has non-integer or out-of-range basePriceCents (${item.basePriceCents}).`;
    }
    if (!Array.isArray(item.variations) || item.variations.length === 0) {
      return `Normalized item '${item.name}' must include at least one variation.`;
    }
    for (const v of item.variations) {
      if (
        !Number.isInteger(v.priceCents) ||
        v.priceCents < 0 ||
        v.priceCents > MAX_ITEM_PRICE_CENTS
      ) {
        return `Variation '${v.displayLabel}' on '${item.name}' has invalid integer priceCents (${v.priceCents}).`;
      }
    }
  }

  if (groups.length > MAX_MODIFIER_GROUPS) {
    return `Normalized modifier group count (${groups.length}) exceeds maximum limit of ${MAX_MODIFIER_GROUPS}.`;
  }

  let totalOptions = 0;
  for (const grp of groups) {
    if (!grp.name || grp.name.length > 120) {
      return "Modifier group has an empty or oversized name.";
    }
    if (
      !Number.isInteger(grp.minSelections) ||
      !Number.isInteger(grp.maxSelections) ||
      grp.minSelections < 0 ||
      grp.maxSelections < grp.minSelections
    ) {
      return `Modifier group '${grp.name}' has invalid min/max selection bounds.`;
    }
    if (grp.options.length === 0 || grp.options.length > MAX_OPTIONS_PER_GROUP) {
      return `Modifier group '${grp.name}' has invalid option count (${grp.options.length}).`;
    }
    totalOptions += grp.options.length;
    for (const opt of grp.options) {
      if (!opt.name || opt.name.length > 120) {
        return `Modifier option in group '${grp.name}' has an empty or oversized name.`;
      }
      if (
        !Number.isInteger(opt.priceDeltaCents) ||
        opt.priceDeltaCents < 0 ||
        opt.priceDeltaCents > MAX_MODIFIER_DELTA_CENTS
      ) {
        return `Modifier '${opt.name}' in group '${grp.name}' has invalid integer price_delta_cents (${opt.priceDeltaCents}).`;
      }
    }
  }

  if (totalOptions > MAX_SYNC_MODIFIERS + 30) {
    return `Total normalized modifier count (${totalOptions}) exceeds allowed limit.`;
  }

  return null;
}

export async function POST(request: NextRequest) {
  // 0. Enforce server-side operator authentication (rejects unauthenticated requests with 401/403)
  const auth = requireOperatorAuth(request);
  if (!auth.ok) return auth.response;
  const operator = auth.operator;

  let auditMerchantSlug = "unassigned";
  let auditMode: CatalogDeployMode = "sipcash-only";
  let inputStagedCount = 0;
  let inputRetailCount = 0;
  let inputModCount = 0;

  try {
    if (!isSupabaseAdminConfigured()) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Supabase credentials are missing. Ensure NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are configured in .env.local.",
        },
        { status: 500 }
      );
    }

    const body = (await request.json().catch(() => null)) as
      | CatalogSyncRequestBody
      | null;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    // 1. Strict merchant_slug normalization & validation (forbid global/un-scoped writes)
    const rawSlug = typeof body.merchant_slug === "string" ? body.merchant_slug : "";
    const merchantSlug = toSlug(rawSlug.trim());

    if (
      !merchantSlug ||
      merchantSlug === "unassigned" ||
      merchantSlug.length > 64 ||
      !STRICT_SLUG_PATTERN.test(merchantSlug)
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "A valid lowercase merchant_slug is required (cannot be empty or 'unassigned'). Complete Step 1 store identity first.",
        },
        { status: 400 }
      );
    }
    auditMerchantSlug = merchantSlug;

    // 2. Validate explicit deploy mode
    const mode = body.mode;
    if (mode !== "sipcash-only" && mode !== "square-and-sipcash") {
      return NextResponse.json(
        {
          success: false,
          error:
            "Invalid deploy mode. Expected 'sipcash-only' or 'square-and-sipcash'.",
        },
        { status: 400 }
      );
    }
    auditMode = mode;

    // 2b. Validate raw request payload fields BEFORE processing or upserting
    const rawValidationError = validateRawSyncRequestPayload(body);
    if (rawValidationError) {
      await recordCatalogSyncAuditLog({
        operatorIdentity: operator.operatorId,
        authMethod: operator.authMethod,
        merchantSlug,
        merchantId: null,
        mode,
        status: "rejected",
        reason: rawValidationError,
        counts: {
          inputStagedItems: Array.isArray(body.stagedItems)
            ? body.stagedItems.length
            : 0,
          inputRetailItems: Array.isArray(body.retailItems)
            ? body.retailItems.length
            : 0,
          inputModifiers: Array.isArray(body.modifiers)
            ? body.modifiers.length
            : 0,
          syncedItems: 0,
          syncedModifierGroups: 0,
          syncedModifiers: 0,
          syncedLinks: 0,
          squareObjectsUpserted: 0,
          warningsCount: 0,
        },
      });
      return NextResponse.json(
        { success: false, error: rawValidationError },
        { status: 400 }
      );
    }

    inputStagedCount = (body.stagedItems || []).filter(
      (i) => i && i.included !== false
    ).length;
    inputRetailCount = (body.retailItems || []).filter(
      (r) => r && r.included !== false
    ).length;
    inputModCount = (body.modifiers || []).filter(
      (m) => m && m.included !== false
    ).length;

    const warnings: string[] = [];
    const supabaseAdmin = getSupabaseAdmin();

    // 3. Collect Studio tile category overrides (if any tiles were reassigned in Step 4)
    const studioPages: PersistedGridTile[][] = Array.isArray(body.studioGridPages)
      ? body.studioGridPages
      : Array.isArray(body.rulesConfig?.optimizedGridPages)
      ? body.rulesConfig.optimizedGridPages
      : [];

    const studioCategoryOverrides = new Map<string, string>();
    for (const page of studioPages) {
      if (!Array.isArray(page)) continue;
      for (const tile of page) {
        if (
          !tile ||
          tile.color === "blank" ||
          tile.label === "[Empty Slot]" ||
          tile.label === "[Open Slot]"
        ) {
          continue;
        }
        const cleanLabel = stripSizePrefix(tile.label).toLowerCase();
        if (cleanLabel && tile.categoryName) {
          studioCategoryOverrides.set(cleanLabel, tile.categoryName);
        }
      }
    }

    // 4. Normalize Rules Config (size matrix + modifier pricing)
    const activeStagedModifiers = (body.modifiers || []).filter(
      (m) => m && m.included !== false && m.name?.trim()
    );

    const sizeMatrix: CupSizeRule[] =
      Array.isArray(body.rulesConfig?.sizeMatrix) &&
      body.rulesConfig.sizeMatrix.length > 0
        ? body.rulesConfig.sizeMatrix
        : DEFAULT_SIZE_MATRIX;

    const enabledSizes = sizeMatrix
      .filter((s) => s.enabled)
      .map((s) => normalizeCupSizeKey(s.size))
      .sort((a, b) => parseOzValue(a) - parseOzValue(b));

    const derivedPricing = deriveModifierPricingFromStage(
      activeStagedModifiers,
      merchantSlug
    );
    const modifierPricing: ModifierPricingRules = {
      altMilkUpchargeDollars:
        typeof body.rulesConfig?.modifierPricing?.altMilkUpchargeDollars ===
        "number"
          ? body.rulesConfig.modifierPricing.altMilkUpchargeDollars
          : derivedPricing.altMilkUpchargeDollars ??
            DEFAULT_MODIFIER_PRICING.altMilkUpchargeDollars,
      extraShotDollars:
        typeof body.rulesConfig?.modifierPricing?.extraShotDollars === "number"
          ? body.rulesConfig.modifierPricing.extraShotDollars
          : derivedPricing.extraShotDollars ??
            DEFAULT_MODIFIER_PRICING.extraShotDollars,
      syrupSauceAddOnDollars:
        typeof body.rulesConfig?.modifierPricing?.syrupSauceAddOnDollars ===
        "number"
          ? body.rulesConfig.modifierPricing.syrupSauceAddOnDollars
          : derivedPricing.syrupSauceAddOnDollars ??
            DEFAULT_MODIFIER_PRICING.syrupSauceAddOnDollars,
    };

    const altMilkCents = Math.max(
      0,
      Math.round(modifierPricing.altMilkUpchargeDollars * 100)
    );
    const extraShotCents = Math.max(
      0,
      Math.round(modifierPricing.extraShotDollars * 100)
    );
    const extraSyrupCents = Math.max(
      0,
      Math.round(modifierPricing.syrupSauceAddOnDollars * 100)
    );

    // 5. Normalize Staged Drinks/Food + Retail Items (with Studio fallback if staged arrays are empty)
    const activeStagedItems = (body.stagedItems || []).filter(
      (item) => item && item.included !== false && item.name?.trim()
    );
    const activeRetailItems = (body.retailItems || []).filter(
      (ret) => ret && ret.included !== false && ret.name?.trim()
    );

    const normalizedItems: NormalizedSyncItem[] = [];
    const seenItemNames = new Set<string>();

    for (let i = 0; i < activeStagedItems.length; i++) {
      const rawItem = activeStagedItems[i];
      const cleanName = stripSizePrefix(rawItem.name).trim();
      if (!cleanName) continue;

      const dedupeKey = cleanName.toLowerCase();
      if (seenItemNames.has(dedupeKey)) continue;
      seenItemNames.add(dedupeKey);

      const explicitSipCashCat =
        typeof rawItem.sipCashCategory === "string" &&
        rawItem.sipCashCategory.trim()
          ? rawItem.sipCashCategory.trim()
          : typeof rawItem.category === "string" && rawItem.category.trim()
          ? rawItem.category.trim()
          : null;
      const effectiveRawCat =
        explicitSipCashCat ||
        studioCategoryOverrides.get(dedupeKey) ||
        rawItem.categoryName;
      const sipCashCategory = mapToSipCashCategory(
        cleanName,
        effectiveRawCat,
        rawItem.classification
      );

      const isDrink =
        rawItem.classification !== "food" && sipCashCategory !== "Bakery";
      const isHotDrink = isDrink && isHotBeverageItem(cleanName, sipCashCategory);

      const extractedVars = extractItemVariations(rawItem)
        .map((v) => ({
          sizeKey: normalizeCupSizeKey(v.size),
          displayLabel: formatSizeDisplayLabel(normalizeCupSizeKey(v.size)),
          priceCents: Math.max(0, Math.round(v.price * 100)),
        }))
        .filter((v) => v.priceCents > 0)
        .sort((a, b) => parseOzValue(a.sizeKey) - parseOzValue(b.sizeKey));

      let basePriceCents = 0;
      if (extractedVars.length > 0) {
        const preferredBaseKey = isHotDrink ? "12oz" : "16oz";
        const twelveOzVar = extractedVars.find((v) => v.sizeKey === "12oz");
        const preferredVar = extractedVars.find(
          (v) => v.sizeKey === preferredBaseKey
        );
        const chosenBase = twelveOzVar ?? preferredVar ?? extractedVars[0];
        basePriceCents = chosenBase.priceCents;
      }

      const finalVariations =
        extractedVars.length > 0
          ? extractedVars
          : [
              {
                sizeKey: isDrink ? (isHotDrink ? "12oz" : "16oz") : "regular",
                displayLabel: isDrink
                  ? isHotDrink
                    ? "12 oz"
                    : "16 oz"
                  : "Regular",
                priceCents: basePriceCents,
              },
            ];

      normalizedItems.push({
        clientKey: makeSafeKey(cleanName, i),
        name: cleanName,
        description: null,
        sipCashCategory,
        isDrink,
        isHotDrink,
        basePriceCents,
        variations: finalVariations,
      });
    }

    for (let i = 0; i < activeRetailItems.length; i++) {
      const ret = activeRetailItems[i];
      const cleanName = stripSizePrefix(ret.name).trim();
      if (!cleanName) continue;

      const dedupeKey = cleanName.toLowerCase();
      if (seenItemNames.has(dedupeKey)) continue;
      seenItemNames.add(dedupeKey);

      const retailPriceCents = Math.max(
        0,
        Math.round(
          typeof ret.suggestedPriceCents === "number" &&
            ret.suggestedPriceCents > 0
            ? ret.suggestedPriceCents
            : typeof ret.unitCostCents === "number" && ret.unitCostCents > 0
            ? ret.unitCostCents * 2
            : 0
        )
      );

      const descParts = [
        ret.vendorName ? `Vendor: ${ret.vendorName}` : null,
        ret.sku ? `SKU: ${ret.sku}` : null,
      ].filter(Boolean);

      normalizedItems.push({
        clientKey: makeSafeKey(`retail_${cleanName}`, i),
        name: cleanName,
        description: descParts.length > 0 ? descParts.join(" · ") : "Retail Item",
        sipCashCategory: "Bakery",
        isDrink: false,
        isHotDrink: false,
        basePriceCents: retailPriceCents,
        variations: [
          {
            sizeKey: "regular",
            displayLabel: "Regular",
            priceCents: retailPriceCents,
          },
        ],
      });
    }

    // Fallback to Studio tiles if no stagedItems/retailItems were populated
    if (normalizedItems.length === 0 && studioPages.length > 0) {
      let tileIdx = 0;
      for (const page of studioPages) {
        if (!Array.isArray(page)) continue;
        for (const tile of page) {
          if (
            !tile ||
            tile.color === "blank" ||
            tile.label === "[Empty Slot]" ||
            tile.label === "[Open Slot]"
          ) {
            continue;
          }
          const cleanName = stripSizePrefix(tile.label).trim();
          if (!cleanName) continue;
          const dedupeKey = cleanName.toLowerCase();
          if (seenItemNames.has(dedupeKey)) continue;
          seenItemNames.add(dedupeKey);

          const parsedDollars = parseFloat(
            String(tile.price || "").replace(/[^0-9.]/g, "")
          );
          const priceCents = Number.isFinite(parsedDollars)
            ? Math.max(0, Math.round(parsedDollars * 100))
            : 0;
          const sipCashCategory = mapToSipCashCategory(
            cleanName,
            tile.categoryName
          );
          const isDrink = sipCashCategory !== "Bakery";
          const isHotDrink =
            isDrink && isHotBeverageItem(cleanName, sipCashCategory);

          normalizedItems.push({
            clientKey: makeSafeKey(`tile_${cleanName}`, tileIdx++),
            name: cleanName,
            description: null,
            sipCashCategory,
            isDrink,
            isHotDrink,
            basePriceCents: priceCents,
            variations: [
              {
                sizeKey: isDrink ? (isHotDrink ? "12oz" : "16oz") : "regular",
                displayLabel: isDrink
                  ? isHotDrink
                    ? "12 oz"
                    : "16 oz"
                  : "Regular",
                priceCents,
              },
            ],
          });
        }
      }
    }

    if (normalizedItems.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error:
            "No active staged items or retail SKUs found to sync. Stage at least one menu item in Step 1 first.",
        },
        { status: 400 }
      );
    }

    // 6. Build Required Single-Select Cup Size Modifier Groups ("Hot Cup Sizes" & "Cold / Iced Cup Sizes")
    const defaultHotDeltas: Record<string, number> = {
      "8oz": 0,
      "12oz": 0,
      "16oz": 50,
      "20oz": 100,
      "24oz": 150,
      "32oz": 200,
    };
    const defaultColdDeltas: Record<string, number> = {
      "8oz": 0,
      "12oz": 0,
      "16oz": 0,
      "20oz": 50,
      "24oz": 100,
      "32oz": 175,
    };

    const hotDeltaSamples = new Map<string, number[]>();
    const coldDeltaSamples = new Map<string, number[]>();
    const observedHotSizes = new Set<string>();
    const observedColdSizes = new Set<string>();

    for (const item of normalizedItems) {
      if (!item.isDrink) continue;
      for (const v of item.variations) {
        if (!/^\d+oz$/i.test(v.sizeKey)) continue;
        const delta = Math.max(0, v.priceCents - item.basePriceCents);
        if (item.isHotDrink) {
          observedHotSizes.add(v.sizeKey);
          if (item.variations.length > 1) {
            const arr = hotDeltaSamples.get(v.sizeKey) || [];
            arr.push(delta);
            hotDeltaSamples.set(v.sizeKey, arr);
          }
        } else {
          observedColdSizes.add(v.sizeKey);
          if (item.variations.length > 1) {
            const arr = coldDeltaSamples.get(v.sizeKey) || [];
            arr.push(delta);
            coldDeltaSamples.set(v.sizeKey, arr);
          }
        }
      }
    }

    const candidateHotSizes = Array.from(
      new Set([
        ...enabledSizes.filter((s) => parseOzValue(s) <= 24),
        ...Array.from(observedHotSizes),
      ])
    ).sort((a, b) => parseOzValue(a) - parseOzValue(b));

    const candidateColdSizes = Array.from(
      new Set([
        ...enabledSizes.filter((s) => parseOzValue(s) >= 12),
        ...Array.from(observedColdSizes),
      ])
    ).sort((a, b) => parseOzValue(a) - parseOzValue(b));

    const finalHotSizes =
      candidateHotSizes.length > 0 ? candidateHotSizes : ["12oz", "16oz", "20oz"];
    const finalColdSizes =
      candidateColdSizes.length > 0
        ? candidateColdSizes
        : ["16oz", "24oz", "32oz"];

    // Also expand single-variation drinks for Square variation parity if needed
    const hotSizeDeltasByKey = new Map<string, number>();
    for (const sz of finalHotSizes) {
      hotSizeDeltasByKey.set(
        sz,
        computeMedianCents(
          hotDeltaSamples.get(sz) || [],
          defaultHotDeltas[sz] ?? 0
        )
      );
    }

    const coldSizeDeltasByKey = new Map<string, number>();
    for (const sz of finalColdSizes) {
      coldSizeDeltasByKey.set(
        sz,
        computeMedianCents(
          coldDeltaSamples.get(sz) || [],
          defaultColdDeltas[sz] ?? 0
        )
      );
    }

    const modifierGroupsToSync: NormalizedModifierGroup[] = [];

    const hasAnyHotDrink = normalizedItems.some(
      (i) => i.isDrink && i.isHotDrink
    );
    const hasAnyColdDrink = normalizedItems.some(
      (i) => i.isDrink && !i.isHotDrink
    );

    if (hasAnyHotDrink) {
      modifierGroupsToSync.push({
        clientKey: "hot_cup_sizes",
        name: "Hot Cup Sizes",
        isRequired: true,
        minSelections: 1,
        maxSelections: 1,
        uploadToSquareAsModifierList: false,
        options: finalHotSizes.map((sz, idx) => ({
          clientKey: makeSafeKey(`hot_sz_${sz}`, idx),
          name: formatSizeDisplayLabel(sz),
          priceDeltaCents: hotSizeDeltasByKey.get(sz) ?? 0,
        })),
      });
    }

    if (hasAnyColdDrink) {
      modifierGroupsToSync.push({
        clientKey: "cold_cup_sizes",
        name: "Cold / Iced Cup Sizes",
        isRequired: true,
        minSelections: 1,
        maxSelections: 1,
        uploadToSquareAsModifierList: false,
        options: finalColdSizes.map((sz, idx) => ({
          clientKey: makeSafeKey(`cold_sz_${sz}`, idx),
          name: formatSizeDisplayLabel(sz),
          priceDeltaCents: coldSizeDeltasByKey.get(sz) ?? 0,
        })),
      });
    }

    // 7. Categorize Staged Modifiers + Rules Pricing into Clean Modifier Groups
    const milkMods = new Map<string, NormalizedModifierOption>();
    const shotMods = new Map<string, NormalizedModifierOption>();
    const syrupMods = new Map<string, NormalizedModifierOption>();
    const sauceMods = new Map<string, NormalizedModifierOption>();
    const energyBaseMods = new Map<string, NormalizedModifierOption>();
    const customGroupMods = new Map<string, Map<string, NormalizedModifierOption>>();

    // Seed baseline free dairy choices + rules-priced alt milks & espresso prep
    const baselineMilks: Array<[string, number]> = [
      ["Whole Milk", 0],
      ["2% Milk", 0],
      ["Skim Milk", 0],
      ["Oat Milk", altMilkCents],
      ["Almond Milk", altMilkCents],
      ["Breve (Half & Half)", altMilkCents],
    ];
    baselineMilks.forEach(([label, cents], idx) => {
      milkMods.set(label.toLowerCase(), {
        clientKey: makeSafeKey(`milk_${label}`, idx),
        name: label,
        priceDeltaCents: cents,
      });
    });

    const baselineShots: Array<[string, number]> = [
      ["Extra Shot", extraShotCents],
      ["Decaf", 0],
      ["Half-Caf", 0],
    ];
    baselineShots.forEach(([label, cents], idx) => {
      shotMods.set(label.toLowerCase(), {
        clientKey: makeSafeKey(`shot_${label}`, idx),
        name: label,
        priceDeltaCents: cents,
      });
    });

    for (let i = 0; i < activeStagedModifiers.length; i++) {
      const mod = activeStagedModifiers[i];
      const modName = mod.name.trim();
      if (!modName) continue;

      // Skip generic aggregate board notes like "Alternative Milk" if concrete milks exist, or keep if specific
      if (/^alternative\s*milks?$/i.test(modName)) {
        continue;
      }

      const groupHint = (mod.targetGroup || "").trim();
      const lowerGroup = groupHint.toLowerCase();
      const lowerName = modName.toLowerCase();

      const directDeltaCents =
        typeof mod.price_delta_cents === "number" &&
        Number.isInteger(mod.price_delta_cents) &&
        mod.price_delta_cents >= 0
          ? mod.price_delta_cents
          : typeof mod.priceDeltaCents === "number" &&
            Number.isInteger(mod.priceDeltaCents) &&
            mod.priceDeltaCents >= 0
          ? mod.priceDeltaCents
          : null;

      const upchargeDollars = resolveModifierOptionUpcharge(
        modName,
        groupHint,
        activeStagedModifiers,
        modifierPricing
      );
      const priceDeltaCents =
        directDeltaCents !== null
          ? directDeltaCents
          : Math.max(0, Math.round(upchargeDollars * 100));

      const optionObj: NormalizedModifierOption = {
        clientKey: makeSafeKey(`mod_${modName}`, i + 20),
        name: modName,
        priceDeltaCents,
      };

      if (
        lowerGroup.includes("milk") ||
        lowerGroup.includes("dairy") ||
        /\b(milk|oat|almond|soy|coconut\s*milk|breve|half\s*(&|and|n)\s*half|heavy\s*cream|sweet\s*cream)\b/i.test(
          lowerName
        )
      ) {
        const zeroPriceStandard =
          /^(whole\s*milk|2%\s*milk|skim\s*milk|nonfat\s*milk)$/i.test(modName);
        milkMods.set(lowerName, {
          ...optionObj,
          priceDeltaCents: zeroPriceStandard ? 0 : priceDeltaCents,
        });
      } else if (
        lowerGroup.includes("shot") ||
        lowerGroup.includes("espresso") ||
        /\b(extra\s*shot|add\s*shot|decaf|half[- ]?caf|blonde\s*espresso|white\s*coffee)\b/i.test(
          lowerName
        )
      ) {
        const isFreePrep = /^(decaf|half[- ]?caf)$/i.test(modName);
        shotMods.set(lowerName, {
          ...optionObj,
          priceDeltaCents: isFreePrep ? 0 : priceDeltaCents,
        });
      } else if (
        lowerGroup.includes("energy") ||
        /\b(lotus|red\s*bull|redbull)\b/i.test(lowerName)
      ) {
        energyBaseMods.set(lowerName, optionObj);
      } else if (
        lowerGroup.includes("sauce") ||
        /\b(sauce|drizzle)\b/i.test(lowerName)
      ) {
        sauceMods.set(lowerName, optionObj);
      } else if (
        !groupHint ||
        lowerGroup.includes("syrup") ||
        lowerGroup.includes("flavor") ||
        lowerGroup.includes("sweet")
      ) {
        syrupMods.set(lowerName, optionObj);
      } else {
        const bucket =
          customGroupMods.get(groupHint) ||
          new Map<string, NormalizedModifierOption>();
        bucket.set(lowerName, optionObj);
        customGroupMods.set(groupHint, bucket);
      }
    }

    const hasAnyDrink = normalizedItems.some((i) => i.isDrink);

    if (hasAnyDrink && milkMods.size > 0) {
      modifierGroupsToSync.push({
        clientKey: "milk_dairy_choices",
        name: "Milk & Dairy Choices",
        isRequired: false,
        minSelections: 0,
        maxSelections: 1,
        uploadToSquareAsModifierList: true,
        options: Array.from(milkMods.values()),
      });
    }

    if (hasAnyDrink && shotMods.size > 0) {
      modifierGroupsToSync.push({
        clientKey: "espresso_prep_shots",
        name: "Espresso Prep & Shots",
        isRequired: false,
        minSelections: 0,
        maxSelections: 3,
        uploadToSquareAsModifierList: true,
        options: Array.from(shotMods.values()),
      });
    }

    if (syrupMods.size > 0) {
      modifierGroupsToSync.push({
        clientKey: "flavor_syrups",
        name: "Flavor Syrups",
        isRequired: false,
        minSelections: 0,
        maxSelections: 5,
        uploadToSquareAsModifierList: true,
        options: Array.from(syrupMods.values()),
      });
    }

    if (sauceMods.size > 0) {
      modifierGroupsToSync.push({
        clientKey: "sauces",
        name: "Sauces",
        isRequired: false,
        minSelections: 0,
        maxSelections: 3,
        uploadToSquareAsModifierList: true,
        options: Array.from(sauceMods.values()),
      });
    }

    if (energyBaseMods.size > 0) {
      modifierGroupsToSync.push({
        clientKey: "energy_drink_bases",
        name: "Energy Drink Bases",
        isRequired: false,
        minSelections: 0,
        maxSelections: 1,
        uploadToSquareAsModifierList: true,
        options: Array.from(energyBaseMods.values()),
      });
    }

    let customGroupIdx = 0;
    for (const [groupTitle, optsMap] of customGroupMods.entries()) {
      if (optsMap.size === 0) continue;
      modifierGroupsToSync.push({
        clientKey: makeSafeKey(`custom_grp_${groupTitle}`, customGroupIdx++),
        name: groupTitle,
        isRequired: false,
        minSelections: 0,
        maxSelections: 4,
        uploadToSquareAsModifierList: true,
        options: Array.from(optsMap.values()),
      });
    }

    // 7b. Strictly validate all normalized items, categories, and integer price_delta_cents BEFORE any Square or Supabase write
    const normalizedValidationError = validateNormalizedCatalogBeforeUpsert(
      normalizedItems,
      modifierGroupsToSync
    );
    if (normalizedValidationError) {
      await recordCatalogSyncAuditLog({
        operatorIdentity: operator.operatorId,
        authMethod: operator.authMethod,
        merchantSlug,
        merchantId: null,
        mode,
        status: "rejected",
        reason: normalizedValidationError,
        supabaseAdmin,
        counts: {
          inputStagedItems: inputStagedCount,
          inputRetailItems: inputRetailCount,
          inputModifiers: inputModCount,
          syncedItems: 0,
          syncedModifierGroups: 0,
          syncedModifiers: 0,
          syncedLinks: 0,
          squareObjectsUpserted: 0,
          warningsCount: warnings.length,
        },
      });
      return NextResponse.json(
        {
          success: false,
          error: normalizedValidationError,
        },
        { status: 400 }
      );
    }

    // 7c. Resolve server-side ephemeral POS token bound during Step 3 handshake (never persisted in browser localStorage)
    const ephemeralPos = resolveEphemeralPosToken({
      request,
      operatorId: operator.operatorId,
      merchantSlug,
    });

    // 8. Check existing merchant row in Supabase (for existing Square token or IDs)
    const { data: existingMerchant } = await supabaseAdmin
      .from(SIPCASH_TABLES.merchants)
      .select("*")
      .eq("slug", merchantSlug)
      .maybeSingle();

    const existingMerchantRecord = (existingMerchant || null) as Record<
      string,
      unknown
    > | null;

    // 9. Mode B ("square-and-sipcash"): Execute Square Cloud v2 `/v2/catalog/batch-upsert` FIRST
    const squareGroupIdByClientKey = new Map<string, string>();
    const squareModifierIdByClientKey = new Map<string, string>();
    const squareItemIdByClientKey = new Map<string, string>();
    const squarePrimaryVarIdByClientKey = new Map<string, string>();
    const squareCategoryMapForMerchant: Record<string, string> = {
      ...(typeof existingMerchantRecord?.square_category_map === "object" &&
      existingMerchantRecord?.square_category_map !== null
        ? (existingMerchantRecord.square_category_map as Record<string, string>)
        : {}),
    };

    let squareObjectsUpserted = 0;

    if (mode === "square-and-sipcash") {
      const explicitSquareHeader =
        request.headers.get("x-square-access-token")?.trim() || "";
      const explicitSquareBody = (body.squareAccessToken || "").trim();

      if (
        explicitSquareHeader === "USE_SERVER_ENV" ||
        explicitSquareBody === "USE_SERVER_ENV"
      ) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Server production token shortcuts are disabled. Connect a merchant-scoped Square token in Step 3.",
          },
          { status: 403 }
        );
      }

      const ephemeralSquareToken =
        ephemeralPos?.provider === "square" ? ephemeralPos.accessToken : "";
      const dbSquareToken =
        typeof existingMerchantRecord?.pos_access_token === "string" &&
        existingMerchantRecord.pos_provider === "square"
          ? existingMerchantRecord.pos_access_token.trim()
          : "";

      const isUsableSquareToken = (tok: string) =>
        Boolean(
          tok &&
            tok !== "USE_SERVER_ENV" &&
            !tok.startsWith("oauth_") &&
            !tok.startsWith("clv_")
        );

      const resolvedSquareToken = isUsableSquareToken(explicitSquareBody)
        ? explicitSquareBody
        : isUsableSquareToken(explicitSquareHeader)
        ? explicitSquareHeader
        : isUsableSquareToken(ephemeralSquareToken)
        ? ephemeralSquareToken
        : isUsableSquareToken(dbSquareToken)
        ? dbSquareToken
        : "";

      if (!resolvedSquareToken) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Square Access Token is missing for 'Full Square Update + SipCash Sync'. Connect a merchant Square token in Step 3 or select 'SipCash Only' mode.",
          },
          { status: 400 }
        );
      }

      const existingSquare = await fetchExistingSquareCatalogMap(
        resolvedSquareToken,
        warnings
      );

      const squareBatchObjects: Array<Record<string, unknown>> = [];
      const categoryRefBySipCashName = new Map<SipCashExactCategory, string>();

      // 9a. Categories in Square
      const activeCategories = Array.from(
        new Set(normalizedItems.map((i) => i.sipCashCategory))
      );
      activeCategories.forEach((catName, idx) => {
        const existingCat = existingSquare.categoriesByName.get(
          catName.toLowerCase()
        );
        const catId = existingCat?.id || `#bm_cat_${makeSafeKey(catName, idx)}`;
        categoryRefBySipCashName.set(catName, catId);

        const catObj: Record<string, unknown> = {
          type: "CATEGORY",
          id: catId,
          present_at_all_locations: true,
          category_data: { name: catName },
        };
        if (existingCat?.version !== undefined) {
          catObj.version = existingCat.version;
        }
        squareBatchObjects.push(catObj);
      });

      // 9b. Modifier Lists in Square (excluding cup size groups, since Square items use native ITEM_VARIATIONs)
      const squareListRefByGroupKey = new Map<string, string>();
      const modClientIdToGroupOrModKey = new Map<
        string,
        { kind: "group" | "mod" | "item" | "var"; key: string }
      >();

      for (const grp of modifierGroupsToSync) {
        if (!grp.uploadToSquareAsModifierList || grp.options.length === 0) {
          continue;
        }

        const existingList = existingSquare.modifierListsByName.get(
          grp.name.toLowerCase()
        );
        const listId = existingList?.id || `#bm_modlist_${grp.clientKey}`;
        squareListRefByGroupKey.set(grp.clientKey, listId);

        if (existingList?.id) {
          squareGroupIdByClientKey.set(grp.clientKey, existingList.id);
        } else {
          modClientIdToGroupOrModKey.set(listId, {
            kind: "group",
            key: grp.clientKey,
          });
        }

        const squareModifiers = grp.options.map((opt) => {
          const existingMod = existingList?.modifiersByName.get(
            opt.name.toLowerCase()
          );
          const modId = existingMod?.id || `#bm_mod_${opt.clientKey}`;
          if (existingMod?.id) {
            squareModifierIdByClientKey.set(opt.clientKey, existingMod.id);
          } else {
            modClientIdToGroupOrModKey.set(modId, {
              kind: "mod",
              key: opt.clientKey,
            });
          }

          const modObj: Record<string, unknown> = {
            type: "MODIFIER",
            id: modId,
            present_at_all_locations: true,
            modifier_data: {
              name: opt.name,
              price_money: {
                amount: opt.priceDeltaCents,
                currency: "USD",
              },
            },
          };
          if (existingMod?.version !== undefined) {
            modObj.version = existingMod.version;
          }
          return modObj;
        });

        const listObj: Record<string, unknown> = {
          type: "MODIFIER_LIST",
          id: listId,
          present_at_all_locations: true,
          modifier_list_data: {
            name: grp.name,
            selection_type: grp.maxSelections > 1 ? "MULTIPLE" : "SINGLE",
            modifiers: squareModifiers,
          },
        };
        if (existingList?.version !== undefined) {
          listObj.version = existingList.version;
        }
        squareBatchObjects.push(listObj);
      }

      // 9c. Items & Size Variations in Square
      for (const item of normalizedItems) {
        const existingItem = existingSquare.itemsByName.get(
          item.name.toLowerCase()
        );
        const itemId = existingItem?.id || `#bm_item_${item.clientKey}`;
        if (existingItem?.id) {
          squareItemIdByClientKey.set(item.clientKey, existingItem.id);
        } else {
          modClientIdToGroupOrModKey.set(itemId, {
            kind: "item",
            key: item.clientKey,
          });
        }

        // Expand single-variation drinks across enabled hot/cold cup sizes for full Square Register buttons
        let squareVarsSource = item.variations;
        if (item.isDrink && item.variations.length <= 1) {
          const targetSizes = item.isHotDrink ? finalHotSizes : finalColdSizes;
          const deltaMap = item.isHotDrink
            ? hotSizeDeltasByKey
            : coldSizeDeltasByKey;
          squareVarsSource = targetSizes.map((sz) => ({
            sizeKey: sz,
            displayLabel: formatSizeDisplayLabel(sz),
            priceCents: item.basePriceCents + (deltaMap.get(sz) ?? 0),
          }));
        }

        const preferredBaseSizeKey = item.isHotDrink ? "12oz" : "16oz";
        const primaryVarIdx = Math.max(
          0,
          squareVarsSource.findIndex(
            (v) =>
              v.sizeKey === "12oz" || v.sizeKey === preferredBaseSizeKey
          )
        );

        const squareVariations = squareVarsSource.map((v, vIdx) => {
          const existingVar =
            existingItem?.variationsByName.get(v.sizeKey) ||
            existingItem?.variationsByName.get(v.displayLabel.toLowerCase());
          const varId =
            existingVar?.id || `#bm_var_${item.clientKey}_${v.sizeKey}_${vIdx}`;

          if (vIdx === primaryVarIdx) {
            if (existingVar?.id) {
              squarePrimaryVarIdByClientKey.set(item.clientKey, existingVar.id);
            } else {
              modClientIdToGroupOrModKey.set(varId, {
                kind: "var",
                key: item.clientKey,
              });
            }
          }

          const varObj: Record<string, unknown> = {
            type: "ITEM_VARIATION",
            id: varId,
            present_at_all_locations: true,
            item_variation_data: {
              item_id: itemId,
              name: v.displayLabel,
              pricing_type: "FIXED_PRICING",
              price_money: {
                amount: v.priceCents,
                currency: "USD",
              },
            },
          };
          if (existingVar?.version !== undefined) {
            varObj.version = existingVar.version;
          }
          return varObj;
        });

        // Attach relevant Square modifier lists to drink items
        const attachedModListIds: Array<{
          modifier_list_id: string;
          enabled: boolean;
        }> = [];
        if (item.isDrink) {
          const candidateKeys = getAttachedGroupClientKeysForItem(
            item,
            modifierGroupsToSync
          );
          for (const gKey of candidateKeys) {
            const sqListRef = squareListRefByGroupKey.get(gKey);
            if (sqListRef) {
              attachedModListIds.push({
                modifier_list_id: sqListRef,
                enabled: true,
              });
            }
          }
        }

        const catRef = categoryRefBySipCashName.get(item.sipCashCategory);
        const itemData: Record<string, unknown> = {
          name: item.name,
          variations: squareVariations,
        };
        if (item.description) {
          itemData.description = item.description;
        }
        if (catRef) {
          itemData.category_id = catRef;
        }
        if (attachedModListIds.length > 0) {
          itemData.modifier_list_info = attachedModListIds;
        }

        const itemObj: Record<string, unknown> = {
          type: "ITEM",
          id: itemId,
          present_at_all_locations: true,
          item_data: itemData,
        };
        if (existingItem?.version !== undefined) {
          itemObj.version = existingItem.version;
        }
        squareBatchObjects.push(itemObj);
      }

      // 9d. Execute Square `/v2/catalog/batch-upsert`
      const baseUrl = getSquareBaseUrl();
      const squareRes = await fetch(`${baseUrl}/v2/catalog/batch-upsert`, {
        method: "POST",
        headers: {
          "Square-Version": SQUARE_API_VERSION,
          Authorization: `Bearer ${resolvedSquareToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          idempotency_key: `barmaid_sync_${merchantSlug}_${Date.now()}`,
          batches: [{ objects: squareBatchObjects }],
        }),
      });

      const squareData = (await squareRes.json().catch(() => ({}))) as {
        objects?: Array<{
          id: string;
          type: string;
          category_data?: { name?: string };
        }>;
        id_mappings?: Array<{
          client_object_id?: string;
          object_id?: string;
        }>;
        errors?: Array<{ code?: string; detail?: string; field?: string }>;
      };

      if (!squareRes.ok) {
        const errDetail =
          squareData.errors
            ?.map((e) => e.detail || e.code)
            .filter(Boolean)
            .join("; ") || `Square API returned HTTP ${squareRes.status}`;
        await recordCatalogSyncAuditLog({
          operatorIdentity: operator.operatorId,
          authMethod: operator.authMethod,
          merchantSlug,
          merchantId: null,
          mode,
          status: "error",
          reason: `Square batch-upsert HTTP ${squareRes.status}`,
          supabaseAdmin,
          counts: {
            inputStagedItems: inputStagedCount,
            inputRetailItems: inputRetailCount,
            inputModifiers: inputModCount,
            syncedItems: 0,
            syncedModifierGroups: 0,
            syncedModifiers: 0,
            syncedLinks: 0,
            squareObjectsUpserted: 0,
            warningsCount: warnings.length,
          },
        });
        return NextResponse.json(
          {
            success: false,
            error: `Square Catalog batch-upsert failed: ${errDetail}`,
          },
          { status: squareRes.status >= 400 ? squareRes.status : 502 }
        );
      }

      squareObjectsUpserted = squareBatchObjects.length;

      // Map newly generated Square object IDs back onto our items & modifiers
      for (const mapping of squareData.id_mappings || []) {
        const clientId = mapping.client_object_id;
        const realId = mapping.object_id;
        if (!clientId || !realId) continue;

        const tracked = modClientIdToGroupOrModKey.get(clientId);
        if (!tracked) continue;

        if (tracked.kind === "group") {
          squareGroupIdByClientKey.set(tracked.key, realId);
        } else if (tracked.kind === "mod") {
          squareModifierIdByClientKey.set(tracked.key, realId);
        } else if (tracked.kind === "item") {
          squareItemIdByClientKey.set(tracked.key, realId);
        } else if (tracked.kind === "var") {
          squarePrimaryVarIdByClientKey.set(tracked.key, realId);
        }
      }

      // Record Square category IDs in square_category_map
      for (const obj of squareData.objects || []) {
        if (obj.type === "CATEGORY" && obj.id && obj.category_data?.name) {
          const catName = obj.category_data.name.trim();
          if (SIPCASH_EXACT_CATEGORIES.has(catName)) {
            squareCategoryMapForMerchant[obj.id] = catName;
            squareCategoryMapForMerchant[`name:${catName.toLowerCase()}`] =
              catName;
          }
        }
      }
    }

    // Populate canonical category name mappings in square_category_map for both modes
    for (const catName of SIPCASH_EXACT_CATEGORIES) {
      squareCategoryMapForMerchant[`name:${catName.toLowerCase()}`] = catName;
    }

    // 10. Upsert Merchant Row in `public.merchants` (strictly scoped by `slug = merchantSlug`)
    const profile = body.storeProfile || {};
    const dbaName =
      (profile.dbaName || "").trim() ||
      (profile.legalName || "").trim() ||
      (typeof existingMerchantRecord?.name === "string"
        ? existingMerchantRecord.name.trim()
        : "") ||
      merchantSlug;
    const legalName =
      (profile.legalName || "").trim() ||
      (typeof existingMerchantRecord?.business_name === "string"
        ? existingMerchantRecord.business_name.trim()
        : "") ||
      dbaName;

    const locationParts = [
      (profile.streetAddress || profile.address || "").trim(),
      [
        (profile.city || "").trim(),
        (profile.state || "").trim(),
        (profile.zipCode || "").trim(),
      ]
        .filter(Boolean)
        .join(" "),
    ].filter(Boolean);

    const resolvedLocation =
      locationParts.join(", ") ||
      (typeof existingMerchantRecord?.location === "string"
        ? existingMerchantRecord.location
        : null);

    const resolvedPosProvider =
      ephemeralPos?.provider === "clover" || ephemeralPos?.provider === "square"
        ? ephemeralPos.provider
        : body.posAuth?.provider === "clover" || body.posAuth?.provider === "square"
        ? body.posAuth.provider
        : typeof existingMerchantRecord?.pos_provider === "string" &&
          (existingMerchantRecord.pos_provider === "square" ||
            existingMerchantRecord.pos_provider === "clover")
        ? existingMerchantRecord.pos_provider
        : body.rulesConfig?.preferredPosPreview === "clover"
        ? "clover"
        : "square";

    const resolvedSyrupMode =
      typeof existingMerchantRecord?.syrup_pricing_mode === "string" &&
      (existingMerchantRecord.syrup_pricing_mode === "per_syrup" ||
        existingMerchantRecord.syrup_pricing_mode === "first_n_free" ||
        existingMerchantRecord.syrup_pricing_mode === "all_free")
        ? existingMerchantRecord.syrup_pricing_mode
        : "first_n_free";

    const resolvedFreeSyrups =
      typeof existingMerchantRecord?.free_syrups_included === "number"
        ? existingMerchantRecord.free_syrups_included
        : 2;

    const effectivePlanTier: "standard" | "plus" =
      existingMerchantRecord?.plan_tier === "plus" ? "plus" : "standard";
    const isPlusTier = effectivePlanTier === "plus";

    // Satisfy `merchants_standard_tier_gating_check` on initial upsert:
    // Standard-tier merchants require `barmaid_register_ui_enabled = false` (staging via `barmaid_register_ui_staged = true`)
    // plus canonical SipCash Standard branding/SMS defaults on newly created rows.
    const standardTierNewRowDefaults: Partial<SipCashMerchantUpsert> =
      !existingMerchantRecord
        ? {
            logo_url: null,
            logo_dark_url: null,
            pwa_icon_url: null,
            background_color: null,
            brand_color_primary: "#111827",
            brand_color_accent: "#10b981",
            show_powered_by: true,
            theme_mode: "light",
            storefront_template: "light",
            winback_sms_enabled: false,
          }
        : {};

    const merchantPayload: SipCashMerchantUpsert = {
      slug: merchantSlug,
      name: dbaName,
      business_name: legalName,
      location: resolvedLocation,
      pos_provider: resolvedPosProvider,
      syrup_pricing_mode: resolvedSyrupMode,
      free_syrups_included: resolvedFreeSyrups,
      extra_syrup_price_cents: extraSyrupCents,
      plan_tier: effectivePlanTier,
      barmaid_register_ui_enabled: isPlusTier,
      barmaid_register_ui_staged: true,
      square_category_map: squareCategoryMapForMerchant,
      ...standardTierNewRowDefaults,
    };

    const serverBoundToken = (ephemeralPos?.accessToken || "").trim();
    if (
      serverBoundToken &&
      serverBoundToken !== "USE_SERVER_ENV" &&
      !serverBoundToken.startsWith("oauth_")
    ) {
      merchantPayload.pos_access_token = serverBoundToken;
    }

    let merchantId: string | null =
      typeof existingMerchantRecord?.id === "string"
        ? existingMerchantRecord.id
        : null;

    const upsertMerchantAttempt = async (
      payload: Record<string, unknown>
    ): Promise<{ id: string | null; errorMessage: string | null }> => {
      if (merchantId) {
        const { data, error } = await supabaseAdmin
          .from(SIPCASH_TABLES.merchants)
          .update(payload)
          .eq("slug", merchantSlug)
          .select("id")
          .maybeSingle();
        if (error) return { id: null, errorMessage: error.message };
        return { id: (data?.id as string | undefined) ?? merchantId, errorMessage: null };
      } else {
        const { data, error } = await supabaseAdmin
          .from(SIPCASH_TABLES.merchants)
          .upsert(payload, { onConflict: "slug" })
          .select("id")
          .single();
        if (error) return { id: null, errorMessage: error.message };
        return { id: (data?.id as string | undefined) ?? null, errorMessage: null };
      }
    };

    let merchantResult = await upsertMerchantAttempt({ ...merchantPayload });
    if (merchantResult.errorMessage) {
      // Fallback if standard-tier check constraint gates `barmaid_register_ui_enabled = true`
      warnings.push(
        `Primary merchant upsert adjusted for schema constraint (${merchantResult.errorMessage}).`
      );
      const fallbackPayload: Record<string, unknown> = {
        ...merchantPayload,
        barmaid_register_ui_enabled:
          existingMerchantRecord?.plan_tier === "plus",
        barmaid_register_ui_staged: true,
      };
      merchantResult = await upsertMerchantAttempt(fallbackPayload);
    }

    if (merchantResult.errorMessage || !merchantResult.id) {
      // Minimal schema fallback
      const minimalPayload: Record<string, unknown> = {
        slug: merchantSlug,
        name: dbaName,
        location: resolvedLocation,
        pos_provider: resolvedPosProvider,
        syrup_pricing_mode: resolvedSyrupMode,
        free_syrups_included: resolvedFreeSyrups,
        extra_syrup_price_cents: extraSyrupCents,
      };
      merchantResult = await upsertMerchantAttempt(minimalPayload);
    }

    if (merchantResult.errorMessage || !merchantResult.id) {
      return NextResponse.json(
        {
          success: false,
          error: `Failed to upsert merchant '${merchantSlug}' in Supabase: ${
            merchantResult.errorMessage || "No merchant ID returned"
          }`,
        },
        { status: 500 }
      );
    }

    merchantId = merchantResult.id;

    // 11. Pre-load existing tenant catalog rows from Supabase (to preserve UUIDs and Square IDs)
    const [existingGroupsRes, existingModifiersRes, existingItemsRes] =
      await Promise.all([
        supabaseAdmin
          .from(SIPCASH_TABLES.modifierGroups)
          .select("id, name, square_id")
          .eq("merchant_slug", merchantSlug),
        supabaseAdmin
          .from(SIPCASH_TABLES.modifiers)
          .select("id, modifier_group_id, name, square_id")
          .eq("merchant_slug", merchantSlug),
        supabaseAdmin
          .from(SIPCASH_TABLES.menuItems)
          .select("id, name, square_id, square_variation_id")
          .eq("merchant_slug", merchantSlug),
      ]);

    const existingGroupByName = new Map<
      string,
      { id: string; square_id: string | null }
    >();
    const existingGroupBySquareId = new Map<
      string,
      { id: string; square_id: string | null }
    >();
    for (const g of (existingGroupsRes.data || []) as Array<{
      id: string;
      name: string;
      square_id?: string | null;
    }>) {
      const rec = { id: g.id, square_id: g.square_id ?? null };
      existingGroupByName.set(g.name.trim().toLowerCase(), rec);
      if (g.square_id) {
        existingGroupBySquareId.set(g.square_id, rec);
      }
    }

    const existingModByGroupAndName = new Map<
      string,
      { id: string; square_id: string | null }
    >();
    const existingModBySquareId = new Map<
      string,
      { id: string; square_id: string | null }
    >();
    for (const m of (existingModifiersRes.data || []) as Array<{
      id: string;
      modifier_group_id: string;
      name: string;
      square_id?: string | null;
    }>) {
      const rec = { id: m.id, square_id: m.square_id ?? null };
      existingModByGroupAndName.set(
        `${m.modifier_group_id}::${m.name.trim().toLowerCase()}`,
        rec
      );
      if (m.square_id) {
        existingModBySquareId.set(m.square_id, rec);
      }
    }

    const existingItemByName = new Map<
      string,
      { id: string; square_id: string | null; square_variation_id: string | null }
    >();
    const existingItemBySquareId = new Map<
      string,
      { id: string; square_id: string | null; square_variation_id: string | null }
    >();
    for (const item of (existingItemsRes.data || []) as Array<{
      id: string;
      name: string;
      square_id?: string | null;
      square_variation_id?: string | null;
    }>) {
      const rec = {
        id: item.id,
        square_id: item.square_id ?? null,
        square_variation_id: item.square_variation_id ?? null,
      };
      existingItemByName.set(
        stripSizePrefix(item.name).trim().toLowerCase(),
        rec
      );
      if (item.square_id) {
        existingItemBySquareId.set(item.square_id, rec);
      }
    }

    // 12. Upsert `modifier_groups` and `modifiers` strictly scoped by `merchant_slug`
    const dbGroupIdByClientKey = new Map<string, string>();
    let syncedModifierGroupsCount = 0;
    let syncedModifiersCount = 0;

    for (const grp of modifierGroupsToSync) {
      if (grp.options.length === 0) continue;

      const mappedSquareGroupId =
        squareGroupIdByClientKey.get(grp.clientKey) ?? null;
      const matchedExistingGroup =
        (mappedSquareGroupId
          ? existingGroupBySquareId.get(mappedSquareGroupId)
          : undefined) || existingGroupByName.get(grp.name.trim().toLowerCase());

      const preservedSquareGroupId =
        mappedSquareGroupId ?? matchedExistingGroup?.square_id ?? null;

      let dbGroupId: string | null = matchedExistingGroup?.id ?? null;

      if (dbGroupId) {
        const { error: grpUpdErr } = await supabaseAdmin
          .from(SIPCASH_TABLES.modifierGroups)
          .update({
            name: grp.name,
            is_required: grp.isRequired,
            min_selections: grp.minSelections,
            max_selections: grp.maxSelections,
            square_id: preservedSquareGroupId,
          })
          .eq("id", dbGroupId)
          .eq("merchant_slug", merchantSlug);

        if (grpUpdErr) {
          warnings.push(
            `Modifier group update warning (${grp.name}): ${grpUpdErr.message}`
          );
          continue;
        }
      } else {
        const groupInsert: SipCashModifierGroupInsert = {
          merchant_id: merchantId,
          merchant_slug: merchantSlug,
          name: grp.name,
          is_required: grp.isRequired,
          min_selections: grp.minSelections,
          max_selections: grp.maxSelections,
          square_id: preservedSquareGroupId,
        };

        let { data: insertedGrp, error: grpInsErr } = await supabaseAdmin
          .from(SIPCASH_TABLES.modifierGroups)
          .insert(groupInsert)
          .select("id")
          .single();

        if (grpInsErr) {
          // Retry without optional merchant_id if column is absent
          const fallbackInsert = {
            merchant_slug: merchantSlug,
            name: grp.name,
            is_required: grp.isRequired,
            min_selections: grp.minSelections,
            max_selections: grp.maxSelections,
            square_id: preservedSquareGroupId,
          };
          const retryRes = await supabaseAdmin
            .from(SIPCASH_TABLES.modifierGroups)
            .insert(fallbackInsert)
            .select("id")
            .single();
          insertedGrp = retryRes.data;
          grpInsErr = retryRes.error;
        }

        if (grpInsErr || !insertedGrp?.id) {
          warnings.push(
            `Modifier group insert warning (${grp.name}): ${
              grpInsErr?.message || "missing id"
            }`
          );
          continue;
        }
        dbGroupId = insertedGrp.id as string;
      }

      dbGroupIdByClientKey.set(grp.clientKey, dbGroupId);
      syncedModifierGroupsCount += 1;

      for (const opt of grp.options) {
        const mappedSquareModId =
          squareModifierIdByClientKey.get(opt.clientKey) ?? null;
        const matchedExistingMod =
          (mappedSquareModId
            ? existingModBySquareId.get(mappedSquareModId)
            : undefined) ||
          existingModByGroupAndName.get(
            `${dbGroupId}::${opt.name.trim().toLowerCase()}`
          );

        const preservedSquareModId =
          mappedSquareModId ?? matchedExistingMod?.square_id ?? null;

        if (matchedExistingMod?.id) {
          const { error: modUpdErr } = await supabaseAdmin
            .from(SIPCASH_TABLES.modifiers)
            .update({
              modifier_group_id: dbGroupId,
              name: opt.name,
              price_delta_cents: opt.priceDeltaCents,
              is_available: true,
              square_id: preservedSquareModId,
            })
            .eq("id", matchedExistingMod.id)
            .eq("merchant_slug", merchantSlug);

          if (modUpdErr) {
            warnings.push(
              `Modifier update warning (${opt.name}): ${modUpdErr.message}`
            );
            continue;
          }
          syncedModifiersCount += 1;
        } else {
          const modInsert: SipCashModifierInsert = {
            merchant_id: merchantId,
            merchant_slug: merchantSlug,
            modifier_group_id: dbGroupId,
            name: opt.name,
            price_delta_cents: opt.priceDeltaCents,
            is_available: true,
            square_id: preservedSquareModId,
          };

          let { error: modInsErr } = await supabaseAdmin
            .from(SIPCASH_TABLES.modifiers)
            .insert(modInsert);

          if (modInsErr) {
            const fallbackMod = {
              merchant_slug: merchantSlug,
              modifier_group_id: dbGroupId,
              name: opt.name,
              price_delta_cents: opt.priceDeltaCents,
              is_available: true,
              square_id: preservedSquareModId,
            };
            const retryMod = await supabaseAdmin
              .from(SIPCASH_TABLES.modifiers)
              .insert(fallbackMod);
            modInsErr = retryMod.error;
          }

          if (modInsErr) {
            warnings.push(
              `Modifier insert warning (${opt.name}): ${modInsErr.message}`
            );
            continue;
          }
          syncedModifiersCount += 1;
        }
      }
    }

    // 13. Upsert `menu_items` (integer `price_cents`, preserving `square_id` & `square_variation_id`)
    const syncedItemIds: string[] = [];
    const pendingLinks: SipCashMenuItemModifierGroupInsert[] = [];
    let syncedItemsCount = 0;

    for (const item of normalizedItems) {
      const mappedSquareItemId =
        squareItemIdByClientKey.get(item.clientKey) ?? null;
      const mappedSquareVarId =
        squarePrimaryVarIdByClientKey.get(item.clientKey) ?? null;

      const matchedExistingItem =
        (mappedSquareItemId
          ? existingItemBySquareId.get(mappedSquareItemId)
          : undefined) || existingItemByName.get(item.name.trim().toLowerCase());

      const preservedSquareItemId =
        mappedSquareItemId ?? matchedExistingItem?.square_id ?? null;
      const preservedSquareVarId =
        mappedSquareVarId ?? matchedExistingItem?.square_variation_id ?? null;

      let dbItemId: string | null = matchedExistingItem?.id ?? null;

      if (dbItemId) {
        const { error: itemUpdErr } = await supabaseAdmin
          .from(SIPCASH_TABLES.menuItems)
          .update({
            merchant_id: merchantId,
            name: item.name,
            description: item.description,
            category: item.sipCashCategory,
            price_cents: item.basePriceCents,
            is_available: true,
            square_id: preservedSquareItemId,
            square_variation_id: preservedSquareVarId,
          })
          .eq("id", dbItemId)
          .eq("merchant_slug", merchantSlug);

        if (itemUpdErr) {
          warnings.push(
            `Menu item update warning (${item.name}): ${itemUpdErr.message}`
          );
          continue;
        }
      } else {
        const itemInsert: SipCashMenuItemInsert = {
          merchant_id: merchantId,
          merchant_slug: merchantSlug,
          name: item.name,
          description: item.description,
          category: item.sipCashCategory,
          price_cents: item.basePriceCents,
          is_available: true,
          square_id: preservedSquareItemId,
          square_variation_id: preservedSquareVarId,
        };

        const { data: insertedItem, error: itemInsErr } = await supabaseAdmin
          .from(SIPCASH_TABLES.menuItems)
          .insert(itemInsert)
          .select("id")
          .single();

        if (itemInsErr || !insertedItem?.id) {
          warnings.push(
            `Menu item insert warning (${item.name}): ${
              itemInsErr?.message || "missing id"
            }`
          );
          continue;
        }
        dbItemId = insertedItem.id as string;
      }

      syncedItemIds.push(dbItemId);
      syncedItemsCount += 1;

      if (item.isDrink) {
        const attachedKeys = getAttachedGroupClientKeysForItem(
          item,
          modifierGroupsToSync
        );
        attachedKeys.forEach((gKey, orderIdx) => {
          const dbGroupId = dbGroupIdByClientKey.get(gKey);
          if (dbGroupId) {
            pendingLinks.push({
              merchant_slug: merchantSlug,
              menu_item_id: dbItemId,
              modifier_group_id: dbGroupId,
              display_order: orderIdx,
            });
          }
        });
      }
    }

    // 14. Refresh `menu_item_modifier_groups` links strictly scoped to `merchant_slug` & synced items
    let syncedLinksCount = 0;
    if (syncedItemIds.length > 0) {
      await supabaseAdmin
        .from(SIPCASH_TABLES.menuItemModifierGroups)
        .delete()
        .eq("merchant_slug", merchantSlug)
        .in("menu_item_id", syncedItemIds);

      if (pendingLinks.length > 0) {
        let { error: linksErr } = await supabaseAdmin
          .from(SIPCASH_TABLES.menuItemModifierGroups)
          .insert(pendingLinks);

        if (linksErr) {
          const fallbackLinks = pendingLinks.map((l) => ({
            merchant_slug: l.merchant_slug,
            menu_item_id: l.menu_item_id,
            modifier_group_id: l.modifier_group_id,
          }));
          const retryLinks = await supabaseAdmin
            .from(SIPCASH_TABLES.menuItemModifierGroups)
            .insert(fallbackLinks);
          linksErr = retryLinks.error;
        }

        if (linksErr) {
          warnings.push(
            `Menu item modifier link warning: ${linksErr.message}`
          );
        } else {
          syncedLinksCount = pendingLinks.length;
        }
      }
    }

    // 15. Record strictly non-secret audit log entry (operator identity, merchant_slug, timestamp, counts)
    const auditEntry = await recordCatalogSyncAuditLog({
      operatorIdentity: operator.operatorId,
      authMethod: operator.authMethod,
      merchantSlug,
      merchantId,
      mode,
      status: "success",
      supabaseAdmin,
      counts: {
        inputStagedItems: inputStagedCount,
        inputRetailItems: inputRetailCount,
        inputModifiers: inputModCount,
        syncedItems: syncedItemsCount,
        syncedModifierGroups: syncedModifierGroupsCount,
        syncedModifiers: syncedModifiersCount,
        syncedLinks: syncedLinksCount,
        squareObjectsUpserted,
        warningsCount: warnings.length,
      },
    });

    return NextResponse.json({
      success: true,
      mode,
      merchantSlug,
      merchantId,
      syncedItems: syncedItemsCount,
      syncedModifierGroups: syncedModifierGroupsCount,
      syncedModifiers: syncedModifiersCount,
      syncedLinks: syncedLinksCount,
      squareObjectsUpserted,
      warnings,
      audit: {
        auditId: auditEntry.auditId,
        timestamp: auditEntry.timestamp,
        operatorIdentity: auditEntry.operatorIdentity,
        authMethod: auditEntry.authMethod,
      },
    });
  } catch (err: unknown) {
    await recordCatalogSyncAuditLog({
      operatorIdentity: operator.operatorId,
      authMethod: operator.authMethod,
      merchantSlug: auditMerchantSlug,
      merchantId: null,
      mode: auditMode,
      status: "error",
      reason: "Unhandled sync error",
      counts: {
        inputStagedItems: inputStagedCount,
        inputRetailItems: inputRetailCount,
        inputModifiers: inputModCount,
        syncedItems: 0,
        syncedModifierGroups: 0,
        syncedModifiers: 0,
        syncedLinks: 0,
        squareObjectsUpserted: 0,
        warningsCount: 0,
      },
    });
    const message =
      err instanceof Error ? err.message : "Unexpected server error during sync.";
    return NextResponse.json(
      {
        success: false,
        error: message,
      },
      { status: 500 }
    );
  }
}

/**
 * Determines which normalized modifier groups attach to a drink item and in what `display_order`.
 */
function getAttachedGroupClientKeysForItem(
  item: NormalizedSyncItem,
  allGroups: NormalizedModifierGroup[]
): string[] {
  if (!item.isDrink) return [];

  const availableKeys = new Set(allGroups.map((g) => g.clientKey));
  const ordered: string[] = [];

  const pushIfPresent = (key: string) => {
    if (availableKeys.has(key) && !ordered.includes(key)) {
      ordered.push(key);
    }
  };

  // 0. Cup size group first
  pushIfPresent(item.isHotDrink ? "hot_cup_sizes" : "cold_cup_sizes");

  // 1. Category-specific primary customization groups
  switch (item.sipCashCategory) {
    case "Energy Drinks":
      pushIfPresent("energy_drink_bases");
      pushIfPresent("flavor_syrups");
      pushIfPresent("milk_dairy_choices");
      break;
    case "Blended":
      pushIfPresent("milk_dairy_choices");
      pushIfPresent("flavor_syrups");
      pushIfPresent("sauces");
      break;
    case "Teas":
      pushIfPresent("milk_dairy_choices");
      if (/\b(chai|dirty|latte|fog)\b/i.test(item.name)) {
        pushIfPresent("espresso_prep_shots");
      }
      pushIfPresent("flavor_syrups");
      break;
    case "Hot Espresso":
    case "Iced Coffee":
    default:
      pushIfPresent("milk_dairy_choices");
      pushIfPresent("espresso_prep_shots");
      pushIfPresent("flavor_syrups");
      pushIfPresent("sauces");
      break;
  }

  // Append any custom invoice/board modifier groups (e.g., Toppings / Boba)
  for (const grp of allGroups) {
    if (grp.clientKey.startsWith("custom_grp_")) {
      pushIfPresent(grp.clientKey);
    }
  }

  return ordered;
}
