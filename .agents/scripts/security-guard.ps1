# 合力發專案資安護欄 Hook (PreToolUse)
# 攔截寫入高權限機敏金鑰或誤將 .env 加入 Git 追蹤

$ErrorActionPreference = 'Stop'

try {
    $rawInput = [Console]::In.ReadToEnd()
    if ([string]::IsNullOrWhiteSpace($rawInput)) {
        Write-Output '{"decision":"allow"}'
        exit 0
    }

    $payload = $rawInput | ConvertFrom-Json
    $toolName = $payload.toolCall.name
    $argsObj = $payload.toolCall.args

    # 1. 檢查寫入/編輯一般檔案是否誤含高權限金鑰
    if ($toolName -eq 'write_file' -or $toolName -eq 'edit_file') {
        $targetPath = [string]($argsObj.Path)
        $isEnvFile = ($targetPath -match '(^|[\\/])\.env(\.|$)') -or ($targetPath -match 'security-guard\.ps1$')

        if (-not $isEnvFile) {
            $textToCheck = [string]($argsObj.Content) + "`n" + [string]($argsObj.Replacement)
            if ($argsObj.Edits) {
                foreach ($e in $argsObj.Edits) {
                    $textToCheck += "`n" + [string]($e.Replacement)
                }
            }

            $secretPatterns = @(
                'sb_secret_[A-Za-z0-9_\-]{12,}',
                'service_role.{0,40}eyJ[A-Za-z0-9_\-]{20,}',
                '-----BEGIN [A-Z ]*PRIVATE KEY-----',
                'postgres(ql)?://[^:\s]+:[^@\s]+@',
                'LINE_CHANNEL_SECRET\s*[:=]\s*["''][A-Za-z0-9]{16,}["'']',
                'LINE_CHANNEL_ACCESS_TOKEN\s*[:=]\s*["''][A-Za-z0-9+/=]{20,}["'']',
                'N8N_WEBHOOK_SECRET\s*[:=]\s*["''][^"'']{8,}["'']',
                'Authorization["'']?\s*:\s*["'']Bearer\s+[A-Za-z0-9._\-+/=]{20,}["'']'
            )

            foreach ($pattern in $secretPatterns) {
                if ($textToCheck -match $pattern) {
                    $out = @{
                        decision = 'deny'
                        reason   = '資安護欄攔截：偵測到高權限機敏金鑰或私鑰，禁止寫入一般專案檔案，請改存於 .env 或後端憑證系統。'
                    } | ConvertTo-Json -Compress
                    Write-Output $out
                    exit 0
                }
            }
        }
    }

    # 2. 檢查終端機指令是否誤將 .env 加入 Git
    if ($toolName -eq 'run_command') {
        $cmd = [string]($argsObj.CommandLine)
        if ($cmd -match 'git\s+add\b.*\s\.env(\b|\.)') {
            $out = @{
                decision = 'deny'
                reason   = '資安護欄攔截：禁止將 .env 機敏檔案加入 Git 追蹤清單。'
            } | ConvertTo-Json -Compress
            Write-Output $out
            exit 0
        }
    }

    Write-Output '{"decision":"allow"}'
    exit 0
} catch {
    # 發生非預期解析錯誤時保守放行避免鎖死工作區，並於 stderr 記錄
    [Console]::Error.WriteLine("security-guard warning: $($_.Exception.Message)")
    Write-Output '{"decision":"allow"}'
    exit 0
}
