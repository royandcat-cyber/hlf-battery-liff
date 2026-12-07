// LINE LIFF SDK 整合服務（支援強制登入驗證、scanCodeV2 掃碼、shareTargetPicker 發送電子保固卡 Flex Message）

export const liffState = {
  initialized: false,
  isInClient: false,
  isLoggedIn: false,
  mode: 'browser_mock', // 'liff_live' | 'unauthenticated' | 'not_configured' | 'init_error' | 'browser_mock'
  profile: null,
  liffId: '',
  errorMessage: '',
};

export function isMockModeEnabled() {
  const params = new URLSearchParams(window.location.search);
  return isLocalDevHost() || params.get('mock') === '1';
}

export function isLocalDevHost() {
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1';
}

export async function initLiff(liffId) {
  liffState.liffId = (liffId || '').trim();
  liffState.errorMessage = '';

  // 本機 localhost/127.0.0.1 或網址明確帶入 ?mock=1 時進入純本機模擬測試模式
  if (isMockModeEnabled()) {
    liffState.initialized = true;
    liffState.mode = 'browser_mock';
    return liffState;
  }

  if (!liffState.liffId) {
    liffState.initialized = true;
    liffState.mode = 'not_configured';
    return liffState;
  }

  if (typeof window.liff === 'undefined') {
    liffState.initialized = true;
    liffState.mode = 'init_error';
    liffState.errorMessage = '無法載入 LINE LIFF SDK，請檢查網路連線';
    return liffState;
  }

  try {
    await window.liff.init({ liffId: liffState.liffId });
    liffState.initialized = true;
    liffState.isInClient = window.liff.isInClient();
    liffState.isLoggedIn = window.liff.isLoggedIn();

    if (liffState.isLoggedIn) {
      liffState.profile = await window.liff.getProfile();
      liffState.mode = 'liff_live';
    } else if (liffState.isInClient) {
      // 在 LINE App 內直接觸發登入
      window.liff.login();
      liffState.mode = 'unauthenticated';
    } else {
      // 外部瀏覽器未登入：正式環境一律進入鎖屏等待點擊登入
      liffState.mode = 'unauthenticated';
    }
  } catch (err) {
    console.warn('[LIFF] init error:', err);
    liffState.initialized = true;
    liffState.errorMessage = err?.message || 'LIFF 初始化失敗，請確認 LIFF ID 與 Endpoint URL 設定是否正確';
    liffState.mode = 'init_error';
  }

  return liffState;
}

export function triggerLineLogin() {
  if (typeof window.liff !== 'undefined' && liffState.liffId) {
    window.liff.login({ redirectUri: window.location.href });
    return true;
  }
  return false;
}

export function logoutLine() {
  if (typeof window.liff !== 'undefined' && liffState.initialized && window.liff.isLoggedIn()) {
    window.liff.logout();
    window.location.reload();
    return true;
  }
  return false;
}

export function closeLiffWindow() {
  if (typeof window.liff !== 'undefined' && liffState.isInClient) {
    window.liff.closeWindow();
    return true;
  }
  return false;
}

export function getLiffIdToken() {
  if (typeof window.liff !== 'undefined' && liffState.initialized && typeof window.liff.getIDToken === 'function') {
    try {
      return window.liff.getIDToken() || '';
    } catch {
      return '';
    }
  }
  return '';
}

// 呼叫實機 LINE 條碼掃描 (scanCodeV2)，若不支援則回傳 null 讓上層走模擬掃描
export async function scanBarcodeWithLiff() {
  if (
    typeof window.liff !== 'undefined' &&
    liffState.initialized &&
    typeof window.liff.scanCodeV2 === 'function' &&
    liffState.isInClient
  ) {
    try {
      const result = await window.liff.scanCodeV2();
      if (result && result.value) {
        return result.value.trim();
      }
      return '__CANCELLED__';
    } catch (err) {
      console.warn('[LIFF] scanCodeV2 failed, falling back to mock:', err);
      return null;
    }
  }
  return null;
}

// 組裝 LINE Flex Message 電子保固卡
export function buildWarrantyFlexMessage(data) {
  return {
    type: 'flex',
    altText: `【合力發電池】電子保固憑證 - ${data.brand} ${data.model} (${data.customer_name})`,
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#1E293B',
        paddingAll: '18px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: '電子保固憑證', color: '#06C755', size: 'xs', weight: 'bold' },
              { type: 'text', text: '合力發電池', color: '#CBD5E1', size: 'xs', align: 'end' },
            ],
          },
          {
            type: 'text',
            text: `${data.brand} ${data.model}`,
            color: '#FFFFFF',
            size: 'lg',
            weight: 'bold',
            margin: 'sm',
          },
          {
            type: 'text',
            text: `保固單號：${data.warranty_no} · 保固 ${data.warranty_months} 個月`,
            color: '#94A3B8',
            size: 'xs',
            margin: 'xs',
          },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '18px',
        contents: [
          makeFlexRow('車牌 / 車主', data.customer_name, true),
          makeFlexRow('製造批號', data.batch || '-'),
          makeFlexRow('安裝日期', data.installed_at),
          makeFlexRow('保固到期日', data.expires_at, true, '#06C755'),
          makeFlexRow('實付金額', `$${Number(data.final_amount).toLocaleString('zh-TW')}`, true),
          { type: 'separator', margin: 'md' },
          {
            type: 'text',
            text: '感謝您選擇合力發電池！日後回廠免費健檢與保固出險出示本電子保固卡即可。',
            size: 'xs',
            color: '#64748B',
            wrap: true,
            margin: 'md',
          },
        ],
      },
    },
  };
}

function makeFlexRow(label, value, bold = false, color = '#1E293B') {
  return {
    type: 'box',
    layout: 'horizontal',
    contents: [
      { type: 'text', text: label, size: 'xs', color: '#94A3B8', flex: 2 },
      {
        type: 'text',
        text: String(value || '-'),
        size: 'xs',
        color,
        weight: bold ? 'bold' : 'regular',
        align: 'end',
        flex: 3,
      },
    ],
  };
}

// 透過 shareTargetPicker 發送電子保固卡給車主或群組
export async function shareWarrantyCard(warrantyData) {
  const flexMessage = buildWarrantyFlexMessage(warrantyData);

  if (
    typeof window.liff !== 'undefined' &&
    liffState.initialized &&
    window.liff.isApiAvailable &&
    window.liff.isApiAvailable('shareTargetPicker')
  ) {
    const res = await window.liff.shareTargetPicker([flexMessage]);
    return { sent: Boolean(res), mode: 'liff_share_target_picker' };
  }

  const plainText = [
    `🔋【合力發電池 電子保固憑證】`,
    `保固單號：${warrantyData.warranty_no}`,
    `電池規格：${warrantyData.brand} ${warrantyData.model}`,
    `製造批號：${warrantyData.batch || '-'}`,
    `車牌/車主：${warrantyData.customer_name}`,
    `安裝日期：${warrantyData.installed_at}`,
    `保固到期：${warrantyData.expires_at} (${warrantyData.warranty_months} 個月)`,
    `實付金額：$${Number(warrantyData.final_amount).toLocaleString('zh-TW')}`,
  ].join('\n');

  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(plainText);
  }
  return { sent: true, mode: 'clipboard_fallback', text: plainText };
}

// 組裝 LINE Flex Message B2B 送貨電子簽收單卡片
export function buildDeliveryReceiptFlexMessage(r) {
  const items = Array.isArray(r.items) ? r.items : [];
  const itemRows = items.slice(0, 6).map((it) => ({
    type: 'box',
    layout: 'horizontal',
    contents: [
      {
        type: 'text',
        text: `${it.model} (${it.brand})`,
        size: 'xs',
        color: '#1E293B',
        flex: 4,
        wrap: true,
      },
      {
        type: 'text',
        text: `×${it.qty}`,
        size: 'xs',
        color: '#64748B',
        align: 'center',
        flex: 1,
      },
      {
        type: 'text',
        text: `$${Number(it.subtotal || 0).toLocaleString('zh-TW')}`,
        size: 'xs',
        color: '#1E293B',
        weight: 'bold',
        align: 'end',
        flex: 2,
      },
    ],
  }));

  if (items.length > 6) {
    itemRows.push({
      type: 'text',
      text: `... 另有 ${items.length - 6} 項品項`,
      size: 'xxs',
      color: '#94A3B8',
    });
  }

  const signedTime = new Date(r.signed_at || Date.now()).toLocaleString('zh-TW', { hour12: false });

  return {
    type: 'flex',
    altText: `【合力發電池 B2B 電子簽收單】${r.customer_name} · 共 ${r.total_qty} 顆 ($${Number(r.total_amount).toLocaleString('zh-TW')})`,
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#1E293B',
        paddingAll: '18px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: 'B2B 送貨電子簽收單', color: '#06C755', size: 'xs', weight: 'bold' },
              { type: 'text', text: '已簽收', color: '#FFFFFF', size: 'xs', align: 'end', weight: 'bold' },
            ],
          },
          {
            type: 'text',
            text: r.customer_name,
            color: '#FFFFFF',
            size: 'lg',
            weight: 'bold',
            margin: 'sm',
          },
          {
            type: 'text',
            text: `單號：${r.receipt_no}`,
            color: '#94A3B8',
            size: 'xs',
            margin: 'xs',
          },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '18px',
        contents: [
          makeFlexRow('付款方式', r.payment_method, true),
          makeFlexRow('送貨人員', r.operator_name || '-'),
          makeFlexRow('簽收時間', signedTime),
          { type: 'separator', margin: 'md' },
          { type: 'text', text: '電池送貨明細', size: 'xs', weight: 'bold', color: '#64748B', margin: 'sm' },
          ...itemRows,
          { type: 'separator', margin: 'md' },
          makeFlexRow('總計數量 / 金額', `${r.total_qty} 顆 · $${Number(r.total_amount).toLocaleString('zh-TW')}`, true, '#06C755'),
          {
            type: 'text',
            text: '收貨方已於現場點收確認電池外觀、批號、電壓無誤並完成手寫簽收。',
            size: 'xxs',
            color: '#64748B',
            wrap: true,
            margin: 'md',
          },
        ],
      },
    },
  };
}

export async function shareDeliveryReceiptCard(receipt) {
  const flexMessage = buildDeliveryReceiptFlexMessage(receipt);

  if (
    typeof window.liff !== 'undefined' &&
    liffState.initialized &&
    window.liff.isApiAvailable &&
    window.liff.isApiAvailable('shareTargetPicker')
  ) {
    const res = await window.liff.shareTargetPicker([flexMessage]);
    return { sent: Boolean(res), mode: 'liff_share_target_picker' };
  }

  const items = Array.isArray(receipt.items) ? receipt.items : [];
  const itemLines = items.map(
    (it) => `  • ${it.brand} ${it.model} (批號 ${it.batch || '-'}) × ${it.qty} = $${Number(it.subtotal).toLocaleString('zh-TW')}`
  );
  const plainText = [
    `📦【合力發電池 B2B 送貨電子簽收單】`,
    `單號：${receipt.receipt_no}`,
    `收貨廠商：${receipt.customer_name}${receipt.tax_id ? ` (統編 ${receipt.tax_id})` : ''}`,
    `付款方式：${receipt.payment_method}`,
    `簽收時間：${new Date(receipt.signed_at || Date.now()).toLocaleString('zh-TW', { hour12: false })}`,
    `送貨人員：${receipt.operator_name || '-'}`,
    `明細：`,
    ...itemLines,
    `總計：${receipt.total_qty} 顆 ｜ 應收金額 $${Number(receipt.total_amount).toLocaleString('zh-TW')}`,
    `狀態：✅ 客戶已完成手寫簽收確認`,
  ].join('\n');

  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(plainText);
  }
  return { sent: true, mode: 'clipboard_fallback', text: plainText };
}
