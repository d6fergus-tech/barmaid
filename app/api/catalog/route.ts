import { NextResponse } from "next/server";
import { Client, Environment } from "square/legacy";
import { requireOperatorAuth } from "@/app/lib/operator-auth";
import { resolveEphemeralPosToken } from "@/app/lib/pos-token-store";
import { toSlug } from "@/app/lib/pipeline-store";
import {
  getSupabaseAdmin,
  isSupabaseAdminConfigured,
  SIPCASH_TABLES,
} from "@/app/lib/supabase-admin";

export const dynamic = "force-dynamic";

function getSquareSdkEnvironment(): Environment {
  const envMode = (process.env.SQUARE_ENVIRONMENT || "").trim().toLowerCase();
  return envMode === "sandbox" ? Environment.Sandbox : Environment.Production;
}

export async function GET(request: Request) {
  const auth = requireOperatorAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const rawSlugParam = (searchParams.get("merchant_slug") || "").trim();
    const requestedSlug = toSlug(rawSlugParam);

    if (
      !rawSlugParam ||
      !requestedSlug ||
      requestedSlug === "unassigned" ||
      requestedSlug.length > 64 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(requestedSlug)
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "A valid explicit merchant_slug query parameter is required (cannot be missing or 'unassigned').",
        },
        { status: 400 }
      );
    }

    const explicitHeaderToken =
      request.headers.get("x-square-access-token")?.trim() || "";

    if (explicitHeaderToken === "USE_SERVER_ENV") {
      return NextResponse.json(
        {
          success: false,
          error:
            "Server production token shortcuts are disabled. Connect a merchant-scoped POS token in Step 3.",
        },
        { status: 403 }
      );
    }

    // 1. Check ephemeral server-side POS vault for this (operator, merchant_slug)
    const ephemeral = resolveEphemeralPosToken({
      request,
      operatorId: auth.operator.operatorId,
      merchantSlug: requestedSlug,
      expectedProvider: "square",
    });

    // 2. Fallback to merchant's own stored token in Supabase (strictly scoped by slug === requestedSlug)
    let dbMerchantToken = "";
    if (!explicitHeaderToken && !ephemeral && isSupabaseAdminConfigured()) {
      const supabaseAdmin = getSupabaseAdmin();
      const { data: merchantRow } = await supabaseAdmin
        .from(SIPCASH_TABLES.merchants)
        .select("pos_provider, pos_access_token")
        .eq("slug", requestedSlug)
        .maybeSingle();

      if (
        merchantRow &&
        merchantRow.pos_provider === "square" &&
        typeof merchantRow.pos_access_token === "string"
      ) {
        dbMerchantToken = merchantRow.pos_access_token.trim();
      }
    }

    const primaryToken =
      explicitHeaderToken || ephemeral?.accessToken || dbMerchantToken || "";

    if (!primaryToken) {
      return NextResponse.json(
        {
          success: false,
          error: `No Square POS token is bound to merchant '${requestedSlug}'. Connect Square in Step 3 first.`,
        },
        { status: 400 }
      );
    }

    const client = new Client({
      accessToken: primaryToken,
      environment: getSquareSdkEnvironment(),
    });
    const response = await client.catalogApi.listCatalog(
      undefined,
      "CATEGORY,ITEM,MODIFIER_LIST"
    );

    const objects = response.result.objects || [];

    const categories = objects
      .filter((obj) => obj.type === "CATEGORY")
      .map((cat) => ({
        id: cat.id,
        name: cat.categoryData?.name || "Unnamed Category",
        category_data: {
          name: cat.categoryData?.name || "Unnamed Category",
        },
      }));

    const modifierLists = objects
      .filter((obj) => obj.type === "MODIFIER_LIST")
      .map((modList) => ({
        id: modList.id,
        name: modList.modifierListData?.name || "Unnamed Modifier List",
        modifiers: (modList.modifierListData?.modifiers || []).map((m) => ({
          id: m.id,
          name: m.modifierData?.name || "Unnamed Modifier",
          priceCents: Number(m.modifierData?.priceMoney?.amount || 0),
        })),
        modifier_list_data: {
          name: modList.modifierListData?.name || "Unnamed Modifier List",
          modifiers: (modList.modifierListData?.modifiers || []).map((m) => ({
            id: m.id,
            modifier_data: {
              name: m.modifierData?.name || "Unnamed Modifier",
              price_money: {
                amount: Number(m.modifierData?.priceMoney?.amount || 0),
              },
            },
          })),
        },
      }));

    const items = objects
      .filter((obj) => obj.type === "ITEM")
      .map((item) => ({
        id: item.id,
        name: item.itemData?.name || "Unnamed Item",
        categoryId: item.itemData?.categoryId || null,
        variations: (item.itemData?.variations || []).map((v) => ({
          id: v.id,
          name: v.itemVariationData?.name || "Regular",
          priceCents: Number(v.itemVariationData?.priceMoney?.amount || 0),
        })),
        modifierListInfo: item.itemData?.modifierListInfo || [],
        item_data: {
          name: item.itemData?.name || "Unnamed Item",
          category_id: item.itemData?.categoryId || undefined,
          variations: (item.itemData?.variations || []).map((v) => ({
            id: v.id,
            item_variation_data: {
              name: v.itemVariationData?.name || "Regular",
              price_money: {
                amount: Number(v.itemVariationData?.priceMoney?.amount || 0),
              },
            },
          })),
        },
      }));

    return NextResponse.json({
      success: true,
      merchantSlug: requestedSlug,
      totalObjects: objects.length,
      categories,
      modifierLists,
      items,
    });
  } catch {
    return NextResponse.json(
      {
        success: false,
        error:
          "Failed to fetch catalog from Square. Verify the merchant POS token is valid.",
      },
      { status: 502 }
    );
  }
}
