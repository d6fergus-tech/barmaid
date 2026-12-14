import type { SupabaseClient } from "@supabase/supabase-js";

export interface CatalogSyncAuditCounts {
  inputStagedItems: number;
  inputRetailItems: number;
  inputModifiers: number;
  syncedItems: number;
  syncedModifierGroups: number;
  syncedModifiers: number;
  syncedLinks: number;
  squareObjectsUpserted: number;
  warningsCount: number;
}

export interface CatalogSyncAuditEntry {
  auditId: string;
  event: "barmaid.catalog.sync";
  timestamp: string;
  operatorIdentity: string;
  authMethod: "session_cookie" | "header_key";
  merchantSlug: string;
  merchantId: string | null;
  mode: "sipcash-only" | "square-and-sipcash";
  status: "success" | "rejected" | "error";
  counts: CatalogSyncAuditCounts;
  reason?: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __barmaidAuditRingBuffer: CatalogSyncAuditEntry[] | undefined;
}

const MAX_AUDIT_BUFFER = 100;

function getAuditBuffer(): CatalogSyncAuditEntry[] {
  if (!globalThis.__barmaidAuditRingBuffer) {
    globalThis.__barmaidAuditRingBuffer = [];
  }
  return globalThis.__barmaidAuditRingBuffer;
}

/**
 * Records a strictly non-secret audit log entry for catalog sync operations.
 * Emits structured JSON to server stdout, appends to an in-memory ring buffer,
 * and performs a best-effort insert into `public.barmaid_audit_logs` if present.
 */
export async function recordCatalogSyncAuditLog(params: {
  operatorIdentity: string;
  authMethod: "session_cookie" | "header_key";
  merchantSlug: string;
  merchantId: string | null;
  mode: "sipcash-only" | "square-and-sipcash";
  status: "success" | "rejected" | "error";
  counts: CatalogSyncAuditCounts;
  reason?: string;
  supabaseAdmin?: SupabaseClient | null;
}): Promise<CatalogSyncAuditEntry> {
  if (typeof window !== "undefined") {
    throw new Error("audit-log is server-only.");
  }

  const entry: CatalogSyncAuditEntry = {
    auditId: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    event: "barmaid.catalog.sync",
    timestamp: new Date().toISOString(),
    operatorIdentity: params.operatorIdentity.slice(0, 64),
    authMethod: params.authMethod,
    merchantSlug: params.merchantSlug.slice(0, 64),
    merchantId: params.merchantId,
    mode: params.mode,
    status: params.status,
    counts: {
      inputStagedItems: Math.max(0, Math.trunc(params.counts.inputStagedItems)),
      inputRetailItems: Math.max(0, Math.trunc(params.counts.inputRetailItems)),
      inputModifiers: Math.max(0, Math.trunc(params.counts.inputModifiers)),
      syncedItems: Math.max(0, Math.trunc(params.counts.syncedItems)),
      syncedModifierGroups: Math.max(
        0,
        Math.trunc(params.counts.syncedModifierGroups)
      ),
      syncedModifiers: Math.max(0, Math.trunc(params.counts.syncedModifiers)),
      syncedLinks: Math.max(0, Math.trunc(params.counts.syncedLinks)),
      squareObjectsUpserted: Math.max(
        0,
        Math.trunc(params.counts.squareObjectsUpserted)
      ),
      warningsCount: Math.max(0, Math.trunc(params.counts.warningsCount)),
    },
    ...(params.reason ? { reason: params.reason.slice(0, 180) } : {}),
  };

  // 1. Append to bounded server memory ring buffer
  const buffer = getAuditBuffer();
  buffer.unshift(entry);
  if (buffer.length > MAX_AUDIT_BUFFER) {
    buffer.length = MAX_AUDIT_BUFFER;
  }

  // 2. Emit structured non-secret JSON audit event to server logs
  console.info("[BARMAID_AUDIT]", JSON.stringify(entry));

  // 3. Best-effort persistence to Supabase `barmaid_audit_logs` if table exists
  if (params.supabaseAdmin) {
    try {
      await params.supabaseAdmin.from("barmaid_audit_logs").insert({
        audit_id: entry.auditId,
        event_type: entry.event,
        operator_identity: entry.operatorIdentity,
        auth_method: entry.authMethod,
        merchant_slug: entry.merchantSlug,
        merchant_id: entry.merchantId,
        deploy_mode: entry.mode,
        status: entry.status,
        counts: entry.counts,
        reason: entry.reason ?? null,
        created_at: entry.timestamp,
      });
    } catch {
      // Optional audit table may not be provisioned yet; stdout + memory audit already recorded
    }
  }

  return entry;
}

export function getRecentCatalogSyncAuditLogs(): CatalogSyncAuditEntry[] {
  return [...getAuditBuffer()];
}
