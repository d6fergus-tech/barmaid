import { NextRequest, NextResponse } from "next/server";
import {
  OPERATOR_SESSION_COOKIE_NAME,
  isOperatorAuthConfigured,
  requireOperatorAuth,
  verifyOperatorPasscode,
} from "@/app/lib/operator-auth";
import { EPHEMERAL_POS_VAULT_COOKIE } from "@/app/lib/pos-token-store";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const configured = isOperatorAuthConfigured();
  if (!configured) {
    return NextResponse.json({
      authenticated: false,
      operatorId: null,
      authConfigured: false,
    });
  }

  const check = requireOperatorAuth(request);
  if (!check.ok) {
    return NextResponse.json({
      authenticated: false,
      operatorId: null,
      authConfigured: true,
    });
  }

  return NextResponse.json({
    authenticated: true,
    operatorId: check.operator.operatorId,
    authMethod: check.operator.authMethod,
    authConfigured: true,
  });
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    passcode?: string;
    operatorId?: string;
  } | null;

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { success: false, error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const verification = verifyOperatorPasscode(
    typeof body.passcode === "string" ? body.passcode : "",
    typeof body.operatorId === "string" ? body.operatorId : undefined
  );

  if (!verification.ok || !verification.cookie) {
    return NextResponse.json(
      {
        success: false,
        error: verification.error || "Operator authentication failed.",
      },
      { status: verification.status }
    );
  }

  const response = NextResponse.json({
    success: true,
    authenticated: true,
    operatorId: verification.cookie.operatorId,
  });

  response.cookies.set(OPERATOR_SESSION_COOKIE_NAME, verification.cookie.value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: verification.cookie.maxAgeSeconds,
  });

  return response;
}

export async function DELETE() {
  const response = NextResponse.json({
    success: true,
    authenticated: false,
  });

  response.cookies.set(OPERATOR_SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });

  response.cookies.set(EPHEMERAL_POS_VAULT_COOKIE, "", {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/api",
    maxAge: 0,
  });

  return response;
}
