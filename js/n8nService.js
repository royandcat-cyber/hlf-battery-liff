// n8n Webhook 自動化通知服務（含 HTTPS 檢查與超時防呆）

const REQUEST_TIMEOUT_MS = 10000;

export async function triggerN8nEvent(webhookUrl, payload) {
  const url = String(webhookUrl || '').trim();
  if (!url) {
    return { ok: false, skipped: true, reason: 'Webhook URL 未設定' };
  }

  // 安全防呆：強制僅允許 HTTPS 連線，避免資料以明文傳輸
  if (!url.startsWith('https://')) {
    return { ok: false, skipped: true, reason: '僅允許使用 HTTPS 加密網址' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok,
      status: res.status,
      data,
    };
  } catch (err) {
    const reason = err.name === 'AbortError' ? '連線逾時（超過 10 秒）' : err.message;
    console.warn('[n8n] Webhook request failed:', reason);
    return { ok: false, error: reason };
  } finally {
    clearTimeout(timer);
  }
}
