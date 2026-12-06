// 合力發電池 LINE LIFF 進銷存系統 - 設定檔
// 注意：Supabase publishable key 為公開前端金鑰，搭配資料庫 RLS 使用

export const DEFAULT_CONFIG = {
  supabaseUrl: 'https://srewaplmqapyakbxqcvd.supabase.co',
  supabaseKey: 'sb_publishable_73cGEMhnXfEotEmWzEtD2w_tmwKucbP',
  // 若已建立 LINE Developers LIFF App，可在此填入預設 LIFF ID，或在系統設定頁儲存於 Supabase
  defaultLiffId: '',
  defaultN8nWebhookUrl: 'https://n8n-xhdx-production-e9a02172.up.railway.app/webhook/hlf-inventory-event',
  storeName: '合力發電池',
  recycleOptions: {
    car_std: { label: '一般汽車舊電池', shortLabel: '一般汽車', discount: 300 },
    car_lg: { label: '歐規/啟停大型舊電池', shortLabel: '歐規大型', discount: 400 },
    moto: { label: '機車舊電池', shortLabel: '機車電池', discount: 50 },
  },
  categories: ['日規汽車', '歐規汽車', '機車電池', '貨車/商用', '其他'],
};
