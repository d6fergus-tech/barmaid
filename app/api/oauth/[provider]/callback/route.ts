import { NextRequest, NextResponse } from "next/server";
import { requireOperatorAuth } from "@/app/lib/operator-auth";
import { bindEphemeralPosToken } from "@/app/lib/pos-token-store";
import { toSlug, type PosProvider } from "@/app/lib/pipeline-store";

export const dynamic = "force-dynamic";

function isValidProvider(value: string): value is PosProvider {
  return value === "square" || value === "clover";
}

function getSquareOAuthTokenUrl(): string {
  const envMode = (process.env.SQUARE_ENVIRONMENT || "").trim().toLowerCase();
  if (envMode === "sandbox") {
    return "https://connect.squareupsandbox.com/oauth2/token";
  }
  return "https://connect.squareup.com/oauth2/token";
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  // Enforce operator authentication on OAuth callback endpoints
  const auth = requireOperatorAuth(request);
  if (!auth.ok) return auth.response;

  const { provider: rawProvider } = await context.params;
  if (!isValidProvider(rawProvider)) {
    return NextResponse.json(
      { success: false, error: "Unsupported OAuth POS provider." },
      { status: 400 }
    );
  }

  const { searchParams } = new URL(request.url);
  const code = (searchParams.get("code") || "").trim();
  const stateSlug = toSlug(searchParams.get("state") || "");

  if (!stateSlug || stateSlug === "unassigned") {
    return NextResponse.json(
      {
        success: false,
        error: "Invalid or unassigned merchant_slug in OAuth state parameter.",
      },
      { status: 400 }
    );
  }

  if (!code) {
    return NextResponse.json(
      { success: false, error: "Missing OAuth authorization code." },
      { status: 400 }
    );
  }

  if (rawProvider === "square") {
    const clientId = process.env.SQUARE_APPLICATION_ID?.trim();
    const clientSecret = process.env.SQUARE_APPLICATION_SECRET?.trim();

    if (!clientId || !clientSecret) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Square OAuth application credentials (SQUARE_APPLICATION_ID / SQUARE_APPLICATION_SECRET) are not configured on the server.",
        },
        { status: 500 }
      );
    }

    const origin = new URL(request.url).origin;
    const redirectUri = `${origin}/api/oauth/square/callback`;

    const tokenRes = await fetch(getSquareOAuthTokenUrl(), {
      method: "POST",
      headers: {
        "Square-Version": "2025-01-23",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }),
      cache: "no-store",
    });

    const tokenPayload = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
    };

    if (!tokenRes.ok || !tokenPayload.access_token) {
      return NextResponse.json(
        {
          success: false,
          error: "Square OAuth code exchange failed.",
        },
        { status: 401 }
      );
    }

    const redirectTarget = new URL(
      `/onboard/connect?merchant=${encodeURIComponent(stateSlug)}&oauth=connected`,
      request.url
    );
    const redirectResponse = NextResponse.redirect(redirectTarget);

    bindEphemeralPosToken({
      request,
      response: redirectResponse,
      operatorId: auth.operator.operatorId,
      merchantSlug: stateSlug,
      provider: "square",
      accessToken: tokenPayload.access_token,
    });

    return redirectResponse;
  }

  return NextResponse.json(
    {
      success: false,
      error: "Clover OAuth server token exchange is not configured yet.",
    },
    { status: 501 }
  );
}
