# 合力發電池 - LINE LIFF 進銷存系統 (Supabase + Edge Functions + GitHub Pages)

專為台灣電池門市打造的行動化 LINE LIFF 進銷存系統，採用零建置 ES Modules 架構，後端全面採用 **Supabase 雲端資料庫 + 3 支 Supabase Edge Functions + 內建 `pg_cron` 排程**（永久免費架構），支援 **LINE LIFF 實機掃碼、Flex 電子保固卡分享與 LINE 聊天室一鍵審核**，並透過 **GitHub Pages** 提供免費 HTTPS 上線。

## 核心功能

1. **總覽戰情儀表板**：今日銷貨金額（店長額外顯示今日預估毛利）、低於安全水位預警（一鍵叫貨）、庫齡 >90 天補電提醒、舊電池回收暫存統計。
2. **庫存與盲盤盤點**：條碼／型號／品牌搜尋、分類篩選、新增／編輯／下架電池品項；門市人員採盲盤防抄帳，盤損超過 3% 強制填寫原因並觸發熔斷通報執行長。
3. **掃碼銷貨、舊電池折抵與 LINE 電子保固卡**：
   - 實機支援 `liff.scanCodeV2()` 掃描條碼／QR Code 自動帶入電池型號。
   - 支援一般汽車（-$300）、歐規大型（-$400）、機車（-$50）舊電池回收折抵，具備單筆上限與**舊電池識別碼防重複綁定熔斷**。
   - 台灣《個資法》告知聲明必勾選，非管理員查詢保固名冊時顧客手機號碼自動遮罩中間四碼（如 `0912-***-678`）。
   - 由後端核發唯一防偽保固單號與鎖定到期日，並支援 `liff.shareTargetPicker()` 一鍵發送 LINE Flex Message 電子保固卡給車主。
   - 出貨後若低於安全水位，後端直接透過 LINE Messaging API 推播低庫存警戒通知。
4. **採購入庫與供應商管理**：動態供應商清單管理、進價漲幅超過 5% 強制填寫說明並熔斷通報執行長，保留舊庫存補電提醒不被新批號洗掉。
5. **不可竄改異動紀錄、B2B 送貨簽收與 CSV 報表**：
   - `hlf_inventory_logs` 於資料庫層級強制 Append-only（禁止修改與刪除）。
   - 支援 B2B 送貨手寫電子簽收與批發低於成本熔斷；合作廠商登入僅能檢視自身簽收單。
   - 環保回收廠商清運結算與 UTF-8 BOM CSV 一鍵匯出。
6. **五級分權與 LINE 聊天室一鍵審核**：
   - 未授權路人（鎖屏阻擋）/ 門市人員 (`technician`) / 店長 (`manager`) / 合作廠商 (`partner`) / 執行長 (`ceo`)。
   - 新員工申請開通時，推播「HLF 彩色互動卡片（Flex Message）」給執行長，可在 LINE 聊天室一鍵核准或拒絕（強制驗證點擊者為執行長本人 LINE User ID），並保留網頁右上角「⚙️ 角色權限」備用管理。

## 系統架構

- **前端 (GitHub Pages)**：`index.html` + `js/*.js` + `css/styles.css`
- **資料庫 (Supabase Postgres + 強制 RLS)**：獨立 `hlf_*` 命名空間，全表強制啟用 `ENABLE + FORCE ROW LEVEL SECURITY` 封鎖外部直連。
- **後端無伺服器架構 (Supabase Edge Functions)**：
  - `hlf-api-gateway`：主通訊海關、LINE `id_token` 真偽驗證、五級權限分流、防竄改進銷存運算與異常熔斷。
  - `hlf-line-webhook`：接收 LINE 官方 Webhook（驗證 `X-Line-Signature` 加密簽章），處理執行長聊天室互動卡片審核。
  - `hlf-cron-scheduler`：由 Supabase 內建 `pg_cron` 每日 `09:00 (Asia/Taipei)` 自動喚醒巡檢低庫存與需補電品項並推播 LINE 警戒通知。

## 純本機模擬測試模式

- 僅限網址明確加上 `?mock=1` 時才會啟動純本機模擬測試（零真實資料庫讀寫）：
  - `?mock=1&role=ceo`（執行長）
  - `?mock=1&role=manager`（店長）
  - `?mock=1&role=technician`（門市人員／手機遮罩＋盲盤＋熔斷測試）
  - `?mock=1&role=partner`（合作廠商隔離測試）
  - `?mock=1&role=unauth`（未授權路人鎖屏測試）
