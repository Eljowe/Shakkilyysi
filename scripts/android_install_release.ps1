# Downloads the latest chess-analyzer-android.apk from GitHub Releases
# and installs + launches it on your wirelessly connected Android phone via ADB.

$ErrorActionPreference = "Stop"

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
if (-not $adb) {
    Write-Error "adb.exe not found. Run: winget install Google.PlatformTools"
    exit 1
}

$deviceLine = & $adb devices | Select-String "\tdevice$" | Select-Object -First 1
if (-not $deviceLine) {
    $venvPython = Join-Path $PSScriptRoot "..\backend\.venv\Scripts\python.exe"
    & $venvPython (Join-Path $PSScriptRoot "android_qr_pair.py")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $deviceLine = & $adb devices | Select-String "\tdevice$" | Select-Object -First 1
}

$serial = $deviceLine.ToString().Split("`t")[0].Trim()
$release = Invoke-RestMethod "https://api.github.com/repos/Eljowe/Shakkilyysi/releases/latest"
$asset = $release.assets | Where-Object { $_.name -eq "chess-analyzer-android.apk" } | Select-Object -First 1
if (-not $asset) {
    Write-Error "No chess-analyzer-android.apk found in latest release ($($release.tag_name))."
    exit 1
}

$tmpApk = Join-Path $env:TEMP "chess-analyzer-android-$($release.tag_name).apk"
Write-Host "Downloading $($release.tag_name) APK..." -ForegroundColor Cyan
Invoke-WebRequest -UseBasicParsing $asset.browser_download_url -OutFile $tmpApk

Write-Host "Installing $($release.tag_name) onto $serial..." -ForegroundColor Green
& $adb -s $serial install -r $tmpApk
Write-Host "Launching Chess Analyzer..." -ForegroundColor Green
& $adb -s $serial shell am start -n "app.chessanalyzer.mobile/.MainActivity"
