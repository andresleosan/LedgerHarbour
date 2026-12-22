<#
.SYNOPSIS
  Deja el lector local de LedgerHarbour encendido al iniciar sesión, con su icono en la bandeja.

.DESCRIPTION
  Para el usuario actual y sin permisos de administrador:
    1. crea %LOCALAPPDATA%\LedgerHarbour\bandeja.json con los ajustes por defecto si no existe
       (appLocal: true = la bandeja arranca también la app local en 127.0.0.1);
    2. registra la tarea programada «LedgerHarbour Bandeja»: al iniciar sesión este usuario,
       con un retraso de 30 s, solo con la sesión iniciada y sin privilegios elevados, lanza
       bandeja.vbs (que abre la bandeja sin ninguna ventana);
    3. crea en el escritorio el acceso directo «LedgerHarbour - Historial y modelos»;
    4. salvo con -NoArrancar, abre la bandeja ahora.

  Anota la tarea en instalacion.json para que desinstalar.ps1 la quite. Vuelve a registrar la
  tarea si ya existía (es la nuestra, por su nombre exacto). No toca Defender, el cortafuegos,
  el registro de Windows ni otros programas; no descarga nada. Acepta -WhatIf.

  Requisitos (los comprueba sin leer secretos): dist\lh-reader.mjs compilado, config.json
  y el token del lector creados (instalar.ps1 y «token»), y, para la app local, el archivo
  con la huella del token (reader-token.sha256).

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\instalar-bandeja.ps1 -WhatIf
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$Carpeta = (Join-Path $env:LOCALAPPDATA 'LedgerHarbour'),
  # Segundos tras iniciar sesión antes de lanzar la bandeja (no compite con el arranque de Windows).
  [ValidateRange(0, 600)][int]$RetrasoSegundos = 30,
  # Solo registra la tarea; no abre la bandeja ahora.
  [switch]$NoArrancar
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$TaskName = 'LedgerHarbour Bandeja'
$OldTask = 'LedgerHarbour Lector'
$Worker = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Programa = Join-Path $Worker 'dist\lh-reader.mjs'
$Vbs = Join-Path $PSScriptRoot 'bandeja.vbs'
$Config = Join-Path $Carpeta 'config.json'
$Ajustes = Join-Path $Carpeta 'bandeja.json'
$Record = Join-Path $Carpeta 'instalacion.json'
$Wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
$Utf8 = New-Object System.Text.UTF8Encoding($false)

Write-Host 'LedgerHarbour · Bandeja y arranque automático del lector'

if (-not (Test-Path -LiteralPath $Programa)) { throw "Falta $Programa. Compila antes en worker: npm ci y npm run check." }
if (-not (Test-Path -LiteralPath $Config)) { throw "Falta $Config. Ejecuta antes instalar.ps1." }
if (-not (Test-Path -LiteralPath $Vbs)) { throw "Falta $Vbs." }
if (-not (Test-Path -LiteralPath $Wscript)) { throw 'Falta wscript.exe (Windows Script Host): sin él la bandeja no puede abrirse sin ventana.' }
$cfg = Get-Content -LiteralPath $Config -Raw -Encoding UTF8 | ConvertFrom-Json
$token = [string]$cfg.tokenFile
if (-not [System.IO.Path]::IsPathRooted($token)) { $token = Join-Path $Carpeta $token }
# Solo si existe: el token no se lee.
if (-not (Test-Path -LiteralPath $token)) { Write-Warning 'Todavía no hay token: créalo con «node dist\lh-reader.mjs token <config.json>».' }
if (Get-ScheduledTask -TaskName $OldTask -ErrorAction SilentlyContinue) {
  Write-Warning "Existe la tarea «$OldTask» (run directo). Dos lectores con la misma carpeta no caben: quítala con desinstalar.ps1 o desactívala; la bandeja ya mantiene el lector en marcha."
}

# 1. Ajustes de la bandeja (no se sobrescriben).
if (-not (Test-Path -LiteralPath $Ajustes)) {
  if ($PSCmdlet.ShouldProcess($Ajustes, 'Crear los ajustes de la bandeja (appLocal: true)')) {
    $def = [ordered]@{
      appLocal    = $true
      puerto      = 3000
      config      = '%LOCALAPPDATA%\LedgerHarbour\config.json'
      huellaToken = '%LOCALAPPDATA%\LedgerHarbour\reader-token.sha256'
      nodeLector  = '%USERPROFILE%\LedgerHarbour-Models\node.exe'
      rutaApp     = @('%USERPROFILE%\LedgerHarbour-Tools\bin', '%USERPROFILE%\LedgerHarbour-Tools\node-v26.12.1-win-x64')
    }
    [System.IO.File]::WriteAllText($Ajustes, ($def | ConvertTo-Json), $Utf8)
  }
} else {
  Write-Host "Los ajustes ya existen: $Ajustes (no se tocan)."
}

# 2. Tarea de inicio de sesión, solo para este usuario y sin elevación.
$user = "$env:USERDOMAIN\$env:USERNAME"
if ($PSCmdlet.ShouldProcess($TaskName, "Registrar la tarea al iniciar sesión ($RetrasoSegundos s de retraso) que abre la bandeja")) {
  $action = New-ScheduledTaskAction -Execute $Wscript -Argument "`"$Vbs`"" -WorkingDirectory $Worker
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
  $trigger.Delay = 'PT' + $RetrasoSegundos + 'S'
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew -StartWhenAvailable
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force `
    -Description 'Abre la bandeja del lector local de LedgerHarbour (lo mantiene encendido; clic para pausar). La creó instalar-bandeja.ps1; la quita desinstalar.ps1.' | Out-Null

  $created = [ordered]@{}
  if (Test-Path -LiteralPath $Record) {
    $prev = Get-Content -LiteralPath $Record -Raw | ConvertFrom-Json
    foreach ($p in $prev.PSObject.Properties) { $created[$p.Name] = $p.Value }
  }
  $created['bandeja'] = $true
  $created['programa'] = $Worker
  $created['fechaBandeja'] = (Get-Date).ToString('o')
  [System.IO.File]::WriteAllText($Record, ($created | ConvertTo-Json), $Utf8)
  Write-Host "Tarea «$TaskName» registrada: la bandeja se abrirá $RetrasoSegundos s después de iniciar sesión."
}

# 3. Acceso directo a la página local. Su dirección cambia en cada arranque: la pide a la bandeja.
$Acceso = Join-Path ([Environment]::GetFolderPath('Desktop')) 'LedgerHarbour - Historial y modelos.lnk'
if ($PSCmdlet.ShouldProcess($Acceso, 'Crear el acceso directo del escritorio')) {
  $lnk = (New-Object -ComObject WScript.Shell).CreateShortcut($Acceso)
  $lnk.TargetPath = $Wscript
  $lnk.Arguments = "`"$Vbs`" historial"
  $lnk.WorkingDirectory = $Worker
  $lnk.IconLocation = (Join-Path $PSScriptRoot 'ledgerharbour.ico') + ',0'
  $lnk.Description = 'Historial y modelos del lector de este PC'
  $lnk.Save()
  Write-Host "Acceso directo creado: $Acceso"
}

# 4. Abrirla ahora.
if (-not $NoArrancar -and $PSCmdlet.ShouldProcess('bandeja.vbs', 'Abrir la bandeja ahora')) {
  Start-Process -FilePath $Wscript -ArgumentList "`"$Vbs`"" -WorkingDirectory $Worker
  Write-Host 'Bandeja abierta: busca el círculo de color junto al reloj (puede estar en la flecha ^).'
}
