<#
.SYNOPSIS
  Quita lo que instaló instalar.ps1 para el usuario actual.

.DESCRIPTION
  Lee instalacion.json y quita solo lo que instalar.ps1 creó: la tarea programada
  «LedgerHarbour Lector», la configuración y la carpeta de estado. El token, los
  borradores cifrados y las carpetas de intercambio y de salida (con el registro de
  lo que salió) se conservan, salvo con -BorrarTodo, que borra la carpeta de datos
  entera.

  No toca Microsoft Defender, el cortafuegos, el registro ni otros programas, ni el
  código del lector. Acepta -WhatIf para ver qué haría sin hacerlo.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\desinstalar.ps1 -WhatIf
#>
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param(
  [string]$Carpeta = (Join-Path $env:LOCALAPPDATA 'LedgerHarbour'),
  # Borra también el token, los borradores y el registro de salida: no se puede deshacer.
  [switch]$BorrarTodo
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$TaskName = 'LedgerHarbour Lector'
$Record = Join-Path $Carpeta 'instalacion.json'

Write-Host 'LedgerHarbour · Desinstalar el lector local'

$created = $null
if (Test-Path -LiteralPath $Record) {
  $created = Get-Content -LiteralPath $Record -Raw | ConvertFrom-Json
} else {
  Write-Host 'No hay instalacion.json: solo se quitará la tarea programada si existe.'
}
function Test-Created([string]$key) {
  return $null -ne $created -and ($created.PSObject.Properties.Name -contains $key) -and [bool]$created.$key
}

# 1. La tarea programada (solo la nuestra, por su nombre exacto).
$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task -and ((Test-Created 'tarea') -or -not $created)) {
  if ($PSCmdlet.ShouldProcess($TaskName, 'Detener y quitar la tarea programada')) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  }
}

# 2. Un lector todavía en marcha (lanzado a mano) tiene el bloqueo: avisar, no matarlo.
$lock = Join-Path $Carpeta 'datos\lector.lock'
if (Test-Path -LiteralPath $lock) {
  $lockPid = 0
  [void][int]::TryParse((Get-Content -LiteralPath $lock -Raw).Trim(), [ref]$lockPid)
  if ($lockPid -gt 0 -and (Get-Process -Id $lockPid -ErrorAction SilentlyContinue)) {
    throw "Hay un lector en marcha (proceso $lockPid). Detenlo con Ctrl+C en su ventana y vuelve a ejecutar este script."
  }
}

if ($BorrarTodo) {
  if ((Test-Path -LiteralPath $Carpeta) -and
      $PSCmdlet.ShouldProcess($Carpeta, 'Borrar la carpeta de datos ENTERA (token, borradores, registro de salida)')) {
    Remove-Item -LiteralPath $Carpeta -Recurse -Force
  }
  Write-Host 'Hecho.'
  return
}

# 3. Solo lo que creó la instalación.
$Config = Join-Path $Carpeta 'config.json'
$Datos = Join-Path $Carpeta 'datos'
if ((Test-Created 'config') -and (Test-Path -LiteralPath $Config) -and $PSCmdlet.ShouldProcess($Config, 'Quitar la configuración')) {
  Remove-Item -LiteralPath $Config -Force
}
if ((Test-Created 'datos') -and (Test-Path -LiteralPath $Datos) -and $PSCmdlet.ShouldProcess($Datos, 'Quitar la carpeta de estado y registros')) {
  Remove-Item -LiteralPath $Datos -Recurse -Force
}
if ((Test-Path -LiteralPath $Record) -and $PSCmdlet.ShouldProcess($Record, 'Quitar el registro de instalación')) {
  Remove-Item -LiteralPath $Record -Force
}
if ((Test-Created 'carpeta') -and (Test-Path -LiteralPath $Carpeta) -and
    -not (Get-ChildItem -LiteralPath $Carpeta -Force | Select-Object -First 1) -and
    $PSCmdlet.ShouldProcess($Carpeta, 'Quitar la carpeta de datos vacía')) {
  Remove-Item -LiteralPath $Carpeta -Force
}

if (Test-Path -LiteralPath $Carpeta) {
  Write-Host "Se conserva $Carpeta con lo que no creó la instalación (token, borradores, intercambio, salida)."
  Write-Host 'Para borrarlo todo: desinstalar.ps1 -BorrarTodo'
}
Write-Host 'Hecho.'
