@echo off
setlocal
pushd "%~dp0" || exit /b 1
node.exe -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  echo NP Runner needs Node.js 20 or newer. Install it and reopen this file.
  pause
  exit /b 1
)
node.exe web/run.js --open --detach
if errorlevel 1 pause
popd
