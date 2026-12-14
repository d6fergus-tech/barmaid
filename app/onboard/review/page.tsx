"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  INTAKE_STAGE_STORAGE_KEY,
  RULES_CONFIG_STORAGE_KEY,
  toSlug,
  readSavedSessionsFromStorage,
  restoreSessionToActiveStage,
  clearActiveStageAndRulesFromStorage,
  readSanitizedPosAuthMetadata,
  removePosAuthMetadata,
  isValidAssignedMerchantSlug,
  computePipelineReadiness,
  type IntakeStageData,
  type OnboardingSession,
  type BusinessRulesConfig,
  type PosAuthRecord,
  type PosProvider,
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
  audit?: {
    auditId: string;
    timestamp: string;
    operatorIdentity: string;
    authMethod: string;
  };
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
  const [explicitUnassignedQuery, setExplicitUnassignedQuery] =
    useState<boolean>(false);

  const [deployMode, setDeployMode] = useState<DeployMode>("sipcash-only");
  const [confirmSquarePush, setConfirmSquarePush] = useState<boolean>(false);
  const [operatorSession, setOperatorSession] = useState<{
    checked: boolean;
    authenticated: boolean;
    operatorId: string | null;
  }>({
    checked: false,
    authenticated: false,
    operatorId: null,
  });
  const [serverPosStatus, setServerPosStatus] = useState<{
    checked: boolean;
    connected: boolean;
    provider: PosProvider | null;
    maskedToken: string | null;
  }>({
    checked: false,
    connected: false,
    provider: null,
    maskedToken: null,
  });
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
      const rawMerchantParam = (params.get("merchant") || "").trim();
      const queryMerchant = toSlug(rawMerchantParam);

      if (queryMerchant === "unassigned") {
        setExplicitUnassignedQuery(true);
      }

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

      const stageSlug =
        parsedStage?.storeProfile?.merchantSlug ||
        toSlug(
          parsedStage?.storeProfile?.dbaName ||
            parsedStage?.storeProfile?.legalName ||
            ""
        );
      const currentSlug =
        stageSlug ||
        (!parsedStage ? parsedRules?.merchant_slug : "") ||
        "";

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

      if (queryMerchant === "unassigned") {
        if (stageSlug && stageSlug !== "unassigned") {
          parsedStage = null;
        }
        parsedRules = null;
      }

      if (parsedStage) {
        setStageData(parsedStage);
      }
      if (parsedRules) {
        setRulesConfig(parsedRules);
      }

      const slug =
        queryMerchant === "unassigned"
          ? "unassigned"
          : parsedStage?.storeProfile?.merchantSlug ||
            toSlug(
              parsedStage?.storeProfile?.dbaName ||
                parsedStage?.storeProfile?.legalName ||
                ""
            ) ||
            (!parsedStage ? parsedRules?.merchant_slug : "") ||
            queryMerchant ||
            "unassigned";

      if (isValidAssignedMerchantSlug(slug)) {
        setPosAuth(readSanitizedPosAuthMetadata(slug));
      } else {
        setPosAuth(null);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const derivedStageSlug =
    stageData?.storeProfile?.merchantSlug ||
    toSlug(
      stageData?.storeProfile?.dbaName ||
        stageData?.storeProfile?.legalName ||
        ""
    );

  const resolvedSlug = explicitUnassignedQuery
    ? "unassigned"
    : derivedStageSlug ||
      (!stageData ? rulesConfig?.merchant_slug : "") ||
      "unassigned";

  const hasValidSlug = isValidAssignedMerchantSlug(resolvedSlug);

  // Reset explicit Square live push confirmation whenever target tenant or deploy mode changes
  useEffect(() => {
    setConfirmSquarePush(false);
  }, [deployMode, resolvedSlug]);

  const verifyLiveAuthAndPosState = useCallback(async () => {
    let isOpAuthed = false;
    try {
      const opRes = await fetch("/api/operator/session", { cache: "no-store" });
      const opData = (await opRes.json().catch(() => null)) as {
        authenticated?: boolean;
        operatorId?: string | null;
      } | null;
      isOpAuthed = Boolean(opData?.authenticated);
      setOperatorSession({
        checked: true,
        authenticated: isOpAuthed,
        operatorId:
          typeof opData?.operatorId === "string" ? opData.operatorId : null,
      });
    } catch {
      setOperatorSession((prev) => ({ ...prev, checked: true }));
    }

    if (!hasValidSlug) {
      setServerPosStatus({
        checked: true,
        connected: false,
        provider: null,
        maskedToken: null,
      });
      return;
    }

    if (!isOpAuthed) {
      setServerPosStatus({
        checked: true,
        connected: false,
        provider: null,
        maskedToken: null,
      });
      return;
    }

    try {
      const posRes = await fetch(
        `/api/pos/connect?merchant_slug=${encodeURIComponent(resolvedSlug)}`,
        { cache: "no-store" }
      );
      if (!posRes.ok) {
        setServerPosStatus({
          checked: true,
          connected: false,
          provider: null,
          maskedToken: null,
        });
        return;
      }
      const posData = (await posRes.json().catch(() => null)) as {
        connected?: boolean;
        provider?: PosProvider;
        maskedToken?: string;
      } | null;

      if (posData?.connected && (posData.provider === "square" || posData.provider === "clover")) {
        setServerPosStatus({
          checked: true,
          connected: true,
          provider: posData.provider,
          maskedToken: posData.maskedToken || posAuth?.maskedToken || "••••••••••••",
        });
      } else {
        removePosAuthMetadata(resolvedSlug);
        setPosAuth(null);
        setServerPosStatus({
          checked: true,
          connected: false,
          provider: null,
          maskedToken: null,
        });
      }
    } catch {
      setServerPosStatus((prev) => ({ ...prev, checked: true }));
    }
  }, [hasValidSlug, posAuth?.maskedToken, resolvedSlug]);

  useEffect(() => {
    void verifyLiveAuthAndPosState();
    const handleAuthChanged = () => {
      void verifyLiveAuthAndPosState();
    };
    window.addEventListener("barmaid-operator-auth-changed", handleAuthChanged);
    return () => {
      window.removeEventListener(
        "barmaid-operator-auth-changed",
        handleAuthChanged
      );
    };
  }, [verifyLiveAuthAndPosState]);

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

  const totalPublishableItems = drinksCount + retailCount;
  const livePosConnected =
    hasValidSlug &&
    serverPosStatus.connected &&
    Boolean(serverPosStatus.provider);
  const livePosProvider = livePosConnected ? serverPosStatus.provider : null;
  const liveMaskedToken = livePosConnected
    ? serverPosStatus.maskedToken || posAuth?.maskedToken || "••••••••••••"
    : null;
  const isSquareConnected = livePosConnected && livePosProvider === "square";

  const liveVerifiedPosAuth: PosAuthRecord | null =
    livePosConnected && livePosProvider
      ? posAuth && posAuth.provider === livePosProvider
        ? posAuth
        : {
            provider: livePosProvider,
            merchantSlug: resolvedSlug,
            maskedToken: liveMaskedToken || "••••••••••••",
            authMethod: "token",
            connectedAt: new Date().toISOString(),
          }
      : null;

  const readinessSnapshot = computePipelineReadiness({
    merchantSlug: resolvedSlug,
    stageData,
    rulesConfig,
    posAuth: liveVerifiedPosAuth,
    syncCompleted: syncState === "complete",
  });

  const publishBlockers: string[] = [];
  if (!hasValidSlug) {
    publishBlockers.push(
      "Merchant slug is unassigned — set DBA / Trade Name in Step 1."
    );
  }
  if (totalPublishableItems <= 0) {
    publishBlockers.push(
      "Catalog item count is 0 — stage at least 1 drink, food, or retail item in Step 1."
    );
  }
  if (deployMode === "square-and-sipcash" && !isSquareConnected) {
    publishBlockers.push(
      !operatorSession.authenticated && posAuth?.provider === "square"
        ? "Unlock Operator Session in the top bar to verify the Square POS session."
        : "Square POS is not connected — authorize Square in Step 3 or switch to SipCash Only mode."
    );
  }
  if (
    deployMode === "square-and-sipcash" &&
    isSquareConnected &&
    !confirmSquarePush
  ) {
    publishBlockers.push(
      "Confirm the live Square catalog batch-upsert checkbox below before pushing to Square POS."
    );
  }

  const canPublish =
    hasValidSlug &&
    totalPublishableItems > 0 &&
    (deployMode === "sipcash-only" ||
      (isSquareConnected && confirmSquarePush)) &&
    syncState !== "syncing";

  const handleFastSwitchClient = (val: string) => {
    setSyncState("idle");
    setSyncError(null);
    setSyncSummary(null);
    setConfirmSquarePush(false);
    setExplicitUnassignedQuery(false);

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
      setPosAuth(readSanitizedPosAuthMetadata(nextSlug));
      router.replace(
        `/onboard/review?merchant=${encodeURIComponent(nextSlug)}`
      );
    }
  };

  const handleExecuteCanonicalSync = async () => {
    setSyncError(null);
    setSyncSummary(null);

    if (!hasValidSlug) {
      setSyncState("error");
      setSyncError(
        "Cannot deploy with an unassigned merchant_slug. Return to Step 1 (Document Intake) and set the shop's DBA / Trade Name first."
      );
      return;
    }

    if (totalPublishableItems <= 0) {
      setSyncState("error");
      setSyncError(
        "Cannot deploy an empty catalog (0 items). Stage at least 1 drink, food, or retail item in Step 1 first."
      );
      return;
    }

    if (deployMode === "square-and-sipcash" && !isSquareConnected) {
      setSyncState("error");
      setSyncError(
        "Square POS must be actively connected in Step 3 before running Full Square Update + SipCash Sync."
      );
      return;
    }

    if (deployMode === "square-and-sipcash" && !confirmSquarePush) {
      setSyncState("error");
      setSyncError(
        "Explicit Square live push confirmation is required before modifying the shop's Square POS catalog."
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

  const posSnapshotStatus = (() => {
    if (
      !operatorSession.checked ||
      (hasValidSlug && operatorSession.authenticated && !serverPosStatus.checked)
    ) {
      return {
        label: "Verifying POS Session...",
        tone: "slate" as const,
      };
    }
    if (livePosConnected && livePosProvider) {
      const providerName =
        livePosProvider === "clover" ? "Clover POS" : "Square POS";
      const snapshotDetail = posAuth?.catalogSnapshot
        ? ` · ${posAuth.catalogSnapshot.itemsCount} Live Items`
        : "";
      return {
        label: `${providerName} Verified (${liveMaskedToken}${snapshotDetail})`,
        tone: "emerald" as const,
      };
    }
    if (!operatorSession.authenticated) {
      return {
        label: posAuth
          ? "Pending Operator Unlock"
          : "Not Connected (Pending Operator Unlock)",
        tone: "amber" as const,
      };
    }
    if (deployMode === "square-and-sipcash") {
      return {
        label: "Not Connected (Square Auth Required)",
        tone: "rose" as const,
      };
    }
    return {
      label: "Not Connected (SipCash-Only Safe Mode)",
      tone: "slate" as const,
    };
  })();

  const posSnapshotBadgeClasses =
    posSnapshotStatus.tone === "emerald"
      ? "bg-emerald-950/80 border-emerald-700/60 text-emerald-300"
      : posSnapshotStatus.tone === "amber"
      ? "bg-amber-950/70 border-amber-700/60 text-amber-300"
      : posSnapshotStatus.tone === "rose"
      ? "bg-rose-950/70 border-rose-700/60 text-rose-300"
      : "bg-slate-900 border-slate-700 text-slate-300";

  const posSnapshotDotClasses =
    posSnapshotStatus.tone === "emerald"
      ? "bg-emerald-400 animate-pulse"
      : posSnapshotStatus.tone === "amber"
      ? "bg-amber-400"
      : posSnapshotStatus.tone === "rose"
      ? "bg-rose-400"
      : "bg-slate-500";

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans pb-24">
      <PipelineHeader
        activeStep={5}
        merchantSlug={resolvedSlug}
        merchantDba={resolvedDba}
        savedSessions={savedSessions}
        onSwitchClient={handleFastSwitchClient}
        subtitle="Step 5: Review & Canonical Cloud Sync"
        stepStatuses={readinessSnapshot.stepStatuses}
        rightSlot={
          <div
            className={`rounded-full px-3 py-1 text-xs font-mono border flex items-center space-x-1.5 ${posSnapshotBadgeClasses}`}
          >
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${posSnapshotDotClasses}`}
            />
            <span>POS SNAPSHOT: {posSnapshotStatus.label}</span>
          </div>
        }
      />

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-mono uppercase text-amber-400">
                Final Pipeline Stage
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11px] font-mono ${posSnapshotBadgeClasses}`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${posSnapshotDotClasses}`}
                />
                <span>POS SNAPSHOT: {posSnapshotStatus.label}</span>
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white mt-1">
              Step 5: Review &amp; Canonical Sync (
              {hasValidSlug ? resolvedSlug : "unassigned — blocked"})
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
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <h2 className="text-base font-bold text-white">
                Store Identity &amp; Tenant Scope
              </h2>
              <span
                className={`text-[10px] font-mono uppercase font-bold px-2 py-0.5 rounded border ${
                  hasValidSlug && totalPublishableItems > 0
                    ? "bg-emerald-950/70 border-emerald-700/60 text-emerald-300"
                    : "bg-rose-950/70 border-rose-700/60 text-rose-300"
                }`}
              >
                {!hasValidSlug
                  ? "Blocked: Unassigned Slug"
                  : totalPublishableItems <= 0
                  ? "Blocked: 0 Catalog Items"
                  : "Ready to Provision"}
              </span>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">DBA / Trade Name:</span>
                <span
                  className={`font-bold ${
                    hasValidSlug ? "text-white" : "text-rose-300"
                  }`}
                >
                  {hasValidSlug ? resolvedDba : "Unassigned — Set in Step 1"}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">Legal Entity Name:</span>
                <span className="font-medium text-slate-200">
                  {resolvedLegal}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">Canonical merchant_slug:</span>
                <span
                  className={`font-mono font-bold text-right ${
                    hasValidSlug ? "text-amber-400" : "text-rose-400"
                  }`}
                >
                  {hasValidSlug
                    ? resolvedSlug
                    : "Unassigned — Select or Create Merchant Slug First"}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">Provisioning Status:</span>
                {!hasValidSlug ? (
                  <span className="font-mono font-semibold text-rose-400 text-right">
                    Blocked (Unassigned — Select or Create Merchant Slug First)
                  </span>
                ) : totalPublishableItems <= 0 ? (
                  <span className="font-mono font-semibold text-amber-300 text-right">
                    Blocked (Stage Catalog Items in Step 1 First)
                  </span>
                ) : (
                  <span className="font-mono font-semibold text-emerald-400 text-right">
                    Ready to Provision ({resolvedSlug})
                  </span>
                )}
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">POS Snapshot:</span>
                <span
                  className={`font-mono text-right ${
                    posSnapshotStatus.tone === "emerald"
                      ? "text-emerald-400"
                      : posSnapshotStatus.tone === "amber"
                      ? "text-amber-300"
                      : posSnapshotStatus.tone === "rose"
                      ? "text-rose-400"
                      : "text-slate-400"
                  }`}
                >
                  {posSnapshotStatus.label}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">Studio Grid Layout:</span>
                <span className="font-mono text-slate-200">
                  {studioTileCount > 0
                    ? `${studioTileCount} Assigned Tiles (${
                        rulesConfig?.activeLayoutTemplate || "FAST-CASH"
                      })`
                    : "0 Assigned Tiles (Canonical Order)"}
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

        {/* Truthful Pre-Flight Deployment Checklist */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-base font-bold text-white">
                Pre-Flight Deployment Checklist
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Live readiness gates evaluated against your staged catalog,
                tenant slug, operator session, and selected POS sync target.
              </p>
            </div>
            <span
              className={`text-[11px] font-mono font-bold px-2.5 py-1 rounded-lg border ${
                canPublish
                  ? "bg-emerald-950/70 border-emerald-700/60 text-emerald-300"
                  : "bg-rose-950/60 border-rose-700/60 text-rose-300"
              }`}
            >
              {canPublish
                ? "✓ Pre-Flight Passed"
                : `✕ ${publishBlockers.length} Gate${
                    publishBlockers.length === 1 ? "" : "s"
                  } Blocking Publish`}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {/* Gate 1: Merchant Slug */}
            <div
              className={`rounded-xl p-3.5 border ${
                hasValidSlug
                  ? "bg-emerald-950/25 border-emerald-800/60"
                  : "bg-rose-950/35 border-rose-800/70"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono uppercase text-slate-400">
                  1. Merchant Slug
                </span>
                <span
                  className={`h-5 w-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    hasValidSlug
                      ? "bg-emerald-500 text-slate-950"
                      : "bg-rose-500 text-slate-950"
                  }`}
                >
                  {hasValidSlug ? "✓" : "✕"}
                </span>
              </div>
              <p
                className={`font-mono font-bold mt-1.5 ${
                  hasValidSlug ? "text-emerald-300" : "text-rose-300"
                }`}
              >
                {hasValidSlug
                  ? resolvedSlug
                  : "Unassigned — Select or Create Merchant Slug First"}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {hasValidSlug ? (
                  `Ready to provision '${resolvedSlug}'.`
                ) : (
                  <Link
                    href="/onboard/intake"
                    className="text-amber-400 hover:underline font-semibold"
                  >
                    Set DBA / Slug in Step 1 →
                  </Link>
                )}
              </p>
            </div>

            {/* Gate 2: Catalog Item Count */}
            <div
              className={`rounded-xl p-3.5 border ${
                totalPublishableItems > 0
                  ? "bg-emerald-950/25 border-emerald-800/60"
                  : "bg-rose-950/35 border-rose-800/70"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono uppercase text-slate-400">
                  2. Catalog Items
                </span>
                <span
                  className={`h-5 w-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    totalPublishableItems > 0
                      ? "bg-emerald-500 text-slate-950"
                      : "bg-rose-500 text-slate-950"
                  }`}
                >
                  {totalPublishableItems > 0 ? "✓" : "✕"}
                </span>
              </div>
              <p
                className={`font-mono font-bold mt-1.5 ${
                  totalPublishableItems > 0
                    ? "text-emerald-300"
                    : "text-rose-300"
                }`}
              >
                {totalPublishableItems} Publishable{" "}
                {totalPublishableItems === 1 ? "Item" : "Items"}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {totalPublishableItems > 0 ? (
                  `${drinksCount} drinks/food + ${retailCount} retail`
                ) : (
                  <Link
                    href={`/onboard/intake?merchant=${encodeURIComponent(
                      resolvedSlug
                    )}`}
                    className="text-amber-400 hover:underline font-semibold"
                  >
                    Stage items in Step 1 →
                  </Link>
                )}
              </p>
            </div>

            {/* Gate 3: POS Connection */}
            <div
              className={`rounded-xl p-3.5 border ${
                deployMode === "square-and-sipcash"
                  ? isSquareConnected
                    ? "bg-emerald-950/25 border-emerald-800/60"
                    : "bg-rose-950/35 border-rose-800/70"
                  : livePosConnected
                  ? "bg-emerald-950/25 border-emerald-800/60"
                  : "bg-slate-950/80 border-slate-800"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono uppercase text-slate-400">
                  3. POS Connection
                </span>
                <span
                  className={`h-5 w-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    deployMode === "square-and-sipcash"
                      ? isSquareConnected
                        ? "bg-emerald-500 text-slate-950"
                        : "bg-rose-500 text-slate-950"
                      : livePosConnected
                      ? "bg-emerald-500 text-slate-950"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {deployMode === "square-and-sipcash"
                    ? isSquareConnected
                      ? "✓"
                      : "✕"
                    : livePosConnected
                    ? "✓"
                    : "○"}
                </span>
              </div>
              <p
                className={`font-mono font-bold mt-1.5 ${
                  deployMode === "square-and-sipcash"
                    ? isSquareConnected
                      ? "text-emerald-300"
                      : "text-rose-300"
                    : livePosConnected
                    ? "text-emerald-300"
                    : "text-slate-300"
                }`}
              >
                {isSquareConnected
                  ? `Square (${liveMaskedToken})`
                  : livePosConnected
                  ? `${livePosProvider?.toUpperCase()} (${liveMaskedToken})`
                  : "Not Connected"}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {deployMode === "square-and-sipcash" ? (
                  isSquareConnected ? (
                    "Verified for Square v2 batch upsert."
                  ) : (
                    <Link
                      href={`/onboard/connect?merchant=${encodeURIComponent(
                        resolvedSlug
                      )}`}
                      className="text-amber-400 hover:underline font-semibold"
                    >
                      Connect Square in Step 3 →
                    </Link>
                  )
                ) : (
                  "Optional in SipCash-Only mode."
                )}
              </p>
            </div>

            {/* Gate 4: Operator Auth */}
            <div
              className={`rounded-xl p-3.5 border ${
                operatorSession.authenticated
                  ? "bg-emerald-950/25 border-emerald-800/60"
                  : "bg-amber-950/35 border-amber-800/70"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono uppercase text-slate-400">
                  4. Operator Session
                </span>
                <span
                  className={`h-5 w-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    operatorSession.authenticated
                      ? "bg-emerald-500 text-slate-950"
                      : "bg-amber-500 text-slate-950"
                  }`}
                >
                  {operatorSession.authenticated ? "✓" : "!"}
                </span>
              </div>
              <p
                className={`font-mono font-bold mt-1.5 ${
                  operatorSession.authenticated
                    ? "text-emerald-300"
                    : "text-amber-300"
                }`}
              >
                {operatorSession.authenticated
                  ? `Unlocked (${operatorSession.operatorId || "operator"})`
                  : !operatorSession.checked
                  ? "Checking..."
                  : "Session Locked"}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {operatorSession.authenticated
                  ? "Authorized for /api/catalog/sync."
                  : "Unlock via top bar before sync."}
              </p>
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
            <span
              className={`text-[11px] font-mono px-2.5 py-1 rounded-lg border ${
                hasValidSlug
                  ? "bg-slate-950 border-slate-800 text-amber-400"
                  : "bg-rose-950/60 border-rose-800/70 text-rose-300"
              }`}
            >
              {hasValidSlug
                ? `Scope Ready: merchant_slug = '${resolvedSlug}'`
                : "Blocked: Unassigned — Select or Create Merchant Slug First"}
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
                {!hasValidSlug ? (
                  <span className="text-rose-300 font-mono">
                    Provisioning blocked — Unassigned: select or create a valid{" "}
                    <code>merchant_slug</code> in Step 1 before running catalog
                    sync.
                  </span>
                ) : deployMode === "square-and-sipcash" ? (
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
              {deployMode === "square-and-sipcash" && (
                <div className="max-w-xl mx-auto text-left bg-amber-950/40 border border-amber-500/50 rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono uppercase font-bold text-amber-300">
                      Explicit Square Live Write Confirmation Required
                    </span>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded ${
                        isSquareConnected
                          ? "bg-emerald-950/80 text-emerald-300 border border-emerald-700/60"
                          : "bg-rose-950/80 text-rose-300 border border-rose-700/60"
                      }`}
                    >
                      {isSquareConnected
                        ? `Square Connected (${liveMaskedToken})`
                        : "Square Not Connected"}
                    </span>
                  </div>
                  <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={confirmSquarePush}
                      disabled={!isSquareConnected}
                      onChange={(e) => setConfirmSquarePush(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-amber-400 bg-slate-950 text-amber-500 focus:ring-amber-500 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    />
                    <span className="leading-relaxed">
                      I explicitly confirm pushing{" "}
                      <strong className="text-white">
                        {totalPublishableItems} catalog items
                      </strong>{" "}
                      and{" "}
                      <strong className="text-white">
                        {modifiersCount} modifiers
                      </strong>{" "}
                      to live{" "}
                      <strong className="text-amber-300">
                        Square Cloud v2
                      </strong>{" "}
                      for{" "}
                      <code className="font-mono text-amber-300">
                        {resolvedSlug}
                      </code>
                      .
                    </span>
                  </label>
                </div>
              )}

              {publishBlockers.length > 0 && (
                <div
                  role="alert"
                  className="max-w-xl mx-auto text-left bg-rose-950/40 border border-rose-800/70 rounded-xl p-3.5 space-y-1.5"
                >
                  <p className="text-[11px] font-mono uppercase font-bold text-rose-300">
                    Publish Disabled — Complete Required Guardrails:
                  </p>
                  <ul className="list-disc list-inside text-xs text-rose-200/90 space-y-0.5">
                    {publishBlockers.map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}

              <button
                type="button"
                disabled={!canPublish}
                onClick={handleExecuteCanonicalSync}
                className={`px-8 py-3.5 rounded-xl font-extrabold text-sm transition shadow-lg ${
                  !canPublish
                    ? "bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed shadow-none"
                    : deployMode === "square-and-sipcash"
                    ? "bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-500/20 cursor-pointer"
                    : "bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-emerald-500/20 cursor-pointer"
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
                  disabled={!canPublish}
                  onClick={handleExecuteCanonicalSync}
                  className={`px-5 py-2.5 rounded-xl font-bold text-xs transition ${
                    canPublish
                      ? "bg-amber-500 hover:bg-amber-400 text-slate-950 cursor-pointer"
                      : "bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed"
                  }`}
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

                {syncSummary.audit && (
                  <div className="max-w-2xl mx-auto bg-slate-950/90 border border-slate-800 rounded-xl px-4 py-2.5 text-[11px] font-mono text-slate-400 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Audit:{" "}
                      <strong className="text-emerald-400">
                        {syncSummary.audit.auditId}
                      </strong>
                    </span>
                    <span>
                      Operator:{" "}
                      <strong className="text-slate-200">
                        {syncSummary.audit.operatorIdentity}
                      </strong>
                    </span>
                    <span>{syncSummary.audit.timestamp}</span>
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
              <strong
                className={`ml-1 ${
                  hasValidSlug ? "text-amber-400" : "text-rose-400"
                }`}
              >
                {hasValidSlug
                  ? resolvedSlug
                  : "Unassigned (Blocked)"}
              </strong>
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
