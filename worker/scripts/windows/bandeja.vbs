' Lanza la bandeja del lector de LedgerHarbour sin abrir ninguna ventana (0 = oculta).
' Lo usa la tarea programada "LedgerHarbour Bandeja"; tambien se puede abrir con doble clic.
' Con el argumento "historial" abre la pagina local (lo usa el acceso directo del escritorio).
Option Explicit
Dim shell, fso, here, ps, cmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
ps = shell.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\WindowsPowerShell\v1.0\powershell.exe"
cmd = """" & ps & """ -NoProfile -STA -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & here & "\bandeja.ps1"""
If WScript.Arguments.Count = 1 Then
  If WScript.Arguments(0) = "historial" Then cmd = cmd & " -Orden historial"
End If
shell.Run cmd, 0, False
