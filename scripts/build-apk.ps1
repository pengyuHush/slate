param(
  [switch]$NoBump,
  [string]$Version,
  [int]$VersionCode = 0
)

$ErrorActionPreference = 'Stop'

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  throw 'node not found. Install Node 18+ and add it to PATH.'
}

& node (Join-Path $root 'modules/offline-speech/prepare.mjs') android --check
if ($LASTEXITCODE -ne 0) { throw 'Prepare the offline speech runtime and model before building.' }

$argsList = @()
if ($NoBump) { $argsList += '--no-bump' }
if ($Version) { $argsList += @('--version', $Version) }
if ($VersionCode -gt 0) { $argsList += @('--code', "$VersionCode") }

$json = & node (Join-Path $PSScriptRoot 'bump-version.mjs') @argsList
if ($LASTEXITCODE -ne 0) {
  throw 'Version bump failed.'
}
$info = $json | ConvertFrom-Json
Write-Host "version: $($info.version)  versionCode: $($info.code)" -ForegroundColor Cyan

if ($root -notmatch '^([A-Za-z]):\\(.*)$') {
  throw "Cannot convert path to WSL path: $root"
}
$wslRoot = "/mnt/$($matches[1].ToLower())/$($matches[2].Replace('\', '/'))"
$script = "$wslRoot/scripts/build-apk.sh"

& wsl -e bash $script "$($info.version)" "$($info.code)"
if ($LASTEXITCODE -ne 0) {
  throw 'APK build failed. Check the Gradle output above.'
}

$apk = Join-Path $root "release\slate-$($info.version)-arm64-release.apk"
if (-not (Test-Path $apk)) {
  throw "Build finished but APK was not found: $apk"
}
Write-Host "APK: $apk" -ForegroundColor Green
