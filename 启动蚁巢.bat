@echo off
rem 零安装启动：用 Edge 或 Chrome 的应用模式打开，得到一个没有地址栏的独立窗口
setlocal
set "HERE=%~dp0"
set "URL=file:///%HERE:\=/%index.html"
set "PROFILE=%LOCALAPPDATA%\AntNest\browser"
set "B="
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "B=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined B if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "B=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not defined B if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "B=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined B if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "B=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined B (
  echo 没找到 Edge 或 Chrome。直接双击 index.html 也能玩。
  pause
  exit /b 1
)
start "" "%B%" --app="%URL%" --user-data-dir="%PROFILE%" --window-size=1180,880
endlocal
