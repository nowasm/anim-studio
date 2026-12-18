param([ValidateSet('Google', 'OpenRouter')][string] $Provider = 'Google')

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1')
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1')
$dataDirectory = if ($env:ANIMSTUDIO_HOME) { $env:ANIMSTUDIO_HOME } else { Join-Path $env:LOCALAPPDATA 'AnimStudio' }
$providerName = if ($Provider -eq 'Google') { 'Google AI Studio Gemini' } else { 'OpenRouter' }
$secret = Read-Host "Paste the $providerName API key" -AsSecureString
try {
    if ($secret.Length -eq 0) { throw 'The key is empty.' }
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    try {
        $isOpenRouter = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer).TrimStart().StartsWith('sk-or-v1-')
        if ($isOpenRouter -ne ($Provider -eq 'OpenRouter')) {
            throw "The key does not match $providerName."
        }
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
    New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null
    $filename = if ($Provider -eq 'Google') { 'gemini-key.dpapi' } else { 'openrouter-key.dpapi' }
    $destination = Join-Path $dataDirectory $filename
    $temporary = $destination + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
    try {
        $secret | ConvertFrom-SecureString | Set-Content -LiteralPath $temporary -Encoding Ascii
        Move-Item -LiteralPath $temporary -Destination $destination -Force
    } finally {
        if ([IO.File]::Exists($temporary)) { Remove-Item -LiteralPath $temporary -Force }
    }
    Write-Host "$providerName key saved for this Windows user."
} finally {
    $secret.Dispose()
}
