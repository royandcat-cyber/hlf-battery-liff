import { AuthCtx, jsonResponse, pushLineMessages, pushStoreLineAlert, sanitizeBatteryForRole } from "../lib/common.ts";

const ROLE_TITLES: Record<string, string> = {
  ceo: "執行長 (CEO)",
  manager: "門市店長",
  technician: "門市技師",
  partner: "合作廠商",
};

const ROLE_LABELS: Record<string, string> = {
  ceo: "執行長",
  manager: "店長",
  technician: "門市人員",
  partner: "合作廠商",
};

export async function handleAdminAndSettings(ctx: AuthCtx): Promise<Response | null> {
  const { sb, req, role, uid, uname, action, payload } = ctx;

  if (action === "UPSERT_BATTERY") {
    const id = String(payload.id || "").trim();
    const record: Record<string, unknown> = {
      sku_code: String(payload.sku_code || "").trim(),
      barcode: payload.barcode ? String(payload.barcode).trim() : null,
      model: String(payload.model || "").trim(),
      brand: String(payload.brand || "").trim(),
      category: String(payload.category || "日規汽車"),
      supplier_id: payload.supplier_id ? String(payload.supplier_id) : null,
      stock: Math.max(0, Number(payload.stock || 0)),
      safety_stock: Math.max(0, Number(payload.safety_stock || 5)),
      batch: String(payload.batch || "").trim(),
      price: Math.max(0, Number(payload.price || 0)),
      cost: Math.max(0, Number(payload.cost || 0)),
      updated_at: new Date().toISOString(),
    };
    if (!record.sku_code || !record.model || !record.brand) {
      return jsonResponse({ ok: false, error: "品項編號、型號與品牌不可為空" }, 400, req);
    }

    if (id) {
      const { data, error } = await sb.from("hlf_batteries").update(record).eq("id", id).select().single();
      if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);
      return jsonResponse({ ok: true, battery: sanitizeBatteryForRole(data, role) }, 200, req);
    }

    const { data, error } = await sb.from("hlf_batteries").insert({ ...record, is_active: true }).select().single();
    if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);
    return jsonResponse({ ok: true, battery: sanitizeBatteryForRole(data, role) }, 200, req);
  }

  if (action === "ARCHIVE_BATTERY") {
    const id = String(payload.id || "").trim();
    if (!id) return jsonResponse({ ok: false, error: "缺少電池 ID" }, 400, req);
    const { error } = await sb.from("hlf_batteries").update({ is_active: false, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);
    return jsonResponse({ ok: true }, 200, req);
  }

  if (action === "UPSERT_SUPPLIER") {
    const id = String(payload.id || "").trim();
    const record = {
      name: String(payload.name || "").trim(),
      contact_name: String(payload.contact_name || "").trim(),
      phone: String(payload.phone || "").trim(),
      note: String(payload.note || "").trim(),
    };
    if (!record.name) return jsonResponse({ ok: false, error: "供應商名稱不可為空" }, 400, req);
    if (id) {
      const { data, error } = await sb.from("hlf_suppliers").update(record).eq("id", id).select().single();
      if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);
      return jsonResponse({ ok: true, supplier: data }, 200, req);
    }
    const { data, error } = await sb.from("hlf_suppliers").insert({ ...record, is_active: true }).select().single();
    if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);
    return jsonResponse({ ok: true, supplier: data }, 200, req);
  }

  if (action === "ARCHIVE_SUPPLIER") {
    const id = String(payload.id || "").trim();
    if (!id) return jsonResponse({ ok: false, error: "缺少供應商 ID" }, 400, req);
    const { error } = await sb.from("hlf_suppliers").update({ is_active: false }).eq("id", id);
    if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);
    return jsonResponse({ ok: true }, 200, req);
  }

  if (action === "SUBMIT_RECYCLE_SETTLEMENT") {
    const vendorName = String(payload.vendor_name || "").trim();
    const qtyCarStd = Math.max(0, Number(payload.qty_car_std || 0));
    const qtyCarLg = Math.max(0, Number(payload.qty_car_lg || 0));
    const qtyMoto = Math.max(0, Number(payload.qty_moto || 0));
    const totalQty = qtyCarStd + qtyCarLg + qtyMoto;
    const revenueAmount = Math.max(0, Number(payload.revenue_amount || 0));
    const note = String(payload.note || "").trim();

    if (!vendorName || totalQty <= 0) {
      return jsonResponse({ ok: false, error: "請輸入回收廠商名稱並至少結算 1 顆舊電池" }, 400, req);
    }

    const { data: settlement, error } = await sb
      .from("hlf_recycle_settlements")
      .insert({
        vendor_name: vendorName,
        qty_car_std: qtyCarStd,
        qty_car_lg: qtyCarLg,
        qty_moto: qtyMoto,
        total_qty: totalQty,
        revenue_amount: revenueAmount,
        note,
        operator_name: uname,
      })
      .select()
      .single();

    if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);

    const { data: curPendRow } = await sb.from("hlf_settings").select("value").eq("key", "recycle_pending").maybeSingle();
    const curPend = (curPendRow?.value as Record<string, unknown>) || { car_std: 0, car_lg: 0, moto: 0, total: 0 };
    const nextStd = Math.max(0, Number(curPend.car_std || 0) - qtyCarStd);
    const nextLg = Math.max(0, Number(curPend.car_lg || 0) - qtyCarLg);
    const nextMoto = Math.max(0, Number(curPend.moto || 0) - qtyMoto);
    const nextPending = { car_std: nextStd, car_lg: nextLg, moto: nextMoto, total: nextStd + nextLg + nextMoto };

    await sb.from("hlf_settings").upsert({ key: "recycle_pending", value: nextPending, updated_at: new Date().toISOString() });
    await sb.from("hlf_inventory_logs").insert({
      battery_id: null,
      model: "舊電池回收清運",
      brand: vendorName,
      log_type: "recycle_settlement",
      qty_change: -totalQty,
      unit_price: 0,
      unit_cost: 0,
      amount: revenueAmount,
      profit: revenueAmount,
      note: `清運結算（汽車 ${qtyCarStd} / 歐規 ${qtyCarLg} / 機車 ${qtyMoto}）${note ? `｜${note}` : ""}`,
      operator_name: uname,
      operator_role: role,
    });

    await pushStoreLineAlert(
      sb,
      `♻️【合力發舊電池清運結算通知】\n回收廠商：${vendorName}\n結算顆數：${totalQty} 顆（汽車 ${qtyCarStd} / 歐規 ${qtyCarLg} / 機車 ${qtyMoto}）\n入帳收益：$${revenueAmount.toLocaleString("zh-TW")}\n剩餘待清運：${nextPending.total} 顆\n經手主管：${uname}`,
    );

    return jsonResponse({ ok: true, settlement, recyclePending: nextPending }, 200, req);
  }

  if (action === "SAVE_STORE_CONFIG") {
    const key = String(payload.key || "").trim();
    const rawVal = (payload.value as Record<string, unknown>) || {};

    if (key === "store_config") {
      if (role !== "ceo") return jsonResponse({ ok: false, error: "僅執行長可修改系統整合設定" }, 403, req);
      const { data: curRow } = await sb.from("hlf_settings").select("value").eq("key", "store_config").maybeSingle();
      const cur = (curRow?.value as Record<string, unknown>) || {};
      const cleanValue = {
        storeName: String(rawVal.storeName || cur.storeName || "合力發電池").trim(),
        liffId: String(rawVal.liffId ?? cur.liffId ?? "").trim(),
        lineNotifyTargetId: String(rawVal.lineNotifyTargetId ?? cur.lineNotifyTargetId ?? "").trim(),
      };
      const { error } = await sb
        .from("hlf_settings")
        .upsert({ key: "store_config", value: cleanValue, updated_at: new Date().toISOString() });
      if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);
      return jsonResponse({ ok: true, storeConfig: cleanValue }, 200, req);
    }

    if (key === "recycle_pending") {
      const carStd = Math.max(0, Number(rawVal.car_std || 0));
      const carLg = Math.max(0, Number(rawVal.car_lg || 0));
      const moto = Math.max(0, Number(rawVal.moto || 0));
      const cleanPending = { car_std: carStd, car_lg: carLg, moto, total: carStd + carLg + moto };
      const { error } = await sb
        .from("hlf_settings")
        .upsert({ key: "recycle_pending", value: cleanPending, updated_at: new Date().toISOString() });
      if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);
      return jsonResponse({ ok: true, recyclePending: cleanPending }, 200, req);
    }

    return jsonResponse({ ok: false, error: "不允許寫入該設定鍵名" }, 403, req);
  }

  if (action === "TEST_LINE_NOTIFY") {
    let targetId = String(payload.lineTargetId || "").trim();
    if (!targetId) {
      const { data: cfgRow } = await sb.from("hlf_settings").select("value").eq("key", "store_config").maybeSingle();
      targetId = String(((cfgRow?.value as Record<string, unknown>) || {}).lineNotifyTargetId || "").trim();
    }
    if (!targetId) {
      return jsonResponse({ ok: true, notified: false, message: "後端 Supabase Edge Function 運作正常（尚未填寫 LINE 通知對象 ID）" }, 200, req);
    }
    const nowText = new Date(Date.now() + 8 * 3600000).toISOString().replace("T", " ").slice(0, 19);
    const sent = await pushLineMessages(targetId, [{
      type: "text",
      text: `✅【合力發電池 Supabase 原生推播測試】\n連線狀態：正常（已全面遷移至永久免費架構）\n操作人員：${uname}\n測試時間：${nowText}`,
    }]);
    return jsonResponse(
      {
        ok: true,
        notified: sent,
        message: sent ? "LINE 推播測試成功！" : "Edge Function 連線正常，但 LINE 推播失敗（請確認 Channel Access Token 與對象 ID）",
      },
      200,
      req,
    );
  }

  if (action === "REVIEW_STAFF") {
    const id = String(payload.id || "").trim();
    const status = String(payload.status || "").trim();
    const targetRole = String(payload.role || "technician").toLowerCase();
    if (!id || !["approved", "rejected"].includes(status)) {
      return jsonResponse({ ok: false, error: "無效的審核參數" }, 400, req);
    }
    const safeRole = ROLE_TITLES[targetRole] ? targetRole : "technician";
    const safeTitle = String(payload.title || (status === "approved" ? ROLE_TITLES[safeRole] : "申請未通過"));

    const { data: target, error } = await sb
      .from("hlf_staff")
      .update({
        status,
        role: safeRole,
        title: safeTitle,
        is_active: status === "approved",
        reviewed_by: uname,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select()
      .single();

    if (error || !target) return jsonResponse({ ok: false, error: error?.message || "找不到該筆申請" }, 404, req);

    await sb.from("hlf_security_audit_logs").insert({
      event_type: "web_staff_review",
      actor_line_user_id: uid,
      actor_name: uname,
      target_line_user_id: String(target.line_user_id || ""),
      target_name: String(target.display_name || ""),
      requested_action: status,
      requested_role: safeRole,
      result: "allowed",
      reason: `網頁後台設定審核：${status === "approved" ? `核准為 ${ROLE_LABELS[safeRole]}` : "駁回申請"}`,
    });

    const targetUid = String(target.line_user_id || "");
    if (targetUid.startsWith("U")) {
      const msg = status === "approved"
        ? `✅【合力發進銷存權限已開通】\n${target.display_name} 您好，執行長（${uname}）已核准您的存取申請！\n核定角色：${ROLE_LABELS[safeRole] || safeRole}\n現在重新整理即可進入系統作業。`
        : `❌【合力發進銷存申請未通過】\n${target.display_name} 您好，您的系統存取申請未通過審核，如有疑問請直接聯繫執行長。`;
      await pushLineMessages(targetUid, [{ type: "text", text: msg }]);
    }

    return jsonResponse({ ok: true, staffRecord: target }, 200, req);
  }

  if (action === "DEACTIVATE_STAFF") {
    const id = String(payload.id || "").trim();
    if (!id) return jsonResponse({ ok: false, error: "缺少員工 ID" }, 400, req);

    const { data: target } = await sb.from("hlf_staff").select("*").eq("id", id).maybeSingle();
    if (!target) return jsonResponse({ ok: false, error: "找不到該員工資料" }, 404, req);
    if (String(target.line_user_id || "") === uid) {
      return jsonResponse({ ok: false, error: "嚴禁停用執行長自己的帳號" }, 403, req);
    }

    const { error } = await sb.from("hlf_staff").update({ is_active: false }).eq("id", id);
    if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);

    await sb.from("hlf_security_audit_logs").insert({
      event_type: "staff_deactivate",
      actor_line_user_id: uid,
      actor_name: uname,
      target_line_user_id: String(target.line_user_id || ""),
      target_name: String(target.display_name || ""),
      requested_action: "DEACTIVATE_STAFF",
      requested_role: String(target.role || ""),
      result: "allowed",
      reason: "執行長於系統設定移除白名單權限",
    });

    return jsonResponse({ ok: true }, 200, req);
  }

  if (action === "UPSERT_STAFF") {
    const id = String(payload.id || "").trim();
    const nextRole = String(payload.role || "technician").toLowerCase();
    if (!ROLE_TITLES[nextRole]) return jsonResponse({ ok: false, error: "無效的角色代碼" }, 400, req);

    if (id) {
      const { data: target } = await sb.from("hlf_staff").select("*").eq("id", id).maybeSingle();
      if (!target) return jsonResponse({ ok: false, error: "找不到該員工資料" }, 404, req);
      if (String(target.line_user_id || "") === uid && nextRole !== "ceo") {
        return jsonResponse({ ok: false, error: "嚴禁執行長自我降權" }, 403, req);
      }

      const { data: updated, error } = await sb
        .from("hlf_staff")
        .update({
          role: nextRole,
          title: String(payload.title || ROLE_TITLES[nextRole]),
          status: String(payload.status || "approved"),
          partner_company_name: payload.partner_company_name !== undefined
            ? String(payload.partner_company_name || "")
            : target.partner_company_name,
        })
        .eq("id", id)
        .select()
        .single();

      if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);

      await sb.from("hlf_security_audit_logs").insert({
        event_type: "staff_role_change",
        actor_line_user_id: uid,
        actor_name: uname,
        target_line_user_id: String(updated.line_user_id || ""),
        target_name: String(updated.display_name || ""),
        requested_action: "UPSERT_STAFF",
        requested_role: nextRole,
        result: "allowed",
        reason: `變更角色為 ${ROLE_LABELS[nextRole]}`,
      });
      return jsonResponse({ ok: true, staffRecord: updated }, 200, req);
    }

    const lineUid = String(payload.line_user_id || "").trim();
    const displayName = String(payload.display_name || "").trim();
    if (!lineUid || !displayName) return jsonResponse({ ok: false, error: "姓名與 LINE User ID 不可為空" }, 400, req);

    const { data: created, error } = await sb
      .from("hlf_staff")
      .upsert(
        {
          line_user_id: lineUid,
          display_name: displayName,
          line_display_name: String(payload.line_display_name || displayName),
          role: nextRole,
          title: String(payload.title || ROLE_TITLES[nextRole]),
          partner_company_name: String(payload.partner_company_name || ""),
          status: "approved",
          is_active: true,
          reviewed_by: uname,
          reviewed_at: new Date().toISOString(),
        },
        { onConflict: "line_user_id" },
      )
      .select()
      .single();

    if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);
    return jsonResponse({ ok: true, staffRecord: created }, 200, req);
  }

  if (action === "REVIEW_APPROVAL_REQUEST") {
    const id = String(payload.id || "").trim();
    const decision = String(payload.decision || "approved").toLowerCase();
    if (!id || !["approved", "rejected"].includes(decision)) {
      return jsonResponse({ ok: false, error: "無效的異常審核參數" }, 400, req);
    }

    const { data, error } = await sb
      .from("hlf_approval_requests")
      .update({
        status: decision,
        reviewed_by: uname,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select()
      .single();

    if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);
    return jsonResponse({ ok: true, approvalRequest: data }, 200, req);
  }

  return null;
}
