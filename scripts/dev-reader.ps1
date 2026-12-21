<#
.SYNOPSIS
  LH-082: starts the app in development for a real test with the local reader on this PC.

.DESCRIPTION
  next dev on 127.0.0.1 (port 3000 by default), development sign-in, data in memory, uploaded files kept OUTSIDE the
  repository in %LOCALAPPDATA%\LedgerHarbour\dev-storage, statements and invoices read through the reader's queue, and
  the hybrid privacy mode allowed. The reader reaches the app at 127.0.0.1:<port>.

  The reader's token never comes here: only its SHA-256 (64 lowercase hex characters), read from the file you pass.
  The development session secret is made at random on every start. Nothing in this script is a secret.
  Stop the server with Ctrl+C.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\dev-reader.ps1 -TokenHashFile "$env:LOCALAPPDATA\LedgerHarbour\reader-token.sha256"
#>
param(
  [Parameter(Mandatory = $true)][string]$TokenHashFile,
  [ValidateRange(1024, 65535)][int]$Port = 3000
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $TokenHashFile -PathType Leaf)) { throw "No file at -TokenHashFile." }
$hash = (Get-Content -Raw -LiteralPath $TokenHashFile).Trim().ToLowerInvariant()
# Never print the value: only say whether it has the right form.
if ($hash -notmatch '^[0-9a-f]{64}$') { throw "-TokenHashFile must hold the token's SHA-256: 64 hexadecimal characters and nothing else." }

if (-not $env:LOCALAPPDATA) { throw "LOCALAPPDATA is not set." }
$storage = Join-Path $env:LOCALAPPDATA 'LedgerHarbour\dev-storage'
New-Item -ItemType Directory -Force -Path $storage | Out-Null

$bytes = New-Object byte[] 32
$random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $random.GetBytes($bytes) } finally { $random.Dispose() }

$env:NODE_ENV = 'development'
$env:LEDGERHARBOUR_TEST_MODE = 'true'
$env:AUTH_MODE = 'development'
$env:DEV_SESSION_SECRET = [Convert]::ToBase64String($bytes)
$env:PERSISTENCE_MODE = 'memory'
$env:RATE_LIMIT_MODE = 'memory'
$env:STORAGE_MODE = 'local'
$env:LOCAL_STORAGE_DIR = $storage
$env:STATEMENT_READER = 'worker'
$env:OCR_PROVIDER = 'worker'
$env:WORKER_HOST = "127.0.0.1:$Port"
$env:WORKER_TOKEN_SHA256 = $hash
$env:READER_HYBRID_ALLOWED = 'true'
# The platform administrator who approves a new business in this development run (an invented address).
$env:PLATFORM_ADMIN_EMAILS = 'admin@ledgerharbour.test'

$repository = Split-Path -Parent $PSScriptRoot
Write-Host "LedgerHarbour (development) on http://127.0.0.1:$Port - files in $storage - Ctrl+C to stop."
Push-Location $repository
try {
  & corepack pnpm dev --hostname 127.0.0.1 --port $Port
} finally {
  Pop-Location
}
