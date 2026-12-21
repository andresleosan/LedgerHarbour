<#
.SYNOPSIS
  Instala el lector local de LedgerHarbour para el usuario actual, de forma reversible.

.DESCRIPTION
  Crea la carpeta de datos del lector (por defecto %LOCALAPPDATA%\LedgerHarbour), el archivo
  de configuración a partir de config.example.json si aún no existe y, solo con -TareaInicio,
  una tarea programada que arranca «run» al iniciar sesión este usuario.

  Anota lo que crea en instalacion.json para que desinstalar.ps1 quite exactamente eso.
  No toca Microsoft Defender, el cortafuegos, el registro ni otros programas. No abre
  puertos, no descarga nada, no crea el token (eso lo hace «token») y no necesita
  permisos de administrador. Acepta -WhatIf para ver qué haría sin hacerlo.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\instalar.ps1 -WhatIf

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\instalar.ps1 -ServerUrl https://reader.example.ts.net -TareaInicio
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  # Carpeta de datos del lector. Por defecto, la misma que usa el programa.
  [string]$Carpeta = (Join-Path $env:LOCALAPPDATA 'LedgerHarbour'),
  # Dirección de la app: https, o http solo hacia 127.0.0.1/localhost para pruebas.
  [string]$ServerUrl,
  # Identificador del lector ante la app: minúsculas, cifras y guiones, de 3 a 40.
  [string]$WorkerId,
  # Registra la tarea programada «LedgerHarbour Lector» al iniciar sesión.
  [switch]$TareaInicio
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$TaskName = 'LedgerHarbour Lector'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Program = Join-Path $Repo 'dist\lh-reader.mjs'
$Example = Join-Path $Repo 'config.example.json'
$Config = Join-Path $Carpeta 'config.json'
$Record = Join-Path $Carpeta 'instalacion.json'

function Find-Node {
  $bundled = Join-Path $env:USERPROFILE 'LedgerHarbour-Models\node.exe'
  if (Test-Path -LiteralPath $bundled) { return $bundled }
  $found = Get-Command node -ErrorAction SilentlyContinue
  if ($found) { return $found.Source }
  return $null
}

Write-Host 'LedgerHarbour · Instalar el lector local'

if (-not (Test-Path -LiteralPath $Program)) {
  throw "Falta $Program. Compila antes desde la carpeta worker: npm ci y npm run check."
}
if (-not (Test-Path -LiteralPath $Example)) { throw "Falta $Example." }
if ($ServerUrl -and $ServerUrl -notmatch '^(https://[^/\s]+|http://(127\.0\.0\.1|localhost)(:\d+)?)/?$') {
  throw 'ServerUrl debe ser https://<host> o http://127.0.0.1:<puerto> para pruebas locales.'
}
if ($WorkerId -and $WorkerId -notmatch '^[a-z0-9-]{3,40}$') {
  throw 'WorkerId: solo minúsculas, cifras y guiones, de 3 a 40 caracteres.'
}

# Lo que ya había no se anota: desinstalar solo quita lo que este script creó.
$created = [ordered]@{ carpeta = $false; config = $false; datos = $false; tarea = $false }
if (Test-Path -LiteralPath $Record) {
  $previous = Get-Content -LiteralPath $Record -Raw | ConvertFrom-Json
  foreach ($key in @('carpeta', 'config', 'datos', 'tarea')) {
    if ($previous.PSObject.Properties.Name -contains $key) { $created[$key] = [bool]$previous.$key }
  }
}

# 1. Carpeta de datos, solo para este usuario.
if (-not (Test-Path -LiteralPath $Carpeta)) {
  if ($PSCmdlet.ShouldProcess($Carpeta, 'Crear la carpeta de datos del lector')) {
    New-Item -ItemType Directory -Path $Carpeta | Out-Null
    & icacls.exe $Carpeta /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" | Out-Null
    $created.carpeta = $true
  }
} else {
  Write-Host "La carpeta de datos ya existe: se conserva."
}

# 2. Configuración a partir del ejemplo, sin sobrescribir una existente.
if (-not (Test-Path -LiteralPath $Config)) {
  if ($PSCmdlet.ShouldProcess($Config, 'Crear la configuración a partir de config.example.json')) {
    $json = Get-Content -LiteralPath $Example -Raw | ConvertFrom-Json
    if ($ServerUrl) { $json.serverUrl = $ServerUrl.TrimEnd('/') }
    if ($WorkerId) { $json.workerId = $WorkerId }
    $json.dataDir = 'datos'
    $json.tokenFile = 'reader.token'
    $text = $json | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($Config, $text, (New-Object System.Text.UTF8Encoding($false)))
    $created.config = $true
  }
} else {
  Write-Host 'La configuración ya existe: no se toca.'
}

$Datos = Join-Path $Carpeta 'datos'
if (-not (Test-Path -LiteralPath $Datos)) {
  if ($PSCmdlet.ShouldProcess($Datos, 'Crear la carpeta de estado y registros')) {
    New-Item -ItemType Directory -Path $Datos | Out-Null
    $created.datos = $true
  }
}

# 3. Tarea programada opcional: «run» al iniciar sesión, sin privilegios elevados.
if ($TareaInicio) {
  $node = Find-Node
  if (-not $node) { throw 'No se encuentra Node 24 (node.exe). Instálalo o colócalo en %USERPROFILE%\LedgerHarbour-Models.' }
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Write-Host "La tarea «$TaskName» ya existe: no se toca."
  } elseif ($PSCmdlet.ShouldProcess($TaskName, 'Registrar la tarea de inicio de sesión que ejecuta «run»')) {
    $action = New-ScheduledTaskAction -Execute $node -Argument "`"$Program`" run `"$Config`"" -WorkingDirectory $Repo
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
      -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) `
      -MultipleInstances IgnoreNew
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
      -Principal $principal -Description 'Lector local de LedgerHarbour (run). Lo creó instalar.ps1; lo quita desinstalar.ps1.' | Out-Null
    $created.tarea = $true
  }
}

if ($PSCmdlet.ShouldProcess($Record, 'Anotar lo que se ha creado') -and (Test-Path -LiteralPath $Carpeta)) {
  $created['programa'] = $Repo
  $created['fecha'] = (Get-Date).ToString('o')
  [System.IO.File]::WriteAllText($Record, ($created | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
}

Write-Host ''
Write-Host 'Siguientes pasos (en esta misma ventana, desde la carpeta worker):'
Write-Host "  1. Revisa $Config (serverUrl, workerId, egress)."
Write-Host "  2. node dist\lh-reader.mjs check-config `"$Config`""
Write-Host "  3. node dist\lh-reader.mjs token `"$Config`"   (copia la huella en WORKER_TOKEN_SHA256 de la app)"
Write-Host "  4. node dist\lh-reader.mjs run `"$Config`""
