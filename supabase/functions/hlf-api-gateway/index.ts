import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  AuthCtx,
  corsHeaders,
  getAdminClient,
  jsonResponse,
  pushStaffApprovalFlexToCeos,
  verifyLineIdToken,
} from "./lib/common.ts";
import { handleInventoryAndSales } from "./handlers/inventory_sales.ts";
import { handleAdminAndSettings } from "./handlers/admin_settings.ts";

const ROLE_TITLES: Record<string, string> = {
  ceo: "執行長",
  manager: "店長",
  technician: "門市技師",
  partner: "合作廠商",
};

const RBAC_MATRIX: Record<string, string[]> = {
  AUTH_CHECK: ["ceo", "manager", "technician", "partner"],
  FETCH_ALL: ["ceo", "manager", "technician", "partner"],
  EXECUTE_SALE: ["ceo", "manager", "technician"],
  SUBMIT_B2B_DELIVERY: ["ceo", "manager", "technician"],
  SUBMIT_BLIND_COUNT: ["ceo", "manager", "technician"],
  SUBMIT_PURCHASE: ["ceo", "manager", "technician"],
  COMPLETE_RECHARGE: ["ceo", "manager", "technician"],
  UPSERT_BATTERY: ["ceo", "manager"],
  ARCHIVE_BATTERY: ["ceo", "manager"],
  UPSERT_SUPPLIER: ["ceo", "manager"],
  ARCHIVE_SUPPLIER: ["ceo", "manager"],
  SUBMIT_RECYCLE_SETTLEMENT: ["ceo", "manager"],
  SAVE_STORE_CONFIG: ["ceo", "manager"],
  TEST_LINE_NOTIFY: ["ceo", "manager"],
  REVIEW_STAFF: ["ceo"],
  DEACTIVATE_STAFF: ["ceo"],
  UPSERT_STAFF: ["ceo"],
  REVIEW_APPROVAL_REQUEST: ["ceo", "manager"],
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ ok: false, error: "INVALID_JSON" }, 400);
  }

  const action = String(body.action || "").trim();
  const payload = (body.payload as Record<string, unknown>) || {};
  const sb = getAdminClient();

  // 1. 公開設定（僅回傳商店名稱與 LIFF ID，絕不回傳任何金鑰或內部設定）
  if (action === "PUBLIC_CONFIG") {
    const { data } = await sb.from("hlf_settings").select("value").eq("key", "store_config").maybeSingle();
    const cfg = (data?.value as Record<string, unknown>) || {};
    return jsonResponse({
      ok: true,
      storeConfig: {
        storeName: String(cfg.storeName || "合力發電池"),
        liffId: String(cfg.liffId || ""),
      },
    });
  }

  // 2. 強制驗證官方 LINE ID Token
  const idToken = String(body.id_token || "");
  const verified = await verifyLineIdToken(idToken);
  if (!verified) {
    return jsonResponse({ ok: false, authorized: false, error: "TOKEN_EXPIRED_OR_INVALID" }, 401);
  }

  // 3. 新員工／合作廠商自助申請開通
  if (action === "REQUEST_ACCESS") {
    const displayName = String(payload.displayName || verified.name).trim();
    const appliedNote = String(payload.appliedNote || "").trim();

    const { data: existing } = await sb
      .from("hlf_staff")
      .select("*")
      .eq("line_user_id", verified.sub)
      .maybeSingle();

    if (existing && existing.status === "approved" && existing.is_active) {
      return jsonResponse({ ok: false, error: "ALREADY_APPROVED", staffRecord: existing }, 409);
    }

    const { data: rec, error } = await sb
      .from("hlf_staff")
      .upsert(
        {
          line_user_id: verified.sub,
          display_name: displayName,
          line_display_name: verified.name,
          picture_url: verified.picture,
          role: "technician",
          title: "待執行長審核",
          status: "pending",
          applied_note: appliedNote,
          is_active: true,
        },
        { onConflict: "line_user_id" },
      )
      .select()
      .single();

    if (error || !rec) {
      return jsonResponse({ ok: false, error: error?.message || "REQUEST_FAILED" }, 500);
    }

    await pushStaffApprovalFlexToCeos(sb, rec);
    return jsonResponse({ ok: true, staffRecord: rec });
  }

  // 4. 後端白名單與五級分權核實
  const { data: staff } = await sb
    .from("hlf_staff")
    .select("*")
    .eq("line_user_id", verified.sub)
    .eq("is_active", true)
    .maybeSingle();

  if (!staff || staff.status !== "approved") {
    return jsonResponse(
      {
        ok: false,
        authorized: false,
        status: staff?.status || "unregistered",
        staffRecord: staff || null,
        error: "NOT_AUTHORIZED",
      },
      403,
    );
  }

  const role = String(staff.role || "technician").toLowerCase();
  const allowed = RBAC_MATRIX[action] || [];
  if (!allowed.includes(role)) {
    await sb.from("hlf_security_audit_logs").insert({
      event_type: "rbac_violation",
      actor_line_user_id: verified.sub,
      actor_name: staff.display_name,
      requested_action: action,
      requested_role: role,
      result: "blocked",
      reason: `角色 ${role} 嘗試呼叫未授權動作 ${action}`,
    });
    return jsonResponse({ ok: false, error: "RBAC_FORBIDDEN" }, 403);
  }

  if (action === "AUTH_CHECK") {
    return jsonResponse({
      ok: true,
      authorized: true,
      user: {
        lineUserId: staff.line_user_id,
        displayName: staff.display_name,
        role,
        title: staff.title || ROLE_TITLES[role] || "門市人員",
        partnerCompanyName: staff.partner_company_name || "",
        pictureUrl: verified.picture || staff.picture_url || "",
      },
    });
  }

  const ctx: AuthCtx = {
    sb,
    role,
    uid: verified.sub,
    uname: String(staff.display_name || verified.name),
    action,
    payload,
  };

  const handled = (await handleInventoryAndSales(ctx)) ?? (await handleAdminAndSettings(ctx));
  if (handled) return handled;

  return jsonResponse({ ok: false, error: `UNSUPPORTED_ACTION_${action}` }, 400);
});
