// CSV 報表匯出服務（含 UTF-8 BOM 確保 Excel 開啟中文不亂碼）

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadCsv(filename, headers, rows) {
  const bom = '\uFEFF';
  const csvLines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([bom + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function getDateTag() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

// 1. 匯出庫存盤點表
export function exportInventoryCsv(batteries, isManager) {
  const headers = isManager
    ? ['SKU', '條碼', '型號', '品牌', '分類', '現有庫存', '安全水位', '批號', '庫齡(天)', '需補電', '進貨成本', '建議售價', '庫存成本總值']
    : ['SKU', '條碼', '型號', '品牌', '分類', '現有庫存', '安全水位', '批號', '庫齡(天)', '需補電', '建議售價'];

  const rows = batteries.map((b) => {
    const base = [
      b.sku_code,
      b.barcode || '',
      b.model,
      b.brand,
      b.category,
      b.stock,
      b.safety_stock,
      b.batch,
      b.age_days,
      b.needs_charge ? '是' : '否',
    ];
    if (isManager) {
      return [...base, b.cost, b.price, b.cost * b.stock];
    }
    return [...base, b.price];
  });

  downloadCsv(`合力發_庫存盤點表_${getDateTag()}.csv`, headers, rows);
}

// 2. 匯出銷貨與毛利報表
export function exportSalesProfitCsv(logs, isManager) {
  const salesLogs = logs.filter((l) => l.log_type === 'sales');
  const headers = isManager
    ? ['時間', '型號', '品牌', '出貨數量', '建議單價', '單位成本', '實收金額', '預估毛利', '備註', '經手人員']
    : ['時間', '型號', '品牌', '出貨數量', '建議單價', '實收金額', '備註', '經手人員'];

  const rows = salesLogs.map((l) => {
    const timeStr = new Date(l.created_at).toLocaleString('zh-TW', { hour12: false });
    const qty = Math.abs(l.qty_change);
    if (isManager) {
      return [timeStr, l.model, l.brand, qty, l.unit_price, l.unit_cost, l.amount, l.profit, l.note, l.operator_name];
    }
    return [timeStr, l.model, l.brand, qty, l.unit_price, l.amount, l.note, l.operator_name];
  });

  downloadCsv(`合力發_銷貨${isManager ? '毛利' : '明細'}報表_${getDateTag()}.csv`, headers, rows);
}

// 3. 匯出電子保固名冊（台灣個資法合規：僅執行長與店長可匯出完整客戶名冊）
export function exportWarrantiesCsv(warranties, isManager = false) {
  if (!isManager) {
    return false;
  }
  const headers = ['保固單號', '車牌/客戶', '聯絡電話', '品牌', '型號', '批號', '數量', '保固月數', '安裝日', '到期日', '實付金額', '回收顆數', '舊品折抵', '經手技師'];
  const rows = warranties.map((w) => [
    w.warranty_no,
    w.customer_name,
    w.phone || '',
    w.brand,
    w.model,
    w.batch,
    w.qty,
    w.warranty_months,
    w.installed_at,
    w.expires_at,
    w.final_amount,
    w.recycle_qty || (w.has_recycle ? 1 : 0),
    w.has_recycle ? w.recycle_discount : 0,
    w.operator_name,
  ]);

  downloadCsv(`合力發_電子保固名冊_${getDateTag()}.csv`, headers, rows);
  return true;
}

// 4. 匯出 B2B 送貨簽收月結對帳表
export function exportDeliveryReceiptsCsv(receipts, isManager) {
  const headers = isManager
    ? ['簽收單號', '簽收時間', '收貨廠商', '統一編號', '聯絡人', '電話', '送貨地址', '付款方式', '送貨品項摘要', '總顆數', '應收總額', '預估毛利', '點交狀態', '送貨人員', '備註']
    : ['簽收單號', '簽收時間', '收貨廠商', '統一編號', '聯絡人', '電話', '送貨地址', '付款方式', '送貨品項摘要', '總顆數', '應收總額', '點交狀態', '送貨人員', '備註'];

  const rows = receipts.map((r) => {
    const timeStr = new Date(r.signed_at || r.created_at).toLocaleString('zh-TW', { hour12: false });
    const itemsSummary = (Array.isArray(r.items) ? r.items : [])
      .map((it) => `${it.model}×${it.qty}`)
      .join(' / ');
    const cl = r.checklist || {};
    const checkSummary = [
      cl.noDamage ? '外觀正常' : '',
      cl.noLeak ? '無漏液' : '',
      cl.batchChecked ? '批號保固確認' : '',
      cl.voltageOk ? '電壓正常' : '',
    ]
      .filter(Boolean)
      .join('、');

    const base = [
      r.receipt_no,
      timeStr,
      r.customer_name,
      r.tax_id || '',
      r.contact_name || '',
      r.phone || '',
      r.delivery_address || '',
      r.payment_method,
      itemsSummary,
      r.total_qty,
      r.total_amount,
    ];
    if (isManager) {
      return [...base, r.total_profit || 0, checkSummary, r.operator_name, r.note || ''];
    }
    return [...base, checkSummary, r.operator_name, r.note || ''];
  });

  downloadCsv(`合力發_B2B送貨簽收對帳表_${getDateTag()}.csv`, headers, rows);
}
