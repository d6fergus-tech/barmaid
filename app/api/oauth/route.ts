import { NextRequest, NextResponse } from "next/server";
import { requireOperatorAuth } from "@/app/lib/operator-auth";
import { toSlug } from "@/app/lib/pipeline-store";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = requireOperatorAuth(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const provider = (searchParams.get("provider") || "").trim().toLowerCase();
  const merchantSlug = toSlug(searchParams.get("merchant_slug") || "");

  if (provider !== "square" && provider !== "clover") {
    return NextResponse.json(
      {
        success: false,
        error: "Invalid provider. Expected 'square' or 'clover'.",
      },
      { status: 400 }
    );
  }

  if (!merchantSlug || merchantSlug === "unassigned") {
    return NextResponse.json(
      {
        success: false,
        error: "A valid lowercase merchant_slug is required.",
      },
      { status: 400 }
    );
  }

  const origin = new URL(request.url).origin;
  const redirectUri = `${origin}/api/oauth/${provider}/callback`;

  if (provider === "square") {
    const clientId = (
      searchParams.get("client_id") ||
      process.env.SQUARE_APPLICATION_ID ||
      ""
    ).trim();
    if (!clientId) {
      return NextResponse.json(
        {
          success: false,
          error: "Square Application Client ID is required.",
        },
        { status: 400 }
      );
    }

    const baseAuthorizeUrl =
      (process.env.SQUARE_ENVIRONMENT || "").trim().toLowerCase() === "sandbox"
        ? "https://connect.squareupsandbox.com/oauth2/authorize"
        : "https://connect.squareup.com/oauth2/authorize";

    const scope = encodeURIComponent(
      "ITEMS_READ ITEMS_WRITE MERCHANT_PROFILE_READ"
    );
    const authorizeUrl = `${baseAuthorizeUrl}?client_id=${encodeURIComponent(
      clientId
    )}&scope=${scope}&session=false&state=${encodeURIComponent(
      merchantSlug
    )}&redirect_uri=${encodeURIComponent(redirectUri)}`;

    return NextResponse.json({
      success: true,
      provider,
      merchantSlug,
      authorizeUrl,
    });
  }

  const cloverClientId = (searchParams.get("client_id") || "").trim();
  if (!cloverClientId) {
    return NextResponse.json(
      {
        success: false,
        error: "Clover App Client ID is required.",
      },
      { status: 400 }
    );
  }

  const authorizeUrl = `https://www.clover.com/oauth/authorize?client_id=${encodeURIComponent(
    cloverClientId
  )}&state=${encodeURIComponent(
    merchantSlug
  )}&redirect_uri=${encodeURIComponent(redirectUri)}`;

  return NextResponse.json({
    success: true,
    provider,
    merchantSlug,
    authorizeUrl,
  });
}
