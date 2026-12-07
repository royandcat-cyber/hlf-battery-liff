#!/usr/bin/env bash
# 合力發電池 LIFF — Cloudflare Pages / 純靜態公開隔離建置腳本
# 只複製前端必要檔案 (index.html, js/, css/) 至 dist/，100% 排除 SQL、Edge Functions、封存原型與環境設定檔

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
DIST_DIR="${PROJECT_ROOT}/dist"

rm -rf "${DIST_DIR}"
mkdir -p "${DIST_DIR}"

cp "${PROJECT_ROOT}/index.html" "${DIST_DIR}/index.html"
cp -R "${PROJECT_ROOT}/js" "${DIST_DIR}/js"
cp -R "${PROJECT_ROOT}/css" "${DIST_DIR}/css"

# 驗證隔離防線：禁止任何後端 SQL、Edge Function、封存檔或文件進入 dist/
FORBIDDEN_MATCHES=$(find "${DIST_DIR}" -type f \( \
  -name "*.sql" -o \
  -name "*.ts" -o \
  -name "line_liff.html*" -o \
  -name ".env*" -o \
  -name "AGENTS.md" -o \
  -name "README.md" \
\) || true)

if [[ -n "${FORBIDDEN_MATCHES}" ]]; then
  echo "❌ 隔離檢查失敗：dist/ 內出現禁止發佈檔案："
  echo "${FORBIDDEN_MATCHES}"
  exit 1
fi

echo "✅ Cloudflare Pages 純靜態隔離建置完成：${DIST_DIR}"
find "${DIST_DIR}" -type f | sort
