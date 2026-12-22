<#
.SYNOPSIS
  Quita lo que instaló instalar.ps1 para el usuario actual.

.DESCRIPTION
  Lee instalacion.json y quita solo lo que instalar.ps1 creó: la tarea programada
  «LedgerHarbour Lector», la configuración y la carpeta de estado. Si está la bandeja
  (instalar-bandeja.ps1), primero la cierra (el lector termina limpio y descarga su
  modelo; la app local que arrancó la bandeja se para) y quita su tarea «LedgerHarbour
  Bandeja», el acceso directo del escritorio y sus registros (carpeta bandeja\); bandeja.json se conserva salvo con -BorrarTodo. El token, los
  borradores cifrados y las carpetas de intercambio y de salida (con el registro de
  lo que salió) se conservan, salvo con -BorrarTodo, que borra la carpeta de datos
  entera y, si config.json las sitúa fuera de ella, la carpeta de salida (stateDir)
  y las subcarpetas outbox\ e inbox\ de la de intercambio (exchangeDir).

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

# 0. La bandeja: se cierra (lector limpio, su app local) y se quita su tarea de inicio.
$TrayTask = 'LedgerHarbour Bandeja'
$tray = $null
if ([System.Threading.Mutex]::TryOpenExisting('Local\LedgerHarbourBandeja', [ref]$tray)) {
  $tray.Dispose()
  if ($PSCmdlet.ShouldProcess('bandeja', 'Cerrar la bandeja (para el lector de forma limpia y su app local)')) {
    & (Join-Path $PSScriptRoot 'bandeja.ps1') -Orden salir
  }
}
if (Get-ScheduledTask -TaskName $TrayTask -ErrorAction SilentlyContinue) {
  if ($PSCmdlet.ShouldProcess($TrayTask, 'Quitar la tarea de inicio de sesión de la bandeja')) {
    Unregister-ScheduledTask -TaskName $TrayTask -Confirm:$false
  }
}
$Acceso = Join-Path ([Environment]::GetFolderPath('Desktop')) 'LedgerHarbour - Historial y modelos.lnk'
if ((Test-Path -LiteralPath $Acceso) -and $PSCmdlet.ShouldProcess($Acceso, 'Quitar el acceso directo del escritorio')) {
  Remove-Item -LiteralPath $Acceso -Force
}
$TrayLogs = Join-Path $Carpeta 'bandeja'
if (-not $BorrarTodo -and (Test-Path -LiteralPath $TrayLogs) -and $PSCmdlet.ShouldProcess($TrayLogs, 'Quitar los registros de la bandeja')) {
  Remove-Item -LiteralPath $TrayLogs -Recurse -Force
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

# Carpetas de salida e intercambio fuera de la carpeta de datos: se leen de config.json
# (egress.stateDir / egress.exchangeDir; relativas a la carpeta de la configuración).
function Get-EgressFolders {
  $config = Join-Path $Carpeta 'config.json'
  if (-not (Test-Path -LiteralPath $config)) { return @() }
  try {
    $egress = (Get-Content -LiteralPath $config -Raw | ConvertFrom-Json).egress
  } catch {
    Write-Warning 'No se pudo leer config.json: solo se borra la carpeta de datos.'
    return @()
  }
  if ($null -eq $egress) { return @() }
  $found = @()
  foreach ($key in 'stateDir', 'exchangeDir') {
    if (-not ($egress.PSObject.Properties.Name -contains $key) -or -not $egress.$key) { continue }
    $path = [string]$egress.$key
    if (-not [System.IO.Path]::IsPathRooted($path)) { $path = Join-Path $Carpeta $path }
    $full = [System.IO.Path]::GetFullPath($path)
    $inside = $full.StartsWith([System.IO.Path]::GetFullPath($Carpeta).TrimEnd('\') + '\', [System.StringComparison]::OrdinalIgnoreCase)
    # Nunca la raíz de una unidad ni algo que ya está dentro de la carpeta de datos.
    if ($inside -or $full.TrimEnd('\') -eq [System.IO.Path]::GetPathRoot($full).TrimEnd('\')) { continue }
    $found += [pscustomobject]@{ Key = $key; Path = $full }
  }
  return $found
}

if ($BorrarTodo) {
  foreach ($folder in Get-EgressFolders) {
    if (-not (Test-Path -LiteralPath $folder.Path)) { continue }
    if ($folder.Key -eq 'stateDir') {
      # La carpeta privada de salida es solo del lector: entera.
      if ($PSCmdlet.ShouldProcess($folder.Path, 'Borrar la carpeta de salida (pendientes, caché, registro de salida)')) {
        Remove-Item -LiteralPath $folder.Path -Recurse -Force
      }
    } else {
      # La de intercambio puede ser una carpeta compartida o sincronizada: solo outbox\ e inbox\.
      foreach ($sub in 'outbox', 'inbox') {
        $path = Join-Path $folder.Path $sub
        if ((Test-Path -LiteralPath $path) -and $PSCmdlet.ShouldProcess($path, 'Borrar la carpeta de intercambio')) {
          Remove-Item -LiteralPath $path -Recurse -Force
        }
      }
    }
  }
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
