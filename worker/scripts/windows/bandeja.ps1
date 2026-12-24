<#
.SYNOPSIS
  Icono de la bandeja del sistema que mantiene encendido el lector local de LedgerHarbour
  y lo pausa o reanuda con un clic.

.DESCRIPTION
  Arranca y vigila, sin ventana, el lector («lh-reader run <config.json>») y, si bandeja.json
  lo pide (por defecto sí), la app local (scripts\dev-reader.ps1, solo en 127.0.0.1). Si uno
  de los dos se cae, lo vuelve a arrancar con una espera creciente y lo dice en el icono.

  Clic izquierdo: pausar / reanudar (órdenes «pause» / «resume» del lector: en pausa no toma
  trabajo y para su llama-server, así la tarjeta gráfica queda libre). La pausa se guarda en
  la bandera del lector, así que sobrevive a reinicios. Clic derecho: menú.

  Una sola bandeja por sesión (mutex con nombre). Los registros (carpeta bandeja\ junto a la
  configuración) guardan solo horas, códigos y los mensajes del lector y de la app, nunca
  contenido de documentos ni el token. Al salir para el lector de forma limpia (orden «stop»,
  que descarga solo SU modelo) y la app local si la arrancó la bandeja. Nunca toca procesos
  que no lanzó ella.

  Con -Orden no abre ningún icono: deja una orden a la bandeja que está en marcha (la misma
  función que usa el menú) y espera a que la tome. Útil para scripts y pruebas.

.EXAMPLE
  wscript.exe scripts\windows\bandeja.vbs          (lo que lanza la tarea programada: sin ventana)

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\bandeja.ps1 -Orden pausar
#>
[CmdletBinding()]
param(
  # pausar | reanudar | alternar | arrancar-app | parar-app | salir | historial (abre la página
  # local; si la bandeja no está en marcha, la abre antes)
  [ValidateSet('pausar', 'reanudar', 'alternar', 'arrancar-app', 'parar-app', 'salir', 'historial')]
  [string]$Orden,
  # Segundos que -Orden espera a que la bandeja la tome (y, con «salir», a que termine).
  [int]$Espera = 180
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$MutexName = 'Local\LedgerHarbourBandeja'
$TaskName = 'LedgerHarbour Bandeja'
$Base = Join-Path $env:LOCALAPPDATA 'LedgerHarbour'
$AjustesFile = Join-Path $Base 'bandeja.json'
$Carpeta = Join-Path $Base 'bandeja'
$OrdenFile = Join-Path $Carpeta 'orden'
$EstadoFile = Join-Path $Carpeta 'estado-bandeja.json'
$Worker = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Repo = Split-Path -Parent $Worker
$Programa = Join-Path $Worker 'dist\lh-reader.mjs'
$Utf8 = New-Object System.Text.UTF8Encoding($false)

function Test-BandejaEnMarcha {
  $m = $null
  if ([System.Threading.Mutex]::TryOpenExisting($MutexName, [ref]$m)) { $m.Dispose(); return $true }
  return $false
}

# ----------------------------------------------------------------- modo -Orden
if ($Orden) {
  if ($Orden -eq 'historial' -and -not (Test-BandejaEnMarcha)) {
    # La espera a que la página esté lista la hace la bandeja.
    Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\wscript.exe') -ArgumentList ('"' + (Join-Path $PSScriptRoot 'bandeja.vbs') + '"')
    $limite = (Get-Date).AddSeconds(30)
    while (-not (Test-BandejaEnMarcha) -and (Get-Date) -lt $limite) { Start-Sleep -Milliseconds 250 }
  }
  if (-not (Test-BandejaEnMarcha)) { Write-Error 'La bandeja no está en marcha.'; exit 1 }
  New-Item -ItemType Directory -Force -Path $Carpeta | Out-Null
  [System.IO.File]::WriteAllText($OrdenFile, $Orden, $Utf8)
  $limite = (Get-Date).AddSeconds($Espera)
  while ((Test-Path -LiteralPath $OrdenFile) -and (Get-Date) -lt $limite) { Start-Sleep -Milliseconds 250 }
  if (Test-Path -LiteralPath $OrdenFile) { Write-Error 'La bandeja no tomó la orden a tiempo.'; exit 1 }
  if ($Orden -eq 'salir') {
    while ((Test-BandejaEnMarcha) -and (Get-Date) -lt $limite) { Start-Sleep -Milliseconds 500 }
    if (Test-BandejaEnMarcha) { Write-Error 'La bandeja sigue cerrándose.'; exit 1 }
    Write-Output 'Bandeja cerrada.'
    exit 0
  }
  Start-Sleep -Milliseconds 300
  if (Test-Path -LiteralPath $EstadoFile) { Get-Content -LiteralPath $EstadoFile -Raw -Encoding UTF8 }
  exit 0
}

# ------------------------------------------------------------ instancia única
$creada = $false
$Mutex = [System.Threading.Mutex]::new($true, $MutexName, [ref]$creada)
if (-not $creada) { exit 0 }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

New-Item -ItemType Directory -Force -Path $Carpeta | Out-Null
$LogBandeja = Join-Path $Carpeta 'bandeja.log'
$LogLector = Join-Path $Carpeta 'lector-salida.log'
$LogApp = Join-Path $Carpeta 'app-local.log'

function Limit-Log([string]$path) {
  # Cada registro, como mucho ~5 MB más la copia anterior (.1).
  if ((Test-Path -LiteralPath $path) -and (Get-Item -LiteralPath $path).Length -gt 5MB) {
    Move-Item -LiteralPath $path -Destination ($path + '.1') -Force
  }
}
foreach ($p in @($LogBandeja, $LogLector, $LogApp)) { Limit-Log $p }

function Write-Log([string]$evento, [string]$detalle = '') {
  # Solo hora, código y datos técnicos (procesos, esperas, códigos de salida).
  $line = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss') + ' ' + $evento + $(if ($detalle) { ' ' + $detalle } else { '' })
  try { [System.IO.File]::AppendAllText($LogBandeja, $line + "`r`n", $Utf8) } catch { }
}

# ------------------------------------------------------------------- ajustes
$Defaults = [ordered]@{
  appLocal    = $true
  puerto      = 3000
  # Página que abre «Abrir LedgerHarbour»; vacío = la app local en este puerto.
  urlApp      = ''
  config      = '%LOCALAPPDATA%\LedgerHarbour\config.json'
  huellaToken = '%LOCALAPPDATA%\LedgerHarbour\reader-token.sha256'
  nodeLector  = '%USERPROFILE%\LedgerHarbour-Models\node.exe'
  rutaApp     = @('%USERPROFILE%\LedgerHarbour-Tools\bin', '%USERPROFILE%\LedgerHarbour-Tools\node-v26.12.1-win-x64')
}
if (-not (Test-Path -LiteralPath $AjustesFile)) {
  [System.IO.File]::WriteAllText($AjustesFile, ($Defaults | ConvertTo-Json), $Utf8)
}
$A = @{}
foreach ($k in $Defaults.Keys) { $A[$k] = $Defaults[$k] }
try {
  $leidos = Get-Content -LiteralPath $AjustesFile -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($k in @($Defaults.Keys)) {
    if ($leidos.PSObject.Properties.Name -contains $k -and $null -ne $leidos.$k) { $A[$k] = $leidos.$k }
  }
} catch { Write-Log 'ajustes_ilegibles' 'se usan los valores por defecto' }
$Expand = { param($t) [Environment]::ExpandEnvironmentVariables([string]$t) }
$Config = & $Expand $A.config
$Huella = & $Expand $A.huellaToken
$Puerto = [int]$A.puerto
$UrlApp = if ([string]$A.urlApp -match '^https://') { [string]$A.urlApp } else { "http://127.0.0.1:$Puerto" }
$Node = & $Expand $A.nodeLector
if (-not (Test-Path -LiteralPath $Node)) {
  $n = Get-Command node -ErrorAction SilentlyContinue
  $Node = if ($n) { $n.Source } else { $null }
}
$RutaApp = (@($A.rutaApp) | ForEach-Object { & $Expand $_ }) -join ';'

# dataDir del lector (relativo a la carpeta de la configuración), para leer estado.json y la bandera de pausa.
$DataDir = Join-Path (Split-Path -Parent $Config) 'datos'
try {
  $cfg = Get-Content -LiteralPath $Config -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($cfg.PSObject.Properties.Name -contains 'dataDir' -and $cfg.dataDir) {
    $d = [string]$cfg.dataDir
    $DataDir = if ([System.IO.Path]::IsPathRooted($d)) { $d } else { [System.IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $Config) $d)) }
  }
} catch { Write-Log 'config_ilegible' }
$PausaFile = Join-Path $DataDir 'paused'
$EstadoLector = Join-Path $DataDir 'estado.json'
$PanelFile = Join-Path $DataDir 'panel.json'

# --------------------------------------------------------------------- estado
$S = @{
  Lector = $null; LectorTrasApp = $null; LectorDesde = $null; LectorReintento = $null; LectorEspera = 0; LectorFallos = 0; LectorUltimoCodigo = $null
  App = $null; AppDesde = $null; AppReintento = $null; AppEspera = 0; AppQuerida = [bool]$A.appLocal; AppAjena = $false
  PanelHasta = $null
  Saliendo = $false; SalirDesde = $null; Parada = $null
  Visual = ''; Tooltip = ''; Error = $null
}

# ------------------------------------------------------------------- procesos
function Start-Oculto([string]$linea, [string]$log, [string]$dir, [string]$prefijoPath) {
  # cmd /c solo para mandar la salida al registro; ninguna ventana (CreateNoWindow).
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = Join-Path $env:SystemRoot 'System32\cmd.exe'
  $psi.Arguments = '/d /s /c "' + $linea + ' >> "' + $log + '" 2>&1"'
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.WorkingDirectory = $dir
  if ($prefijoPath) { $psi.EnvironmentVariables['PATH'] = $prefijoPath + ';' + $psi.EnvironmentVariables['PATH'] }
  return [System.Diagnostics.Process]::Start($psi)
}

function Invoke-Lector([string[]]$argumentos, [int]$ms = 20000) {
  # Órdenes cortas del lector (pause, resume, status, stop): sin ventana, salida capturada.
  if (-not $Node) { return @{ Codigo = -1; Salida = 'No se encuentra node.exe.' } }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $Node
  $psi.Arguments = ((@($Programa) + $argumentos) | ForEach-Object { '"' + $_ + '"' }) -join ' '
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  $psi.WorkingDirectory = $Worker
  $p = [System.Diagnostics.Process]::Start($psi)
  $out = $p.StandardOutput.ReadToEndAsync()
  $err = $p.StandardError.ReadToEndAsync()
  if (-not $p.WaitForExit($ms)) { Stop-Arbol $p; return @{ Codigo = -1; Salida = 'La orden no terminó a tiempo.' } }
  $p.WaitForExit()
  return @{ Codigo = $p.ExitCode; Salida = ($out.Result + $err.Result).Trim() }
}

function Stop-Arbol($proceso) {
  # Solo el árbol de un proceso que lanzó esta bandeja (tenemos su objeto: el id no se ha reutilizado).
  if ($null -eq $proceso -or $proceso.HasExited) { return }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = Join-Path $env:SystemRoot 'System32\taskkill.exe'
  $psi.Arguments = '/T /F /PID ' + $proceso.Id
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $k = [System.Diagnostics.Process]::Start($psi)
  [void]$k.WaitForExit(15000)
  [void]$proceso.WaitForExit(5000)
}

function Test-Puerto([int]$puerto) {
  $c = New-Object System.Net.Sockets.TcpClient
  try {
    $r = $c.BeginConnect('127.0.0.1', $puerto, $null, $null)
    return ($r.AsyncWaitHandle.WaitOne(300) -and $c.Connected)
  } catch { return $false } finally { $c.Close() }
}

function Start-Lector {
  if (-not $Node -or -not (Test-Path -LiteralPath $Programa) -or -not (Test-Path -LiteralPath $Config)) {
    $S.Error = 'Falta node.exe, dist\lh-reader.mjs o config.json'
    Write-Log 'lector_no_arranca' 'faltan archivos'
    return
  }
  Limit-Log $LogLector
  $linea = '"' + $Node + '" "' + $Programa + '" run "' + $Config + '"'
  $S.Lector = Start-Oculto $linea $LogLector $Worker $null
  $S.LectorDesde = Get-Date
  $S.LectorReintento = $null
  $S.Error = $null
  Write-Log 'lector_arrancado' ('proceso=' + $S.Lector.Id)
}

function Start-App([bool]$avisar) {
  if ($S.App -and -not $S.App.HasExited) { return }
  if (Test-Puerto $Puerto) {
    $S.AppAjena = $true
    $S.AppQuerida = $false
    Write-Log 'app_puerto_ocupado' ('puerto=' + $Puerto)
    Show-Globo "El puerto $Puerto ya lo usa otro programa: no se arranca la app local." 'Warning'
    return
  }
  $script = Join-Path $Repo 'scripts\dev-reader.ps1'
  if (-not (Test-Path -LiteralPath $script) -or -not (Test-Path -LiteralPath $Huella)) {
    Write-Log 'app_no_arranca' 'falta dev-reader.ps1 o el archivo de huella'
    Show-Globo 'No se puede arrancar la app local: falta dev-reader.ps1 o la huella del token.' 'Warning'
    $S.AppQuerida = $false
    return
  }
  Limit-Log $LogApp
  $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $linea = '"' + $ps + '" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $script + '" -TokenHashFile "' + $Huella + '" -Port ' + $Puerto
  $S.App = Start-Oculto $linea $LogApp $Repo $RutaApp
  $S.AppDesde = Get-Date
  $S.AppReintento = $null
  $S.AppQuerida = $true
  $S.AppAjena = $false
  Write-Log 'app_arrancada' ('proceso=' + $S.App.Id + ' puerto=' + $Puerto)
  if ($avisar) { Show-Globo "Arrancando la app local en http://127.0.0.1:$Puerto (tarda un poco la primera vez)." 'Info' }
}

function Stop-App {
  $S.AppQuerida = $false
  $S.AppReintento = $null
  if ($S.App -and -not $S.App.HasExited) {
    Stop-Arbol $S.App
    Write-Log 'app_parada'
  }
  $S.App = $null
}

# ---------------------------------------------------------------------- iconos
function New-Icono([System.Drawing.Color]$color, [string]$marca) {
  $bmp = New-Object System.Drawing.Bitmap 32, 32
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::Transparent)
  $fondo = New-Object System.Drawing.SolidBrush $color
  $g.FillEllipse($fondo, 1, 1, 30, 30)
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 3.6
  $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  switch ($marca) {
    'listo' { $g.DrawLines($pen, [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF 9, 16.5), (New-Object System.Drawing.PointF 14, 21.5), (New-Object System.Drawing.PointF 23, 11))) }
    'leyendo' { foreach ($y in 10, 16, 22) { $g.DrawLine($pen, 9, $y, 23, $y) } }
    'pausa' { $g.DrawLine($pen, 12, 10, 12, 22); $g.DrawLine($pen, 20, 10, 20, 22) }
    'espera' { $g.DrawLine($pen, 16, 8, 16, 16); $g.DrawLine($pen, 16, 16, 21, 20) }
    'aviso' { $g.DrawLine($pen, 16, 8, 16, 17); $g.FillEllipse([System.Drawing.Brushes]::White, 14, 21, 4.4, 4.4) }
    'error' { $g.DrawLine($pen, 11, 11, 21, 21); $g.DrawLine($pen, 21, 11, 11, 21) }
  }
  $g.Dispose(); $pen.Dispose(); $fondo.Dispose()
  # Se crean una vez y viven lo que la bandeja.
  return [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}
$Verde = [System.Drawing.Color]::FromArgb(46, 158, 68)
$Azul = [System.Drawing.Color]::FromArgb(31, 111, 209)
$Gris = [System.Drawing.Color]::FromArgb(128, 134, 143)
$Ambar = [System.Drawing.Color]::FromArgb(222, 154, 0)
$Rojo = [System.Drawing.Color]::FromArgb(208, 52, 44)
$Iconos = @{
  encendido   = New-Icono $Verde 'listo'
  leyendo     = New-Icono $Azul 'leyendo'
  pausa       = New-Icono $Gris 'pausa'
  esperando   = New-Icono $Ambar 'espera'
  sinconexion = New-Icono $Ambar 'aviso'
  detenido    = New-Icono $Rojo 'error'
}

$Motivos = @{
  vram = 'la tarjeta gráfica está ocupada'; vram_unknown = 'no se puede medir la tarjeta'
  server = 'el motor no responde'; not_loopback = 'motor fuera de este equipo'
  load = 'no se pudo cargar el modelo'; model_mismatch = 'modelo inesperado'
  probe = 'falló la prueba del modelo'; slow = 'modelo lento: tarjeta ocupada'
  unload = 'no se pudo descargar el modelo'; engine = 'no arranca el motor'
  documents_denied = 'Windows no deja abrir documentos: antivirus'
  documents_missing = 'Windows no deja abrir documentos: falta archivo'
  documents_ended = 'Windows no deja abrir documentos: se cierra'
}
$Tipos = @{ line_proposal = 'propuesta'; invoice_read = 'factura'; statement_read = 'extracto' }

function Read-EstadoLector {
  try { return Get-Content -LiteralPath $EstadoLector -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return $null }
}

function Get-Situacion {
  # Devuelve @(visual, tooltip). Prioridad: saliendo > caído > pausa > leyendo > app > motor.
  $pausado = Test-Path -LiteralPath $PausaFile
  if ($S.Saliendo) { return @('esperando', 'Saliendo: parando el lector y su modelo…') }
  if ($S.LectorTrasApp) { return @('esperando', 'Arrancando la app local…') }
  if (-not $S.Lector -or $S.Lector.HasExited) {
    if ($S.Error) { return @('detenido', ('Detenido: ' + $S.Error)) }
    if ($S.LectorReintento) {
      $s = [Math]::Max(0, [int]($S.LectorReintento - (Get-Date)).TotalSeconds)
      return @('detenido', "Lector caído (código $($S.LectorUltimoCodigo)): reintento en $s s")
    }
    return @('detenido', 'Lector detenido')
  }
  $st = Read-EstadoLector
  $fresco = $st -and -not $st.stoppedAt -and ([DateTimeOffset]::Parse($st.updatedAt) -gt [DateTimeOffset]::Now.AddSeconds(-15)) -and
    ([DateTimeOffset]::Parse($st.startedAt) -ge [DateTimeOffset]::new($S.LectorDesde).AddSeconds(-5))
  if ($pausado) {
    if ($fresco -and $st.engine.state -ne 'stopped') { return @('pausa', 'En pausa: liberando la tarjeta gráfica…') }
    return @('pausa', 'En pausa (tarjeta gráfica libre). Clic para reanudar')
  }
  if (-not $fresco) { return @('esperando', 'Arrancando el lector…') }
  $jobs = @($st.jobs)
  if ($jobs.Count -gt 0) {
    $j = $jobs[0]
    $t = if ($Tipos.ContainsKey([string]$j.kind)) { $Tipos[[string]$j.kind] } else { 'trabajo' }
    if ($j.page -and $j.pages) { return @('leyendo', "Leyendo página $($j.page) de $($j.pages) ($t)") }
    return @('leyendo', "Leyendo: $t")
  }
  if ($st.app.ok -eq $false) {
    $extra = if ($S.App -and -not $S.App.HasExited -and -not (Test-Puerto $Puerto)) { ' (la app arranca)' } else { " ($($st.app.failure))" }
    return @('sinconexion', ('Sin conexión con la app' + $extra))
  }
  if ($st.engine.reason) {
    $m = if ($Motivos.ContainsKey([string]$st.engine.reason)) { $Motivos[[string]$st.engine.reason] } else { [string]$st.engine.reason }
    return @('esperando', ('Esperando: ' + $m))
  }
  if ($st.engine.state -eq 'starting') { return @('esperando', 'Cargando el modelo…') }
  if ($st.engine.state -ne 'ready') { return @('esperando', 'Esperando al motor') }
  if (-not $st.app.lastContactAt) { return @('sinconexion', 'Conectando con la app…') }
  return @('encendido', 'Encendido: listo para leer')
}

# ------------------------------------------------------------------ interfaz
$Icono = New-Object System.Windows.Forms.NotifyIcon
$Icono.Icon = $Iconos.esperando
$Icono.Text = 'LedgerHarbour: arrancando…'
$Icono.Visible = $true

function Show-Globo([string]$texto, [string]$tipo = 'Info') {
  try { $Icono.ShowBalloonTip(3000, 'LedgerHarbour · Lector', $texto, [System.Windows.Forms.ToolTipIcon]::$tipo) } catch { }
}

function Update-Icono {
  $sit = Get-Situacion
  $visual = $sit[0]
  $texto = 'LH · ' + $sit[1]
  if ($texto.Length -gt 63) { $texto = $texto.Substring(0, 62) + '…' }
  if ($visual -ne $S.Visual) { $Icono.Icon = $Iconos[$visual]; $S.Visual = $visual }
  if ($texto -ne $S.Tooltip) { $Icono.Text = $texto; $S.Tooltip = $texto }
  # Lo que ve el icono, para scripts y pruebas (-Orden lo imprime). Sin contenido.
  $estado = [ordered]@{
    actualizado = (Get-Date).ToString('o')
    visual      = $visual
    tooltip     = $texto
    pausa       = (Test-Path -LiteralPath $PausaFile)
    lector      = [ordered]@{ enMarcha = [bool]($S.Lector -and -not $S.Lector.HasExited); proceso = $(if ($S.Lector) { $S.Lector.Id } else { $null }); fallos = $S.LectorFallos }
    app         = [ordered]@{ deLaBandeja = [bool]($S.App -and -not $S.App.HasExited); proceso = $(if ($S.App) { $S.App.Id } else { $null }); puertoAbierto = (Test-Puerto $Puerto); puertoAjeno = $S.AppAjena }
    saliendo    = $S.Saliendo
  }
  try { [System.IO.File]::WriteAllText($EstadoFile, ($estado | ConvertTo-Json), $Utf8) } catch { }
}

function Set-Pausa([bool]$pausar) {
  $r = Invoke-Lector @($(if ($pausar) { 'pause' } else { 'resume' }), $Config)
  Write-Log $(if ($pausar) { 'pausa' } else { 'reanudar' }) ('codigo=' + $r.Codigo)
  if ($r.Codigo -ne 0) { Show-Globo 'No se pudo cambiar la pausa del lector.' 'Error'; return }
  if ($pausar) { Show-Globo 'Lector en pausa: la tarjeta gráfica queda libre.' }
  else { Show-Globo 'Lector encendido.' }
  Update-Icono
}
function Switch-Pausa { Set-Pausa (-not (Test-Path -LiteralPath $PausaFile)) }

function Show-Estado {
  $r = Invoke-Lector @('status', $Config)
  $app = if ($S.App -and -not $S.App.HasExited) { "arrancada por la bandeja (proceso $($S.App.Id))" } elseif ($S.AppAjena) { "el puerto $Puerto lo usa otro programa" } else { 'parada' }
  $texto = $r.Salida + "`r`n`r`nBandeja`r`n" +
    "Icono: $($S.Tooltip)`r`n" +
    "App local: $app; puerto $Puerto " + $(if (Test-Puerto $Puerto) { 'abierto' } else { 'cerrado' }) + "`r`n" +
    "Reinicios del lector: $($S.LectorFallos)`r`n" +
    "Registros: $Carpeta"
  $f = New-Object System.Windows.Forms.Form
  $f.Text = 'LedgerHarbour · Estado del lector'
  $f.Size = New-Object System.Drawing.Size 640, 420
  $f.StartPosition = 'CenterScreen'
  $f.Icon = $Iconos[$(if ($S.Visual) { $S.Visual } else { 'esperando' })]
  $tb = New-Object System.Windows.Forms.TextBox
  $tb.Multiline = $true; $tb.ReadOnly = $true; $tb.ScrollBars = 'Vertical'; $tb.Dock = 'Fill'
  $tb.Font = New-Object System.Drawing.Font 'Consolas', 10
  $tb.Text = ($texto -replace "(?<!`r)`n", "`r`n")
  $f.Controls.Add($tb)
  $f.Show()
  $tb.SelectionLength = 0
}

function Get-UrlPanel {
  # Dirección de la página local que sirve el lector en marcha, o $null. Lleva una clave: no se registra.
  if (-not $S.Lector -or $S.Lector.HasExited) { return $null }
  try {
    $panel = Get-Content -LiteralPath $PanelFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $url = [string]$panel.url
    # Solo este equipo y solo la forma exacta que escribe el lector.
    if ($url -cnotmatch '\Ahttp://127\.0\.0\.1:[0-9]{2,5}/\?k=[A-Za-z0-9_-]{43}\z') { return $null }
    # Un lector que terminó mal pudo dejar el archivo.
    if (-not (Get-Process -Id ([int]$panel.pid) -ErrorAction SilentlyContinue)) { return $null }
    return $url
  } catch { return $null }
}
function Open-Panel {
  $url = Get-UrlPanel
  if (-not $url) {
    Show-Globo 'El historial no está disponible: el lector está parado o todavía arranca. Prueba en unos segundos.' 'Warning'
    return
  }
  Start-Process $url
}
function Open-PanelPendiente {
  # Orden «historial»: recién arrancada la bandeja, la página tarda unos segundos en existir.
  if ((Get-UrlPanel) -or (Get-Date) -ge $S.PanelHasta) { $S.PanelHasta = $null; Open-Panel }
}

function Start-Salir {
  if ($S.Saliendo) { return }
  $S.Saliendo = $true
  $S.SalirDesde = Get-Date
  Write-Log 'salir'
  if ($S.Lector -and -not $S.Lector.HasExited -and $Node) {
    # «stop»: el lector termina limpio y descarga solo SU modelo. Sin esperar aquí: el temporizador vigila.
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Node
    $psi.Arguments = '"' + $Programa + '" stop "' + $Config + '"'
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.WorkingDirectory = $Worker
    $S.Parada = [System.Diagnostics.Process]::Start($psi)
  }
  Update-Icono
}

function Complete-Salir {
  if ($S.Lector -and -not $S.Lector.HasExited) {
    Write-Log 'lector_no_paro_a_tiempo' 'se termina su árbol de procesos'
    Stop-Arbol $S.Lector
  }
  if ($S.Parada -and -not $S.Parada.HasExited) { Stop-Arbol $S.Parada }
  Stop-App
  Write-Log 'bandeja_cerrada'
  $Timer.Stop()
  $Icono.Visible = $false
  $Icono.Dispose()
  [System.Windows.Forms.Application]::ExitThread()
}

function Get-Tarea {
  try { return Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop } catch { return $null }
}
function Switch-Inicio {
  $t = Get-Tarea
  if ($null -eq $t) {
    $instalar = Join-Path $PSScriptRoot 'instalar-bandeja.ps1'
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $p = Start-Process -FilePath $ps -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$instalar`"", '-NoArrancar') -WindowStyle Hidden -PassThru -Wait
    Write-Log 'tarea_registrada' ('codigo=' + $p.ExitCode)
    Show-Globo $(if ($p.ExitCode -eq 0) { 'La bandeja arrancará al iniciar sesión.' } else { 'No se pudo registrar la tarea de inicio.' })
  } elseif ($t.State -eq 'Disabled') {
    Enable-ScheduledTask -TaskName $TaskName | Out-Null
    Write-Log 'tarea_activada'
    Show-Globo 'La bandeja arrancará al iniciar sesión.'
  } else {
    Disable-ScheduledTask -TaskName $TaskName | Out-Null
    Write-Log 'tarea_desactivada'
    Show-Globo 'La bandeja ya no arrancará al iniciar sesión.'
  }
}

function Invoke-Seguro([scriptblock]$accion) {
  try { & $accion } catch { Write-Log 'error' ($_.Exception.GetType().Name); Show-Globo ('Error: ' + $_.Exception.Message) 'Error' }
}

$Menu = New-Object System.Windows.Forms.ContextMenuStrip
$miTitulo = $Menu.Items.Add('LedgerHarbour · Lector local'); $miTitulo.Enabled = $false
[void]$Menu.Items.Add('-')
$miPausa = $Menu.Items.Add('Pausar lector')
$miEstado = $Menu.Items.Add('Estado…')
$miPanel = $Menu.Items.Add('Historial y modelos…')
$miAbrir = $Menu.Items.Add('Abrir LedgerHarbour')
[void]$Menu.Items.Add('-')
$miApp = $Menu.Items.Add('Arrancar la app local')
$miInicio = $Menu.Items.Add('Arrancar con Windows')
$miCarpeta = $Menu.Items.Add('Abrir carpeta de datos')
[void]$Menu.Items.Add('-')
$miSalir = $Menu.Items.Add('Salir')

$Menu.add_Opening({
    Invoke-Seguro {
      $pausado = Test-Path -LiteralPath $PausaFile
      $miPausa.Text = if ($pausado) { 'Reanudar lector' } else { 'Pausar lector' }
      $miPausa.Checked = $pausado
      $nuestra = $S.App -and -not $S.App.HasExited
      $miApp.Text = if ($nuestra) { 'Parar la app local' } else { 'Arrancar la app local' }
      $t = Get-Tarea
      $miInicio.Checked = ($null -ne $t -and $t.State -ne 'Disabled')
      foreach ($i in @($miPausa, $miApp, $miInicio, $miEstado, $miPanel)) { $i.Enabled = -not $S.Saliendo }
    }
  })
$miPausa.add_Click({ Invoke-Seguro { Switch-Pausa } })
$miEstado.add_Click({ Invoke-Seguro { Show-Estado } })
$miPanel.add_Click({ Invoke-Seguro { Open-Panel } })
$miAbrir.add_Click({ Invoke-Seguro { Start-Process $UrlApp } })
$miApp.add_Click({ Invoke-Seguro { if ($S.App -and -not $S.App.HasExited) { Stop-App; Show-Globo 'App local parada.' } else { Start-App $true } } })
$miInicio.add_Click({ Invoke-Seguro { Switch-Inicio } })
$miCarpeta.add_Click({ Invoke-Seguro { Start-Process -FilePath (Join-Path $env:SystemRoot 'explorer.exe') -ArgumentList "`"$Base`"" } })
$miSalir.add_Click({ Invoke-Seguro { Start-Salir } })
$Icono.ContextMenuStrip = $Menu
$Icono.add_MouseClick({
    param($origen, $e)
    if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left -and -not $S.Saliendo) { Invoke-Seguro { Switch-Pausa } }
  })

# --------------------------------------------------------- vigilancia (1 s)
$Tick = 0
$Timer = New-Object System.Windows.Forms.Timer
$Timer.Interval = 1000
$Timer.add_Tick({
    Invoke-Seguro {
      $script:Tick++
      # Órdenes de -Orden: la misma función que el menú.
      if (Test-Path -LiteralPath $OrdenFile) {
        $o = (Get-Content -LiteralPath $OrdenFile -Raw).Trim()
        Write-Log 'orden' $o
        try {
          switch ($o) {
            'pausar' { Set-Pausa $true }
            'reanudar' { Set-Pausa $false }
            'alternar' { Switch-Pausa }
            'arrancar-app' { Start-App $false }
            'parar-app' { Stop-App }
            'salir' { Start-Salir }
            'historial' { $S.PanelHasta = (Get-Date).AddSeconds(60) }
          }
          Update-Icono
        } finally {
          # Se quita al terminar: -Orden lee el estado ya actualizado.
          Remove-Item -LiteralPath $OrdenFile -Force -ErrorAction SilentlyContinue
        }
      }
      if ($S.Saliendo) {
        $parado = -not $S.Lector -or $S.Lector.HasExited
        if ($parado -or ((Get-Date) - $S.SalirDesde).TotalSeconds -gt 150) { Complete-Salir; return }
        if ($script:Tick % 2 -eq 0) { Update-Icono }
        return
      }
      if ($S.PanelHasta) { Open-PanelPendiente }
      # El lector se cayó: reintento con espera creciente (5 s … 5 min).
      if ($S.Lector -and $S.Lector.HasExited -and -not $S.LectorReintento) {
        $S.LectorUltimoCodigo = $S.Lector.ExitCode
        $duro = ((Get-Date) - $S.LectorDesde).TotalSeconds
        $S.LectorEspera = if ($duro -gt 300) { 5 } else { [Math]::Min(300, [Math]::Max(5, $S.LectorEspera * 2)) }
        $S.LectorFallos++
        $S.LectorReintento = (Get-Date).AddSeconds($S.LectorEspera)
        Write-Log 'lector_caido' ('codigo=' + $S.LectorUltimoCodigo + ' espera_s=' + $S.LectorEspera)
        Show-Globo "El lector se detuvo (código $($S.LectorUltimoCodigo)). Se vuelve a arrancar en $($S.LectorEspera) s." 'Warning'
      }
      if ($S.LectorReintento -and (Get-Date) -ge $S.LectorReintento) { Start-Lector }
      # Al iniciar: el lector, en cuanto la app local abre su puerto (así conecta a la primera).
      if ($S.LectorTrasApp -and ((Test-Puerto $Puerto) -or (Get-Date) -ge $S.LectorTrasApp -or -not $S.App -or $S.App.HasExited)) {
        $S.LectorTrasApp = $null
        Start-Lector
      }
      # La app local, si la bandeja la quiere en marcha.
      if ($S.AppQuerida -and $S.App -and $S.App.HasExited -and -not $S.AppReintento) {
        $duro = ((Get-Date) - $S.AppDesde).TotalSeconds
        $S.AppEspera = if ($duro -gt 300) { 10 } else { [Math]::Min(300, [Math]::Max(10, $S.AppEspera * 2)) }
        $S.AppReintento = (Get-Date).AddSeconds($S.AppEspera)
        Write-Log 'app_caida' ('codigo=' + $S.App.ExitCode + ' espera_s=' + $S.AppEspera)
      }
      if ($S.AppQuerida -and $S.AppReintento -and (Get-Date) -ge $S.AppReintento) { $S.App = $null; Start-App $false }
      if ($script:Tick % 2 -eq 0) { Update-Icono }
    }
  })

# ---------------------------------------------------------------------- inicio
Write-Log 'bandeja_iniciada' ('pausa=' + (Test-Path -LiteralPath $PausaFile) + ' appLocal=' + $S.AppQuerida)
if ($S.AppQuerida) { Start-App $false }
if ($S.App -and -not $S.App.HasExited) { $S.LectorTrasApp = (Get-Date).AddSeconds(120) } else { Start-Lector }
Update-Icono
if (Test-Path -LiteralPath $PausaFile) { Show-Globo 'Lector en pausa (como lo dejaste). Clic en el icono para reanudarlo.' }
$Timer.Start()
try {
  [System.Windows.Forms.Application]::Run()
} finally {
  # Si la bandeja termina por otra vía, sin dejar hijos sueltos.
  if ($S.Lector -and -not $S.Lector.HasExited) {
    try { [System.IO.File]::WriteAllText((Join-Path $DataDir 'detener'), (Get-Date).ToString('o'), $Utf8) } catch { }
    if (-not $S.Lector.WaitForExit(60000)) { Stop-Arbol $S.Lector }
  }
  if ($S.App -and -not $S.App.HasExited) { Stop-Arbol $S.App }
  $Mutex.ReleaseMutex()
  $Mutex.Dispose()
}
