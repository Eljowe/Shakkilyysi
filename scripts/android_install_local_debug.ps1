# Builds the local debug APK from the current working tree (uncommitted changes included)
# and installs + launches it on the connected Android phone via ADB.
# Use this instead of the GitHub Release task when you want to test local changes.

$ErrorActionPreference = "Stop"

function Get-JdkCandidates {
    $candidates = @()
    if ($env:JAVA_HOME) { $candidates += $env:JAVA_HOME }
    $patterns = @(
        "C:\Program Files\Microsoft\jdk-21*",
        "C:\Program Files\Eclipse Adoptium\jdk-21*",
        "C:\Program Files\Java\jdk-21*"
    )
    foreach ($pattern in $patterns) {
        Get-ChildItem $pattern -Directory -ErrorAction SilentlyContinue | ForEach-Object { $candidates += $_.FullName }
    }
    $candidates += "C:\Program Files\Android\Android Studio\jbr"
    return $candidates
}

function Get-JavaMajorVersion {
    param([string]$JavaExe)
    $prevErrorAction = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $versionOutput = & $JavaExe -version 2>&1
    $versionExit = $LASTEXITCODE
    $ErrorActionPreference = $prevErrorAction
    if ($versionExit -ne 0 -or -not $versionOutput) { return 0 }
    $firstLine = ($versionOutput | Select-Object -First 1).ToString()
    $match = [regex]::Match($firstLine, '"(\d+)(\.|_)')
    if (-not $match.Success) { $match = [regex]::Match($firstLine, '(\d+)(\.|_)') }
    if (-not $match.Success) { return 0 }
    return [int]$match.Groups[1].Value
}

function Find-Jdk21 {
    foreach ($candidate in (Get-JdkCandidates)) {
        $javaExe = Join-Path $candidate "bin\java.exe"
        if (-not (Test-Path $javaExe)) { continue }
        $major = Get-JavaMajorVersion -JavaExe $javaExe
        if ($major -ge 21) {
            return New-Object psobject -Property @{ Home = $candidate; Major = $major }
        }
    }
    return $null
}

Write-Host "==> Step 1/6: Locate adb and connected device" -ForegroundColor Cyan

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
    Write-Error "adb.exe not found. Run: winget install Google.PlatformTools"
    exit 1
}

$deviceLine = & $adb devices | Select-String "\tdevice$" | Select-Object -First 1
if (-not $deviceLine) {
    Write-Host "No device yet - starting Wi-Fi QR pairing..." -ForegroundColor Yellow
    $venvPython = Join-Path $PSScriptRoot "..\backend\.venv\Scripts\python.exe"
    & $venvPython (Join-Path $PSScriptRoot "android_qr_pair.py")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $deviceLine = & $adb devices | Select-String "\tdevice$" | Select-Object -First 1
}
if (-not $deviceLine) {
    Write-Error "No online Android device found. Connect the phone (USB or Wi-Fi pairing) and retry."
    exit 1
}

$serial = $deviceLine.ToString().Split("`t")[0].Trim()
Write-Host "Using device $serial" -ForegroundColor Green

Write-Host "==> Step 2/6: Check for JDK 21+" -ForegroundColor Cyan

$jdk = Find-Jdk21
if (-not $jdk) {
    Write-Host "JDK 21+ not found. Installing Microsoft.OpenJDK.21 via winget..." -ForegroundColor Yellow
    & winget install --id Microsoft.OpenJDK.21 -e --accept-source-agreements --accept-package-agreements
    if ($LASTEXITCODE -ne 0) {
        Write-Error "winget failed to install Microsoft.OpenJDK.21 (exit code $LASTEXITCODE). Install JDK 21 manually and retry."
        exit 1
    }
    $jdk = Find-Jdk21
}
if (-not $jdk) {
    Write-Error "JDK 21+ still not found after install. Install it manually (e.g. winget install Microsoft.OpenJDK.21) and retry."
    exit 1
}

$jdkHome = $jdk.Home
$env:JAVA_HOME = $jdkHome
$jdkBin = Join-Path $jdkHome "bin"
$pathParts = $env:PATH.Split(";")
if ($pathParts -notcontains $jdkBin) {
    $env:PATH = "$jdkBin;$env:PATH"
}
Write-Host "Using JDK $($jdk.Major) at $jdkHome" -ForegroundColor Green

Write-Host "==> Step 3/6: Prepare Android SDK (platforms;android-36)" -ForegroundColor Cyan

$sdkDir = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$env:ANDROID_HOME = $sdkDir
$env:ANDROID_SDK_ROOT = $sdkDir
Write-Host "Android SDK: $sdkDir" -ForegroundColor Green

if (-not (Test-Path "$sdkDir\platforms\android-36")) {
    $sdkManager = Join-Path $sdkDir "cmdline-tools\latest\bin\sdkmanager.bat"
    if (-not (Test-Path $sdkManager)) {
        Write-Host "Downloading Android command-line tools..." -ForegroundColor Yellow
        $zipPath = Join-Path $env:TEMP "cmdline-tools.zip"
        $extractDir = Join-Path $env:TEMP "cmdline-tools-extract"
        if (Test-Path $extractDir) { Remove-Item $extractDir -Recurse -Force }
        Invoke-WebRequest -UseBasicParsing -Uri "https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip" -OutFile $zipPath
        Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force

        $latestDir = Join-Path $sdkDir "cmdline-tools\latest"
        if (-not (Test-Path $latestDir)) { New-Item -ItemType Directory -Path $latestDir -Force | Out-Null }
        Copy-Item -Path (Join-Path $extractDir "cmdline-tools\*") -Destination $latestDir -Recurse -Force

        Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
        Remove-Item $extractDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    if (-not (Test-Path $sdkManager)) {
        Write-Error "sdkmanager.bat not found at $sdkManager after download."
        exit 1
    }

    Write-Host "Accepting Android SDK licenses (best effort)..." -ForegroundColor Yellow
    $yesses = (1..50 | ForEach-Object { "y" }) -join "`r`n"
    $prevErrorAction = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $yesses | & $sdkManager --sdk_root="$sdkDir" --licenses
    $ErrorActionPreference = $prevErrorAction

    Write-Host "Installing platforms;android-36, build-tools;35.0.0, platform-tools..." -ForegroundColor Yellow
    & $sdkManager --sdk_root="$sdkDir" "platforms;android-36" "build-tools;35.0.0" "platform-tools"
    if ($LASTEXITCODE -ne 0) {
        Write-Error "sdkmanager failed to install Android SDK packages (exit code $LASTEXITCODE)."
        exit 1
    }
    if (-not (Test-Path "$sdkDir\platforms\android-36")) {
        Write-Error "Android platform android-36 is still missing at $sdkDir\platforms\android-36."
        exit 1
    }
}

$androidDir = Join-Path $PSScriptRoot "..\frontend\android"
if (-not (Test-Path $androidDir)) {
    Write-Error "Android project not found at $androidDir. Run 'npm run cap:add:android' first."
    exit 1
}
$escapedSdk = $sdkDir.Replace("\", "\\").Replace(":", "\:")
$localProps = Join-Path ([System.IO.Path]::GetFullPath($androidDir)) "local.properties"
[System.IO.File]::WriteAllText($localProps, "sdk.dir=$escapedSdk`n", [System.Text.Encoding]::ASCII)
Write-Host "Wrote $localProps" -ForegroundColor Green

Write-Host "==> Step 4/6: Build web assets and sync Capacitor" -ForegroundColor Cyan
Push-Location (Join-Path $PSScriptRoot "..\frontend")
try {
    & npm run cap:sync
    $syncExit = $LASTEXITCODE
} finally {
    Pop-Location
}
if ($syncExit -ne 0) {
    Write-Error "npm run cap:sync failed (exit code $syncExit)."
    exit 1
}

Write-Host "==> Step 5/6: Build debug APK" -ForegroundColor Cyan
Push-Location (Join-Path $PSScriptRoot "..\frontend\android")
try {
    & .\gradlew.bat assembleDebug
    $gradleExit = $LASTEXITCODE
} finally {
    Pop-Location
}
if ($gradleExit -ne 0) {
    Write-Error "gradlew assembleDebug failed (exit code $gradleExit)."
    exit 1
}

$apkPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\frontend\android\app\build\outputs\apk\debug\app-debug.apk"))
if (-not (Test-Path $apkPath)) {
    Write-Error "Debug APK not found at $apkPath."
    exit 1
}
$apkInfo = Get-Item $apkPath
$apkMb = [math]::Round($apkInfo.Length / 1MB, 2)
Write-Host "APK: $apkPath" -ForegroundColor Green
Write-Host ("     {0} MB, built {1}" -f $apkMb, $apkInfo.LastWriteTime) -ForegroundColor Green

Write-Host "==> Step 6/6: Install and launch on $serial" -ForegroundColor Cyan
Write-Host "Installing local debug APK onto $serial..." -ForegroundColor Green

$prevErrorAction = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$installOutput = & $adb -s $serial install -r $apkPath 2>&1
$installExit = $LASTEXITCODE
$ErrorActionPreference = $prevErrorAction
$installOutput | ForEach-Object { Write-Host $_ }

$installText = $installOutput | Out-String
$keystoreMismatch = $false
if ($installText -match "INSTALL_FAILED_UPDATE_INCOMPATIBLE") { $keystoreMismatch = $true }
if ($installText -match "INSTALL_FAILED_VERSION_DOWNGRADE") { $keystoreMismatch = $true }
if ($installText -match "signatures do not match") { $keystoreMismatch = $true }

if ($installExit -ne 0 -and $keystoreMismatch) {
    Write-Host ""
    Write-Host "The installed build was signed with a different debug keystore (e.g. the GitHub Release APK)." -ForegroundColor Yellow
    Write-Host "The app must be uninstalled before the local debug build can be installed." -ForegroundColor Yellow
    Write-Host "Uninstalling app.chessanalyzer.mobile..." -ForegroundColor Red
    & $adb -s $serial uninstall app.chessanalyzer.mobile
    if ($LASTEXITCODE -ne 0) {
        Write-Error "adb uninstall failed (exit code $LASTEXITCODE); cannot install the local debug APK."
        exit 1
    }

    $prevErrorAction = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $retryOutput = & $adb -s $serial install $apkPath 2>&1
    $retryExit = $LASTEXITCODE
    $ErrorActionPreference = $prevErrorAction
    $retryOutput | ForEach-Object { Write-Host $_ }
    if ($retryExit -ne 0) {
        Write-Error "Retry install after uninstall still failed (exit code $retryExit)."
        exit 1
    }
}
elseif ($installExit -ne 0) {
    Write-Error "adb install failed (exit code $installExit)."
    exit 1
}

Write-Host "Launching Chess Analyzer..." -ForegroundColor Green
& $adb -s $serial shell am force-stop app.chessanalyzer.mobile | Out-Null
& $adb -s $serial shell am start -n "app.chessanalyzer.mobile/.MainActivity"
Write-Host "Done - Chess Analyzer (local debug) is running on $serial." -ForegroundColor Green
