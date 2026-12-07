import {
  AuthCtx,
  alertCeosCircuitBreaker,
  generateWarrantyNo,
  jsonResponse,
  pushLowStockLineAlert,
  pushStoreLineAlert,
  sanitizeBatteryForRole,
  sanitizeDeliveryForRole,
  sanitizeLogForRole,
  sanitizeWarrantyForRole,
} from "../lib/common.ts";

const RECYCLE_UNIT_DISCOUNT: Record<string, number> = {
  car_std: 300,
  car_lg: 400,
  moto: 50,
};

export async function handleInventoryAndSales(ctx: AuthCtx): Promise<Response | null> {
  const { sb, req, role, uid, uname, action, payload } = ctx;

  if (action === "FETCH_ALL") {
    if (role === "partner") {
      const { data: staffRow } = await sb
        .from("hlf_staff")
        .select("partner_company_name")
        .eq("line_user_id", uid)
        .maybeSingle();

      const companyName = String(staffRow?.partner_company_name || "").trim();
      let query = sb.from("hlf_delivery_receipts").select("*").order("signed_at", { ascending: false }).limit(100);
      if (companyName) {
        query = query.or(`partner_line_user_id.eq.${uid},customer_name.eq.${companyName}`);
      } else {
        query = query.eq("partner_line_user_id", uid);
      }
      const { data: deliveries, error } = await query;
      if (error) return jsonResponse({ ok: false, error: error.message }, 500, req);

      return jsonResponse(
        {
          ok: true,
          batteries: [],
          suppliers: [],
          logs: [],
          warranties: [],
          settlements: [],
          staff: [],
          approvalRequests: [],
          deliveryReceipts: (deliveries || []).map((r) => sanitizeDeliveryForRole(r, role)),
          recyclePending: { car_std: 0, car_lg: 0, moto: 0, total: 0 },
          storeConfig: { storeName: "合力發電池" },
        },
        200,
        req,
      );
    }

    const isMgr = role === "ceo" || role === "manager";
    const [bRes, supRes, logRes, warRes, setRes, stfRes, cfgRes, delRes, appRes] = await Promise.all([
      sb.from("hlf_batteries").select("*").eq("is_active", true).order("sku_code", { ascending: true }),
      sb.from("hlf_suppliers").select("*").eq("is_active", true).order("name", { ascending: true }),
      sb.from("hlf_inventory_logs").select("*").order("created_at", { ascending: false }).limit(200),
      sb.from("hlf_warranties").select("*").order("created_at", { ascending: false }).limit(150),
      sb.from("hlf_recycle_settlements").select("*").order("settled_at", { ascending: false }).limit(50),
      isMgr
        ? sb.from("hlf_staff").select("*").eq("is_active", true).order("created_at", { ascending: true })
        : Promise.resolve({ data: [], error: null }),
      sb.from("hlf_settings").select("key, value").in("key", ["recycle_pending", "store_config"]),
      sb.from("hlf_delivery_receipts").select("*").order("signed_at", { ascending: false }).limit(100),
      isMgr
        ? sb.from("hlf_approval_requests").select("*").order("created_at", { ascending: false }).limit(50)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const settingsMap: Record<string, unknown> = {};
    (cfgRes.data || []).forEach((row: Record<string, unknown>) => {
      settingsMap[String(row.key)] = row.value;
    });
    const storeCfg = (settingsMap.store_config as Record<string, unknown>) || {};

    return jsonResponse(
      {
        ok: true,
        batteries: (bRes.data || []).map((b) => sanitizeBatteryForRole(b, role)),
        suppliers: supRes.data || [],
        logs: (logRes.data || []).map((l) => sanitizeLogForRole(l, role)),
        warranties: (warRes.data || []).map((w) => sanitizeWarrantyForRole(w, role)),
        settlements: setRes.data || [],
        staff: stfRes.data || [],
        approvalRequests: appRes.data || [],
        deliveryReceipts: (delRes.data || []).map((r) => sanitizeDeliveryForRole(r, role)),
        recyclePending: settingsMap.recycle_pending || { car_std: 0, car_lg: 0, moto: 0, total: 0 },
        storeConfig: {
          storeName: String(storeCfg.storeName || "合力發電池"),
          liffId: String(storeCfg.liffId || ""),
          lineNotifyTargetId: isMgr ? String(storeCfg.lineNotifyTargetId || "") : "",
        },
      },
      200,
      req,
    );
  }

  if (action === "EXECUTE_SALE") {
    const batteryId = String(payload.battery_id || "");
    const qty = Number(payload.qty || 0);
    const unitPrice = Number(payload.unit_price || 0);
    const recycleType = String(payload.recycle_type || "none");
    const recycleQty = recycleType === "none" ? 0 : Number(payload.recycle_qty ?? qty);
    const recycleDiscount = Number(payload.recycle_discount || 0);
    const oldBatterySerial = String(payload.old_battery_serial || "").trim().toUpperCase();
    const privacyAck = Boolean(payload.privacy_notice_ack);

    if (!privacyAck) {
      return jsonResponse({ ok: false, error: "須先勾選台灣《個資法》告知聲明" }, 400, req);
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      return jsonResponse({ ok: false, error: "出貨數量必須大於 0" }, 400, req);
    }
    if (!Number.isFinite(recycleQty) || recycleQty < 0 || recycleQty > qty) {
      return jsonResponse({ ok: false, error: "實際回收舊電池顆數不可超過本次出貨顆數" }, 400, req);
    }
    if (!Number.isFinite(recycleDiscount) || recycleDiscount < 0) {
      return jsonResponse({ ok: false, error: "舊電池折抵金額不可為負數" }, 400, req);
    }

    const { data: bat } = await sb.from("hlf_batteries").select("*").eq("id", batteryId).eq("is_active", true).maybeSingle();
    if (!bat) return jsonResponse({ ok: false, error: "找不到指定電池品項" }, 404, req);

    if (oldBatterySerial) {
      const { data: dupWar } = await sb
        .from("hlf_warranties")
        .select("warranty_no, customer_name")
        .ilike("old_battery_serial", oldBatterySerial)
        .limit(1)
        .maybeSingle();

      if (dupWar) {
        const summary = `舊電池重複綁定折抵熔斷：序號 ${oldBatterySerial} 已於保固單 ${dupWar.warranty_no} 使用`;
        await sb.from("hlf_approval_requests").insert({
          request_type: "recycle_duplicate_serial",
          summary,
          reason: `重複綁定舊電池識別碼 ${oldBatterySerial}`,
          payload: { ...payload, old_battery_serial: oldBatterySerial },
          requested_by_line_id: uid,
          requested_by_name: uname,
          requested_by_role: role,
        });
        await alertCeosCircuitBreaker(sb, "舊電池防重複綁定熔斷", `${summary}\n經手人：${uname}`);
        return jsonResponse(
          { ok: false, circuit_breaker: true, error: `舊電池識別碼 ${oldBatterySerial} 已綁定過折抵，嚴禁重複使用！已通報執行長` },
          409,
          req,
        );
      }
    }

    const maxStdDiscount = (RECYCLE_UNIT_DISCOUNT[recycleType] || 0) * recycleQty;
    const effectivePrice = unitPrice > 0 ? unitPrice : Number(bat.price || 0);
    const isDiscountAnomaly = recycleDiscount > maxStdDiscount || effectivePrice < Number(bat.cost || 0);

    if (isDiscountAnomaly && role !== "ceo" && role !== "manager") {
      const summary = `銷貨異常熔斷：${bat.brand} ${bat.model} ×${qty}，折抵 $${recycleDiscount}（標準上限 $${maxStdDiscount}）`;
      await sb.from("hlf_approval_requests").insert({
        request_type: "recycle_discount_anomaly",
        summary,
        reason: String(payload.note || "折抵金額異常或單價低於成本"),
        payload,
        requested_by_line_id: uid,
        requested_by_name: uname,
        requested_by_role: role,
      });
      await alertCeosCircuitBreaker(sb, "銷貨折抵異常／低於成本熔斷", `${summary}\n經手人：${uname}`);
      return jsonResponse(
        { ok: false, circuit_breaker: true, error: "折抵金額異常或單價低於成本，已觸發熔斷並通報店長／執行長審核" },
        409,
        req,
      );
    }

    const warrantyNo = generateWarrantyNo();
    const { data: txResult, error: txErr } = await sb.rpc("hlf_execute_sale_tx", {
      p_battery_id: batteryId,
      p_qty: qty,
      p_unit_price: effectivePrice,
      p_recycle_type: recycleType,
      p_recycle_qty: recycleQty,
      p_recycle_discount: recycleDiscount,
      p_customer_name: String(payload.customer_name || "現場車主"),
      p_phone: String(payload.phone || ""),
      p_warranty_months: Number(payload.warranty_months || 12),
      p_warranty_no: warrantyNo,
      p_operator_name: uname,
      p_operator_role: role,
      p_operator_line_user_id: uid,
      p_privacy_notice_ack: privacyAck,
      p_note: String(payload.note || ""),
      p_old_battery_serial: oldBatterySerial,
    });

    if (txErr) {
      const isDup = String(txErr.message || "").includes("DUPLICATE_OLD_BATTERY_SERIAL");
      return jsonResponse({ ok: false, circuit_breaker: isDup, error: txErr.message }, isDup ? 409 : 400, req);
    }

    if (txResult?.low_stock_alert && txResult?.battery) {
      await pushLowStockLineAlert(sb, [{
        brand: String(txResult.battery.brand || bat.brand),
        model: String(txResult.battery.model || bat.model),
        stock: Number(txResult.battery.stock ?? 0),
        safety_stock: Number(bat.safety_stock ?? 0),
      }]);
    }

    return jsonResponse(
      {
        ok: true,
        battery: sanitizeBatteryForRole(txResult.battery, role),
        log: sanitizeLogForRole(txResult.log, role),
        warranty: sanitizeWarrantyForRole(txResult.warranty, role),
        recyclePending: txResult.recycle_pending,
        lowStockAlert: Boolean(txResult.low_stock_alert),
      },
      200,
      req,
    );
  }

  if (action === "SUBMIT_BLIND_COUNT") {
    const batteryId = String(payload.battery_id || "");
    const countedStock = Number(payload.counted_stock);
    const reason = String(payload.reason || "").trim();

    if (!Number.isFinite(countedStock) || countedStock < 0) {
      return jsonResponse({ ok: false, error: "實盤數量必須為 0 以上之數字" }, 400, req);
    }

    const { data: bat } = await sb.from("hlf_batteries").select("*").eq("id", batteryId).eq("is_active", true).maybeSingle();
    if (!bat) return jsonResponse({ ok: false, error: "找不到電池品項" }, 404, req);

    const bookStock = Number(bat.stock || 0);
    const diff = countedStock - bookStock;
    const lossRatio = diff < 0 ? Math.abs(diff) / Math.max(bookStock, 1) : 0;

    if (lossRatio > 0.03) {
      if (!reason) {
        return jsonResponse({ ok: false, require_reason: true, error: "盤損差異超過 3%，必須填寫盤損原因才能送出" }, 400, req);
      }
      const summary = `盲盤盤損超標（>${Math.round(lossRatio * 100)}%）：${bat.brand} ${bat.model} 帳面 ${bookStock} → 實盤 ${countedStock}（差 ${diff}）`;
      await sb.from("hlf_approval_requests").insert({
        request_type: "blind_count_variance",
        summary,
        reason,
        payload: { battery_id: batteryId, book_stock: bookStock, counted_stock: countedStock, diff },
        requested_by_line_id: uid,
        requested_by_name: uname,
        requested_by_role: role,
      });
      await alertCeosCircuitBreaker(sb, "盲盤盤損超標（> 3%）熔斷通報", `${summary}\n原因：${reason}\n盤點人員：${uname}`);
      if (role !== "ceo" && role !== "manager") {
        return jsonResponse({ ok: false, circuit_breaker: true, error: "盤損超過 3%，已鎖定並通報執行長審核" }, 409, req);
      }
    }

    const { data: updatedBat, error: upErr } = await sb
      .from("hlf_batteries")
      .update({ stock: Math.max(0, countedStock), updated_at: new Date().toISOString() })
      .eq("id", batteryId)
      .select()
      .single();

    if (upErr || !updatedBat) {
      return jsonResponse({ ok: false, error: upErr?.message || "更新庫存失敗" }, 500, req);
    }

    await sb.from("hlf_inventory_logs").insert({
      battery_id: batteryId,
      model: bat.model,
      brand: bat.brand,
      log_type: "adjust",
      qty_change: diff,
      unit_price: bat.price,
      unit_cost: bat.cost,
      amount: 0,
      profit: 0,
      note: `盲盤盤點：${reason || "正常盤點"}`,
      operator_name: uname,
      operator_role: role,
    });

    return jsonResponse({ ok: true, diff, battery: sanitizeBatteryForRole(updatedBat, role) }, 200, req);
  }

  if (action === "SUBMIT_PURCHASE") {
    const batteryId = String(payload.battery_id || "");
    const supplierId = String(payload.supplier_id || "").trim();
    const qty = Number(payload.qty || 0);
    const reqCost = Number(payload.unit_cost || 0);
    const batch = String(payload.batch || "").trim();
    const reason = String(payload.reason || "").trim();

    if (!Number.isFinite(qty) || qty <= 0) {
      return jsonResponse({ ok: false, error: "入庫數量必須大於 0" }, 400, req);
    }

    const { data: bat } = await sb.from("hlf_batteries").select("*").eq("id", batteryId).eq("is_active", true).maybeSingle();
    if (!bat) return jsonResponse({ ok: false, error: "找不到電池品項" }, 404, req);

    const oldCost = Number(bat.cost || 0);
    const newCost = role === "ceo" || role === "manager" ? (reqCost > 0 ? reqCost : oldCost) : oldCost;
    const surgeRatio = oldCost > 0 && newCost > oldCost ? (newCost - oldCost) / oldCost : 0;

    if (surgeRatio > 0.05) {
      if (!reason) {
        return jsonResponse({ ok: false, require_reason: true, error: "進貨單價漲幅超過 5%，必須填寫漲價說明才能送出" }, 400, req);
      }
      const summary = `進貨成本漲幅超標（+${Math.round(surgeRatio * 100)}%）：${bat.brand} ${bat.model} 原成本 $${oldCost} → 新進價 $${newCost}`;
      await sb.from("hlf_approval_requests").insert({
        request_type: "purchase_cost_surge",
        summary,
        reason,
        payload: { battery_id: batteryId, qty, old_cost: oldCost, new_cost: newCost, batch },
        requested_by_line_id: uid,
        requested_by_name: uname,
        requested_by_role: role,
      });
      await alertCeosCircuitBreaker(sb, "採購進價漲幅 > 5% 熔斷通報", `${summary}\n說明：${reason}\n經手人：${uname}`);
    }

    const keepNeedsCharge = Boolean(bat.needs_charge) || Number(bat.age_days || 0) >= 90;
    const patch: Record<string, unknown> = {
      stock: Number(bat.stock || 0) + qty,
      cost: newCost,
      batch: batch || bat.batch,
      needs_charge: keepNeedsCharge,
      age_days: keepNeedsCharge ? bat.age_days : 0,
      updated_at: new Date().toISOString(),
    };
    if (supplierId) patch.supplier_id = supplierId;

    const { data: updatedBat } = await sb
      .from("hlf_batteries")
      .update(patch)
      .eq("id", batteryId)
      .select()
      .single();

    await sb.from("hlf_inventory_logs").insert({
      battery_id: batteryId,
      model: bat.model,
      brand: bat.brand,
      log_type: "purchase",
      qty_change: qty,
      unit_price: bat.price,
      unit_cost: newCost,
      amount: newCost * qty,
      profit: 0,
      note: `進貨入庫（批號 ${batch || bat.batch}）${reason ? `｜${reason}` : ""}`,
      operator_name: uname,
      operator_role: role,
    });

    return jsonResponse(
      {
        ok: true,
        preservedNeedsCharge: keepNeedsCharge,
        surgeAlert: surgeRatio > 0.05,
        battery: sanitizeBatteryForRole(updatedBat || bat, role),
      },
      200,
      req,
    );
  }

  if (action === "COMPLETE_RECHARGE") {
    const batteryId = String(payload.battery_id || "");
    const { data: bat } = await sb
      .from("hlf_batteries")
      .update({ needs_charge: false, age_days: 0, last_recharged_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", batteryId)
      .select()
      .single();
    if (!bat) return jsonResponse({ ok: false, error: "找不到電池品項" }, 404, req);
    await sb.from("hlf_inventory_logs").insert({
      battery_id: batteryId,
      model: bat.model,
      brand: bat.brand,
      log_type: "adjust",
      qty_change: 0,
      unit_price: bat.price,
      unit_cost: bat.cost,
      amount: 0,
      profit: 0,
      note: "人工完成庫齡電池補電維護，解除補電提醒",
      operator_name: uname,
      operator_role: role,
    });
    return jsonResponse({ ok: true, battery: sanitizeBatteryForRole(bat, role) }, 200, req);
  }

  if (action === "SUBMIT_B2B_DELIVERY") {
    const items = Array.isArray(payload.items) ? (payload.items as Array<Record<string, unknown>>) : [];
    if (!items.length) return jsonResponse({ ok: false, error: "送貨明細不可為空" }, 400, req);

    const batIds = items.map((it) => String(it.battery_id || "")).filter(Boolean);
    const { data: bats } = await sb.from("hlf_batteries").select("*").in("id", batIds).eq("is_active", true);
    const batMap = new Map((bats || []).map((b) => [String(b.id), b]));

    const belowCostItems: string[] = [];
    let totalProfit = 0;
    let totalQty = 0;
    let totalAmount = 0;

    for (const it of items) {
      const dbBat = batMap.get(String(it.battery_id || ""));
      if (!dbBat) return jsonResponse({ ok: false, error: "送貨明細包含不存在或已下架的電池品項" }, 404, req);
      const unitPrice = Number(it.unit_price || 0);
      const qty = Number(it.qty || 0);
      if (qty <= 0) return jsonResponse({ ok: false, error: "送貨數量必須大於 0" }, 400, req);
      if (Number(dbBat.stock || 0) < qty) {
        return jsonResponse({ ok: false, error: `${dbBat.brand} ${dbBat.model} 庫存不足（現有 ${dbBat.stock} 顆）` }, 400, req);
      }
      const dbCost = Number(dbBat.cost || 0);
      if (unitPrice < dbCost) {
        belowCostItems.push(`${dbBat.brand} ${dbBat.model}（單價 $${unitPrice} < 成本 $${dbCost}）`);
      }
      totalQty += qty;
      totalAmount += unitPrice * qty;
      totalProfit += (unitPrice - dbCost) * qty;
    }

    if (belowCostItems.length > 0 && role !== "ceo" && role !== "manager") {
      const summary = `B2B 批發單價低於成本熔斷：${belowCostItems.join("、")}`;
      await sb.from("hlf_approval_requests").insert({
        request_type: "b2b_below_cost",
        summary,
        reason: String(payload.note || "批發單價低於進貨成本"),
        payload,
        requested_by_line_id: uid,
        requested_by_name: uname,
        requested_by_role: role,
      });
      await alertCeosCircuitBreaker(sb, "B2B 批發低於成本熔斷", `${summary}\n客戶：${payload.customer_name}\n經手人：${uname}`);
      return jsonResponse(
        { ok: false, circuit_breaker: true, error: "批發單價低於進貨成本，已觸發熔斷並通報店長／執行長審核" },
        409,
        req,
      );
    }

    const receiptNo = String(payload.receipt_no || `HLF-DLV-${Date.now()}`);
    const { data: receipt, error } = await sb
      .from("hlf_delivery_receipts")
      .insert({
        receipt_no: receiptNo,
        customer_name: String(payload.customer_name || ""),
        contact_name: String(payload.contact_name || ""),
        phone: String(payload.phone || ""),
        delivery_address: String(payload.delivery_address || ""),
        tax_id: String(payload.tax_id || ""),
        payment_method: String(payload.payment_method || "月結掛帳"),
        items,
        total_qty: totalQty,
        total_amount: totalAmount,
        total_profit: totalProfit,
        checklist: payload.checklist || {},
        signature_data: String(payload.signature_data || ""),
        photo_data: String(payload.photo_data || ""),
        signed_by: String(payload.signed_by || ""),
        note: String(payload.note || ""),
        operator_name: uname,
        operator_role: role,
        partner_line_user_id: String(payload.partner_line_user_id || ""),
      })
      .select()
      .single();

    if (error) return jsonResponse({ ok: false, error: error.message }, 400, req);

    const lowStockItems: Array<{ brand: string; model: string; stock: number; safety_stock: number }> = [];
    for (const it of items) {
      const dbBat = batMap.get(String(it.battery_id || ""));
      if (!dbBat) continue;
      const qty = Number(it.qty || 0);
      const unitPrice = Number(it.unit_price || 0);
      const newStock = Math.max(0, Number(dbBat.stock || 0) - qty);
      await sb.from("hlf_batteries").update({ stock: newStock, updated_at: new Date().toISOString() }).eq("id", dbBat.id);
      await sb.from("hlf_inventory_logs").insert({
        battery_id: dbBat.id,
        model: dbBat.model,
        brand: dbBat.brand,
        log_type: "sales",
        qty_change: -qty,
        unit_price: unitPrice,
        unit_cost: Number(dbBat.cost || 0),
        amount: unitPrice * qty,
        profit: (unitPrice - Number(dbBat.cost || 0)) * qty,
        note: `B2B 送貨簽收（${receiptNo} · ${payload.customer_name}）`,
        operator_name: uname,
        operator_role: role,
      });
      if (newStock <= Number(dbBat.safety_stock || 0)) {
        lowStockItems.push({
          brand: String(dbBat.brand),
          model: String(dbBat.model),
          stock: newStock,
          safety_stock: Number(dbBat.safety_stock || 0),
        });
      }
    }

    await pushStoreLineAlert(
      sb,
      `📦【合力發 B2B 送貨電子簽收完成】\n單號：${receiptNo}\n收貨廠商：${payload.customer_name}\n總計：${totalQty} 顆｜金額 $${totalAmount.toLocaleString("zh-TW")}\n付款方式：${payload.payment_method || "月結掛帳"}\n送貨人員：${uname}`,
    );

    if (lowStockItems.length) {
      await pushLowStockLineAlert(sb, lowStockItems);
    }

    return jsonResponse({ ok: true, receipt: sanitizeDeliveryForRole(receipt, role) }, 200, req);
  }

  return null;
}
