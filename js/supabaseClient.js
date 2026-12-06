// Supabase 資料存取層 (hlf_ 獨立命名空間)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import { DEFAULT_CONFIG } from './config.js';

export const supabase = createClient(DEFAULT_CONFIG.supabaseUrl, DEFAULT_CONFIG.supabaseKey, {
  auth: { persistSession: false },
});

// 驗證前僅讀取公開商店設定（不讀取任何庫存或銷貨資料）
export async function fetchStoreConfigOnly() {
  const { data, error } = await supabase
    .from('hlf_settings')
    .select('value')
    .eq('key', 'store_config')
    .maybeSingle();

  if (error) throw error;

  return {
    storeName: DEFAULT_CONFIG.storeName,
    liffId: DEFAULT_CONFIG.defaultLiffId,
    n8nWebhookUrl: DEFAULT_CONFIG.defaultN8nWebhookUrl,
    lineNotifyTargetId: '',
    ...(data?.value || {}),
  };
}

// 通過白名單驗證後，讀取完整業務資料
export async function fetchAllData() {
  const [
    batteriesRes,
    suppliersRes,
    logsRes,
    warrantiesRes,
    settlementsRes,
    staffRes,
    settingsRes,
    deliveriesRes,
  ] = await Promise.all([
    supabase.from('hlf_batteries').select('*').eq('is_active', true).order('sku_code', { ascending: true }),
    supabase.from('hlf_suppliers').select('*').eq('is_active', true).order('name', { ascending: true }),
    supabase.from('hlf_inventory_logs').select('*').order('created_at', { ascending: false }).limit(200),
    supabase.from('hlf_warranties').select('*').order('created_at', { ascending: false }).limit(150),
    supabase.from('hlf_recycle_settlements').select('*').order('settled_at', { ascending: false }).limit(50),
    supabase.from('hlf_staff').select('*').eq('is_active', true).order('created_at', { ascending: true }),
    supabase.from('hlf_settings').select('*'),
    supabase.from('hlf_delivery_receipts').select('*').order('signed_at', { ascending: false }).limit(100),
  ]);

  const errors = [
    batteriesRes.error,
    suppliersRes.error,
    logsRes.error,
    warrantiesRes.error,
    settlementsRes.error,
    staffRes.error,
    settingsRes.error,
    deliveriesRes.error,
  ].filter(Boolean);

  if (errors.length > 0) {
    throw new Error(errors.map((e) => e.message).join(' | '));
  }

  const settingsMap = {};
  (settingsRes.data || []).forEach((row) => {
    settingsMap[row.key] = row.value;
  });

  return {
    batteries: batteriesRes.data || [],
    suppliers: suppliersRes.data || [],
    logs: logsRes.data || [],
    warranties: warrantiesRes.data || [],
    settlements: settlementsRes.data || [],
    staff: staffRes.data || [],
    deliveryReceipts: deliveriesRes.data || [],
    recyclePending: settingsMap.recycle_pending || { car_std: 0, car_lg: 0, moto: 0, total: 0 },
    storeConfig: {
      storeName: DEFAULT_CONFIG.storeName,
      liffId: DEFAULT_CONFIG.defaultLiffId,
      n8nWebhookUrl: DEFAULT_CONFIG.defaultN8nWebhookUrl,
      lineNotifyTargetId: '',
      ...(settingsMap.store_config || {}),
    },
  };
}

// 電池品項 CRUD
export async function upsertBattery(payload) {
  if (payload.id) {
    const { id, ...fields } = payload;
    const { data, error } = await supabase
      .from('hlf_batteries')
      .update(fields)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await supabase
    .from('hlf_batteries')
    .insert(payload)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function archiveBattery(id) {
  const { error } = await supabase
    .from('hlf_batteries')
    .update({ is_active: false })
    .eq('id', id);
  if (error) throw error;
}

export async function updateBatteryFields(id, fields) {
  const { data, error } = await supabase
    .from('hlf_batteries')
    .update(fields)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// 異動紀錄
export async function insertLog(logEntry) {
  const { data, error } = await supabase
    .from('hlf_inventory_logs')
    .insert(logEntry)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// 電子保固卡
export async function insertWarranty(warrantyEntry) {
  const { data, error } = await supabase
    .from('hlf_warranties')
    .insert(warrantyEntry)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// 供應商 CRUD
export async function upsertSupplier(payload) {
  if (payload.id) {
    const { id, ...fields } = payload;
    const { data, error } = await supabase
      .from('hlf_suppliers')
      .update(fields)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await supabase
    .from('hlf_suppliers')
    .insert(payload)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function archiveSupplier(id) {
  const { error } = await supabase
    .from('hlf_suppliers')
    .update({ is_active: false })
    .eq('id', id);
  if (error) throw error;
}

// 舊電池回收清運結算
export async function insertRecycleSettlement(settlement) {
  const { data, error } = await supabase
    .from('hlf_recycle_settlements')
    .insert(settlement)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// B2B 送貨電子簽收單
export async function insertDeliveryReceipt(receiptEntry) {
  const { data, error } = await supabase
    .from('hlf_delivery_receipts')
    .insert(receiptEntry)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// 系統設定更新
export async function saveSetting(key, value) {
  const { error } = await supabase
    .from('hlf_settings')
    .upsert({ key, value }, { onConflict: 'key' });
  if (error) throw error;
}

// 員工白名單與申請審核
export async function upsertStaff(payload) {
  if (payload.id) {
    const { id, ...fields } = payload;
    const { data, error } = await supabase
      .from('hlf_staff')
      .update(fields)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await supabase
    .from('hlf_staff')
    .upsert(payload, { onConflict: 'line_user_id' })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function submitAccessRequest({ lineUserId, displayName, lineDisplayName, pictureUrl, appliedNote }) {
  const { data, error } = await supabase
    .from('hlf_staff')
    .upsert(
      {
        line_user_id: lineUserId,
        display_name: displayName,
        line_display_name: lineDisplayName || displayName,
        picture_url: pictureUrl || '',
        role: 'technician',
        title: '待執行長審核',
        status: 'pending',
        applied_note: appliedNote || '',
        is_active: true,
      },
      { onConflict: 'line_user_id' }
    )
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function reviewStaffRequest(id, { status, role, title, reviewedBy }) {
  const { data, error } = await supabase
    .from('hlf_staff')
    .update({
      status,
      role,
      title,
      reviewed_by: reviewedBy,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deactivateStaff(id) {
  const { error } = await supabase
    .from('hlf_staff')
    .update({ is_active: false })
    .eq('id', id);
  if (error) throw error;
}

export async function findStaffByLineUserId(lineUserId) {
  if (!lineUserId) return null;
  const { data, error } = await supabase
    .from('hlf_staff')
    .select('*')
    .eq('line_user_id', lineUserId)
    .eq('is_active', true)
    .maybeSingle();
  if (error) return null;
  return data;
}

export async function fetchCeoLineUserIds() {
  const { data, error } = await supabase
    .from('hlf_staff')
    .select('line_user_id')
    .eq('role', 'ceo')
    .eq('status', 'approved')
    .eq('is_active', true);
  if (error || !data) return [];
  return data.map((r) => r.line_user_id).filter((id) => id && id.startsWith('U'));
}
