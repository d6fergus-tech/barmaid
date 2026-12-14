"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  isValidAssignedMerchantSlug,
  readPipelineReadinessFromStorage,
  removePosAuthMetadata,
  type OnboardingSession,
  type PipelineStepStatus,
} from "@/app/lib/pipeline-store";
import OperatorAuthBadge from "@/app/components/OperatorAuthBadge";

export type PipelineStepNumber = 1 | 2 | 3 | 4 | 5;

export interface PipelineHeaderProps {
  activeStep: PipelineStepNumber;
  merchantSlug: string;
  merchantDba: string;
  savedSessions?: OnboardingSession[];
  onSwitchClient?: (slugOrNew: string) => void;
  onNavigateStep?: (targetStep: PipelineStepNumber, defaultHref: string) => void;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  stepStatuses?: Partial<Record<PipelineStepNumber, PipelineStepStatus>>;
}

interface StepDefinition {
  step: PipelineStepNumber;
  shortLabel: string;
  fullLabel: string;
  buildHref: (slug: string) => string;
}

const PIPELINE_STEPS: StepDefinition[] = [
  {
    step: 1,
    shortLabel: "Step 1: Document Intake",
    fullLabel: "Step 1: Document Intake",
    buildHref: (slug) =>
      `/onboard/intake?merchant=${encodeURIComponent(slug || "unassigned")}`,
  },
  {
    step: 2,
    shortLabel: "Step 2: Business Rules",
    fullLabel: "Step 2: Business Rules",
    buildHref: (slug) =>
      `/onboard/rules?merchant=${encodeURIComponent(slug || "unassigned")}`,
  },
  {
    step: 3,
    shortLabel: "Step 3: POS Connect",
    fullLabel: "Step 3: POS Connect",
    buildHref: (slug) =>
      `/onboard/connect?merchant=${encodeURIComponent(slug || "unassigned")}`,
  },
  {
    step: 4,
    shortLabel: "Step 4: Ergonomics Studio",
    fullLabel: "Step 4: Ergonomics Studio",
    buildHref: (slug) =>
      `/?tab=studio&merchant=${encodeURIComponent(slug || "unassigned")}`,
  },
  {
    step: 5,
    shortLabel: "Step 5: Review & Deploy",
    fullLabel: "Step 5: Review & Deploy",
    buildHref: (slug) =>
      `/onboard/review?merchant=${encodeURIComponent(slug || "unassigned")}`,
  },
];

export default function PipelineHeader({
  activeStep,
  merchantSlug,
  merchantDba,
  savedSessions = [],
  onSwitchClient,
  onNavigateStep,
  subtitle = "Unified 5-Step POS Optimization & Canonical Catalog Pipeline",
  rightSlot,
  stepStatuses,
}: PipelineHeaderProps) {
  const normalizedSlug =
    merchantSlug && merchantSlug.trim() ? merchantSlug.trim() : "unassigned";
  const hasValidSlug = isValidAssignedMerchantSlug(normalizedSlug);
  const displayDba =
    merchantDba && merchantDba.trim()
      ? merchantDba.trim()
      : hasValidSlug
      ? normalizedSlug
      : "Unassigned Client";

  const [hydratedStatuses, setHydratedStatuses] = useState<
    Record<PipelineStepNumber, PipelineStepStatus>
  >({
    1: "pending",
    2: "pending",
    3: "pending",
    4: "pending",
    5: "pending",
  });

  useEffect(() => {
    let cancelled = false;

    const refreshFromStorage = () => {
      const snapshot = readPipelineReadinessFromStorage(normalizedSlug);
      if (!cancelled) {
        setHydratedStatuses(snapshot.stepStatuses);
      }
      return snapshot;
    };

    const initialSnapshot = refreshFromStorage();

    // Cross-check live server POS vault so expired/unauthenticated sessions never show a false green Step 3 checkmark
    if (
      hasValidSlug &&
      initialSnapshot.posConnected &&
      stepStatuses?.[3] === undefined
    ) {
      fetch(
        `/api/pos/connect?merchant_slug=${encodeURIComponent(normalizedSlug)}`
      )
        .then(async (res) => {
          if (cancelled) return;
          if (res.status === 401 || res.status === 403) {
            setHydratedStatuses((prev) => ({ ...prev, 3: "pending" }));
            return;
          }
          if (res.ok) {
            const data = (await res.json().catch(() => null)) as {
              connected?: boolean;
            } | null;
            if (data && data.connected === false) {
              removePosAuthMetadata(normalizedSlug);
              setHydratedStatuses((prev) => ({ ...prev, 3: "pending" }));
            }
          }
        })
        .catch(() => {
          // Keep non-secret storage snapshot on transient network hiccups
        });
    }

    const handleStorage = () => {
      refreshFromStorage();
    };
    window.addEventListener("storage", handleStorage);
    window.addEventListener("barmaid-operator-auth-changed", handleStorage);
    return () => {
      cancelled = true;
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(
        "barmaid-operator-auth-changed",
        handleStorage
      );
    };
  }, [normalizedSlug, hasValidSlug, activeStep, stepStatuses]);

  return (
    <div className="sticky top-0 z-50">
      {/* Top Command Utility Bar */}
      <div className="border-b border-slate-800/80 bg-slate-950/95 backdrop-blur px-6 py-2">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <Link
              href="/dashboard"
              className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 hover:border-amber-500/50 text-amber-400 hover:text-amber-300 text-xs font-bold transition flex items-center space-x-1.5 shadow-sm"
            >
              <span>← Master Dashboard</span>
            </Link>

            <div className="hidden sm:flex items-center space-x-2">
              <div className="h-6 w-6 rounded-md bg-amber-500 flex items-center justify-center font-black text-slate-950 text-xs shadow-sm">
                B
              </div>
              <span className="font-extrabold tracking-tight text-sm text-white">
                BarMaid
              </span>
              <span className="text-[11px] text-slate-500 font-mono hidden md:inline">
                • {subtitle}
              </span>
            </div>
          </div>

          {/* Center Badge: Active Client DBA & Slug */}
          <div
            className={`rounded-full px-3.5 py-1 flex items-center space-x-2 shadow-inner border ${
              hasValidSlug
                ? "bg-slate-900/90 border-slate-800"
                : "bg-rose-950/40 border-rose-800/60"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                hasValidSlug ? "bg-amber-400" : "bg-rose-400"
              }`}
            />
            <span className="text-xs font-bold text-white">{displayDba}</span>
            <span
              className={`text-xs font-mono ${
                hasValidSlug ? "text-amber-400" : "text-rose-300"
              }`}
            >
              ({normalizedSlug})
            </span>
          </div>

          {/* Right Fast Switcher & Optional Page Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <OperatorAuthBadge />
            {onSwitchClient && (
              <div className="flex items-center space-x-1.5 bg-slate-900 border border-slate-800 rounded-xl px-2.5 py-1">
                <span className="text-amber-400 text-xs" aria-hidden="true">
                  📁
                </span>
                <select
                  aria-label="Fast switch client folder"
                  value={
                    savedSessions.some(
                      (s) =>
                        s.storeProfile.merchantSlug === normalizedSlug ||
                        s.id === normalizedSlug
                    )
                      ? normalizedSlug
                      : ""
                  }
                  onChange={(e) => onSwitchClient(e.target.value)}
                  className="bg-slate-900 text-xs font-semibold text-slate-200 focus:outline-none cursor-pointer pr-1"
                >
                  <option value="">
                    {normalizedSlug !== "unassigned"
                      ? `Active: ${displayDba}`
                      : "Switch Client Folder..."}
                  </option>
                  {savedSessions.map((s) => {
                    const slug = s.storeProfile.merchantSlug || s.id;
                    const label =
                      s.storeProfile.dbaName ||
                      s.storeProfile.legalName ||
                      slug;
                    return (
                      <option key={s.id} value={slug}>
                        {label} ({slug})
                      </option>
                    );
                  })}
                  <option value="__new__">+ New Client Folder</option>
                </select>
              </div>
            )}
            {rightSlot}
          </div>
        </div>
      </div>

      {/* Unified 5-Step Pipeline Stepper Bar */}
      <header className="border-b border-slate-800 bg-slate-900/95 backdrop-blur px-6 py-3 shadow-md">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3 overflow-x-auto">
          <nav
            aria-label="5-Step Onboarding & Studio Pipeline"
            className="flex items-center space-x-1.5 sm:space-x-2 text-xs font-semibold min-w-max"
          >
            {PIPELINE_STEPS.map((item, idx) => {
              const isCurrent = item.step === activeStep;
              const resolvedStatus: PipelineStepStatus =
                stepStatuses?.[item.step] ?? hydratedStatuses[item.step];
              const isCompleted = !isCurrent && resolvedStatus === "complete";
              const needsAttention =
                !isCurrent &&
                resolvedStatus === "attention" &&
                item.step < activeStep;
              const href = item.buildHref(normalizedSlug);

              const pillClasses = isCurrent
                ? "bg-amber-500 text-slate-950 font-extrabold shadow-md shadow-amber-500/20 border border-amber-400"
                : isCompleted
                ? "bg-emerald-950/70 border border-emerald-700/60 text-emerald-300 hover:bg-emerald-900/60 hover:text-emerald-200"
                : needsAttention
                ? "bg-rose-950/50 border border-rose-700/60 text-rose-300 hover:bg-rose-900/50 hover:text-rose-200"
                : "bg-slate-950/80 border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700";

              const badgeClasses = isCurrent
                ? "bg-slate-950 text-amber-400 font-mono font-bold"
                : isCompleted
                ? "bg-emerald-500 text-slate-950 font-bold"
                : needsAttention
                ? "bg-rose-500 text-slate-950 font-bold"
                : "bg-slate-800 text-slate-400 font-mono";

              const badgeSymbol = isCompleted
                ? "✓"
                : needsAttention
                ? "!"
                : item.step;

              const statusTitle = isCurrent
                ? `${item.fullLabel} (Current Step)`
                : isCompleted
                ? `${item.fullLabel} (Verified)`
                : needsAttention
                ? `${item.fullLabel} (Incomplete — Missing Merchant Slug or Catalog Items)`
                : `${item.fullLabel} (Pending)`;

              return (
                <React.Fragment key={item.step}>
                  {idx > 0 && (
                    <span
                      className={`font-mono text-xs select-none ${
                        isCompleted || isCurrent
                          ? "text-amber-500/70"
                          : "text-slate-700"
                      }`}
                      aria-hidden="true"
                    >
                      →
                    </span>
                  )}

                  {onNavigateStep ? (
                    <button
                      type="button"
                      onClick={() => onNavigateStep(item.step, href)}
                      aria-current={isCurrent ? "step" : undefined}
                      title={statusTitle}
                      className={`flex items-center space-x-2 px-3 py-1.5 rounded-xl transition cursor-pointer ${pillClasses}`}
                    >
                      <span
                        className={`h-5 w-5 rounded-full flex items-center justify-center text-[11px] shrink-0 ${badgeClasses}`}
                      >
                        {badgeSymbol}
                      </span>
                      <span className="whitespace-nowrap">
                        {item.shortLabel}
                      </span>
                    </button>
                  ) : (
                    <Link
                      href={href}
                      aria-current={isCurrent ? "step" : undefined}
                      title={statusTitle}
                      className={`flex items-center space-x-2 px-3 py-1.5 rounded-xl transition ${pillClasses}`}
                    >
                      <span
                        className={`h-5 w-5 rounded-full flex items-center justify-center text-[11px] shrink-0 ${badgeClasses}`}
                      >
                        {badgeSymbol}
                      </span>
                      <span className="whitespace-nowrap">
                        {item.shortLabel}
                      </span>
                    </Link>
                  )}
                </React.Fragment>
              );
            })}
          </nav>

          <span className="hidden xl:inline-flex items-center px-2.5 py-1 rounded-md bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-400 shrink-0">
            Step {activeStep} of 5
          </span>
        </div>
      </header>
    </div>
  );
}

