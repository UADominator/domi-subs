@echo off
pushd "%~dp0"
if not exist node_modules call npm install
if not exist node_modules\electron\dist node node_modules\electron\install.js
if not exist out call npm run build
rem The paths in %* count from the folder of the caller.
popd
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0." %*
