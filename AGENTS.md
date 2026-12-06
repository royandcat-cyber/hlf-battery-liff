# 合力發電池 LINE LIFF 進銷存系統 — 專案安全護欄規範 (AGENTS.md)

本文件為本專案工作區的常駐安全護欄規則，所有 AI 代理與自動化操作皆須嚴格遵守：

## 1. 金鑰與憑證管理紅線
- **嚴禁明文寫死高權限金鑰**：絕對不可將 Supabase `service_role` / `sb_secret_*`、資料庫連線密碼、LINE Channel Secret、LINE Messaging API Channel Access Token、或 Webhook 密鑰寫入任何 HTML、JS、CSS、SQL 或設定檔。
- **前後端權限邊界**：
  - 前端靜態網頁（GitHub Pages / LINE LIFF）僅允許使用公開識別資訊（Supabase Publishable/Anon Key、LINE LIFF ID）。
  - 所有高權限金鑰與推播憑證僅限存放在後端環境（如 n8n Credential 加密憑證系統或本機 `.env`，且不可納入 Git 追蹤）。
- **金鑰輪替原則**：若任何機密金鑰曾在對話框或公開紀錄出現，應立即通知使用者至原平台重新換發（輪替）。

## 2. GitHub 上傳防洩漏規範
- 嚴禁將 `.env`、`.env.*`、`*.pem`、`*.key`、憑證 JSON、資料庫備份檔（`*.dump`、`*.bak`、`*.sqlite`）或暫存 log 加入 Git 追蹤。
- 推送至 GitHub 前須確認 `git ls-files` 清單不含機敏檔案。

## 3. 資料與業務功能保護
- 本專案 Supabase 資料表嚴格隔離於 `hlf_*` 命名空間，嚴禁修改或刪除其他系統的資料表。
- 維護或修補設定時，嚴禁刪除任何既有業務資料或破壞已上線功能。
