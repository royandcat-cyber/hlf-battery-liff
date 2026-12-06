import { SupabaseClient } from "npm:@supabase/supabase-js@2";

export interface ScanReport {
  lowStockItems: Array<{ brand: string; model: string; stock: number; safety_stock: number }>;
  rechargeItems: Array<{ brand: string; model: string; age_days: number; batch: string }>;
  messageText: string;
}

export async function scanBatteryHealth(sb: SupabaseClient): Promise<ScanReport> {
  const { data: batteries, error } = await sb
    .from("hlf_batteries")
    .select("brand, model, stock, safety_stock, age_days, needs_charge, batch")
    .eq("is_active", true)
    .order("stock", { ascending: true });

  if (error) {
    throw new Error(`讀取電池庫存失敗：${error.message}`);
  }

  const lowStockItems: Array<{ brand: string; model: string; stock: number; safety_stock: number }> = [];
  const rechargeItems: Array<{ brand: string; model: string; age_days: number; batch: string }> = [];

  for (const b of batteries || []) {
    const stock = Number(b.stock || 0);
    const safety = Number(b.safety_stock || 0);
    const ageDays = Number(b.age_days || 0);
    if (stock <= safety) {
      lowStockItems.push({
        brand: String(b.brand || ""),
        model: String(b.model || ""),
        stock,
        safety_stock: safety,
      });
    }
    if (Boolean(b.needs_charge) || ageDays >= 90) {
      rechargeItems.push({
        brand: String(b.brand || ""),
        model: String(b.model || ""),
        age_days: ageDays,
        batch: String(b.batch || "-"),
      });
    }
  }

  const taipeiNow = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16).replace("T", " ");
  const sections: string[] = [`🔋【合力發電池每日自動巡檢通知】\n巡檢時間：${taipeiNow}（台北時間）`];

  if (lowStockItems.length > 0) {
    const lines = lowStockItems.map(
      (it) => `• ${it.brand} ${it.model}：現有 ${it.stock} 顆（安全水位 ${it.safety_stock} 顆）`,
    );
    sections.push(`⚠️ 低庫存需補貨（${lowStockItems.length} 項）：\n${lines.join("\n")}`);
  }

  if (rechargeItems.length > 0) {
    const lines = rechargeItems.map(
      (it) => `• ${it.brand} ${it.model}（批號 ${it.batch}，庫齡 ${it.age_days} 天）`,
    );
    sections.push(`⚡ 庫齡需補電維護（${rechargeItems.length} 項）：\n${lines.join("\n")}`);
  }

  return {
    lowStockItems,
    rechargeItems,
    messageText: sections.join("\n\n"),
  };
}

export async function collectCronRecipients(sb: SupabaseClient, envCeosRaw: string): Promise<string[]> {
  const [cfgRes, ceoRes] = await Promise.all([
    sb.from("hlf_settings").select("value").eq("key", "store_config").maybeSingle(),
    sb.from("hlf_staff").select("line_user_id").eq("role", "ceo").eq("status", "approved").eq("is_active", true),
  ]);

  const recipients = new Set<string>();
  const cfg = (cfgRes.data?.value as Record<string, unknown>) || {};
  const targetId = String(cfg.lineNotifyTargetId || "").trim();
  if (targetId && (targetId.startsWith("U") || targetId.startsWith("C") || targetId.startsWith("R"))) {
    recipients.add(targetId);
  }

  for (const c of ceoRes.data || []) {
    const uid = String(c.line_user_id || "").trim();
    if (uid && uid.startsWith("U")) recipients.add(uid);
  }
  for (const envUid of envCeosRaw.split(",")) {
    const uid = envUid.trim();
    if (uid && uid.startsWith("U")) recipients.add(uid);
  }

  return Array.from(recipients);
}
