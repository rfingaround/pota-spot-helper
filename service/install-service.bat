@echo off
REM ---------------------------------------------------------------------------
REM  install-service.bat — run the POTA Spot Helper bridge at login.
REM
REM  Run this from the folder containing pota-bridge.exe. No admin needed: it
REM  registers a per-user logon task, not a system service.
REM
REM  Why a Scheduled Task and not a Windows service: a service needs admin to
REM  install, runs in session 0, and this needs neither. The bridge only speaks
REM  TCP to loopback; a logon task is the right scope.
REM ---------------------------------------------------------------------------

setlocal

set "BRIDGE=%~dp0pota-bridge.exe"
set "TASKNAME=POTA Spot Helper bridge"

if not exist "%BRIDGE%" (
    echo FAIL: pota-bridge.exe not found next to this script.
    echo       Put this file in the same folder as pota-bridge.exe.
    pause
    exit /b 1
)

echo Registering "%TASKNAME%"
echo   command: "%BRIDGE%"

REM /SC ONLOGON  start at logon
REM /RL LIMITED  do not request elevation
REM /F           overwrite if it already exists
schtasks /Create ^
    /TN "%TASKNAME%" ^
    /TR "\"%BRIDGE%\"" ^
    /SC ONLOGON ^
    /RL LIMITED ^
    /F

if errorlevel 1 (
    echo.
    echo FAIL: schtasks refused. Nothing was registered.
    pause
    exit /b 1
)

echo.
echo Done. It will start the next time you log in.
echo.
echo To start it now without logging out:
echo     schtasks /Run /TN "%TASKNAME%"
echo.
echo To remove it:
echo     uninstall-service.bat
echo.
pause
