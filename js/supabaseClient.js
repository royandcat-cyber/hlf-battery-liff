// 合力發電池 - 統一後端 API Gateway 存取層 + 內建隔離模擬模式 (Mock Mode)
// 正式環境：所有請求強制透過 hlf-api-gateway 驗證 LINE id_token，零前端直連資料表
// 模擬環境（localhost / ?mock=1）：使用隔離假資料完整演練角色權限、遮罩與異常熔斷，零真實資料庫寫入

import { DEFAULT_CONFIG } from './config.js';
import { getLiffIdToken, isMockModeEnabled } from './liffService.js';

let currentMockRole = 'ceo';
let currentMockUser = {
  lineUserId: 'MOCK_CEO_001',
  displayName: '合力發執行長',
  role: 'ceo',
  title: '執行長 (CEO)',
  partnerCompanyName: '',
};

export function setApiMockContext(user) {
  if (!user) return;
  currentMockRole = user.role || 'technician';
  currentMockUser = { ...user };
}

export function isUsingMockApi() {
  return isMockModeEnabled();
}

export function maskTaiwanPhone(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  if (raw.includes('***')) return raw;
  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 10) return `${digits.slice(0, 4)}-***-${digits.slice(-3)}`;
  if (digits.length >= 7) return `${digits.slice(0, 3)}***${digits.slice(-2)}`;
  return '***';
}

// ==================== 隔離假資料集（Mock Store） ====================
function createInitialMockDb() {
  const today = new Date().toISOString().slice(0, 10);
  const nextYear = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
  return {
    suppliers: [
      { id: 'sup-1', name: '湯淺原廠代理', contact_name: '林經理', phone: '02-2988-1122', note: '日規主力', is_active: true },
      { id: 'sup-2', name: '華達歐規總代理', contact_name: '陳副理', phone: '02-2655-3344', note: 'AGM 啟停專用', is_active: true },
    ],
    batteries: [
      {
        id: 'bat-1',
        sku_code: 'BAT-01',
        barcode: '471000100101',
        model: '55B24L',
        brand: 'YUASA 湯淺',
        category: '日規汽車',
        supplier_id: 'sup-1',
        stock: 20,
        safety_stock: 5,
        price: 2600,
        cost: 1650,
        batch: '26W45',
        age_days: 22,
        needs_charge: false,
        is_active: true,
      },
      {
        id: 'bat-2',
        sku_code: 'BAT-02',
        barcode: '471000100102',
        model: 'DIN74 AGM',
        brand: 'VARTA 華達',
        category: '歐規汽車',
        supplier_id: 'sup-2',
        stock: 10,
        safety_stock: 4,
        price: 6800,
        cost: 4600,
        batch: '26W30',
        age_days: 98,
        needs_charge: true,
        is_active: true,
      },
      {
        id: 'bat-3',
        sku_code: 'BAT-03',
        barcode: '471000100103',
        model: 'TTZ10S',
        brand: 'GS 統力',
        category: '機車電池',
        supplier_id: 'sup-1',
        stock: 3,
        safety_stock: 6,
        price: 1150,
        cost: 720,
        batch: '26W48',
        age_days: 10,
        needs_charge: false,
        is_active: true,
      },
    ],
    logs: [
      {
        id: 'log-1',
        battery_id: 'bat-1',
        model: '55B24L',
        brand: 'YUASA 湯淺',
        log_type: 'sales',
        qty_change: -1,
        unit_price: 2600,
        unit_cost: 1650,
        amount: 2300,
        profit: 650,
        note: 'ABC-1234 · 保固 12 個月 (含舊電池折抵 -$300)',
        operator_name: '王技師',
        operator_role: 'technician',
        created_at: new Date(Date.now() - 3600000).toISOString(),
      },
    ],
    warranties: [
      {
        id: 'war-1',
        warranty_no: 'HLF-20261207-0001',
        battery_id: 'bat-1',
        model: '55B24L',
        brand: 'YUASA 湯淺',
        batch: '26W45',
        customer_name: 'ABC-1234 林先生',
        phone: '0912-345-678',
        line_user_id: '',
        operator_line_user_id: 'MOCK_TECH_001',
        customer_line_user_id: '',
        privacy_notice_ack: true,
        qty: 1,
        warranty_months: 12,
        installed_at: today,
        expires_at: nextYear,
        final_amount: 2300,
        has_recycle: true,
        recycle_qty: 1,
        recycle_discount: 300,
        old_battery_serial: 'OLD-BAT-USED-001',
        operator_name: '王技師',
        created_at: new Date(Date.now() - 3600000).toISOString(),
      },
    ],
    settlements: [
      {
        id: 'set-1',
        vendor_name: '永盛環保資源回收',
        qty_car_std: 12,
        qty_car_lg: 4,
        qty_moto: 6,
        total_qty: 22,
        revenue_amount: 5800,
        note: '現場秤重現金收款',
        operator_name: '陳店長',
        settled_at: new Date(Date.now() - 86400000 * 2).toISOString(),
      },
    ],
    staff: [
      { id: 'stf-1', line_user_id: 'MOCK_CEO_001', display_name: '合力發執行長', line_display_name: '合力發執行長', role: 'ceo', title: '執行長 (CEO)', partner_company_name: '', status: 'approved', is_active: true },
      { id: 'stf-2', line_user_id: 'MOCK_MGR_001', display_name: '陳店長', line_display_name: '陳店長', role: 'manager', title: '門市店長', partner_company_name: '', status: 'approved', is_active: true },
      { id: 'stf-3', line_user_id: 'MOCK_TECH_001', display_name: '王技師', line_display_name: '王技師', role: 'technician', title: '門市技師', partner_company_name: '', status: 'approved', is_active: true },
      { id: 'stf-4', line_user_id: 'MOCK_PARTNER_001', display_name: '大安汽車保修廠', line_display_name: '大安保修-張老闆', role: 'partner', title: '合作廠商', partner_company_name: '大安汽車保修廠', status: 'approved', is_active: true },
      { id: 'stf-5', line_user_id: 'MOCK_PENDING_001', display_name: '李新人', line_display_name: '阿李', role: 'technician', title: '待執行長審核', partner_company_name: '', status: 'pending', applied_note: '三重門市新進技師', is_active: true },
    ],
    deliveryReceipts: [
      {
        id: 'dlv-1',
        receipt_no: 'HLF-DLV-20261207-1001',
        customer_name: '大安汽車保修廠',
        contact_name: '張老闆',
        phone: '0922-888-999',
        delivery_address: '台北市大安區建國南路二段88號',
        tax_id: '12345678',
        payment_method: '月結掛帳',
        items: [{ battery_id: 'bat-1', model: '55B24L', brand: 'YUASA 湯淺', qty: 4, unit_price: 2100, subtotal: 8400 }],
        total_qty: 4,
        total_amount: 8400,
        total_profit: 1800,
        checklist: { noDamage: true, noLeak: true, batchChecked: true, voltageOk: true },
        signature_data: '',
        photo_data: '',
        signed_by: '張老闆',
        note: '大安廠專屬月結送貨單',
        operator_name: '王技師',
        operator_role: 'technician',
        partner_line_user_id: 'MOCK_PARTNER_001',
        signed_at: new Date(Date.now() - 7200000).toISOString(),
        created_at: new Date(Date.now() - 7200000).toISOString(),
      },
      {
        id: 'dlv-2',
        receipt_no: 'HLF-DLV-20261207-1002',
        customer_name: '內湖聯合修配廠',
        contact_name: '黃廠長',
        phone: '0933-777-666',
        delivery_address: '台北市內湖區瑞光路120號',
        tax_id: '87654321',
        payment_method: '貨到收現',
        items: [{ battery_id: 'bat-2', model: 'DIN74 AGM', brand: 'VARTA 華達', qty: 2, unit_price: 5800, subtotal: 11600 }],
        total_qty: 2,
        total_amount: 11600,
        total_profit: 2400,
        checklist: { noDamage: true, noLeak: true, batchChecked: true, voltageOk: true },
        signature_data: '',
        photo_data: '',
        signed_by: '黃廠長',
        note: '其他客戶機密簽收單（合作廠商不可見）',
        operator_name: '陳店長',
        operator_role: 'manager',
        partner_line_user_id: 'MOCK_OTHER_PARTNER',
        signed_at: new Date(Date.now() - 10800000).toISOString(),
        created_at: new Date(Date.now() - 10800000).toISOString(),
      },
    ],
    recyclePending: { car_std: 5, car_lg: 2, moto: 3, total: 10 },
    approvalRequests: [],
    storeConfig: {
      storeName: DEFAULT_CONFIG.storeName,
      liffId: DEFAULT_CONFIG.defaultLiffId,
      lineNotifyTargetId: '',
    },
  };
}

const mockDb = createInitialMockDb();

function sanitizeForMockRole(role) {
  const isMgr = role === 'ceo' || role === 'manager';
  if (role === 'partner') {
    const ownDeliveries = mockDb.deliveryReceipts
      .filter((r) => r.partner_line_user_id === currentMockUser.lineUserId || r.customer_name === currentMockUser.partnerCompanyName)
      .map((r) => {
        const copy = { ...r };
        delete copy.total_profit;
        return copy;
      });
    return {
      batteries: [],
      suppliers: [],
      logs: [],
      warranties: [],
      settlements: [],
      staff: [],
      approvalRequests: [],
      deliveryReceipts: ownDeliveries,
      recyclePending: { car_std: 0, car_lg: 0, moto: 0, total: 0 },
      storeConfig: { storeName: mockDb.storeConfig.storeName, liffId: mockDb.storeConfig.liffId },
    };
  }

  return {
    batteries: mockDb.batteries.filter((b) => b.is_active).map((b) => {
      const c = { ...b };
      if (!isMgr) delete c.cost;
      return c;
    }),
    suppliers: mockDb.suppliers.filter((s) => s.is_active).map((s) => ({ ...s })),
    logs: mockDb.logs.map((l) => {
      const c = { ...l };
      if (!isMgr) {
        delete c.unit_cost;
        delete c.profit;
      }
      return c;
    }),
    warranties: mockDb.warranties.map((w) => ({
      ...w,
      phone: isMgr ? w.phone : maskTaiwanPhone(w.phone),
    })),
    settlements: mockDb.settlements.map((s) => ({ ...s })),
    staff: isMgr ? mockDb.staff.filter((s) => s.is_active).map((s) => ({ ...s })) : [],
    approvalRequests: isMgr ? mockDb.approvalRequests.map((a) => ({ ...a })) : [],
    deliveryReceipts: mockDb.deliveryReceipts.map((r) => {
      const c = { ...r };
      if (!isMgr) delete c.total_profit;
      return c;
    }),
    recyclePending: { ...mockDb.recyclePending },
    storeConfig: { ...mockDb.storeConfig },
  };
}

// ==================== 統一後端呼叫封裝 ====================
async function callGateway(action, payload = {}, requireToken = true) {
  const idToken = requireToken ? getLiffIdToken() : '';
  const res = await fetch(DEFAULT_CONFIG.apiGatewayUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, id_token: idToken, payload }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    const err = new Error(data.error || `API 錯誤 (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export async function fetchStoreConfigOnly() {
  if (isUsingMockApi()) {
    return { ...mockDb.storeConfig };
  }
  try {
    const res = await callGateway('PUBLIC_CONFIG', {}, false);
    return res.storeConfig || { storeName: DEFAULT_CONFIG.storeName, liffId: DEFAULT_CONFIG.defaultLiffId };
  } catch {
    return { storeName: DEFAULT_CONFIG.storeName, liffId: DEFAULT_CONFIG.defaultLiffId };
  }
}

export async function checkAuthWithBackend() {
  if (isUsingMockApi()) {
    return { ok: true, authorized: true, user: { ...currentMockUser } };
  }
  return await callGateway('AUTH_CHECK', {}, true);
}

export async function fetchAllData() {
  if (isUsingMockApi()) {
    return sanitizeForMockRole(currentMockRole);
  }
  return await callGateway('FETCH_ALL', {}, true);
}

export async function executeSaleTx(payload) {
  if (isUsingMockApi()) {
    const role = currentMockRole;
    const isMgr = role === 'ceo' || role === 'manager';
    if (role === 'partner') throw new Error('合作廠商無權執行門市銷貨');
    if (!payload.privacy_notice_ack) throw new Error('須先勾選台灣《個資法》告知聲明');

    const bat = mockDb.batteries.find((b) => b.id === payload.battery_id && b.is_active);
    if (!bat) throw new Error('找不到指定電池品項');
    const qty = Number(payload.qty || 1);
    const recycleQty = payload.recycle_type === 'none' ? 0 : Number(payload.recycle_qty ?? qty);
    if (recycleQty < 0 || recycleQty > qty) throw new Error('實際回收舊電池顆數不可超過本次出貨顆數');
    if (bat.stock < qty) throw new Error(`庫存不足（目前僅剩 ${bat.stock} 顆）`);

    const oldSerial = String(payload.old_battery_serial || '').trim().toUpperCase();
    if (oldSerial) {
      const dup = mockDb.warranties.find((w) => String(w.old_battery_serial || '').trim().toUpperCase() === oldSerial);
      if (dup) {
        mockDb.approvalRequests.unshift({
          id: 'apr-' + Date.now(),
          request_type: 'recycle_duplicate_serial',
          status: 'pending',
          summary: `舊電池重複綁定折抵熔斷：序號 ${oldSerial} 已於保固單 ${dup.warranty_no} 使用`,
          reason: `重複綁定舊電池識別碼 ${oldSerial}`,
          requested_by_name: currentMockUser.displayName,
          created_at: new Date().toISOString(),
        });
        const err = new Error(`舊電池識別碼 ${oldSerial} 已綁定過折抵，嚴禁重複使用！已觸發熔斷通報執行長`);
        err.circuitBreaker = true;
        throw err;
      }
    }

    const unitDisc = DEFAULT_CONFIG.recycleOptions[payload.recycle_type]?.discount || 0;
    const maxStdDiscount = unitDisc * recycleQty;
    const recycleDiscount = Number(payload.recycle_discount ?? maxStdDiscount);
    const unitPrice = Number(payload.unit_price || bat.price);

    if ((recycleDiscount > maxStdDiscount || unitPrice < bat.cost) && !isMgr) {
      const summary = `銷貨異常熔斷：${bat.brand} ${bat.model} ×${qty}，折抵 $${recycleDiscount}（標準上限 $${maxStdDiscount}）`;
      mockDb.approvalRequests.unshift({
        id: 'apr-' + Date.now(),
        request_type: 'recycle_discount_anomaly',
        status: 'pending',
        summary,
        reason: payload.note || '折抵金額異常或單價低於成本',
        requested_by_name: currentMockUser.displayName,
        created_at: new Date().toISOString(),
      });
      const err = new Error('折抵金額異常或單價低於進貨成本，已觸發熔斷並通報店長／執行長審核');
      err.circuitBreaker = true;
      throw err;
    }

    const finalAmount = Math.max(0, unitPrice * qty - recycleDiscount);
    const profit = finalAmount - bat.cost * qty;
    bat.stock -= qty;

    const logEntry = {
      id: 'log-' + Date.now(),
      battery_id: bat.id,
      model: bat.model,
      brand: bat.brand,
      log_type: 'sales',
      qty_change: -qty,
      unit_price: unitPrice,
      unit_cost: bat.cost,
      amount: finalAmount,
      profit,
      note: payload.note || `${payload.customer_name} 銷貨`,
      operator_name: currentMockUser.displayName,
      operator_role: role,
      created_at: new Date().toISOString(),
    };
    mockDb.logs.unshift(logEntry);

    if (recycleQty > 0 && ['car_std', 'car_lg', 'moto'].includes(payload.recycle_type)) {
      mockDb.recyclePending[payload.recycle_type] = Number(mockDb.recyclePending[payload.recycle_type] || 0) + recycleQty;
      mockDb.recyclePending.total =
        Number(mockDb.recyclePending.car_std || 0) +
        Number(mockDb.recyclePending.car_lg || 0) +
        Number(mockDb.recyclePending.moto || 0);
    }

    const today = new Date();
    const exp = new Date(today);
    exp.setMonth(exp.getMonth() + Number(payload.warranty_months || 12));
    const warranty = {
      id: 'war-' + Date.now(),
      warranty_no: `HLF-${today.toISOString().slice(0, 10).replace(/-/g, '')}-${String(Date.now()).slice(-6)}`,
      battery_id: bat.id,
      model: bat.model,
      brand: bat.brand,
      batch: bat.batch || '',
      customer_name: payload.customer_name || '現場車主',
      phone: payload.phone || '',
      line_user_id: '',
      operator_line_user_id: currentMockUser.lineUserId || '',
      customer_line_user_id: '',
      privacy_notice_ack: true,
      qty,
      warranty_months: Number(payload.warranty_months || 12),
      installed_at: today.toISOString().slice(0, 10),
      expires_at: exp.toISOString().slice(0, 10),
      final_amount: finalAmount,
      has_recycle: recycleQty > 0,
      recycle_qty: recycleQty,
      recycle_discount: recycleDiscount,
      old_battery_serial: oldSerial,
      operator_name: currentMockUser.displayName,
      created_at: new Date().toISOString(),
    };
    mockDb.warranties.unshift(warranty);

    return {
      ok: true,
      warranty: { ...warranty, phone: isMgr ? warranty.phone : maskTaiwanPhone(warranty.phone) },
      lowStockAlert: bat.stock <= bat.safety_stock,
    };
  }
  return await callGateway('EXECUTE_SALE', payload, true);
}

export async function submitBlindCountTx({ battery_id, counted_stock, reason }) {
  if (isUsingMockApi()) {
    const role = currentMockRole;
    const isMgr = role === 'ceo' || role === 'manager';
    if (role === 'partner') throw new Error('合作廠商無權執行庫存盤點');
    const bat = mockDb.batteries.find((b) => b.id === battery_id && b.is_active);
    if (!bat) throw new Error('找不到指定電池品項');
    const bookStock = Number(bat.stock || 0);
    const diff = Number(counted_stock) - bookStock;
    const lossRatio = diff < 0 ? Math.abs(diff) / Math.max(bookStock, 1) : 0;

    if (lossRatio > 0.03) {
      if (!String(reason || '').trim()) {
        const err = new Error('盤損差異超過 3%，必須填寫盤損原因才能送出');
        err.requireReason = true;
        throw err;
      }
      const summary = `盲盤盤損超標（>${Math.round(lossRatio * 100)}%）：${bat.brand} ${bat.model} 帳面 ${bookStock} → 實盤 ${counted_stock}（差 ${diff}）`;
      mockDb.approvalRequests.unshift({
        id: 'apr-' + Date.now(),
        request_type: 'blind_count_variance',
        status: 'pending',
        summary,
        reason,
        requested_by_name: currentMockUser.displayName,
        created_at: new Date().toISOString(),
      });
      if (!isMgr) {
        const err = new Error('盤損超過 3%，已觸發異常熔斷並通報執行長審核（未直接扣帳）');
        err.circuitBreaker = true;
        throw err;
      }
    }

    bat.stock = Math.max(0, Number(counted_stock));
    mockDb.logs.unshift({
      id: 'log-' + Date.now(),
      battery_id: bat.id,
      model: bat.model,
      brand: bat.brand,
      log_type: 'adjust',
      qty_change: diff,
      unit_price: bat.price,
      unit_cost: bat.cost,
      amount: 0,
      profit: 0,
      note: `盲盤盤點：${reason || '門市盲盤調整'}`,
      operator_name: currentMockUser.displayName,
      operator_role: role,
      created_at: new Date().toISOString(),
    });
    return { ok: true, diff };
  }
  return await callGateway('SUBMIT_BLIND_COUNT', { battery_id, counted_stock, reason }, true);
}

export async function submitPurchaseTx({ battery_id, supplier_id, qty, unit_cost, batch, reason }) {
  if (isUsingMockApi()) {
    const role = currentMockRole;
    if (role === 'partner') throw new Error('合作廠商無權執行採購入庫');
    const bat = mockDb.batteries.find((b) => b.id === battery_id && b.is_active);
    if (!bat) throw new Error('找不到電池品項');
    const oldCost = Number(bat.cost || 0);
    const newCost = Number(unit_cost || oldCost);
    const surgeRatio = oldCost > 0 && newCost > oldCost ? (newCost - oldCost) / oldCost : 0;

    if (surgeRatio > 0.05) {
      if (!String(reason || '').trim()) {
        const err = new Error('進貨單價漲幅超過 5%，必須填寫漲價說明才能送出');
        err.requireReason = true;
        throw err;
      }
      mockDb.approvalRequests.unshift({
        id: 'apr-' + Date.now(),
        request_type: 'purchase_cost_surge',
        status: 'pending',
        summary: `進貨單價漲幅超標（+${Math.round(surgeRatio * 100)}%）：${bat.brand} ${bat.model} 原 $${oldCost} → 新 $${newCost}`,
        reason,
        requested_by_name: currentMockUser.displayName,
        created_at: new Date().toISOString(),
      });
    }

    const keepNeedsCharge = Boolean(bat.needs_charge) || Number(bat.age_days || 0) >= 90;
    bat.stock += Number(qty);
    bat.cost = newCost;
    bat.batch = batch || bat.batch;
    bat.supplier_id = supplier_id || bat.supplier_id;
    bat.needs_charge = keepNeedsCharge;
    if (!keepNeedsCharge) bat.age_days = 0;

    mockDb.logs.unshift({
      id: 'log-' + Date.now(),
      battery_id: bat.id,
      model: bat.model,
      brand: bat.brand,
      log_type: 'purchase',
      qty_change: Number(qty),
      unit_price: bat.price,
      unit_cost: newCost,
      amount: newCost * Number(qty),
      profit: 0,
      note: `進貨入庫（批號 ${bat.batch}）${reason ? `｜${reason}` : ''}`,
      operator_name: currentMockUser.displayName,
      operator_role: role,
      created_at: new Date().toISOString(),
    });
    return { ok: true, preservedNeedsCharge: keepNeedsCharge, surgeAlert: surgeRatio > 0.05 };
  }
  return await callGateway('SUBMIT_PURCHASE', { battery_id, supplier_id, qty, unit_cost, batch, reason }, true);
}

export async function completeRechargeTx(battery_id) {
  if (isUsingMockApi()) {
    const bat = mockDb.batteries.find((b) => b.id === battery_id);
    if (!bat) throw new Error('找不到電池品項');
    bat.needs_charge = false;
    bat.age_days = 0;
    bat.last_recharged_at = new Date().toISOString();
    mockDb.logs.unshift({
      id: 'log-' + Date.now(),
      battery_id: bat.id,
      model: bat.model,
      brand: bat.brand,
      log_type: 'adjust',
      qty_change: 0,
      unit_price: bat.price,
      unit_cost: bat.cost,
      amount: 0,
      profit: 0,
      note: '人工完成庫齡電池補電維護，解除補電提醒',
      operator_name: currentMockUser.displayName,
      operator_role: currentMockRole,
      created_at: new Date().toISOString(),
    });
    return { ok: true };
  }
  return await callGateway('COMPLETE_RECHARGE', { battery_id }, true);
}

export async function submitB2bDeliveryTx(payload) {
  if (isUsingMockApi()) {
    const role = currentMockRole;
    const isMgr = role === 'ceo' || role === 'manager';
    if (role === 'partner') throw new Error('合作廠商無權開立送貨單');
    const items = Array.isArray(payload.items) ? payload.items : [];
    const belowCost = [];
    let totalProfit = 0;

    for (const it of items) {
      const bat = mockDb.batteries.find((b) => b.id === it.battery_id);
      if (bat && Number(it.unit_price) < Number(bat.cost)) {
        belowCost.push(`${bat.brand} ${bat.model}`);
      }
      if (bat) totalProfit += (Number(it.unit_price) - Number(bat.cost)) * Number(it.qty);
    }

    if (belowCost.length > 0 && !isMgr) {
      mockDb.approvalRequests.unshift({
        id: 'apr-' + Date.now(),
        request_type: 'b2b_below_cost',
        status: 'pending',
        summary: `B2B 批發低於成本熔斷：${belowCost.join('、')}`,
        reason: payload.note || '批發單價低於進貨成本',
        requested_by_name: currentMockUser.displayName,
        created_at: new Date().toISOString(),
      });
      const err = new Error('批發單價低於進貨成本，已觸發熔斷並鎖定等待店長／執行長審核');
      err.circuitBreaker = true;
      throw err;
    }

    for (const it of items) {
      const bat = mockDb.batteries.find((b) => b.id === it.battery_id);
      if (bat) bat.stock = Math.max(0, bat.stock - Number(it.qty));
    }

    const receipt = {
      id: 'dlv-' + Date.now(),
      ...payload,
      total_profit: totalProfit,
      operator_name: currentMockUser.displayName,
      operator_role: role,
      signed_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };
    mockDb.deliveryReceipts.unshift(receipt);
    const out = { ...receipt };
    if (!isMgr) delete out.total_profit;
    return { ok: true, receipt: out };
  }
  return await callGateway('SUBMIT_B2B_DELIVERY', payload, true);
}

export async function upsertBattery(payload) {
  if (isUsingMockApi()) {
    if (payload.id) {
      const idx = mockDb.batteries.findIndex((b) => b.id === payload.id);
      if (idx >= 0) mockDb.batteries[idx] = { ...mockDb.batteries[idx], ...payload };
      return mockDb.batteries[idx];
    }
    const created = { id: 'bat-' + Date.now(), is_active: true, age_days: 0, needs_charge: false, ...payload };
    mockDb.batteries.push(created);
    return created;
  }
  return await callGateway('UPSERT_BATTERY', payload, true);
}

export async function archiveBattery(id) {
  if (isUsingMockApi()) {
    const bat = mockDb.batteries.find((b) => b.id === id);
    if (bat) bat.is_active = false;
    return;
  }
  await callGateway('ARCHIVE_BATTERY', { id }, true);
}

export async function upsertSupplier(payload) {
  if (isUsingMockApi()) {
    const created = { id: 'sup-' + Date.now(), is_active: true, ...payload };
    mockDb.suppliers.push(created);
    return created;
  }
  return await callGateway('UPSERT_SUPPLIER', payload, true);
}

export async function archiveSupplier(id) {
  if (isUsingMockApi()) {
    const s = mockDb.suppliers.find((x) => x.id === id);
    if (s) s.is_active = false;
    return;
  }
  await callGateway('ARCHIVE_SUPPLIER', { id }, true);
}

export async function insertRecycleSettlement(settlement) {
  if (isUsingMockApi()) {
    const created = { id: 'set-' + Date.now(), settled_at: new Date().toISOString(), ...settlement };
    mockDb.settlements.unshift(created);
    return created;
  }
  return await callGateway('SUBMIT_RECYCLE_SETTLEMENT', settlement, true);
}

export async function saveSetting(key, value) {
  if (isUsingMockApi()) {
    if (key === 'recycle_pending') mockDb.recyclePending = { ...value };
    if (key === 'store_config') mockDb.storeConfig = { ...mockDb.storeConfig, ...value };
    return;
  }
  await callGateway('SAVE_STORE_CONFIG', { key, value }, true);
}

export async function submitAccessRequest({ displayName, appliedNote }) {
  if (isUsingMockApi()) {
    const rec = {
      id: 'stf-' + Date.now(),
      line_user_id: 'MOCK_APPLY_' + Date.now(),
      display_name: displayName,
      line_display_name: displayName,
      role: 'technician',
      title: '待執行長審核',
      status: 'pending',
      applied_note: appliedNote || '',
      is_active: true,
    };
    mockDb.staff.push(rec);
    return rec;
  }
  const res = await callGateway('REQUEST_ACCESS', { displayName, appliedNote }, true);
  return res.staffRecord;
}

export async function reviewStaffRequest(id, { status, role, title, reviewedBy }) {
  if (isUsingMockApi()) {
    const stf = mockDb.staff.find((s) => s.id === id);
    if (stf) {
      stf.status = status;
      stf.role = role;
      stf.title = title;
      stf.reviewed_by = reviewedBy;
      stf.reviewed_at = new Date().toISOString();
    }
    return stf;
  }
  return await callGateway('REVIEW_STAFF', { id, status, role, title }, true);
}

export async function deactivateStaff(id) {
  if (isUsingMockApi()) {
    const stf = mockDb.staff.find((s) => s.id === id);
    if (stf) stf.is_active = false;
    return;
  }
  await callGateway('DEACTIVATE_STAFF', { id }, true);
}

export async function upsertStaff(payload) {
  if (isUsingMockApi()) {
    const created = { id: 'stf-' + Date.now(), is_active: true, ...payload };
    mockDb.staff.push(created);
    return created;
  }
  return await callGateway('UPSERT_STAFF', payload, true);
}

export async function testLineNotification(lineTargetId = '') {
  if (isUsingMockApi()) {
    return {
      ok: true,
      notified: Boolean(lineTargetId),
      message: lineTargetId
        ? '模擬模式：LINE 原生推播測試成功（零真實資料庫與 API 寫入）'
        : '模擬模式：後端連線正常（尚未填入 LINE 推播對象 ID）',
    };
  }
  return await callGateway('TEST_LINE_NOTIFY', { lineTargetId }, true);
}

export async function reviewApprovalRequest(id, decision) {
  if (isUsingMockApi()) {
    const req = mockDb.approvalRequests.find((a) => a.id === id);
    if (req) {
      req.status = decision;
      req.reviewed_by = currentMockUser.displayName;
      req.reviewed_at = new Date().toISOString();
    }
    return { ok: true, approvalRequest: req };
  }
  return await callGateway('REVIEW_APPROVAL_REQUEST', { id, decision }, true);
}

// 向下相容舊介面匯出
export async function updateBatteryFields() { throw new Error('已停用前端直寫，請透過後端 API Gateway 交易函式操作'); }
export async function insertLog() { throw new Error('已停用前端直寫，hlf_inventory_logs 由後端交易寫入'); }
export async function insertWarranty() { throw new Error('已停用前端直寫，請透過 executeSaleTx 交易寫入'); }
export async function insertDeliveryReceipt() { throw new Error('已停用前端直寫，請透過 submitB2bDeliveryTx 寫入'); }
export async function findStaffByLineUserId() { return null; }
export async function fetchCeoLineUserIds() { return []; }
