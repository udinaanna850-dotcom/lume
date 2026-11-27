@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
    echo Install Node.js 24 or newer, then run this file again.
    pause
    exit /b 1
)
if not exist node_modules\express (
    call npm install
    if errorlevel 1 (
        echo Could not install dependencies. Check your internet connection.
        pause
        exit /b 1
    )
)
echo Open http://localhost:3000 in your browser.
call npm start
pause
