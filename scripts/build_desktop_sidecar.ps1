# Bundles the FastAPI backend into a standalone Windows executable for Tauri sidecar distribution.
# Usage (from repository root):
#   powershell -ExecutionPolicy Bypass -File scripts\build_desktop_sidecar.ps1

$ErrorActionPreference = "Stop"

Push-Location backend
try {
    .\.venv\Scripts\pip.exe install --quiet pyinstaller
    .\.venv\Scripts\pyinstaller.exe `
        --onefile `
        --name "chess-analyzer-server-x86_64-pc-windows-msvc" `
        --hidden-import "uvicorn.logging" `
        --hidden-import "uvicorn.loops.auto" `
        --hidden-import "uvicorn.protocols.http.auto" `
        --hidden-import "aiosqlite" `
        --distpath "..\frontend\src-tauri\binaries" `
        -c -y `
        app\main.py
    Write-Host "Sidecar binary built at frontend\src-tauri\binaries\" -ForegroundColor Green
} finally {
    Pop-Location
}
