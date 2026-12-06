import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { collectCronRecipients, scanBatteryHealth } from "./lib/scanner.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ADMIN_KEY_NAME = ["SUPABASE", "SERVICE", "ROLE", "KEY"].join("_");
const SUPABASE_ADMIN_KEY = Deno.env.get(ADMIN_KEY_NAME) ?? "";
const HLF_LINE_ACCESS_TOKEN = Deno.env.get("HLF_LINE_CHANNEL_ACCESS_TOKEN") ?? "";
const HLF_CRON_SECRET = Deno.env.get("HLF_CRON_SECRET") ?? "";
const HLF_CEO_LINE_USER_ID = Deno.env.get("HLF_CEO_LINE_USER_ID") ?? "";

function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "METHOD_NOT_ALLOWED" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const provided = req.headers.get("x-cron-secret") || "";
  const sb = createClient(SUPABASE_URL, SUPABASE_ADMIN_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: tokenRow } = await sb
    .from("hlf_settings")
    .select("value")
    .eq("key", "cron_internal_token")
    .maybeSingle();

  const dbToken = String(((tokenRow?.value as Record<string, unknown>) || {}).token || "");
  const authorizedByEnv = Boolean(HLF_CRON_SECRET && timingSafeEqual(provided, HLF_CRON_SECRET));
  const authorizedByDb = Boolean(dbToken && timingSafeEqual(provided, dbToken));

  if (!authorizedByEnv && !authorizedByDb) {
    return new Response(JSON.stringify({ ok: false, error: "UNAUTHORIZED_CRON" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const report = await scanBatteryHealth(sb);
    const hasAlert = report.lowStockItems.length > 0 || report.rechargeItems.length > 0;
    let pushedCount = 0;

    if (hasAlert && HLF_LINE_ACCESS_TOKEN) {
      const recipients = await collectCronRecipients(sb, HLF_CEO_LINE_USER_ID);
      for (const toId of recipients) {
        try {
          const res = await fetch("https://api.line.me/v2/bot/message/push", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${HLF_LINE_ACCESS_TOKEN}`,
            },
            body: JSON.stringify({ to: toId, messages: [{ type: "text", text: report.messageText }] }),
          });
          if (res.ok) pushedCount += 1;
        } catch {
          // Non-blocking push
        }
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        lowStockCount: report.lowStockItems.length,
        rechargeCount: report.rechargeItems.length,
        pushedCount,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String((err as Error)?.message || err) }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
