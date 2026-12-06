// 合力發電池 LINE LIFF 進銷存系統 - 公開設定檔
// 注意：所有高權限金鑰與推播憑證皆僅存放於 Supabase Edge Function Secrets 環境變數

export const DEFAULT_CONFIG = {
  supabaseUrl: 'https://srewaplmqapyakbxqcvd.supabase.co',
  apiGatewayUrl: 'https://srewaplmqapyakbxqcvd.supabase.co/functions/v1/hlf-api-gateway',
  defaultLiffId: '2013022266-F0sspwAg',
  storeName: '合力發電池',
  recycleOptions: {
    car_std: { label: '一般汽車舊電池', shortLabel: '一般汽車', discount: 300 },
    car_lg: { label: '歐規/啟停大型舊電池', shortLabel: '歐規大型', discount: 400 },
    moto: { label: '機車舊電池', shortLabel: '機車電池', discount: 50 },
  },
  categories: ['日規汽車', '歐規汽車', '機車電池', '貨車/商用', '其他'],
};
