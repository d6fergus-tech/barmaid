import crypto from "crypto";
import type { NextResponse } from "next/server";
import type { PosProvider } from "@/app/lib/pipeline-store";

export const EPHEMERAL_POS_VAULT_COOKIE = "barmaid_pos_vault";
const POS_TOKEN_TTL_MS = 1000 * 60 * 60 * 2; // 2-hour ephemeral window

interface EphemeralPosEntry {
  provider: PosProvider;
  merchantSlug: string;
  accessToken: string;
  maskedToken: string;
  operatorId: string;
  expiresAtMs: number;
}

interface EncryptedVaultCookiePayload {
  entries: Record<
    string,
    {
      provider: PosProvider;
      accessToken: string;
      maskedToken: string;
      operatorId: string;
      expiresAtMs: number;
    }
  >;
}

declare global {
  // eslint-disable-next-line no-var
  var __barmaidEphemeralPosTokens: Map<string, EphemeralPosEntry> | undefined;
}

function getMemoryStore(): Map<string, EphemeralPosEntry> {
  if (!globalThis.__barmaidEphemeralPosTokens) {
    globalThis.__barmaidEphemeralPosTokens = new Map();
  }
  return globalThis.__barmaidEphemeralPosTokens;
}

/**
 * Masks a bearer token for safe UI display without exposing secret material.
 */
export function maskPosToken(rawToken: string): string {
  const clean = (rawToken || "").trim();
  if (!clean) return "••••••••";
  if (clean.length <= 10) {
    return "••••••••••••";
  }
  const suffix = clean.slice(-4);
  return `••••••••••••${suffix}`;
}

function deriveVaultKey(): Buffer | null {
  const secret = process.env.BARMAID_OPERATOR_SECRET?.trim();
  if (!secret || secret.length < 12) return null;
  return crypto
    .createHash("sha256")
    .update(`barmaid-ephemeral-pos-vault-v1:${secret}`, "utf8")
    .digest();
}

function encryptVaultPayload(payload: EncryptedVaultCookiePayload): string | null {
  const key = deriveVaultKey();
  if (!key) return null;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString("base64url")}.${authTag.toString(
    "base64url"
  )}.${encrypted.toString("base64url")}`;
}

function decryptVaultPayload(rawCookie: string): EncryptedVaultCookiePayload | null {
  const key = deriveVaultKey();
  if (!key) return null;

  const parts = rawCookie.split(".");
  if (parts.length !== 3) return null;

  try {
    const iv = Buffer.from(parts[0], "base64url");
    const authTag = Buffer.from(parts[1], "base64url");
    const ciphertext = Buffer.from(parts[2], "base64url");
    if (iv.length !== 12 || authTag.length !== 16) return null;

    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    const parsed = JSON.parse(
      decrypted.toString("utf8")
    ) as EncryptedVaultCookiePayload;

    if (!parsed || typeof parsed.entries !== "object" || !parsed.entries) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function readRawCookieFromRequest(
  request: Request,
  cookieName: string
): string | null {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    if (k === cookieName) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

function makeStoreKey(operatorId: string, merchantSlug: string): string {
  return `${operatorId.toLowerCase()}::${merchantSlug.toLowerCase()}`;
}

/**
 * Stores a merchant's POS token ephemerally on the server (in-memory TTL vault +
 * AES-256-GCM encrypted HttpOnly cookie scoped to `/api`) and never logs or returns the raw token.
 */
export function bindEphemeralPosToken(params: {
  request: Request;
  response: NextResponse;
  operatorId: string;
  merchantSlug: string;
  provider: PosProvider;
  accessToken: string;
}): { maskedToken: string; expiresAt: string } {
  if (typeof window !== "undefined") {
    throw new Error("pos-token-store is server-only.");
  }

  const now = Date.now();
  const expiresAtMs = now + POS_TOKEN_TTL_MS;
  const maskedToken = maskPosToken(params.accessToken);
  const slugKey = params.merchantSlug.trim().toLowerCase();

  const store = getMemoryStore();
  // Purge expired entries
  for (const [k, v] of store.entries()) {
    if (v.expiresAtMs <= now) {
      store.delete(k);
    }
  }

  store.set(makeStoreKey(params.operatorId, slugKey), {
    provider: params.provider,
    merchantSlug: slugKey,
    accessToken: params.accessToken,
    maskedToken,
    operatorId: params.operatorId,
    expiresAtMs,
  });

  // Update encrypted HttpOnly `/api`-scoped cookie (keep at most 5 active merchant handshakes)
  const existingCookieRaw = readRawCookieFromRequest(
    params.request,
    EPHEMERAL_POS_VAULT_COOKIE
  );
  const existingVault = existingCookieRaw
    ? decryptVaultPayload(existingCookieRaw)
    : null;
  const nextEntries: EncryptedVaultCookiePayload["entries"] = {};

  if (existingVault?.entries) {
    for (const [slug, entry] of Object.entries(existingVault.entries)) {
      if (entry && entry.expiresAtMs > now && slug !== slugKey) {
        nextEntries[slug] = entry;
      }
    }
  }

  // Trim to 4 older entries + new entry so cookie stays compact (< 3KB)
  const keptSlugs = Object.keys(nextEntries).slice(-4);
  const compactEntries: EncryptedVaultCookiePayload["entries"] = {};
  for (const s of keptSlugs) {
    compactEntries[s] = nextEntries[s];
  }
  compactEntries[slugKey] = {
    provider: params.provider,
    accessToken: params.accessToken,
    maskedToken,
    operatorId: params.operatorId,
    expiresAtMs,
  };

  const encryptedValue = encryptVaultPayload({ entries: compactEntries });
  if (encryptedValue) {
    params.response.cookies.set(EPHEMERAL_POS_VAULT_COOKIE, encryptedValue, {
      httpOnly: true,
      sameSite: "strict",
      secure: process.env.NODE_ENV === "production",
      path: "/api",
      maxAge: Math.floor(POS_TOKEN_TTL_MS / 1000),
    });
  }

  return {
    maskedToken,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

/**
 * Resolves an ephemeral server-side POS token for `(operatorId, merchantSlug)`.
 */
export function resolveEphemeralPosToken(params: {
  request: Request;
  operatorId: string;
  merchantSlug: string;
  expectedProvider?: PosProvider;
}): { provider: PosProvider; accessToken: string; maskedToken: string } | null {
  if (typeof window !== "undefined") {
    throw new Error("pos-token-store is server-only.");
  }

  const now = Date.now();
  const slugKey = (params.merchantSlug || "").trim().toLowerCase();
  if (!slugKey || slugKey === "unassigned") return null;

  // 1. Check encrypted HttpOnly request cookie first (survives serverless / HMR reload)
  const rawCookie = readRawCookieFromRequest(
    params.request,
    EPHEMERAL_POS_VAULT_COOKIE
  );
  if (rawCookie) {
    const vault = decryptVaultPayload(rawCookie);
    const cookieEntry = vault?.entries?.[slugKey];
    if (
      cookieEntry &&
      cookieEntry.expiresAtMs > now &&
      cookieEntry.accessToken &&
      (!params.expectedProvider ||
        cookieEntry.provider === params.expectedProvider)
    ) {
      return {
        provider: cookieEntry.provider,
        accessToken: cookieEntry.accessToken,
        maskedToken: cookieEntry.maskedToken,
      };
    }
  }

  // 2. Check process in-memory vault
  const store = getMemoryStore();
  const memEntry = store.get(makeStoreKey(params.operatorId, slugKey));
  if (memEntry) {
    if (memEntry.expiresAtMs <= now) {
      store.delete(makeStoreKey(params.operatorId, slugKey));
      return null;
    }
    if (
      params.expectedProvider &&
      memEntry.provider !== params.expectedProvider
    ) {
      return null;
    }
    return {
      provider: memEntry.provider,
      accessToken: memEntry.accessToken,
      maskedToken: memEntry.maskedToken,
    };
  }

  return null;
}

/**
 * Removes an ephemeral POS token for `merchantSlug` (or all tokens if `merchantSlug` is omitted).
 */
export function clearEphemeralPosToken(params: {
  request: Request;
  response: NextResponse;
  operatorId: string;
  merchantSlug?: string;
}): void {
  const store = getMemoryStore();
  const slugKey = params.merchantSlug?.trim().toLowerCase();

  if (!slugKey) {
    for (const [k, v] of store.entries()) {
      if (v.operatorId.toLowerCase() === params.operatorId.toLowerCase()) {
        store.delete(k);
      }
    }
    params.response.cookies.set(EPHEMERAL_POS_VAULT_COOKIE, "", {
      httpOnly: true,
      sameSite: "strict",
      secure: process.env.NODE_ENV === "production",
      path: "/api",
      maxAge: 0,
    });
    return;
  }

  store.delete(makeStoreKey(params.operatorId, slugKey));

  const rawCookie = readRawCookieFromRequest(
    params.request,
    EPHEMERAL_POS_VAULT_COOKIE
  );
  const vault = rawCookie ? decryptVaultPayload(rawCookie) : null;
  if (!vault?.entries) {
    return;
  }

  const remaining: EncryptedVaultCookiePayload["entries"] = {};
  const now = Date.now();
  for (const [s, entry] of Object.entries(vault.entries)) {
    if (s !== slugKey && entry && entry.expiresAtMs > now) {
      remaining[s] = entry;
    }
  }

  if (Object.keys(remaining).length === 0) {
    params.response.cookies.set(EPHEMERAL_POS_VAULT_COOKIE, "", {
      httpOnly: true,
      sameSite: "strict",
      secure: process.env.NODE_ENV === "production",
      path: "/api",
      maxAge: 0,
    });
  } else {
    const encrypted = encryptVaultPayload({ entries: remaining });
    if (encrypted) {
      params.response.cookies.set(EPHEMERAL_POS_VAULT_COOKIE, encrypted, {
        httpOnly: true,
        sameSite: "strict",
        secure: process.env.NODE_ENV === "production",
        path: "/api",
        maxAge: Math.floor(POS_TOKEN_TTL_MS / 1000),
      });
    }
  }
}
