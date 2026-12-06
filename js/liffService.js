// LINE LIFF SDK 整合服務（支援實機登入、scanCodeV2 掃碼、shareTargetPicker 發送電子保固卡 Flex Message，以及瀏覽器離線模擬降級）

export const liffState = {
  initialized: false,
  isInClient: false,
  isLoggedIn: false,
  mode: 'browser_mock', // 'liff_live' | 'browser_mock'
  profile: null,
  liffId: '',
};

export async function initLiff(liffId) {
  liffState.liffId = (liffId || '').trim();

  if (!liffState.liffId || typeof window.liff === 'undefined') {
    liffState.mode = 'browser_mock';
    liffState.initialized = true;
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
      window.liff.login();
    } else {
      // 外部瀏覽器但有填 LIFF ID：保留模擬模式並允許手動觸發 LINE 登入
      liffState.mode = 'browser_mock';
    }
  } catch (err) {
    console.warn('[LIFF] init fallback to browser mock:', err);
    liffState.mode = 'browser_mock';
    liffState.initialized = true;
  }

  return liffState;
}

export function triggerLineLogin() {
  if (typeof window.liff !== 'undefined' && liffState.liffId && !window.liff.isLoggedIn()) {
    window.liff.login();
  }
}

export function closeLiffWindow() {
  if (typeof window.liff !== 'undefined' && liffState.isInClient) {
    window.liff.closeWindow();
    return true;
  }
  return false;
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
              {
                type: 'text',
                text: '電子保固憑證',
                color: '#06C755',
                size: 'xs',
                weight: 'bold',
              },
              {
                type: 'text',
                text: '合力發電池',
                color: '#CBD5E1',
                size: 'xs',
                align: 'end',
              },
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

  // 瀏覽器環境：複製純文字保固卡到剪貼簿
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
