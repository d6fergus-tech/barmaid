"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  INTAKE_STAGE_STORAGE_KEY,
  RULES_CONFIG_STORAGE_KEY,
  toSlug,
  readSavedSessionsFromStorage,
  restoreSessionToActiveStage,
  clearActiveStageAndRulesFromStorage,
  getPosAuthStorageKey,
  type IntakeStageData,
  type OnboardingSession,
  type BusinessRulesConfig,
  type PosAuthRecord,
} from "@/app/lib/pipeline-store";
import PipelineHeader from "@/app/components/PipelineHeader";

type DeployMode = "sipcash-only" | "square-and-sipcash";
type SyncUiState = "idle" | "syncing" | "complete" | "error";

interface CatalogSyncApiResponse {
  success: boolean;
  mode?: DeployMode;
  merchantSlug?: string;
  merchantId?: string;
  syncedItems?: number;
  syncedModifierGroups?: number;
  syncedModifiers?: number;
  syncedLinks?: number;
  squareObjectsUpserted?: number;
  warnings?: string[];
  error?: string;
}

export default function OnboardingReviewAndSyncPage() {
  const router = useRouter();

  const [stageData, setStageData] = useState<IntakeStageData | null>(null);
  const [rulesConfig, setRulesConfig] = useState<BusinessRulesConfig | null>(
    null
  );
  const [posAuth, setPosAuth] = useState<PosAuthRecord | null>(null);
  const [savedSessions, setSavedSessions] = useState<OnboardingSession[]>([]);

  const [deployMode, setDeployMode] = useState<DeployMode>("sipcash-only");
  const [syncState, setSyncState] = useState<SyncUiState>("idle");
  const [syncMessage, setSyncMessage] = useState<string>("");
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncSummary, setSyncSummary] =
    useState<CatalogSyncApiResponse | null>(null);

  useEffect(() => {
    const sessions = readSavedSessionsFromStorage();
    setSavedSessions(sessions);

    try {
      const params = new URLSearchParams(window.location.search);
      const queryMerchant = toSlug(params.get("merchant") || "");

      const rawStage =
        localStorage.getItem(INTAKE_STAGE_STORAGE_KEY) ||
        sessionStorage.getItem(INTAKE_STAGE_STORAGE_KEY);
      let parsedStage: IntakeStageData | null = null;
      if (rawStage) {
        parsedStage = JSON.parse(rawStage) as IntakeStageData;
      }

      const rawRules =
        localStorage.getItem(RULES_CONFIG_STORAGE_KEY) ||
        sessionStorage.getItem(RULES_CONFIG_STORAGE_KEY);
      let parsedRules: BusinessRulesConfig | null = null;
      if (rawRules) {
        parsedRules = JSON.parse(rawRules) as BusinessRulesConfig;
      }

      const currentSlug =
        parsedRules?.merchant_slug ||
        parsedStage?.storeProfile?.merchantSlug ||
        toSlug(
          parsedStage?.storeProfile?.dbaName ||
            parsedStage?.storeProfile?.legalName ||
            ""
        );

      if (
        queryMerchant &&
        queryMerchant !== "unassigned" &&
        queryMerchant !== currentSlug
      ) {
        const matchedSession = sessions.find(
          (s) =>
            s.storeProfile.merchantSlug === queryMerchant ||
            s.id === queryMerchant
        );
        if (matchedSession) {
          parsedStage = restoreSessionToActiveStage(matchedSession);
          parsedRules = matchedSession.rulesConfig || null;
        }
      }

      if (parsedStage) {
        setStageData(parsedStage);
      }
      if (parsedRules) {
        setRulesConfig(parsedRules);
      }

      const slug =
        parsedRules?.merchant_slug ||
        parsedStage?.storeProfile?.merchantSlug ||
        toSlug(
          parsedStage?.storeProfile?.dbaName ||
            parsedStage?.storeProfile?.legalName ||
            ""
        ) ||
        queryMerchant ||
        "unassigned";

      if (slug && slug !== "unassigned") {
        const authKey = getPosAuthStorageKey(slug);
        const rawAuth =
          localStorage.getItem(authKey) || sessionStorage.getItem(authKey);
        if (rawAuth) {
          setPosAuth(JSON.parse(rawAuth) as PosAuthRecord);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const resolvedSlug =
    rulesConfig?.merchant_slug ||
    stageData?.storeProfile?.merchantSlug ||
    toSlug(
      stageData?.storeProfile?.dbaName ||
        stageData?.storeProfile?.legalName ||
        ""
    ) ||
    "unassigned";

  const resolvedDba =
    stageData?.storeProfile?.dbaName ||
    stageData?.storeProfile?.legalName ||
    (resolvedSlug !== "unassigned" ? resolvedSlug : "Unassigned Client");

  const resolvedLegal =
    stageData?.storeProfile?.legalName || "Pending License Verification";

  const drinksCount =
    stageData?.stagedCounts?.drinksCount ??
    (stageData?.stagedItems?.filter((d) => d.included !== false).length ?? 0);
  const modifiersCount =
    stageData?.stagedCounts?.modifiersCount ??
    (stageData?.modifiers?.filter((m) => m.included !== false).length ?? 0);
  const retailCount =
    stageData?.stagedCounts?.retailCount ??
    (stageData?.retailItems?.filter((r) => r.included !== false).length ?? 0);
  const suppliesCount =
    stageData?.stagedCounts?.suppliesCount ??
    (stageData?.supplies?.filter((s) => !s.included).length ?? 0);

  const studioTileCount = (rulesConfig?.optimizedGridPages || []).reduce(
    (acc, page) =>
      acc +
      (Array.isArray(page)
        ? page.filter(
            (t) =>
              t &&
              t.color !== "blank" &&
              t.label !== "[Empty Slot]" &&
              t.label !== "[Open Slot]"
          ).length
        : 0),
    0
  );

  const handleFastSwitchClient = (val: string) => {
    setSyncState("idle");
    setSyncError(null);
    setSyncSummary(null);

    if (val === "__new__") {
      clearActiveStageAndRulesFromStorage();
      setStageData(null);
      setRulesConfig(null);
      setPosAuth(null);
      router.push("/onboard/intake");
      return;
    }
    const found = savedSessions.find(
      (s) => s.storeProfile.merchantSlug === val || s.id === val
    );
    if (found) {
      const restored = restoreSessionToActiveStage(found);
      setStageData(restored);
      setRulesConfig(found.rulesConfig || null);
      const nextSlug =
        restored.storeProfile.merchantSlug ||
        toSlug(
          restored.storeProfile.dbaName || restored.storeProfile.legalName || ""
        ) ||
        "unassigned";
      const authKey = getPosAuthStorageKey(nextSlug);
      const rawAuth =
        localStorage.getItem(authKey) || sessionStorage.getItem(authKey);
      if (rawAuth) {
        try {
          setPosAuth(JSON.parse(rawAuth) as PosAuthRecord);
        } catch {
          setPosAuth(null);
        }
      } else {
        setPosAuth(null);
      }
    }
  };

  const handleExecuteCanonicalSync = async () => {
    setSyncError(null);
    setSyncSummary(null);

    if (!resolvedSlug || resolvedSlug === "unassigned") {
      setSyncState("error");
      setSyncError(
        "Cannot deploy with an unassigned merchant_slug. Return to Step 1 (Document Intake) and set the shop's DBA / Trade Name first."
      );
      return;
    }

    setSyncState("syncing");
    setSyncMessage(
      deployMode === "square-and-sipcash"
        ? `Batch-upserting ${
            drinksCount + retailCount
          } items & ${modifiersCount} modifiers to Square Cloud v2, then syncing canonical catalog to SipCash Supabase for '${resolvedSlug}'...`
        : `Publishing ${
            drinksCount + retailCount
          } canonical items & ${modifiersCount} modifiers to SipCash Supabase for '${resolvedSlug}' (Square POS left untouched)...`
    );

    try {
      const response = await fetch("/api/catalog/sync", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          merchant_slug: resolvedSlug,
          mode: deployMode,
          storeProfile: {
            ...(stageData?.storeProfile || {}),
            dbaName: resolvedDba,
            legalName: stageData?.storeProfile?.legalName || "",
            merchantSlug: resolvedSlug,
          },
          stagedItems: stageData?.stagedItems || [],
          retailItems: stageData?.retailItems || [],
          modifiers: stageData?.modifiers || [],
          rulesConfig,
          studioGridPages: rulesConfig?.optimizedGridPages || [],
          posAuth,
        }),
      });

      const data = (await response
        .json()
        .catch(() => null)) as CatalogSyncApiResponse | null;

      if (!response.ok || !data?.success) {
        setSyncState("error");
        setSyncError(
          data?.error ||
            `Sync failed with HTTP ${response.status}. Verify Square and Supabase credentials and try again.`
        );
        return;
      }

      setSyncSummary(data);
      setSyncState("complete");
      setSyncMessage(
        data.mode === "square-and-sipcash"
          ? `Updated ${
              data.squareObjectsUpserted ?? 0
            } Square Catalog objects and synchronized ${
              data.syncedItems ?? 0
            } canonical items to SipCash Supabase under '${
              data.merchantSlug || resolvedSlug
            }'.`
          : `Published ${
              data.syncedItems ?? 0
            } canonical items and ${
              data.syncedModifierGroups ?? 0
            } modifier groups directly to SipCash Supabase under '${
              data.merchantSlug || resolvedSlug
            }' without modifying Square POS.`
      );
    } catch (err: unknown) {
      setSyncState("error");
      setSyncError(
        err instanceof Error
          ? err.message
          : "Network error while calling /api/catalog/sync."
      );
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans pb-24">
      <PipelineHeader
        activeStep={5}
        merchantSlug={resolvedSlug}
        merchantDba={resolvedDba}
        savedSessions={savedSessions}
        onSwitchClient={handleFastSwitchClient}
        subtitle="Step 5: Review & Canonical Cloud Sync"
      />

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="text-xs font-mono uppercase text-amber-400">
              Final Pipeline Stage
            </span>
            <h1 className="text-2xl font-bold tracking-tight text-white mt-0.5">
              Step 5: Review &amp; Canonical Sync ({resolvedSlug})
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Verify reconciled merchant identity, select your POS deploy mode,
              and publish the canonical catalog to SipCash Supabase (and
              optionally Square Cloud v2).
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              href={`/?tab=studio&merchant=${encodeURIComponent(resolvedSlug)}`}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold transition"
            >
              ← Back to Step 4: Ergonomics Studio
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-3">
            <h2 className="text-base font-bold text-white border-b border-slate-800 pb-3">
              Store Identity &amp; Tenant Scope
            </h2>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">DBA / Trade Name:</span>
                <span className="font-bold text-white">{resolvedDba}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Legal Entity Name:</span>
                <span className="font-medium text-slate-200">
                  {resolvedLegal}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Canonical merchant_slug:</span>
                <span className="font-mono font-bold text-amber-400">
                  {resolvedSlug}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">POS Handshake:</span>
                <span className="font-mono text-emerald-400">
                  {posAuth
                    ? `${posAuth.provider.toUpperCase()} Verified`
                    : "Server Env / Read-Only Ready"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Studio Grid Layout:</span>
                <span className="font-mono text-slate-200">
                  {studioTileCount > 0
                    ? `${studioTileCount} Assigned Tiles (${
                        rulesConfig?.activeLayoutTemplate || "FAST-CASH"
                      })`
                    : "Standard Canonical Mapping"}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-3">
            <h2 className="text-base font-bold text-white border-b border-slate-800 pb-3">
              Canonical Catalog Payload Summary
            </h2>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                <span className="text-[10px] font-mono uppercase text-cyan-400">
                  Drinks &amp; Food
                </span>
                <p className="text-xl font-black text-white mt-0.5">
                  {drinksCount}
                </p>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                <span className="text-[10px] font-mono uppercase text-amber-400">
                  Unified Modifiers
                </span>
                <p className="text-xl font-black text-white mt-0.5">
                  {modifiersCount}
                </p>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                <span className="text-[10px] font-mono uppercase text-emerald-400">
                  Retail SKUs
                </span>
                <p className="text-xl font-black text-white mt-0.5">
                  {retailCount}
                </p>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                <span className="text-[10px] font-mono uppercase text-slate-400">
                  Supplies Filtered
                </span>
                <p className="text-xl font-black text-slate-300 mt-0.5">
                  {suppliesCount}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Prominent Deploy Mode Selector */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-base font-bold text-white">
                Select Deployment Target Mode
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Choose whether to publish strictly to SipCash Supabase or also
                batch-update the shop&apos;s live Square POS catalog.
              </p>
            </div>
            <span className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-amber-400">
              Scope: merchant_slug = &apos;{resolvedSlug}&apos;
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <button
              type="button"
              disabled={syncState === "syncing"}
              onClick={() => setDeployMode("sipcash-only")}
              className={`text-left rounded-xl p-4 border transition cursor-pointer ${
                deployMode === "sipcash-only"
                  ? "bg-emerald-500/10 border-emerald-400 ring-1 ring-emerald-400/50"
                  : "bg-slate-950 border-slate-800 hover:border-slate-700"
              } ${syncState === "syncing" ? "opacity-60 cursor-not-allowed" : ""}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="inline-block px-2 py-0.5 rounded text-[10px] font-mono uppercase font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                      Safe Read-Only POS
                    </span>
                  </div>
                  <p className="text-sm font-bold text-white pt-1">
                    SipCash Only (Read-Only Square — Leaves POS Register Untouched)
                  </p>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Upserts merchant profile, 6-category menu items, cup-size
                    groups, and modifiers strictly to Supabase for SipCash
                    storefront ordering without writing to Square Cloud.
                  </p>
                </div>
                <div
                  className={`mt-1 h-5 w-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                    deployMode === "sipcash-only"
                      ? "border-emerald-400 bg-emerald-400 text-slate-950"
                      : "border-slate-600"
                  }`}
                >
                  {deployMode === "sipcash-only" && (
                    <span className="text-[11px] font-black">✓</span>
                  )}
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={syncState === "syncing"}
              onClick={() => setDeployMode("square-and-sipcash")}
              className={`text-left rounded-xl p-4 border transition cursor-pointer ${
                deployMode === "square-and-sipcash"
                  ? "bg-amber-500/10 border-amber-400 ring-1 ring-amber-400/50"
                  : "bg-slate-950 border-slate-800 hover:border-slate-700"
              } ${syncState === "syncing" ? "opacity-60 cursor-not-allowed" : ""}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="inline-block px-2 py-0.5 rounded text-[10px] font-mono uppercase font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                      Square Cloud v2 + Supabase
                    </span>
                  </div>
                  <p className="text-sm font-bold text-white pt-1">
                    Full Square Update + SipCash Sync (Updates Square Catalog &amp; Publishes to SipCash)
                  </p>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Batch-upserts items, cup-size variations, and modifier lists
                    to Square Cloud v2 first, binds real Square IDs, and syncs
                    the unified catalog into SipCash Supabase.
                  </p>
                </div>
                <div
                  className={`mt-1 h-5 w-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                    deployMode === "square-and-sipcash"
                      ? "border-amber-400 bg-amber-400 text-slate-950"
                      : "border-slate-600"
                  }`}
                >
                  {deployMode === "square-and-sipcash" && (
                    <span className="text-[11px] font-black">✓</span>
                  )}
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Action & Live Deployment Status Panel */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-4">
          {syncState === "idle" && (
            <>
              <h3 className="text-lg font-bold text-white">
                {deployMode === "square-and-sipcash"
                  ? "Execute Full Square Catalog Update + SipCash Sync"
                  : "Execute SipCash Supabase Sync (Read-Only Square)"}
              </h3>
              <p className="text-xs text-slate-400 max-w-xl mx-auto">
                {deployMode === "square-and-sipcash" ? (
                  <>
                    Pushes normalized catalog objects to{" "}
                    <strong className="text-slate-200">
                      Square Cloud v2 (/v2/catalog/batch-upsert)
                    </strong>{" "}
                    and writes canonical records to Supabase scoped by{" "}
                    <code className="text-amber-400 font-mono">
                      merchant_slug = &apos;{resolvedSlug}&apos;
                    </code>
                    .
                  </>
                ) : (
                  <>
                    Leaves the Square POS register completely untouched and
                    upserts canonical menu items, size tiers, and modifiers to
                    Supabase scoped by{" "}
                    <code className="text-emerald-400 font-mono">
                      merchant_slug = &apos;{resolvedSlug}&apos;
                    </code>
                    .
                  </>
                )}
              </p>
              <button
                type="button"
                onClick={handleExecuteCanonicalSync}
                className={`px-8 py-3.5 rounded-xl font-extrabold text-sm transition shadow-lg cursor-pointer ${
                  deployMode === "square-and-sipcash"
                    ? "bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-500/20"
                    : "bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-emerald-500/20"
                }`}
              >
                {deployMode === "square-and-sipcash"
                  ? "Update Square Catalog & Publish to SipCash →"
                  : "Publish to SipCash Only (Leave POS Untouched) →"}
              </button>
            </>
          )}

          {syncState === "syncing" && (
            <div className="py-6 space-y-3">
              <div className="h-9 w-9 rounded-full border-2 border-amber-400 border-t-transparent animate-spin mx-auto"></div>
              <p className="text-sm font-bold text-amber-300 max-w-xl mx-auto">
                {syncMessage}
              </p>
              <p className="text-xs font-mono text-slate-400">
                POST /api/catalog/sync · mode=&quot;{deployMode}&quot; ·
                merchant_slug=&quot;{resolvedSlug}&quot;
              </p>
            </div>
          )}

          {syncState === "error" && (
            <div className="py-3 space-y-4 max-w-2xl mx-auto">
              <div className="h-10 w-10 rounded-full bg-rose-500/20 border border-rose-500/50 text-rose-300 flex items-center justify-center text-lg font-bold mx-auto">
                !
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-bold text-rose-300">
                  Catalog Sync Failed
                </h3>
                <p className="text-xs text-rose-200 bg-rose-950/50 border border-rose-800/70 rounded-xl p-3 font-mono text-left break-words">
                  {syncError}
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleExecuteCanonicalSync}
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition cursor-pointer"
                >
                  Retry Sync ({deployMode})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSyncState("idle");
                    setSyncError(null);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition cursor-pointer"
                >
                  Change Mode / Edit Options
                </button>
              </div>
            </div>
          )}

          {syncState === "complete" && syncSummary && (
            <div className="py-2 space-y-5">
              <div className="space-y-2">
                <div className="h-10 w-10 rounded-full bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 flex items-center justify-center text-lg font-bold mx-auto">
                  ✓
                </div>
                <h3 className="text-lg font-bold text-white">
                  Canonical Sync Complete
                </h3>
                <p className="text-xs text-emerald-300 max-w-xl mx-auto">
                  {syncMessage}
                </p>
              </div>

              {/* Live Sync Counts Breakdown */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 max-w-4xl mx-auto text-left">
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <span className="text-[10px] font-mono uppercase text-cyan-400 block">
                    Menu Items
                  </span>
                  <span className="text-lg font-black text-white">
                    {syncSummary.syncedItems ?? 0}
                  </span>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <span className="text-[10px] font-mono uppercase text-amber-400 block">
                    Mod Groups
                  </span>
                  <span className="text-lg font-black text-white">
                    {syncSummary.syncedModifierGroups ?? 0}
                  </span>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <span className="text-[10px] font-mono uppercase text-emerald-400 block">
                    Modifiers
                  </span>
                  <span className="text-lg font-black text-white">
                    {syncSummary.syncedModifiers ?? 0}
                  </span>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <span className="text-[10px] font-mono uppercase text-purple-400 block">
                    Group Links
                  </span>
                  <span className="text-lg font-black text-white">
                    {syncSummary.syncedLinks ?? 0}
                  </span>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 col-span-2 sm:col-span-1">
                  <span className="text-[10px] font-mono uppercase text-slate-400 block">
                    Square Objects
                  </span>
                  <span className="text-lg font-black text-white">
                    {syncSummary.mode === "square-and-sipcash"
                      ? syncSummary.squareObjectsUpserted ?? 0
                      : "0 (Read-Only)"}
                  </span>
                </div>
              </div>

              {Array.isArray(syncSummary.warnings) &&
                syncSummary.warnings.length > 0 && (
                  <div className="max-w-2xl mx-auto bg-amber-950/40 border border-amber-700/50 rounded-xl p-3 text-left space-y-1">
                    <p className="text-[11px] font-mono uppercase font-bold text-amber-300">
                      Sync Warnings ({syncSummary.warnings.length})
                    </p>
                    <ul className="list-disc list-inside text-xs text-amber-200/90 space-y-0.5">
                      {syncSummary.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

              <div className="flex flex-wrap justify-center gap-3 pt-1">
                <Link
                  href="/dashboard"
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition"
                >
                  Return to Master Dashboard
                </Link>
                <button
                  type="button"
                  onClick={() => setSyncState("idle")}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition cursor-pointer"
                >
                  Run Another Sync
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Sticky Footer */}
      <footer className="fixed bottom-0 inset-x-0 z-40 border-t border-slate-800 bg-slate-900/95 backdrop-blur px-6 py-3.5 shadow-2xl">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <Link
            href={`/?tab=studio&merchant=${encodeURIComponent(resolvedSlug)}`}
            className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition"
          >
            ← Back to Step 4: Ergonomics Studio
          </Link>

          <div className="flex items-center space-x-3">
            <span className="hidden sm:inline-flex items-center text-xs font-mono text-slate-400">
              Tenant:{" "}
              <strong className="text-amber-400 ml-1">{resolvedSlug}</strong>
            </span>
            <Link
              href="/dashboard"
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs transition shadow-md shadow-amber-500/20"
            >
              Return to Master Dashboard →
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
