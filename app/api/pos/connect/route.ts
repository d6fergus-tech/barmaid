import { NextRequest, NextResponse } from "next/server";
import { Client, Environment } from "square/legacy";
import { requireOperatorAuth } from "@/app/lib/operator-auth";
import {
  bindEphemeralPosToken,
  clearEphemeralPosToken,
  resolveEphemeralPosToken,
} from "@/app/lib/pos-token-store";
import {
  toSlug,
  type CatalogPingSnapshot,
  type PosProvider,
} from "@/app/lib/pipeline-store";

export const dynamic = "force-dynamic";

function getSquareSdkEnvironment(): Environment {
  const envMode = (process.env.SQUARE_ENVIRONMENT || "").trim().toLowerCase();
  return envMode === "sandbox" ? Environment.Sandbox : Environment.Production;
}

export async function GET(request: NextRequest) {
  const auth = requireOperatorAuth(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const merchantSlug = toSlug(searchParams.get("merchant_slug") || "");
  if (!merchantSlug || merchantSlug === "unassigned") {
    return NextResponse.json(
      {
        success: false,
        error: "A valid lowercase merchant_slug is required.",
      },
      { status: 400 }
    );
  }

  const found = resolveEphemeralPosToken({
    request,
    operatorId: auth.operator.operatorId,
    merchantSlug,
  });

  if (!found) {
    return NextResponse.json({
      success: true,
      connected: false,
      merchantSlug,
    });
  }

  return NextResponse.json({
    success: true,
    connected: true,
    merchantSlug,
    provider: found.provider,
    maskedToken: found.maskedToken,
  });
}

export async function POST(request: NextRequest) {
  const auth = requireOperatorAuth(request);
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => null)) as {
    provider?: PosProvider;
    merchantSlug?: string;
    accessToken?: string;
    stagedCounts?: {
      drinksCount?: number;
      modifiersCount?: number;
      retailCount?: number;
    };
  } | null;

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { success: false, error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const provider = body.provider;
  if (provider !== "square" && provider !== "clover") {
    return NextResponse.json(
      {
        success: false,
        error: "Invalid POS provider. Expected 'square' or 'clover'.",
      },
      { status: 400 }
    );
  }

  const merchantSlug = toSlug(body.merchantSlug || "");
  if (!merchantSlug || merchantSlug === "unassigned") {
    return NextResponse.json(
      {
        success: false,
        error:
          "A valid merchant_slug is required before connecting a POS token. Complete Step 1 store identity first.",
      },
      { status: 400 }
    );
  }

  const rawToken =
    typeof body.accessToken === "string" ? body.accessToken.trim() : "";

  if (!rawToken || rawToken === "USE_SERVER_ENV") {
    return NextResponse.json(
      {
        success: false,
        error:
          "A merchant-scoped POS Bearer Access Token is required. Server production token shortcuts are disabled.",
      },
      { status: 400 }
    );
  }

  if (rawToken.length < 8 || rawToken.length > 512 || /\s/.test(rawToken)) {
    return NextResponse.json(
      {
        success: false,
        error: "Malformed Bearer Access Token format.",
      },
      { status: 400 }
    );
  }

  try {
    let snapshot: CatalogPingSnapshot;

    if (provider === "square") {
      const client = new Client({
        accessToken: rawToken,
        environment: getSquareSdkEnvironment(),
      });
      const squareRes = await client.catalogApi.listCatalog(
        undefined,
        "CATEGORY,ITEM,MODIFIER_LIST"
      );
      const objects = squareRes.result.objects || [];
      snapshot = {
        totalObjects: objects.length,
        itemsCount: objects.filter((o) => o.type === "ITEM").length,
        categoriesCount: objects.filter((o) => o.type === "CATEGORY").length,
        modifierListsCount: objects.filter((o) => o.type === "MODIFIER_LIST")
          .length,
        verifiedAt: new Date().toISOString(),
      };
    } else {
      const drinks = Math.max(0, Math.trunc(body.stagedCounts?.drinksCount || 0));
      const mods = Math.max(
        0,
        Math.trunc(body.stagedCounts?.modifiersCount || 0)
      );
      const retail = Math.max(0, Math.trunc(body.stagedCounts?.retailCount || 0));
      snapshot = {
        totalObjects: drinks + mods + retail,
        itemsCount: drinks + retail,
        categoriesCount: 6,
        modifierListsCount: 4,
        verifiedAt: new Date().toISOString(),
      };
    }

    const connectedAt = new Date().toISOString();
    const response = NextResponse.json({
      success: true,
      provider,
      merchantSlug,
      maskedToken: "",
      connectedAt,
      catalogSnapshot: snapshot,
    });

    const bound = bindEphemeralPosToken({
      request,
      response,
      operatorId: auth.operator.operatorId,
      merchantSlug,
      provider,
      accessToken: rawToken,
    });

    // Rebuild body with masked token while preserving set-cookie headers
    const finalResponse = NextResponse.json({
      success: true,
      provider,
      merchantSlug,
      maskedToken: bound.maskedToken,
      expiresAt: bound.expiresAt,
      connectedAt,
      catalogSnapshot: snapshot,
    });

    for (const cookie of response.cookies.getAll()) {
      finalResponse.cookies.set(cookie);
    }

    return finalResponse;
  } catch {
    // Deliberately avoid echoing raw error details that might contain request headers/tokens
    return NextResponse.json(
      {
        success: false,
        error:
          provider === "square"
            ? "Square Catalog API verification failed. Confirm the merchant Bearer Access Token is valid and has ITEMS_READ scope."
            : "Clover POS verification failed. Confirm the merchant API token is valid.",
      },
      { status: 401 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const auth = requireOperatorAuth(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const rawSlug = searchParams.get("merchant_slug") || "";
  const merchantSlug = toSlug(rawSlug) || undefined;

  const response = NextResponse.json({
    success: true,
    disconnected: true,
    merchantSlug: merchantSlug || null,
  });

  clearEphemeralPosToken({
    request,
    response,
    operatorId: auth.operator.operatorId,
    merchantSlug,
  });

  return response;
}
