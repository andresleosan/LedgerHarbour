<#
.SYNOPSIS
  LH-082: starts the app in development for a real test with the local reader on this PC.

.DESCRIPTION
  next dev on 127.0.0.1 (port 3000 by default), the deterministic test sign-in the browser specs use (any address
  signs in, no password; scripts/playwright-server.ts), data in memory, uploaded files kept OUTSIDE the
  repository in %LOCALAPPDATA%\LedgerHarbour\dev-storage, statements and invoices read through the reader's queue, and
  the hybrid privacy mode allowed. The reader reaches the app at 127.0.0.1:<port>.

  The reader's token never comes here: only its SHA-256 (64 lowercase hex characters), read from the file you pass.
  Nothing in this script is a secret.

  Why NODE_ENV=test and not development: the platform administrator can approve a business only with a verified
  Firebase sign-in outside LEDGERHARBOUR_TEST_MODE (platform-service.ts). The test sign-in is that, made up on this
  machine, and NODE_ENV=test can never be production, so production keeps its rule untouched.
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

$env:NODE_ENV = 'test'
Remove-Item Env:LEDGERHARBOUR_TEST_MODE -ErrorAction SilentlyContinue
Remove-Item Env:DEV_SESSION_SECRET -ErrorAction SilentlyContinue
$env:AUTH_MODE = 'firebase'
# Invented, public-shaped values: with the test adapter the browser never calls Firebase.
$env:NEXT_PUBLIC_FIREBASE_TEST_ADAPTER = 'true'
$env:NEXT_PUBLIC_FIREBASE_API_KEY = 'dev-reader-public-api-key'
$env:NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN = 'dev-reader.firebaseapp.com'
$env:NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'dev-reader-project'
$env:NEXT_PUBLIC_FIREBASE_APP_ID = '1:1234567890:web:devreaderapp'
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
