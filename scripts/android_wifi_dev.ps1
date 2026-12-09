# Helper for debugging Chess Analyzer on an Android phone over local Wi-Fi.
# Shows your PC's LAN IP, phone URLs, and optionally connects ADB wirelessly.

$ErrorActionPreference = "SilentlyContinue"

$lanIp = (Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object {
        $_.IPAddress -notlike "127.*" -and
        $_.IPAddress -notlike "169.254.*" -and
        $_.InterfaceAlias -notmatch "vEthernet|WSL|Loopback|Virtual"
    } |
    Select-Object -First 1 -ExpandProperty IPAddress)

if (-not $lanIp) {
    $lanIp = "<YOUR_PC_IP>"
}

Write-Host ""
Write-Host "=== Chess Analyzer — Android Wi-Fi Debug ===" -ForegroundColor Green
Write-Host "PC LAN IP:         $lanIp" -ForegroundColor Cyan
Write-Host "Phone Web URL:     http://$lanIp`:5173" -ForegroundColor Yellow
Write-Host "APK Server URL:    http://$lanIp`:8000/api" -ForegroundColor Yellow
Write-Host "Remote Inspector:  chrome://inspect/#devices (in Chrome/Edge on PC)" -ForegroundColor Gray
Write-Host ""

$venvPython = Join-Path $PSScriptRoot "..\backend\.venv\Scripts\python.exe"
if ((Test-Path $venvPython) -and ($lanIp -ne "<YOUR_PC_IP>")) {
    $phoneUrl = "http://$lanIp`:5173"
    Write-Host "Scan with your phone camera to open $phoneUrl :" -ForegroundColor Green
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $env:PYTHONIOENCODING = "utf-8"
    & $venvPython -c "import sys, qrcode; sys.stdout.reconfigure(encoding='utf-8'); qr = qrcode.QRCode(border=1); qr.add_data('$phoneUrl'); qr.make(fit=True); qr.print_ascii(invert=True)"
    Write-Host ""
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
    Write-Host "ADB not found. Set ANDROID_HOME or install Android platform-tools to use Wireless ADB." -ForegroundColor DarkYellow
    exit 0
}

Write-Host "Connected ADB devices:" -ForegroundColor Cyan
& $adb devices
Write-Host ""
Write-Host "Wireless ADB tips (Android 11+):" -ForegroundColor Cyan
Write-Host "  1. On phone: Settings -> Developer options -> Wireless debugging -> Pair device with pairing code"
Write-Host "  2. Run:  `"$adb`" pair <PHONE_IP>:<PAIR_PORT>"
Write-Host "  3. Run:  `"$adb`" connect <PHONE_IP>:<CONNECT_PORT>"
Write-Host "  4. Open chrome://inspect/#devices on PC to inspect the app's Console & Network live!"
Write-Host ""
