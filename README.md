# 合力發電池 - LINE LIFF 進銷存系統 (Supabase + n8n + GitHub Pages)

專為台灣電池門市打造的行動化 LINE LIFF 進銷存系統，採用零建置 ES Modules 架構，支援 **Supabase 雲端即時資料庫**、**n8n 自動化 LINE 警報工作流**、**LINE LIFF 實機掃碼與 Flex 保固卡分享**，並可直接透過 **GitHub Pages** 提供免費 HTTPS 上線。

## 核心功能

1. **總覽戰情儀表板**：今日銷貨金額（店長額外顯示今日預估毛利）、低於安全水位預警（一鍵叫貨）、庫齡 >90 天補電提醒、舊電池回收暫存統計。
2. **庫存與快速盤點**：條碼/型號/品牌搜尋、分類篩選、新增/編輯/下架電池品項、點擊卡片快速盤盈/盤虧調整。
3. **掃碼銷貨、舊電池折抵與 LINE 電子保固卡**：
   - 實機支援 `liff.scanCodeV2()` 掃描條碼/QR Code 自動帶入電池型號（外部瀏覽器自動降級為模擬掃描）。
   - 支援一般汽車（-$300）、歐規大型（-$400）、機車（-$50）舊電池回收折抵並自動計入暫存。
   - 支援 `liff.shareTargetPicker()` 一鍵發送 LINE Flex Message 電子保固卡給車主。
   - 出貨後若低於安全水位，自動呼叫 n8n Webhook 推播低庫存警報。
4. **採購入庫與供應商管理**：動態供應商清單管理、入庫自動更新批號並重置庫齡預警。
5. **紀錄、保固查詢、舊電池清運與 CSV 報表**：
   - 依車牌/車主/電話/保固單號查詢電子保固卡並可重新發送。
   - 環保回收廠商清運結算（自動扣減暫存顆數並入帳回收收益 + n8n 通知）。
   - 一鍵匯出 UTF-8 BOM CSV（Excel 開啟中文不亂碼）：庫存盤點表、銷貨與毛利報表、電子保固名冊。
6. **店長 / 技師角色權限**：
   - **店長 (Manager)**：完整權限，可檢視與編輯進貨成本、毛利、下架品項、匯出含成本毛利報表。
   - **技師 (Technician)**：隱藏進貨單價、採購總金額與毛利資訊，專注門市銷貨、盤點與補電作業。

## 系統架構

- **前端 (GitHub Pages)**：`index.html` + `js/*.js` + `css/styles.css`
- **資料庫 (Supabase)**：使用獨立 `hlf_*` 命名空間（共 7 張表：`hlf_batteries`、`hlf_suppliers`、`hlf_inventory_logs`、`hlf_warranties`、`hlf_recycle_settlements`、`hlf_staff`、`hlf_settings`）
- **自動化 (n8n)**：
  - `HLF-01_Inventory_Event_Webhook`：`POST https://n8n-xhdx-production-e9a02172.up.railway.app/webhook/hlf-inventory-event`（即時接收低庫存警報與清運結算事件並推播 LINE）
  - `HLF-02_Daily_Stock_Age_Alert`：每日 `09:00 (Asia/Taipei)` 自動巡檢低於安全水位與庫齡 >90 天需補電品項並發送晨報

## 上線部署步驟 (GitHub Pages + LINE LIFF)

1. **推送到 GitHub**：
   ```powershell
   git remote add origin https://github.com/<你的帳號>/<repo名稱>.git
   git push -u origin main
   ```
2. **啟用 GitHub Pages**：
   前往 GitHub Repository → `Settings` → `Pages` → Source 選擇 **GitHub Actions**，系統會自動執行 `.github/workflows/pages.yml` 並產出 `https://<你的帳號>.github.io/<repo名稱>/` HTTPS 網址。
3. **設定 LINE Developers LIFF**：
   - 在 LINE Developers Console 建立 LIFF App，將 **Endpoint URL** 設為上述 GitHub Pages HTTPS 網址。
   - 開啟 Scopes：`profile`、`openid`、`chat_message.write`（若需使用 `shareTargetPicker`，請在 LIFF 設定開啟 Share Target Picker）。
   - 複製 **LIFF ID**，打開本系統右上角「⚙️ 系統設定 → LIFF & n8n」，填入 `LINE LIFF ID` 與 `LINE 通知對象 ID` 並儲存。
4. **確認 n8n LINE Bot 憑證**：
   - 前往 n8n 檢查 `HLF-01_Inventory_Event_Webhook` 與 `HLF-02_Daily_Stock_Age_Alert` 中的 HTTP Request 節點，確認 `Bearer Auth` 憑證已綁定為合力發專屬的 LINE Messaging API Channel Access Token。
