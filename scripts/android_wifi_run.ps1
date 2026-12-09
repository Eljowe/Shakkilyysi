# Builds and installs the native Capacitor Android app onto your connected Android phone
# configured for live-reload over Wi-Fi, then launches it automatically.

$ErrorActionPreference = "Stop"

$lanIp = (Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object {
        $_.IPAddress -notlike "127.*" -and
        $_.IPAddress -notlike "169.254.*" -and
        $_.InterfaceAlias -notmatch "vEthernet|WSL|Loopback|Virtual"
    } |
    Select-Object -First 1 -ExpandProperty IPAddress)

if (-not $lanIp) {
    Write-Error "Could not detect local Wi-Fi IPv4 address."
    exit 1
}

$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and (Test-Path "$env:LOCALAPPDATA\Microsoft\WinGet\Links\adb.exe")) {
    $adb = "$env:LOCALAPPDATA\Microsoft\WinGet\Links\adb.exe"
}
if (-not $adb) {
    $wingetPkg = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Google.PlatformTools*" -Directory -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($wingetPkg -and (Test-Path "$($wingetPkg.FullName)\platform-tools\adb.exe")) {
        $adb = "$($wingetPkg.FullName)\platform-tools\adb.exe"
    }
}
if (-not $adb -and $env:ANDROID_HOME -and (Test-Path "$env:ANDROID_HOME\platform-tools\adb.exe")) {
    $adb = "$env:ANDROID_HOME\platform-tools\adb.exe"
}

if (-not $adb) {
    Write-Error "adb.exe not found. Restart VS Code so PATH picks up Google.PlatformTools."
    exit 1
}

$devices = & $adb devices | Select-String "\tdevice$"
if (-not $devices) {
    $venvPython = Join-Path $PSScriptRoot "..\backend\.venv\Scripts\python.exe"
    $qrScript = Join-Path $PSScriptRoot "android_qr_pair.py"
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $env:PYTHONIOENCODING = "utf-8"
    & $venvPython $qrScript
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
}

$liveUrl = "http://$lanIp`:5173"
Write-Host "Syncing native Android app with live-reload URL: $liveUrl" -ForegroundColor Green

Push-Location frontend
try {
    $env:CAPACITOR_LIVE_URL = $liveUrl
    npx cap sync android
    Push-Location android
    try {
        .\gradlew.bat installDebug
    } finally {
        Pop-Location
    }
} finally {
    Remove-Item Env:\CAPACITOR_LIVE_URL -ErrorAction SilentlyContinue
    Pop-Location
}

$serial = (& $adb devices | Select-String "\tdevice$" | Select-Object -First 1).ToString().Split("`t")[0].Trim()
Write-Host "Launching Chess Analyzer on $serial..." -ForegroundColor Green
& $adb -s $serial shell am start -n "app.chessanalyzer.mobile/.MainActivity"
Write-Host "Open chrome://inspect/#devices in Chrome/Edge on PC for live Console & Network DevTools." -ForegroundColor Cyan
