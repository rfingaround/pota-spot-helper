@echo off
REM ---------------------------------------------------------------------------
REM  uninstall-service.bat — remove the bridge's logon task.
REM ---------------------------------------------------------------------------

setlocal
set "TASKNAME=POTA Spot Helper bridge"

echo Removing "%TASKNAME%"
schtasks /Delete /TN "%TASKNAME%" /F

if errorlevel 1 (
    echo.
    echo Nothing removed — the task was not registered, or needs admin to delete.
) else (
    echo Done. The bridge will not start at logon any more.
    echo It is NOT stopped if it is running now; close it from Task Manager.
)

pause
