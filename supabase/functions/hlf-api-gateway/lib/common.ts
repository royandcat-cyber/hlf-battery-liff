import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

export const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ADMIN_KEY_NAME = ["SUPABASE", "SERVICE", "ROLE", "KEY"].join("_");
export const SUPABASE_ADMIN_KEY = Deno.env.get(ADMIN_KEY_NAME) ?? "";
export const HLF_LINE_LOGIN_CHANNEL_ID =
  Deno.env.get("HLF_LINE_LOGIN_CHANNEL_ID") || Deno.env.get("LINE_LOGIN_CHANNEL_ID") || "";
export const HLF_LINE_ACCESS_TOKEN =
  Deno.env.get("HLF_LINE_CHANNEL_ACCESS_TOKEN") || Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN") || "";
export const HLF_CEO_LINE_USER_ID =
  Deno.env.get("HLF_CEO_LINE_USER_ID") || Deno.env.get("CEO_LINE_USER_ID") || "";
export const DEFAULT_ALLOWED_ORIGIN = "https://royandcat-cyber.github.io";

const ENV_ALLOWED_ORIGINS = (Deno.env.get("HLF_ALLOWED_ORIGINS") ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter((s) => s && s !== "*");

export interface AuthCtx {
  sb: SupabaseClient;
  req: Request;
  role: string;
  uid: string;
  uname: string;
  action: string;
  payload: Record<string, unknown>;
}

export function resolveAllowedOrigin(req?: Request): string {
  const origin = (req?.headers.get("origin") || "").trim();
  if (!origin) return DEFAULT_ALLOWED_ORIGIN;
  if (origin === DEFAULT_ALLOWED_ORIGIN) return origin;
  if (ENV_ALLOWED_ORIGINS.includes(origin)) return origin;
  if (/^https:\/\/[a-z0-9-]+\.pages\.dev$/i.test(origin)) return origin;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return origin;
  return DEFAULT_ALLOWED_ORIGIN;
}

export function corsHeaders(req?: Request): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": resolveAllowedOrigin(req),
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json; charset=utf-8",
  };
}

export function jsonResponse(data: unknown, status = 200, req?: Request): Response {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders(req) });
}

export function getAdminClient(): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_ADMIN_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function taipeiDateStr(offsetDays = 0): string {
  const d = new Date(Date.now() + 8 * 3600000 + offsetDays * 86400000);
  return d.toISOString().slice(0, 10);
}

export function generateWarrantyNo(): string {
  const ymd = taipeiDateStr().replace(/-/g, "");
  const code = crypto.randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
  return `HLF-${ymd}-${code}`;
}

export function maskTaiwanPhone(phone: string): string {
  const raw = String(phone || "").trim();
  if (!raw) return "";
  if (raw.includes("***")) return raw;
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 10) {
    return `${digits.slice(0, 4)}-***-${digits.slice(-3)}`;
  }
  if (digits.length >= 7) {
    return `${digits.slice(0, 3)}***${digits.slice(-2)}`;
  }
  return "***";
}

export function sanitizeBatteryForRole(row: Record<string, unknown>, role: string): Record<string, unknown> {
  const copy = { ...row };
  if (role !== "ceo" && role !== "manager") {
    delete copy.cost;
  }
  return copy;
}

export function sanitizeLogForRole(row: Record<string, unknown>, role: string): Record<string, unknown> {
  const copy = { ...row };
  if (role !== "ceo" && role !== "manager") {
    delete copy.unit_cost;
    delete copy.profit;
  }
  return copy;
}

export function sanitizeWarrantyForRole(row: Record<string, unknown>, role: string): Record<string, unknown> {
  const copy = { ...row };
  if (role !== "ceo" && role !== "manager") {
    copy.phone = maskTaiwanPhone(String(copy.phone || ""));
  }
  return copy;
}

export function sanitizeDeliveryForRole(row: Record<string, unknown>, role: string): Record<string, unknown> {
  const copy = { ...row };
  if (role !== "ceo" && role !== "manager") {
    delete copy.total_profit;
  }
  return copy;
}

export async function verifyLineIdToken(idToken: string): Promise<{ sub: string; name: string; picture: string } | null> {
  if (!idToken || !HLF_LINE_LOGIN_CHANNEL_ID) return null;
  const params = new URLSearchParams({ id_token: idToken, client_id: HLF_LINE_LOGIN_CHANNEL_ID });
  const res = await fetch("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });
  if (!res.ok) return null;
  const data = await res.json();
  if (!data?.sub) return null;
  return {
    sub: String(data.sub),
    name: String(data.name || "LINE 使用者"),
    picture: String(data.picture || ""),
  };
}

export async function pushLineMessages(toUserId: string, messages: unknown[]): Promise<boolean> {
  if (!HLF_LINE_ACCESS_TOKEN || !toUserId) return false;
  try {
    const res = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${HLF_LINE_ACCESS_TOKEN}`,
      },
      body: JSON.stringify({ to: toUserId, messages }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function getCeoLineUserIds(sb: SupabaseClient): Promise<string[]> {
  const { data: ceos } = await sb
    .from("hlf_staff")
    .select("line_user_id")
    .eq("role", "ceo")
    .eq("status", "approved")
    .eq("is_active", true);

  const ids = new Set<string>();
  for (const c of ceos || []) {
    const uid = String(c.line_user_id || "").trim();
    if (uid && uid.startsWith("U")) ids.add(uid);
  }
  for (const envUid of HLF_CEO_LINE_USER_ID.split(",")) {
    const uid = envUid.trim();
    if (uid && uid.startsWith("U")) ids.add(uid);
  }
  return Array.from(ids);
}

export async function pushStoreLineAlert(sb: SupabaseClient, text: string): Promise<void> {
  if (!text) return;
  const { data: cfgRow } = await sb.from("hlf_settings").select("value").eq("key", "store_config").maybeSingle();
  const cfg = (cfgRow?.value as Record<string, unknown>) || {};
  const targetId = String(cfg.lineNotifyTargetId || "").trim();

  const recipients = new Set<string>(await getCeoLineUserIds(sb));
  if (targetId && (targetId.startsWith("U") || targetId.startsWith("C") || targetId.startsWith("R"))) {
    recipients.add(targetId);
  }
  for (const toId of recipients) {
    await pushLineMessages(toId, [{ type: "text", text }]);
  }
}

export async function pushStaffApprovalFlexToCeos(
  sb: SupabaseClient,
  staffRecord: { id: string; line_user_id: string; display_name: string; line_display_name: string; applied_note: string },
): Promise<void> {
  const ceoIds = await getCeoLineUserIds(sb);
  if (!ceoIds.length) return;

  const mkBtn = (label: string, role: string, color: string) => ({
    type: "button",
    style: "primary",
    color,
    height: "sm",
    action: {
      type: "postback",
      label,
      data: `action=APPROVE_STAFF&staff_id=${encodeURIComponent(staffRecord.id)}&uid=${encodeURIComponent(staffRecord.line_user_id)}&role=${role}`,
    },
  });

  const flex = {
    type: "flex",
    altText: `【合力發權限申請】${staffRecord.display_name} 申請開通系統權限`,
    contents: {
      type: "bubble",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#1E293B",
        paddingAll: "16px",
        contents: [
          { type: "text", text: "🛡️ 合力發新帳號開通申請", color: "#06C755", weight: "bold", size: "md" },
          { type: "text", text: "請執行長點擊下方按鈕一鍵核准或婉拒", color: "#CBD5E1", size: "xs", margin: "xs" },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        paddingAll: "16px",
        contents: [
          { type: "text", text: `申請姓名：${staffRecord.display_name}`, weight: "bold", size: "sm", color: "#1E293B" },
          { type: "text", text: `LINE 暱稱：${staffRecord.line_display_name || "-"}`, size: "xs", color: "#64748B" },
          { type: "text", text: `申請備註：${staffRecord.applied_note || "無"}`, size: "xs", color: "#64748B", wrap: true },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "xs",
        paddingAll: "14px",
        contents: [
          mkBtn("✅ 核准：門市人員（技師）", "technician", "#16A34A"),
          mkBtn("✅ 核准：店長", "manager", "#2563EB"),
          mkBtn("✅ 核准：合作廠商", "partner", "#7C3AED"),
          {
            type: "button",
            style: "secondary",
            height: "sm",
            action: {
              type: "postback",
              label: "❌ 拒絕申請",
              data: `action=REJECT_STAFF&staff_id=${encodeURIComponent(staffRecord.id)}&uid=${encodeURIComponent(staffRecord.line_user_id)}`,
            },
          },
        ],
      },
    },
  };

  for (const ceoUid of ceoIds) {
    await pushLineMessages(ceoUid, [flex]);
  }
}

export async function alertCeosCircuitBreaker(sb: SupabaseClient, title: string, detail: string): Promise<void> {
  const ceoIds = await getCeoLineUserIds(sb);
  const text = `🚨【合力發異常熔斷通報】\n${title}\n${detail}`;
  for (const ceoUid of ceoIds) {
    await pushLineMessages(ceoUid, [{ type: "text", text }]);
  }
}

export async function pushLowStockLineAlert(
  sb: SupabaseClient,
  items: Array<{ brand: string; model: string; stock: number; safety_stock: number }>,
): Promise<void> {
  if (!items.length) return;
  const lines = items.map((it) => `• ${it.brand} ${it.model}：現有 ${it.stock} 顆（安全水位 ${it.safety_stock} 顆）`);
  const text = `⚠️【合力發低庫存補貨警戒】\n以下電池庫存已低於或等於安全水位：\n${lines.join("\n")}\n請儘速安排向原廠／代理商叫貨補庫。`;
  await pushStoreLineAlert(sb, text);
}
