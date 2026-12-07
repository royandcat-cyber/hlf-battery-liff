import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { pushLineText, replyLineText, verifyLineSignature } from "./lib/line_crypto.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ADMIN_KEY_NAME = ["SUPABASE", "SERVICE", "ROLE", "KEY"].join("_");
const SUPABASE_ADMIN_KEY = Deno.env.get(ADMIN_KEY_NAME) ?? "";

const ROLE_CONFIG: Record<string, { label: string; title: string }> = {
  manager: { label: "店長", title: "門市店長" },
  technician: { label: "門市人員（技師）", title: "門市技師" },
  partner: { label: "合作廠商", title: "合作廠商" },
};

function isAllowedCeoUid(
  actorUid: string,
  dbActor: { role?: string; status?: string; is_active?: boolean } | null,
  ceoEnvRaw: string,
): boolean {
  if (!dbActor || dbActor.role !== "ceo" || dbActor.status !== "approved" || !dbActor.is_active) {
    return false;
  }
  const envCeos = ceoEnvRaw.split(",").map((s) => s.trim()).filter((s) => s.startsWith("U"));
  if (envCeos.length > 0 && !envCeos.includes(actorUid)) {
    return false;
  }
  return true;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ ok: true, service: "hlf-line-webhook" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const rawSecret = Deno.env.get("HLF_LINE_CHANNEL_SECRET") ?? "";
  const channelSecret = rawSecret.trim();
  const accessToken = (Deno.env.get("HLF_LINE_CHANNEL_ACCESS_TOKEN") ?? "").trim();
  const ceoEnvRaw = (Deno.env.get("HLF_CEO_LINE_USER_ID") ?? "").trim();

  const rawBody = await req.text();
  const signature = req.headers.get("x-line-signature")?.trim() ?? null;
  const validSig = await verifyLineSignature(rawBody, signature, channelSecret);
  if (!validSig) {
    console.warn(
      JSON.stringify({
        tag: "hlf_webhook_sig_fail",
        hasHlfSecret: channelSecret.length > 0,
        hlfSecretLen: channelSecret.length,
        hadWhitespace: rawSecret !== channelSecret,
        hasSigHeader: Boolean(signature),
        hasHlfToken: accessToken.length > 0,
        hlfTokenLen: accessToken.length,
        hasHlfCeo: ceoEnvRaw.length > 0,
      }),
    );
    return new Response(JSON.stringify({ ok: false, error: "INVALID_LINE_SIGNATURE" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  let payload: { events?: Array<Record<string, unknown>> } = {};
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "INVALID_JSON" }), { status: 400 });
  }

  const sb = createClient(SUPABASE_URL, SUPABASE_ADMIN_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const events = Array.isArray(payload.events) ? payload.events : [];
  for (const ev of events) {
    if (ev.type !== "postback") continue;
    const replyToken = String(ev.replyToken || "");
    const actorUid = String((ev.source as Record<string, unknown> | undefined)?.userId || "");
    const dataStr = String((ev.postback as Record<string, unknown> | undefined)?.data || "");
    const params = new URLSearchParams(dataStr);
    const action = params.get("action") || "";
    const targetUid = params.get("uid") || "";
    const requestedRole = (params.get("role") || "technician").toLowerCase();

    if (!actorUid || !targetUid || !action) continue;

    // 強制雙重覆核點擊按鈕者必須為執行長本人 LINE User ID
    const { data: actor } = await sb
      .from("hlf_staff")
      .select("role, display_name, status, is_active")
      .eq("line_user_id", actorUid)
      .maybeSingle();

    if (!isAllowedCeoUid(actorUid, actor, ceoEnvRaw)) {
      await sb.from("hlf_security_audit_logs").insert({
        event_type: "line_postback_approval",
        actor_line_user_id: actorUid,
        actor_name: actor?.display_name || "未知帳號",
        target_line_user_id: targetUid,
        requested_action: action,
        requested_role: requestedRole,
        result: "blocked",
        reason: "非執行長本人 LINE User ID 嘗試點擊審核卡片",
      });
      await replyLineText(replyToken, accessToken, "⛔ 權限不足：僅限執行長本人可執行一鍵核准或拒絕作業。");
      continue;
    }

    const nowIso = new Date().toISOString();
    const reviewerName = actor?.display_name || "執行長";

    if (action === "APPROVE_STAFF") {
      const safeRole = ROLE_CONFIG[requestedRole] ? requestedRole : "technician";
      const cfg = ROLE_CONFIG[safeRole];

      const { data: target } = await sb
        .from("hlf_staff")
        .update({
          role: safeRole,
          title: cfg.title,
          status: "approved",
          is_active: true,
          reviewed_by: reviewerName,
          reviewed_at: nowIso,
        })
        .eq("line_user_id", targetUid)
        .select("display_name")
        .maybeSingle();

      await sb.from("hlf_security_audit_logs").insert({
        event_type: "line_postback_approval",
        actor_line_user_id: actorUid,
        actor_name: reviewerName,
        target_line_user_id: targetUid,
        target_name: target?.display_name || "",
        requested_action: action,
        requested_role: safeRole,
        result: "allowed",
        reason: `LINE 互動卡片一鍵核准為 ${cfg.label}`,
      });

      await replyLineText(
        replyToken,
        accessToken,
        `✅ 已完成權限開通！\n申請人：${target?.display_name || targetUid}\n核准角色：${cfg.label}\n審核執行長：${reviewerName}`,
      );

      await pushLineText(
        targetUid,
        accessToken,
        `✅【合力發進銷存權限已開通】\n${target?.display_name || "夥伴"} 您好，執行長已核准您的存取申請！\n核定角色：${cfg.label}\n現在打開系統重新整理即可開始作業。`,
      );
    } else if (action === "REJECT_STAFF") {
      const { data: target } = await sb
        .from("hlf_staff")
        .update({
          status: "rejected",
          is_active: false,
          reviewed_by: reviewerName,
          reviewed_at: nowIso,
        })
        .eq("line_user_id", targetUid)
        .select("display_name")
        .maybeSingle();

      await sb.from("hlf_security_audit_logs").insert({
        event_type: "line_postback_approval",
        actor_line_user_id: actorUid,
        actor_name: reviewerName,
        target_line_user_id: targetUid,
        target_name: target?.display_name || "",
        requested_action: action,
        requested_role: "rejected",
        result: "allowed",
        reason: "LINE 互動卡片一鍵拒絕申請",
      });

      await replyLineText(
        replyToken,
        accessToken,
        `❌ 已拒絕開通申請\n申請人：${target?.display_name || targetUid}\n審核執行長：${reviewerName}`,
      );

      await pushLineText(
        targetUid,
        accessToken,
        `❌【合力發進銷存申請未通過】\n${target?.display_name || "夥伴"} 您好，您的系統存取申請未通過審核，如有疑問請聯繫執行長。`,
      );
    }
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
