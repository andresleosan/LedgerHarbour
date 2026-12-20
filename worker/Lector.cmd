@echo off
setlocal
cd /d "%~dp0"
if exist "%USERPROFILE%\LedgerHarbour-Models\node.exe" (
  "%USERPROFILE%\LedgerHarbour-Models\node.exe" dist\lh-reader.mjs windows
) else (
  node dist\lh-reader.mjs windows
)
pause
