import { NextResponse } from "next/server";
import crypto from "crypto";

export const OPERATOR_SESSION_COOKIE_NAME = "barmaid_operator_session";
const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8-hour operator shift session

export interface VerifiedOperatorIdentity {
  operatorId: string;
  authMethod: "session_cookie" | "header_key";
  authenticatedAt: string;
}

interface SessionTokenPayload {
  sub: string;
  iat: number;
  exp: number;
}

function getConfiguredOperatorSecret(): string | null {
  const secret = process.env.BARMAID_OPERATOR_SECRET?.trim();
  if (!secret || secret.length < 12) {
    return null;
  }
  return secret;
}

export function isOperatorAuthConfigured(): boolean {
  return getConfiguredOperatorSecret() !== null;
}

/**
 * Constant-time string comparison using SHA-256 digests so secret lengths do not leak via timing.
 */
function constantTimeSecretEquals(candidate: string, expected: string): boolean {
  const candidateHash = crypto.createHash("sha256").update(candidate, "utf8").digest();
  const expectedHash = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(candidateHash, expectedHash);
}

function sanitizeOperatorId(rawId?: string | null): string {
  const cleaned = (rawId || "")
    .trim()
    .replace(/[^a-zA-Z0-9._@-]/g, "")
    .slice(0, 64);
  return cleaned || "d6-operator";
}

function signSessionPayload(payloadB64: string, secret: string): string {
  return crypto
    .createHmac("sha256", `barmaid-operator-session-v1:${secret}`)
    .update(payloadB64, "utf8")
    .digest("base64url");
}

export function createSignedOperatorSessionCookieValue(
  operatorId: string,
  secret: string
): { value: string; maxAgeSeconds: number; operatorId: string } {
  const nowSec = Math.floor(Date.now() / 1000);
  const cleanId = sanitizeOperatorId(operatorId);
  const payload: SessionTokenPayload = {
    sub: cleanId,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const signature = signSessionPayload(payloadB64, secret);
  return {
    value: `${payloadB64}.${signature}`,
    maxAgeSeconds: SESSION_TTL_SECONDS,
    operatorId: cleanId,
  };
}

function verifySignedOperatorSessionCookie(
  cookieValue: string,
  secret: string
): VerifiedOperatorIdentity | null {
  const parts = cookieValue.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = signSessionPayload(payloadB64, secret);
  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    ) as Partial<SessionTokenPayload>;

    const nowSec = Math.floor(Date.now() / 1000);
    if (
      typeof decoded.sub !== "string" ||
      typeof decoded.iat !== "number" ||
      typeof decoded.exp !== "number" ||
      decoded.exp <= nowSec
    ) {
      return null;
    }

    return {
      operatorId: sanitizeOperatorId(decoded.sub),
      authMethod: "session_cookie",
      authenticatedAt: new Date(decoded.iat * 1000).toISOString(),
    };
  } catch {
    return null;
  }
}

function parseCookieHeader(cookieHeader: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  for (const pair of cookieHeader.split(";")) {
    const eqIdx = pair.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = pair.slice(0, eqIdx).trim();
    const val = pair.slice(eqIdx + 1).trim();
    if (key) {
      map.set(key, decodeURIComponent(val));
    }
  }
  return map;
}

export function verifyOperatorPasscode(
  candidatePasscode: string,
  operatorId?: string | null
): {
  ok: boolean;
  status: 200 | 401 | 403;
  error?: string;
  cookie?: { value: string; maxAgeSeconds: number; operatorId: string };
} {
  if (typeof window !== "undefined") {
    throw new Error("operator-auth is server-only.");
  }

  const expectedSecret = getConfiguredOperatorSecret();
  if (!expectedSecret) {
    return {
      ok: false,
      status: 403,
      error:
        "Server operator authentication is not configured. Set BARMAID_OPERATOR_SECRET (at least 12 characters) in environment variables.",
    };
  }

  const trimmed = (candidatePasscode || "").trim();
  if (!trimmed) {
    return {
      ok: false,
      status: 401,
      error: "Operator passcode is required.",
    };
  }

  if (!constantTimeSecretEquals(trimmed, expectedSecret)) {
    return {
      ok: false,
      status: 403,
      error: "Invalid operator passcode.",
    };
  }

  const cookie = createSignedOperatorSessionCookieValue(
    operatorId || "d6-operator",
    expectedSecret
  );
  return {
    ok: true,
    status: 200,
    cookie,
  };
}

/**
 * Inspects a request for a valid signed HttpOnly operator session cookie OR
 * a direct `x-barmaid-operator-key` / `Authorization: Bearer` operator header.
 * Rejects unauthenticated requests with 401/403 (fail-closed if BARMAID_OPERATOR_SECRET is unset).
 */
export function requireOperatorAuth(
  request: Request
):
  | { ok: true; operator: VerifiedOperatorIdentity }
  | { ok: false; response: NextResponse } {
  if (typeof window !== "undefined") {
    throw new Error("requireOperatorAuth is server-only.");
  }

  const expectedSecret = getConfiguredOperatorSecret();
  if (!expectedSecret) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error:
            "Operator authentication is not configured on this server (BARMAID_OPERATOR_SECRET missing or shorter than 12 characters).",
        },
        { status: 403 }
      ),
    };
  }

  // 1. Check signed HttpOnly operator session cookie
  const cookiesMap = parseCookieHeader(request.headers.get("cookie"));
  const sessionCookie = cookiesMap.get(OPERATOR_SESSION_COOKIE_NAME);
  if (sessionCookie) {
    const verified = verifySignedOperatorSessionCookie(
      sessionCookie,
      expectedSecret
    );
    if (verified) {
      return { ok: true, operator: verified };
    }
  }

  // 2. Check explicit operator header (`x-barmaid-operator-key` or `Authorization: Bearer ...`)
  const explicitKeyHeader = request.headers
    .get("x-barmaid-operator-key")
    ?.trim();
  const authBearerHeader = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "")
    .trim();

  const candidateKey = explicitKeyHeader || authBearerHeader || "";
  if (!candidateKey) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error:
            "Operator authentication required. Unlock an operator session in the top header or supply x-barmaid-operator-key.",
        },
        { status: 401 }
      ),
    };
  }

  if (!constantTimeSecretEquals(candidateKey, expectedSecret)) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error: "Forbidden: invalid or expired operator credentials.",
        },
        { status: 403 }
      ),
    };
  }

  const headerOperatorId = sanitizeOperatorId(
    request.headers.get("x-barmaid-operator-id") || "api-operator"
  );

  return {
    ok: true,
    operator: {
      operatorId: headerOperatorId,
      authMethod: "header_key",
      authenticatedAt: new Date().toISOString(),
    },
  };
}
