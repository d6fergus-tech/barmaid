import type {
  InvoiceRetailItem,
  InvoiceModifierOption,
  InvoiceOperationalSupply,
} from "@/app/api/ocr/invoice/route";

// ============================================================================
// 1. Storage Keys & Intake Stage Types / Session Archive Helpers
// ============================================================================

export const INTAKE_STAGE_STORAGE_KEY = "barmaid_intake_stage";
export const SAVED_SESSIONS_STORAGE_KEY = "barmaid_saved_sessions";
export const RULES_CONFIG_STORAGE_KEY = "barmaid_rules_config";
export const RULES_CONFIG_STORAGE_KEY_REF = "barmaid_rules_config";

export type ItemClassification =
  | "food"
  | "drink"
  | "modifier_option"
  | "retail_item"
  | "operational_supply";

export const CLASSIFICATION_OPTIONS: ReadonlyArray<{
  value: ItemClassification;
  label: string;
}> = [
  { value: "food", label: "Food & Pastries" },
  { value: "drink", label: "Drinks & Beverages" },
  { value: "modifier_option", label: "Modifier Option" },
  { value: "retail_item", label: "Retail Packaged" },
  { value: "operational_supply", label: "Operational Supply" },
];

export type AddressSelectionMode = "physical" | "mailing";

export interface StoreProfileData {
  legalName: string;
  dbaName: string;
  merchantSlug: string;
  physicalAddress?: string;
  mailingAddress?: string;
  address?: string;
  selectedAddressType?: AddressSelectionMode;
  streetAddress: string;
  city: string;
  state: string;
  zipCode: string;
}

export interface StagedCountsData {
  drinksCount: number;
  modifiersCount: number;
  retailCount: number;
  suppliesCount: number;
}

export interface UploadedFileNamesData {
  license: string[];
  menus: string[];
  invoices: string[];
}

export interface MenuVariation {
  size: string;
  price: number;
}

export interface StagedMenuItem {
  id: string;
  name: string;
  categoryName: string;
  variations: MenuVariation[];
  included: boolean;
  classification: "drink" | "food";
  sourceFileName: string;
}

export interface StagedRetailItem
  extends Omit<InvoiceRetailItem, "classification"> {
  id: string;
  vendorName: string;
  included: boolean;
  classification: "retail_item";
  sourceFileName: string;
}

export interface StagedModifierOption
  extends Omit<InvoiceModifierOption, "classification"> {
  id: string;
  vendorName: string;
  included: boolean;
  classification: "modifier_option";
  sourceFileName: string;
}

export interface StagedSupplyItem
  extends Omit<InvoiceOperationalSupply, "classification"> {
  id: string;
  vendorName: string;
  included: boolean;
  classification: "operational_supply";
  sourceFileName: string;
}

export interface IntakeStageData {
  storeProfile: StoreProfileData;
  stagedCounts: StagedCountsData;
  stagedItems: StagedMenuItem[];
  modifiers?: StagedModifierOption[];
  retailItems?: StagedRetailItem[];
  supplies?: StagedSupplyItem[];
  uploadedFileNames: UploadedFileNamesData;
  licenseDetected?: boolean;
  stagedAt?: string;
}

export interface OnboardingSessionCatalogEntry {
  id: string;
  name: string;
  classification: ItemClassification;
  categoryName?: string;
  variations?: MenuVariation[];
  targetGroup?: string;
  unitCostCents?: number;
  suggestedPriceCents?: number;
  sku?: string;
  packSize?: string;
  vendorName?: string;
  included: boolean;
  sourceFileName: string;
}

export interface OnboardingSessionRulesSnapshot {
  merchant_slug: string;
  sizeMatrix: Array<{
    size: "8oz" | "12oz" | "16oz" | "20oz" | "24oz" | "32oz";
    enabled: boolean;
    defaultShots: number;
    defaultSyrupPumps: number;
  }>;
  modifierPricing: {
    altMilkUpchargeDollars: number;
    extraShotDollars: number;
    syrupSauceAddOnDollars: number;
  };
  preferredPosPreview: "square" | "clover";
  savedAt: string;
}

export interface OnboardingSession {
  id: string;
  createdAt: string;
  storeProfile: StoreProfileData;
  counts: {
    drinks: number;
    modifiers: number;
    retail: number;
    supplies: number;
  };
  catalog: OnboardingSessionCatalogEntry[];
  stageData?: IntakeStageData;
  rulesConfig?: OnboardingSessionRulesSnapshot;
}

export function toSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function buildCatalogFromStage(
  stage: IntakeStageData
): OnboardingSessionCatalogEntry[] {
  const entries: OnboardingSessionCatalogEntry[] = [];

  (stage.stagedItems || []).forEach((item) => {
    entries.push({
      id: item.id,
      name: item.name,
      classification: item.classification || "drink",
      categoryName: item.categoryName,
      variations: item.variations,
      included: item.included,
      sourceFileName: item.sourceFileName,
    });
  });

  (stage.modifiers || []).forEach((mod) => {
    entries.push({
      id: mod.id,
      name: mod.name,
      classification: "modifier_option",
      targetGroup: mod.targetGroup,
      unitCostCents: mod.unitCostCents,
      vendorName: mod.vendorName,
      included: mod.included,
      sourceFileName: mod.sourceFileName,
    });
  });

  (stage.retailItems || []).forEach((ret) => {
    entries.push({
      id: ret.id,
      name: ret.name,
      classification: "retail_item",
      unitCostCents: ret.unitCostCents,
      suggestedPriceCents: ret.suggestedPriceCents,
      sku: ret.sku,
      vendorName: ret.vendorName,
      included: ret.included,
      sourceFileName: ret.sourceFileName,
    });
  });

  (stage.supplies || []).forEach((sup) => {
    entries.push({
      id: sup.id,
      name: sup.name,
      classification: "operational_supply",
      packSize: sup.packSize,
      vendorName: sup.vendorName,
      included: sup.included,
      sourceFileName: sup.sourceFileName,
    });
  });

  return entries;
}

export function readSavedSessionsFromStorage(): OnboardingSession[] {
  if (typeof window === "undefined") return [];
  try {
    const raw =
      localStorage.getItem(SAVED_SESSIONS_STORAGE_KEY) ||
      sessionStorage.getItem(SAVED_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OnboardingSession[]) : [];
  } catch {
    return [];
  }
}

export function writeSavedSessionsToStorage(
  sessions: OnboardingSession[]
): void {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(sessions);
    localStorage.setItem(SAVED_SESSIONS_STORAGE_KEY, serialized);
    sessionStorage.setItem(SAVED_SESSIONS_STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertSessionInArchive(
  stage: IntakeStageData,
  rulesOverride?: OnboardingSessionRulesSnapshot
): OnboardingSession[] {
  if (typeof window === "undefined") return [];

  const resolvedSlug =
    stage.storeProfile.merchantSlug ||
    toSlug(stage.storeProfile.dbaName || stage.storeProfile.legalName);

  const hasAnyItems =
    (stage.stagedItems?.length || 0) +
      (stage.modifiers?.length || 0) +
      (stage.retailItems?.length || 0) +
      (stage.supplies?.length || 0) >
    0;

  // Do not archive blank/unassigned sessions with no merchant identity and no items
  if (
    (!resolvedSlug || resolvedSlug === "unassigned") &&
    !stage.storeProfile.dbaName &&
    !stage.storeProfile.legalName &&
    !hasAnyItems
  ) {
    return readSavedSessionsFromStorage();
  }

  const uniqueSlug =
    resolvedSlug && resolvedSlug !== "unassigned"
      ? resolvedSlug
      : `draft-${Date.now()}`;

  const existingSessions = readSavedSessionsFromStorage();
  const existingMatch = existingSessions.find(
    (s) =>
      s.storeProfile.merchantSlug === uniqueSlug || s.id === uniqueSlug
  );

  let resolvedRules = rulesOverride ?? existingMatch?.rulesConfig;
  if (!resolvedRules) {
    try {
      const rawRules =
        localStorage.getItem(RULES_CONFIG_STORAGE_KEY_REF) ||
        sessionStorage.getItem(RULES_CONFIG_STORAGE_KEY_REF);
      if (rawRules) {
        const parsedRules = JSON.parse(
          rawRules
        ) as OnboardingSessionRulesSnapshot;
        if (
          !parsedRules.merchant_slug ||
          parsedRules.merchant_slug === uniqueSlug
        ) {
          resolvedRules = parsedRules;
        }
      }
    } catch {
      // Ignore parse errors
    }
  }

  const resolvedPrimaryAddress =
    stage.storeProfile.address ||
    stage.storeProfile.streetAddress ||
    stage.storeProfile.physicalAddress ||
    stage.storeProfile.mailingAddress ||
    "";

  const normalizedProfile: StoreProfileData = {
    legalName: stage.storeProfile.legalName || "",
    dbaName: stage.storeProfile.dbaName || "",
    merchantSlug: uniqueSlug,
    physicalAddress: stage.storeProfile.physicalAddress || "",
    mailingAddress: stage.storeProfile.mailingAddress || "",
    address: resolvedPrimaryAddress,
    selectedAddressType: stage.storeProfile.selectedAddressType || "physical",
    streetAddress: resolvedPrimaryAddress,
    city: stage.storeProfile.city || "",
    state: stage.storeProfile.state || "",
    zipCode: stage.storeProfile.zipCode || "",
  };

  const normalizedStage: IntakeStageData = {
    ...stage,
    storeProfile: normalizedProfile,
  };

  const sessionRecord: OnboardingSession = {
    id: uniqueSlug,
    createdAt: new Date().toISOString(),
    storeProfile: normalizedProfile,
    counts: {
      drinks: stage.stagedCounts.drinksCount,
      modifiers: stage.stagedCounts.modifiersCount,
      retail: stage.stagedCounts.retailCount,
      supplies: stage.stagedCounts.suppliesCount,
    },
    catalog: buildCatalogFromStage(normalizedStage),
    stageData: normalizedStage,
    rulesConfig: resolvedRules,
  };

  const filtered = existingSessions.filter(
    (s) =>
      s.storeProfile.merchantSlug !== uniqueSlug && s.id !== uniqueSlug
  );
  const nextSessions = [sessionRecord, ...filtered];
  writeSavedSessionsToStorage(nextSessions);
  return nextSessions;
}

export function deleteSessionFromArchive(
  slugOrId: string
): OnboardingSession[] {
  const existing = readSavedSessionsFromStorage();
  const next = existing.filter(
    (s) => s.id !== slugOrId && s.storeProfile.merchantSlug !== slugOrId
  );
  writeSavedSessionsToStorage(next);
  return next;
}

export function purgeAllSessionsFromArchive(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(SAVED_SESSIONS_STORAGE_KEY);
    sessionStorage.removeItem(SAVED_SESSIONS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function clearActiveStageAndRulesFromStorage(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(INTAKE_STAGE_STORAGE_KEY);
    sessionStorage.removeItem(INTAKE_STAGE_STORAGE_KEY);
    localStorage.removeItem(RULES_CONFIG_STORAGE_KEY_REF);
    sessionStorage.removeItem(RULES_CONFIG_STORAGE_KEY_REF);

    const localKeysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        k !== SAVED_SESSIONS_STORAGE_KEY &&
        (k.startsWith("barmaid_pos_auth_") ||
          k.startsWith("barmaid_studio_") ||
          k === INTAKE_STAGE_STORAGE_KEY ||
          k === RULES_CONFIG_STORAGE_KEY_REF)
      ) {
        localKeysToRemove.push(k);
      }
    }
    localKeysToRemove.forEach((k) => localStorage.removeItem(k));

    const sessionKeysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (
        k &&
        k !== SAVED_SESSIONS_STORAGE_KEY &&
        (k.startsWith("barmaid_pos_auth_") ||
          k.startsWith("barmaid_studio_") ||
          k === INTAKE_STAGE_STORAGE_KEY ||
          k === RULES_CONFIG_STORAGE_KEY_REF)
      ) {
        sessionKeysToRemove.push(k);
      }
    }
    sessionKeysToRemove.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // Ignore storage errors
  }
}

export function restoreSessionToActiveStage(
  session: OnboardingSession
): IntakeStageData {
  let stageToRestore: IntakeStageData;

  if (session.stageData) {
    stageToRestore = {
      ...session.stageData,
      storeProfile: { ...session.storeProfile },
    };
  } else {
    const drinks: StagedMenuItem[] = [];
    const modifiers: StagedModifierOption[] = [];
    const retail: StagedRetailItem[] = [];
    const supplies: StagedSupplyItem[] = [];

    (session.catalog || []).forEach((entry) => {
      if (entry.classification === "drink" || entry.classification === "food") {
        drinks.push({
          id: entry.id,
          name: entry.name,
          categoryName:
            entry.categoryName ||
            (entry.classification === "food"
              ? "Food & Pastries"
              : "Drinks & Beverages"),
          variations:
            entry.variations && entry.variations.length > 0
              ? entry.variations
              : [{ size: "16oz", price: 4.75 }],
          included: entry.included,
          classification: entry.classification,
          sourceFileName: entry.sourceFileName || "session-archive",
        });
      } else if (entry.classification === "modifier_option") {
        modifiers.push({
          id: entry.id,
          name: entry.name,
          targetGroup: entry.targetGroup || "Flavor Syrups",
          unitCostCents: entry.unitCostCents,
          vendorName: entry.vendorName || "Archived Vendor",
          included: entry.included,
          classification: "modifier_option",
          sourceFileName: entry.sourceFileName || "session-archive",
        });
      } else if (entry.classification === "retail_item") {
        retail.push({
          id: entry.id,
          name: entry.name,
          unitCostCents: entry.unitCostCents,
          suggestedPriceCents: entry.suggestedPriceCents,
          sku: entry.sku,
          vendorName: entry.vendorName || "Archived Vendor",
          included: entry.included,
          classification: "retail_item",
          sourceFileName: entry.sourceFileName || "session-archive",
        });
      } else if (entry.classification === "operational_supply") {
        supplies.push({
          id: entry.id,
          name: entry.name,
          packSize: entry.packSize,
          vendorName: entry.vendorName || "Archived Vendor",
          included: entry.included,
          classification: "operational_supply",
          sourceFileName: entry.sourceFileName || "session-archive",
        });
      }
    });

    stageToRestore = {
      storeProfile: { ...session.storeProfile },
      stagedCounts: {
        drinksCount: session.counts.drinks,
        modifiersCount: session.counts.modifiers,
        retailCount: session.counts.retail,
        suppliesCount: session.counts.supplies,
      },
      stagedItems: drinks,
      modifiers,
      retailItems: retail,
      supplies,
      uploadedFileNames: {
        license: [],
        menus: [],
        invoices: [],
      },
      licenseDetected: Boolean(
        session.storeProfile.legalName || session.storeProfile.dbaName
      ),
      stagedAt: session.createdAt,
    };
  }

  try {
    const serializedStage = JSON.stringify(stageToRestore);
    localStorage.setItem(INTAKE_STAGE_STORAGE_KEY, serializedStage);
    sessionStorage.setItem(INTAKE_STAGE_STORAGE_KEY, serializedStage);

    if (session.rulesConfig) {
      const serializedRules = JSON.stringify(session.rulesConfig);
      localStorage.setItem(RULES_CONFIG_STORAGE_KEY_REF, serializedRules);
      sessionStorage.setItem(RULES_CONFIG_STORAGE_KEY_REF, serializedRules);
    } else {
      localStorage.removeItem(RULES_CONFIG_STORAGE_KEY_REF);
      sessionStorage.removeItem(RULES_CONFIG_STORAGE_KEY_REF);
    }
  } catch {
    // Ignore storage quota errors
  }

  return stageToRestore;
}

export function exportAllSessionsJson(sessions: OnboardingSession[]): void {
  if (typeof window === "undefined") return;
  const payload = JSON.stringify(sessions, null, 2);
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "barmaid_sessions_backup.json";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportSingleSessionJson(session: OnboardingSession): void {
  if (typeof window === "undefined") return;
  const slug = session.storeProfile.merchantSlug || session.id || "client";
  const payload = JSON.stringify(session, null, 2);
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `barmaid_${slug}_folder.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// 2. Business Rules, Variation Sizing & Modifier Pricing Helpers
// ============================================================================

export type CupSizeLabel = "8oz" | "12oz" | "16oz" | "20oz" | "24oz" | "32oz";

export type ModalAssignableCategory =
  | "Beverages"
  | "Food"
  | "Retail"
  | "Supplies";

export function normalizeRegisterCategory(
  rawCategory?: string,
  classification?: "drink" | "food" | "retail_item" | "operational_supply"
): string {
  const trimmed = (rawCategory || "").trim();

  if (
    classification === "retail_item" ||
    /^retail(\s*(&|and)\s*bulk|\s+packaged|\s+items?|\s+skus?)?$/i.test(
      trimmed
    ) ||
    /^bulk(\s+retail)?$/i.test(trimmed)
  ) {
    return "Retail";
  }

  if (
    /^supplies|operational\s+suppl(y|ies)$/i.test(trimmed) ||
    classification === "operational_supply"
  ) {
    return "Supplies";
  }

  if (
    classification === "food" ||
    /^(food(\s*(&|and)\s*(pastries|bakery|snacks?))?|pastries|pastry|bakery|snacks?|breakfast|sandwiches)$/i.test(
      trimmed
    )
  ) {
    return "Food";
  }

  if (
    !trimmed ||
    /^(beverages?|drinks?(\s*(&|and)\s*beverages?)?|espresso(\s*(&|and)\s*classics?)?|hot\s+espresso|iced\s+espresso|coffee|cold\s+brew|energy(\s+drinks?)?|lotus(\s+energy)?|tea(\s*(&|and)\s*boba)?|boba|smoothies?|frappes?|blended|classics?|kiddie(\s+corner)?|kids(\s+drinks?)?|big\s+train|specialty(\s+drinks?)?|hot\s+drinks?|cold\s+drinks?)$/i.test(
      trimmed
    )
  ) {
    return "Beverages";
  }

  return trimmed;
}

export interface CupSizeRule {
  size: CupSizeLabel;
  enabled: boolean;
  defaultShots: number;
  defaultSyrupPumps: number;
}

export interface ModifierPricingRules {
  altMilkUpchargeDollars: number;
  extraShotDollars: number;
  syrupSauceAddOnDollars: number;
}

export type PersistedTileColor =
  | "amber"
  | "cyan"
  | "emerald"
  | "slate"
  | "blank";

export type TileColor = PersistedTileColor;

export interface PersistedGridTile {
  id: number;
  label: string;
  price: string;
  color: PersistedTileColor;
  categoryName?: string;
}

export type GridTile = PersistedGridTile;

export interface PersistedAuditMetrics {
  healthScore: number;
  frictionLabel: string;
  averageBaristaTaps: number;
  targetMet: boolean;
}

export type PersistedLayoutTemplateCode =
  | "FAST-CASH"
  | "SPECIALTY"
  | "COLOR-ZONED";

export type StudioNavigationMode = "flat-speed" | "category-folders";
export type StudioHardwareFormFactor = "ipad-landscape" | "terminal-portrait";

export interface PersistedPreOptimizeSnapshot {
  pages: PersistedGridTile[][];
  metrics: PersistedAuditMetrics;
  activeLayoutTemplate?: PersistedLayoutTemplateCode;
  capturedAt: string;
}

export interface BusinessRulesConfig {
  merchant_slug: string;
  sizeMatrix: CupSizeRule[];
  modifierPricing: ModifierPricingRules;
  preferredPosPreview: "square" | "clover";
  savedAt: string;
  activeLayoutTemplate?: PersistedLayoutTemplateCode;
  navigationMode?: StudioNavigationMode;
  hardwareFormFactor?: StudioHardwareFormFactor;
  isOptimized?: boolean;
  optimizedGridPages?: PersistedGridTile[][];
  preOptimizeSnapshot?: PersistedPreOptimizeSnapshot | null;
}

export interface PreviewCatalogItem {
  id: string;
  name: string;
  category: string;
  basePrice: number;
  variations: Array<{ size: string; price: number }>;
  isRetail?: boolean;
}

export const DEFAULT_SIZE_MATRIX: CupSizeRule[] = [
  { size: "8oz", enabled: true, defaultShots: 1, defaultSyrupPumps: 2 },
  { size: "12oz", enabled: true, defaultShots: 2, defaultSyrupPumps: 3 },
  { size: "16oz", enabled: true, defaultShots: 2, defaultSyrupPumps: 4 },
  { size: "20oz", enabled: true, defaultShots: 4, defaultSyrupPumps: 5 },
  { size: "24oz", enabled: true, defaultShots: 4, defaultSyrupPumps: 6 },
  { size: "32oz", enabled: true, defaultShots: 6, defaultSyrupPumps: 7 },
];

export const DEFAULT_MODIFIER_PRICING: ModifierPricingRules = {
  altMilkUpchargeDollars: 0.75,
  extraShotDollars: 0.75,
  syrupSauceAddOnDollars: 0.5,
};

export function normalizeCupSizeKey(rawSize: string): string {
  const trimmed = (rawSize || "").trim();
  const ozMatch = trimmed.match(/(\d+)\s*(?:fl\.?\s*)?oz/i);
  if (ozMatch) {
    return `${ozMatch[1]}oz`.toLowerCase();
  }
  const numOnly = trimmed.match(/^(\d+)$/);
  if (numOnly) {
    return `${numOnly[1]}oz`.toLowerCase();
  }
  if (/^(xs|short|kids?)$/i.test(trimmed)) return "8oz";
  if (/^(s|sm|small|tall)$/i.test(trimmed)) return "12oz";
  if (/^(m|med|medium|grande)$/i.test(trimmed)) return "16oz";
  if (/^(l|lg|large|venti)$/i.test(trimmed)) return "24oz";
  if (/^(xl|extra\s*large|trenta)$/i.test(trimmed)) return "32oz";
  return trimmed.toLowerCase().replace(/\s+/g, "");
}

export function extractItemVariations(item: {
  variations?: Array<{ size: string; price: number }>;
  prices?: Record<string, number> | Array<{ size: string; price: number }>;
}): Array<{ size: string; price: number }> {
  const result: Array<{ size: string; price: number }> = [];
  const seen = new Set<string>();

  if (Array.isArray(item.variations)) {
    item.variations.forEach((v) => {
      if (!v || typeof v.price !== "number" || v.price <= 0) return;
      const normSize = normalizeCupSizeKey(v.size) || v.size.trim();
      if (!seen.has(normSize)) {
        seen.add(normSize);
        result.push({ size: normSize, price: Number(v.price) });
      }
    });
  }

  if (item.prices) {
    if (Array.isArray(item.prices)) {
      item.prices.forEach((p) => {
        if (!p || typeof p.price !== "number" || p.price <= 0) return;
        const normSize = normalizeCupSizeKey(p.size) || p.size.trim();
        if (!seen.has(normSize)) {
          seen.add(normSize);
          result.push({ size: normSize, price: Number(p.price) });
        }
      });
    } else if (typeof item.prices === "object") {
      Object.entries(item.prices).forEach(([sz, pr]) => {
        if (typeof pr !== "number" || pr <= 0) return;
        const normSize = normalizeCupSizeKey(sz) || sz.trim();
        if (!seen.has(normSize)) {
          seen.add(normSize);
          result.push({ size: normSize, price: Number(pr) });
        }
      });
    }
  }

  return result;
}

export function resolveItemVariationPrice(
  item: PreviewCatalogItem,
  selectedSize: CupSizeLabel,
  allStagedDrinks: StagedMenuItem[]
): number {
  const targetKey = normalizeCupSizeKey(selectedSize);

  // 1. Direct lookup on active item's variations array
  const directMatch = item.variations.find(
    (v) => normalizeCupSizeKey(v.size) === targetKey
  );
  if (
    directMatch &&
    typeof directMatch.price === "number" &&
    directMatch.price > 0
  ) {
    return directMatch.price;
  }

  // 2. Lookup on matching stagedItems record (including any item.prices field)
  const cleanTargetName = item.name
    .toLowerCase()
    .replace(/^(8\s*oz|12\s*oz|16\s*oz|20\s*oz|24\s*oz|32\s*oz)\s+/i, "")
    .trim();
  const stagedDrink = allStagedDrinks.find((d) => {
    const cleanDrinkName = d.name
      .toLowerCase()
      .replace(/^(8\s*oz|12\s*oz|16\s*oz|20\s*oz|24\s*oz|32\s*oz)\s+/i, "")
      .trim();
    return d.id === item.id || cleanDrinkName === cleanTargetName;
  });

  if (stagedDrink) {
    const stagedVars = extractItemVariations(
      stagedDrink as StagedMenuItem & {
        prices?: Record<string, number> | Array<{ size: string; price: number }>;
      }
    );
    const stagedMatch = stagedVars.find(
      (v) => normalizeCupSizeKey(v.size) === targetKey
    );
    if (
      stagedMatch &&
      typeof stagedMatch.price === "number" &&
      stagedMatch.price > 0
    ) {
      return stagedMatch.price;
    }
  }

  // 3. Check if a sibling drink in the same staged catalog with the same starting price defines an exact variation for this size
  const siblingWithSameBase = allStagedDrinks.find((d) => {
    const vars = extractItemVariations(d);
    const firstVar = vars[0];
    return (
      firstVar &&
      Math.abs(firstVar.price - item.basePrice) < 0.01 &&
      vars.some((v) => normalizeCupSizeKey(v.size) === targetKey)
    );
  });
  if (siblingWithSameBase) {
    const siblingVar = extractItemVariations(siblingWithSameBase).find(
      (v) => normalizeCupSizeKey(v.size) === targetKey
    );
    if (siblingVar && siblingVar.price > 0) {
      return siblingVar.price;
    }
  }

  // 4. Fallback to the item's base price without artificial hardcoded sizeIndex offsets
  return item.basePrice;
}

export function getStagedModifierUpchargeDollars(
  mod: StagedModifierOption & { price?: number; upchargeDollars?: number }
): number | null {
  if (typeof mod.upchargeDollars === "number" && mod.upchargeDollars > 0) {
    return Number(mod.upchargeDollars.toFixed(2));
  }
  if (typeof mod.price === "number" && mod.price > 0) {
    return Number(mod.price.toFixed(2));
  }
  if (typeof mod.unitCostCents === "number" && mod.unitCostCents > 0) {
    if (mod.vendorName === "Menu Board" || mod.unitCostCents <= 450) {
      return Number((mod.unitCostCents / 100).toFixed(2));
    }
  }
  return null;
}

export function deriveModifierPricingFromStage(
  modifiers: StagedModifierOption[] = [],
  merchantSlug = ""
): ModifierPricingRules {
  const activeMods = modifiers.filter((m) => m.included !== false);
  const isCastNBlast = /cast[-_\s]*n[-_\s]*blast/i.test(merchantSlug);
  const hasCastNBlastModSignature = activeMods.some((m) =>
    /^(alternative\s*milk|extra\s*sweet)$/i.test(m.name.trim())
  );

  let altMilkUpchargeDollars =
    isCastNBlast || hasCastNBlastModSignature
      ? 1.0
      : DEFAULT_MODIFIER_PRICING.altMilkUpchargeDollars;
  let extraShotDollars =
    isCastNBlast || hasCastNBlastModSignature
      ? 0.5
      : DEFAULT_MODIFIER_PRICING.extraShotDollars;
  let syrupSauceAddOnDollars =
    isCastNBlast || hasCastNBlastModSignature
      ? 0.75
      : DEFAULT_MODIFIER_PRICING.syrupSauceAddOnDollars;

  for (const mod of activeMods) {
    const price = getStagedModifierUpchargeDollars(mod);
    if (price === null) continue;
    const clean = mod.name.trim();
    const group = (mod.targetGroup || "").toLowerCase();

    if (
      /\b(alternative\s*milk|alt\s*milk|milk|dairy|oat|almond|coconut|soy|breve)\b/i.test(
        clean
      ) ||
      group.includes("milk") ||
      group.includes("dairy")
    ) {
      altMilkUpchargeDollars = price;
    } else if (/\b(extra\s*shot|shot|shots|espresso\s*shot)\b/i.test(clean)) {
      extraShotDollars = price;
    } else if (
      /\b(extra\s*sweet|sweet|syrup|sauce|white\s*chocolate|white\s*choc|mocha|caramel|vanilla|chai|flavor)\b/i.test(
        clean
      ) ||
      group.includes("syrup") ||
      group.includes("sauce")
    ) {
      syrupSauceAddOnDollars = price;
    }
  }

  return {
    altMilkUpchargeDollars,
    extraShotDollars,
    syrupSauceAddOnDollars,
  };
}

export function resolveModifierOptionUpcharge(
  optionName: string,
  groupLabel: string,
  stagedModifiers: StagedModifierOption[],
  rulesPricing: ModifierPricingRules
): number {
  const cleanOpt = optionName.trim().toLowerCase();
  const matchedMod = stagedModifiers.find(
    (m) => m.name.trim().toLowerCase() === cleanOpt
  );
  if (matchedMod) {
    const explicitPrice = getStagedModifierUpchargeDollars(matchedMod);
    if (explicitPrice !== null) {
      return explicitPrice;
    }
  }

  if (/\b(extra\s*shot|shot|shots|espresso\s*shot)\b/i.test(cleanOpt)) {
    return rulesPricing.extraShotDollars;
  }
  if (
    groupLabel === "Dairy Options" ||
    /\b(alternative\s*milk|alt\s*milk|milk|dairy|oat|almond|coconut|soy|breve|cream)\b/i.test(
      cleanOpt
    )
  ) {
    return rulesPricing.altMilkUpchargeDollars;
  }
  return rulesPricing.syrupSauceAddOnDollars;
}

// ============================================================================
// 3. POS Connect Auth Types & Storage Key Helper
// ============================================================================

export type PosProvider = "square" | "clover";
export type AuthModalTab = "token" | "oauth";

export interface CatalogPingSnapshot {
  totalObjects: number;
  itemsCount: number;
  categoriesCount: number;
  modifierListsCount: number;
  verifiedAt: string;
}

export interface PosAuthRecord {
  provider: PosProvider;
  merchantSlug: string;
  maskedToken: string;
  authMethod: AuthModalTab;
  connectedAt: string;
  catalogSnapshot?: CatalogPingSnapshot;
}

export function getPosAuthStorageKey(merchantSlug: string): string {
  return `barmaid_pos_auth_${merchantSlug || "unassigned"}`;
}

/**
 * Reads non-secret POS connection metadata for UI status pills.
 * Actively strips and purges any legacy `accessToken` property if encountered in browser storage.
 */
export function readSanitizedPosAuthMetadata(
  merchantSlug: string
): PosAuthRecord | null {
  if (typeof window === "undefined") return null;
  if (!merchantSlug || merchantSlug === "unassigned") return null;

  const key = getPosAuthStorageKey(merchantSlug);
  try {
    const raw = localStorage.getItem(key) || sessionStorage.getItem(key);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;

    const provider = parsed.provider;
    if (provider !== "square" && provider !== "clover") return null;

    const hadLegacyRawToken = "accessToken" in parsed;
    const sanitized: PosAuthRecord = {
      provider,
      merchantSlug:
        typeof parsed.merchantSlug === "string" && parsed.merchantSlug
          ? parsed.merchantSlug
          : merchantSlug,
      maskedToken:
        typeof parsed.maskedToken === "string" && parsed.maskedToken
          ? parsed.maskedToken
          : "••••••••••••",
      authMethod: parsed.authMethod === "oauth" ? "oauth" : "token",
      connectedAt:
        typeof parsed.connectedAt === "string"
          ? parsed.connectedAt
          : new Date().toISOString(),
      ...(parsed.catalogSnapshot && typeof parsed.catalogSnapshot === "object"
        ? { catalogSnapshot: parsed.catalogSnapshot as CatalogPingSnapshot }
        : {}),
    };

    if (hadLegacyRawToken) {
      // Immediately overwrite legacy entry so raw bearer tokens never persist in browser storage
      const cleanJson = JSON.stringify(sanitized);
      localStorage.setItem(key, cleanJson);
      sessionStorage.setItem(key, cleanJson);
    }

    return sanitized;
  } catch {
    return null;
  }
}

/**
 * Writes strictly non-secret POS connection metadata (never a raw bearer token).
 */
export function writeSanitizedPosAuthMetadata(
  merchantSlug: string,
  record: PosAuthRecord
): PosAuthRecord {
  const sanitized: PosAuthRecord = {
    provider: record.provider,
    merchantSlug: record.merchantSlug || merchantSlug,
    maskedToken: record.maskedToken || "••••••••••••",
    authMethod: record.authMethod,
    connectedAt: record.connectedAt,
    ...(record.catalogSnapshot
      ? { catalogSnapshot: record.catalogSnapshot }
      : {}),
  };

  if (typeof window !== "undefined" && merchantSlug && merchantSlug !== "unassigned") {
    const key = getPosAuthStorageKey(merchantSlug);
    const cleanJson = JSON.stringify(sanitized);
    try {
      localStorage.setItem(key, cleanJson);
      sessionStorage.setItem(key, cleanJson);
    } catch {
      // Ignore quota errors
    }
  }

  return sanitized;
}

export function removePosAuthMetadata(merchantSlug: string): void {
  if (typeof window === "undefined") return;
  const key = getPosAuthStorageKey(merchantSlug);
  try {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

// ============================================================================
// 4. SipPass Canonical Taxonomy & Studio Label Hygiene Helpers
// ============================================================================

export const SIPPASS_CANONICAL_CATEGORIES = [
  "Espresso Classics",
  "Energy & Lotus",
  "Cold Bar & Blended",
  "Teas & Refreshers",
  "Bakery & Food",
  "Retail & Packaged",
] as const;

export type SipPassCanonicalCategory =
  (typeof SIPPASS_CANONICAL_CATEGORIES)[number];

export const getCanonicalCategoryColor = (
  category: SipPassCanonicalCategory
): TileColor => {
  switch (category) {
    case "Espresso Classics":
      return "amber";
    case "Energy & Lotus":
    case "Cold Bar & Blended":
    case "Teas & Refreshers":
      return "cyan";
    case "Bakery & Food":
      return "emerald";
    case "Retail & Packaged":
      return "slate";
  }
};

export const normalizeToCanonicalSipPassCategory = (
  itemName: string,
  rawCategoryName?: string,
  classification?: string
): { folderName: SipPassCanonicalCategory; folderColor: TileColor } => {
  const trimmedCat = (rawCategoryName || "").trim();
  const lowerCat = trimmedCat.toLowerCase();
  const lowerName = (itemName || "")
    .toLowerCase()
    .replace(/^\d+oz\s+/i, "")
    .replace(/\s+\(base\)$/i, "")
    .trim();
  const combined = `${lowerName} ${lowerCat}`;

  // 0. Respect explicit canonical category overrides (e.g., from Station Color Coding in Tile Inspector)
  if (lowerCat === "bakery & food") {
    return { folderName: "Bakery & Food", folderColor: "emerald" };
  }
  if (lowerCat === "retail & packaged") {
    return { folderName: "Retail & Packaged", folderColor: "slate" };
  }
  if (lowerCat === "energy & lotus") {
    return { folderName: "Energy & Lotus", folderColor: "cyan" };
  }
  if (lowerCat === "cold bar & blended") {
    return { folderName: "Cold Bar & Blended", folderColor: "cyan" };
  }
  if (lowerCat === "teas & refreshers") {
    return { folderName: "Teas & Refreshers", folderColor: "cyan" };
  }
  if (lowerCat === "espresso classics" || lowerCat === "hot espresso bar") {
    return { folderName: "Espresso Classics", folderColor: "amber" };
  }

  // 1. Bakery & Food: classification "food" or matching bakery/food keywords
  // Note: check "\bbar\b" against lowerName only so "Espresso Bar" / "Cold Bar" in rawCategoryName does not false-match
  if (
    classification === "food" ||
    /\b(cookie|cookies|muffin|muffins|scone|scones|bagel|bagels|sandwich|sandwiches|bread|pastry|pastries|treat|treats|crispie|cake|bar|bars|roll|rolls|croissant|quiche|burrito|ciabatta|toast|pretzel|biscotti|danish|donut|doughnut|wrap|panini|waffle|oatmeal|egg bite)\b/i.test(
      lowerName
    ) ||
    /\b(bakery|food|pastry|pastries|breakfast)\b/i.test(lowerCat)
  ) {
    return { folderName: "Bakery & Food", folderColor: "emerald" };
  }

  // 2. Retail & Packaged: classification "retail_item" or matching retail/merchandise keywords
  if (
    classification === "retail_item" ||
    /\b(bean|beans|1\s*lb|5\s*lb|12\s*oz\s*bag|merch|merchandise|tumbler|mug|cup|rehydrate|retail|sticker|stickers|whole\s*bean|gift\s*card|shirt|hoodie|packaged|bagged)\b/i.test(
      combined
    ) ||
    (classification === "retail_item" && /\bspark\b/i.test(combined))
  ) {
    return { folderName: "Retail & Packaged", folderColor: "slate" };
  }

  // 3. Energy & Lotus: matching energy, lotus, red bull, fusion, blast, spark, italian soda
  if (
    /\b(lotus|red\s*bull|redbull|energy|rebel|fusion|blast|spark|italian\s*soda|torani\s*energy|infusion|spritzer|rockstar|monster|charger|fizz)\b/i.test(
      combined
    )
  ) {
    return { folderName: "Energy & Lotus", folderColor: "cyan" };
  }

  // 4. Cold Bar & Blended: matching frappe, smoothie, blended, freeze, boba, iced blended, shake
  if (
    /\b(frappe|frappuccino|smoothie|smoothies|blended|freeze|boba|bubble|iced\s*blended|shake|milkshake|granita|slush|big\s*train|frost|cooler)\b/i.test(
      combined
    )
  ) {
    return { folderName: "Cold Bar & Blended", folderColor: "cyan" };
  }

  // 5. Teas & Refreshers: matching chai, tea, matcha, lemonade, refresher, london fog, tisane, iced tea, green tea, herbal
  if (
    /\b(chai|tea|teas|matcha|lemonade|refresher|refreshers|london\s*fog|tisane|iced\s*tea|green\s*tea|black\s*tea|herbal|arnold\s*palmer|palmer|earl\s*grey|chamomile|hibiscus)\b/i.test(
      combined
    )
  ) {
    return { folderName: "Teas & Refreshers", folderColor: "cyan" };
  }

  // 6. Espresso Classics: any remaining drinks, coffee items, or espresso staples
  return { folderName: "Espresso Classics", folderColor: "amber" };
};

export const stripSizePrefix = (label: string): string =>
  label
    .replace(
      /^(8\s*oz|12\s*oz|16\s*oz|20\s*oz|24\s*oz|32\s*oz)\s+/i,
      ""
    )
    .trim();

export const sanitizePagesLabels = (pagesInput: GridTile[][]): GridTile[][] =>
  pagesInput.map((page) =>
    page.map((tile) => {
      if (
        tile.color === "blank" ||
        tile.label === "[Empty Slot]" ||
        tile.label === "[Open Slot]"
      ) {
        return tile;
      }
      return {
        ...tile,
        label: stripSizePrefix(tile.label),
      };
    })
  );

// ============================================================================
// 5. Truthful Pipeline Readiness & Studio Matrix Health Helpers
// ============================================================================

export type PipelineStepStatus = "complete" | "attention" | "pending";

export interface PipelineReadinessSnapshot {
  merchantSlug: string;
  hasValidSlug: boolean;
  drinksCount: number;
  retailCount: number;
  modifiersCount: number;
  catalogItemCount: number;
  enabledSizesCount: number;
  studioAssignedTiles: number;
  posConnected: boolean;
  posProvider: PosProvider | null;
  stepStatuses: Record<1 | 2 | 3 | 4 | 5, PipelineStepStatus>;
}

const VALID_MERCHANT_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidAssignedMerchantSlug(slug?: string | null): boolean {
  if (!slug) return false;
  const trimmed = slug.trim();
  if (!trimmed || trimmed === "unassigned") return false;
  return VALID_MERCHANT_SLUG_REGEX.test(trimmed);
}

export function countAssignedGridTiles(
  pages?: PersistedGridTile[][] | null
): number {
  if (!Array.isArray(pages)) return 0;
  return pages.reduce((acc, page) => {
    if (!Array.isArray(page)) return acc;
    return (
      acc +
      page.filter(
        (tile) =>
          Boolean(tile) &&
          tile.color !== "blank" &&
          Boolean(tile.label?.trim()) &&
          tile.label !== "[Empty Slot]" &&
          tile.label !== "[Open Slot]"
      ).length
    );
  }, 0);
}

export function computePipelineReadiness(params: {
  merchantSlug: string;
  stageData?: IntakeStageData | null;
  rulesConfig?: BusinessRulesConfig | null;
  posAuth?: PosAuthRecord | null;
  studioTilesOverride?: number;
  syncCompleted?: boolean;
}): PipelineReadinessSnapshot {
  const normalizedSlug = (params.merchantSlug || "").trim() || "unassigned";
  const hasValidSlug = isValidAssignedMerchantSlug(normalizedSlug);

  const stage = params.stageData || null;
  const rules = params.rulesConfig || null;

  const stageMatchesSlug =
    !stage ||
    !hasValidSlug ||
    !stage.storeProfile?.merchantSlug ||
    stage.storeProfile.merchantSlug === "unassigned" ||
    stage.storeProfile.merchantSlug === normalizedSlug ||
    toSlug(stage.storeProfile.dbaName || stage.storeProfile.legalName || "") ===
      normalizedSlug;

  const drinksCount = stageMatchesSlug
    ? stage?.stagedCounts?.drinksCount ??
      (stage?.stagedItems?.filter((d) => d.included !== false).length ?? 0)
    : 0;
  const retailCount = stageMatchesSlug
    ? stage?.stagedCounts?.retailCount ??
      (stage?.retailItems?.filter((r) => r.included !== false).length ?? 0)
    : 0;
  const modifiersCount = stageMatchesSlug
    ? stage?.stagedCounts?.modifiersCount ??
      (stage?.modifiers?.filter((m) => m.included !== false).length ?? 0)
    : 0;
  const catalogItemCount = drinksCount + retailCount;

  const rulesMatchesSlug =
    Boolean(rules) &&
    hasValidSlug &&
    (!rules?.merchant_slug || rules.merchant_slug === normalizedSlug);

  const enabledSizesCount = rulesMatchesSlug
    ? rules?.sizeMatrix?.filter((s) => s.enabled).length ?? 0
    : 0;

  const studioAssignedTiles =
    typeof params.studioTilesOverride === "number"
      ? params.studioTilesOverride
      : rulesMatchesSlug
      ? countAssignedGridTiles(rules?.optimizedGridPages)
      : 0;

  const posConnected = Boolean(
    hasValidSlug &&
      params.posAuth &&
      (!params.posAuth.merchantSlug ||
        params.posAuth.merchantSlug === normalizedSlug)
  );

  const step1Complete = hasValidSlug && catalogItemCount > 0;
  const step2Complete =
    step1Complete && rulesMatchesSlug && enabledSizesCount > 0;
  const step3Complete = hasValidSlug && posConnected;
  const step4Complete =
    step1Complete && (studioAssignedTiles > 0 || Boolean(rules?.isOptimized));
  const step5Complete = Boolean(step1Complete && params.syncCompleted);

  return {
    merchantSlug: normalizedSlug,
    hasValidSlug,
    drinksCount,
    retailCount,
    modifiersCount,
    catalogItemCount,
    enabledSizesCount,
    studioAssignedTiles,
    posConnected,
    posProvider: posConnected ? params.posAuth?.provider ?? null : null,
    stepStatuses: {
      1: step1Complete ? "complete" : "attention",
      2: step2Complete ? "complete" : step1Complete ? "pending" : "attention",
      3: step3Complete ? "complete" : "pending",
      4: step4Complete ? "complete" : "pending",
      5: step5Complete ? "complete" : "pending",
    },
  };
}

export function readPipelineReadinessFromStorage(
  merchantSlug: string
): PipelineReadinessSnapshot {
  if (typeof window === "undefined") {
    return computePipelineReadiness({ merchantSlug });
  }

  let parsedStage: IntakeStageData | null = null;
  let parsedRules: BusinessRulesConfig | null = null;
  const normalizedSlug = (merchantSlug || "").trim() || "unassigned";

  try {
    const rawStage =
      localStorage.getItem(INTAKE_STAGE_STORAGE_KEY) ||
      sessionStorage.getItem(INTAKE_STAGE_STORAGE_KEY);
    if (rawStage) {
      parsedStage = JSON.parse(rawStage) as IntakeStageData;
    }
  } catch {
    parsedStage = null;
  }

  try {
    const rawRules =
      localStorage.getItem(RULES_CONFIG_STORAGE_KEY) ||
      sessionStorage.getItem(RULES_CONFIG_STORAGE_KEY);
    if (rawRules) {
      parsedRules = JSON.parse(rawRules) as BusinessRulesConfig;
    }
  } catch {
    parsedRules = null;
  }

  let studioSavedCount: number | undefined;
  if (isValidAssignedMerchantSlug(normalizedSlug)) {
    try {
      const studioKey = `barmaid_studio_pages_${normalizedSlug}`;
      const rawPages =
        localStorage.getItem(studioKey) || sessionStorage.getItem(studioKey);
      if (rawPages) {
        const parsedPages = JSON.parse(rawPages) as PersistedGridTile[][];
        studioSavedCount = countAssignedGridTiles(parsedPages);
      }
    } catch {
      studioSavedCount = undefined;
    }
  }

  const posAuth = isValidAssignedMerchantSlug(normalizedSlug)
    ? readSanitizedPosAuthMetadata(normalizedSlug)
    : null;

  return computePipelineReadiness({
    merchantSlug: normalizedSlug,
    stageData: parsedStage,
    rulesConfig: parsedRules,
    posAuth,
    studioTilesOverride: studioSavedCount,
  });
}

export interface StudioMatrixAuditResult extends PersistedAuditMetrics {
  isUngraded: boolean;
  thumbReachLabel: string;
  thumbReachPct: number;
  page1AssignedCount: number;
  totalAssignedCount: number;
}

export function computeStudioMatrixAudit(params: {
  pages: PersistedGridTile[][];
  stagedItemsCount: number;
  archetype: "fast-cash" | "specialty" | "color-coded";
  isOptimized: boolean;
}): StudioMatrixAuditResult {
  const { pages, stagedItemsCount, archetype, isOptimized } = params;
  const allAssigned = (pages || [])
    .flat()
    .filter(
      (tile) =>
        Boolean(tile) &&
        tile.color !== "blank" &&
        Boolean(tile.label?.trim()) &&
        tile.label !== "[Empty Slot]" &&
        tile.label !== "[Open Slot]"
    );

  const totalAssignedCount = allAssigned.length;
  const page1AssignedCount = Array.isArray(pages?.[0])
    ? pages[0].filter(
        (tile) =>
          Boolean(tile) &&
          tile.color !== "blank" &&
          Boolean(tile.label?.trim()) &&
          tile.label !== "[Empty Slot]" &&
          tile.label !== "[Open Slot]"
      ).length
    : 0;

  if (totalAssignedCount === 0) {
    return {
      healthScore: 0,
      frictionLabel:
        stagedItemsCount > 0 ? "Ungraded (Grid Cleared)" : "Ungraded",
      averageBaristaTaps: 0,
      targetMet: false,
      isUngraded: true,
      thumbReachLabel: "0% (Empty Matrix)",
      thumbReachPct: 0,
      page1AssignedCount: 0,
      totalAssignedCount: 0,
    };
  }

  const standaloneModifierTiles = allAssigned.filter((tile) =>
    tile.label.trim().startsWith("+")
  ).length;
  const pageCount = Math.max(
    1,
    (pages || []).filter(
      (page) =>
        Array.isArray(page) &&
        page.some(
          (t) =>
            t &&
            t.color !== "blank" &&
            t.label !== "[Empty Slot]" &&
            t.label !== "[Open Slot]"
        )
    ).length
  );

  const page1Share = page1AssignedCount / totalAssignedCount;
  const modifierClutterRatio = standaloneModifierTiles / totalAssignedCount;

  // Base taps: Page 1 items take ~1.8-2.2 taps (item + size/confirm), overflow pages add page-navigation taps,
  // and top-level standalone modifier buttons add hunting friction when unoptimized.
  const archetypeTapBonus =
    archetype === "fast-cash" ? -0.15 : archetype === "color-coded" ? -0.05 : 0;
  const rawTaps = isOptimized
    ? 1.9 +
      (1 - page1Share) * 0.65 +
      modifierClutterRatio * 0.4 +
      archetypeTapBonus
    : 2.8 +
      (1 - page1Share) * 1.4 +
      modifierClutterRatio * 1.1 +
      Math.max(0, pageCount - 1) * 0.25 -
      archetypeTapBonus;

  const averageBaristaTaps = Number(
    Math.max(1.6, Math.min(5.8, rawTaps)).toFixed(1)
  );

  // Thumb reach reflects share of active buttons placed in high-velocity Page 1 slots without modifier clutter
  const rawThumbReach = Math.round(
    (page1Share * 72 +
      (1 - modifierClutterRatio) * 20 +
      (isOptimized ? 8 : 0)) *
      100
  ) / 100;
  const thumbReachPct = Math.max(
    15,
    Math.min(99, Math.round(rawThumbReach))
  );

  // Health score combines tap friction, Page 1 high-velocity coverage, catalog coverage, and optimization state
  const coverageRatio =
    stagedItemsCount > 0
      ? Math.min(1, (totalAssignedCount - standaloneModifierTiles) / stagedItemsCount)
      : 1;

  const rawScore = Math.round(
    100 -
      Math.max(0, averageBaristaTaps - 1.7) * 14 -
      modifierClutterRatio * 18 -
      (1 - coverageRatio) * 15 +
      (isOptimized ? 8 : 0)
  );
  const healthScore = Math.max(12, Math.min(99, rawScore));
  const targetMet = healthScore >= 85 && averageBaristaTaps <= 2.5;

  const frictionLabel =
    healthScore >= 88
      ? "High-Velocity Optimal"
      : healthScore >= 75
      ? "Low Friction"
      : healthScore >= 58
      ? "Moderate Friction"
      : "High Tap Friction";

  const thumbReachLabel =
    thumbReachPct >= 85
      ? `${thumbReachPct}% High Velocity`
      : thumbReachPct >= 65
      ? `${thumbReachPct}% Moderate Reach`
      : `${thumbReachPct}% Multi-Page Split`;

  return {
    healthScore,
    frictionLabel,
    averageBaristaTaps,
    targetMet,
    isUngraded: false,
    thumbReachLabel,
    thumbReachPct,
    page1AssignedCount,
    totalAssignedCount,
  };
}
