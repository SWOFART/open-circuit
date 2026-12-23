<#
.SYNOPSIS
  Install, run and uninstall check of the Windows installer
  (docs/contracts/stage-18-distribution.md section 4, step 5).

.DESCRIPTION
  Silently installs the NSIS installer for the current user, starts the installed application and
  waits for its main window, stops it, uninstalls silently, and checks that the program is gone while
  a file placed in a user directory and the application's own data are not touched.

  With -RollbackInstaller it also runs the older installer and checks the version, user file and launch.
  It refuses to run when the application is already installed, so it never replaces or removes a
  real installation. It prints no environment variables and handles no secret.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Installer,
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Open Circuit'),
  [int]$WindowTimeoutSeconds = 90,
  [string]$RollbackInstaller
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$productName = 'Open Circuit'
$binary = 'open-circuit-app.exe'
$uninstallKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$productName"
$dataDirectory = Join-Path $env:LOCALAPPDATA 'org.swofart.opencircuit'

function Step([string]$message) { Write-Host "==> $message" }
function Fail([string]$message) { throw "Smoke test failed: $message" }

if (-not (Test-Path -LiteralPath $Installer -PathType Leaf)) { Fail "The installer '$Installer' does not exist." }
if ($RollbackInstaller -and -not (Test-Path -LiteralPath $RollbackInstaller -PathType Leaf)) { Fail 'Missing rollback installer.' }
if (Test-Path -LiteralPath $uninstallKey) { Fail "$productName is already installed on this machine; refusing to touch it." }
if (Test-Path -LiteralPath $InstallDir) { Fail "The install directory '$InstallDir' already exists; refusing to touch it." }

# A file of the user's, in a directory the installer must never touch.
$sentinelDirectory = Join-Path ([System.IO.Path]::GetTempPath()) ("open-circuit-smoke-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $sentinelDirectory | Out-Null
$sentinel = Join-Path $sentinelDirectory 'my-circuit.ocircuit'
Set-Content -LiteralPath $sentinel -Value 'a project the user saved'

$dataDirectoryExisted = Test-Path -LiteralPath $dataDirectory
$installed = $false
try {
  Step "Installing silently to '$InstallDir'"
  # /D must be the last argument and is not quoted (NSIS).
  $install = Start-Process -FilePath $Installer -ArgumentList @('/S', "/D=$InstallDir") -Wait -PassThru
  if ($install.ExitCode -ne 0) { Fail "The installer exited with code $($install.ExitCode)." }
  $installed = $true

  $exe = Join-Path $InstallDir $binary
  if (-not (Test-Path -LiteralPath $exe)) { Fail "$binary was not installed to '$InstallDir'." }
  if (-not (Test-Path -LiteralPath (Join-Path $InstallDir 'uninstall.exe'))) { Fail 'The uninstaller was not installed.' }
  if (-not (Test-Path -LiteralPath $uninstallKey)) { Fail 'The uninstall entry is not in the list of apps.' }
  $entry = Get-ItemProperty -LiteralPath $uninstallKey
  if ($entry.DisplayName -ne $productName) { Fail "The list of apps shows '$($entry.DisplayName)', not '$productName'." }
  $notices = Join-Path $InstallDir 'THIRD-PARTY-NOTICES.txt'
  if (-not (Test-Path -LiteralPath $notices -PathType Leaf)) { Fail 'Missing dependency notices.' }
  foreach ($section in @('Rust dependencies', 'JavaScript dependencies')) {
    if (-not (Select-String -LiteralPath $notices -Pattern "^$section$" -Quiet)) { Fail "Missing $section." }
  }
  Step "Installed version $($entry.DisplayVersion)"

  function Test-InstalledWindow {
    Step 'Starting the installed application'
    $app = Start-Process -FilePath $exe -PassThru
    $deadline = (Get-Date).AddSeconds($WindowTimeoutSeconds)
    $shown = $false
    while ((Get-Date) -lt $deadline) {
      $app.Refresh()
      if ($app.HasExited) { Fail "The application exited early with code $($app.ExitCode)." }
      if ($app.MainWindowHandle -ne 0 -and ($app.MainWindowTitle -eq $productName -or $app.MainWindowTitle.StartsWith("$productName - "))) { $shown = $true; break }
      Start-Sleep -Milliseconds 500
    }
    if (-not $shown) { Fail "The main window '$productName' did not appear within $WindowTimeoutSeconds seconds." }
    Step 'The main window appeared.'

    Step 'Stopping the application'
    Stop-Process -Id $app.Id -Force
    if (-not $app.WaitForExit(15000)) { Fail 'Application did not stop.' }
  }

  Test-InstalledWindow
  if ($RollbackInstaller) {
    Step 'Running the previous installer directly'
    $rollback = Start-Process -FilePath $RollbackInstaller -ArgumentList @('/S', "/D=$InstallDir") -Wait -PassThru
    if ($rollback.ExitCode -ne 0) { Fail "Rollback installer exited with code $($rollback.ExitCode)." }
    $previous = (Get-ItemProperty -LiteralPath $uninstallKey).DisplayVersion
    if ([version]$previous -ge [version]$entry.DisplayVersion) { Fail 'Rollback did not restore an older version.' }
    if ((Get-Content -LiteralPath $sentinel -Raw).Trim() -ne 'a project the user saved') { Fail 'Rollback changed the user file.' }
    Step "Rolled back to $previous"
    Test-InstalledWindow
  }
  Step 'Uninstalling silently'
  # `_?=` makes the uninstaller run in place and wait; it then leaves itself behind, which is removed.
  $uninstall = Start-Process -FilePath (Join-Path $InstallDir 'uninstall.exe') -ArgumentList @('/S', "_?=$InstallDir") -Wait -PassThru
  if ($uninstall.ExitCode -ne 0) { Fail "The uninstaller exited with code $($uninstall.ExitCode)." }
  Remove-Item -LiteralPath (Join-Path $InstallDir 'uninstall.exe') -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $InstallDir -Force -ErrorAction SilentlyContinue
  $installed = $false

  if (Test-Path -LiteralPath $exe) { Fail "$binary is still there after the uninstall." }
  if (Test-Path -LiteralPath $InstallDir) { Fail "The install directory '$InstallDir' is still there after the uninstall." }
  if (Test-Path -LiteralPath $uninstallKey) { Fail 'The uninstall entry is still in the list of apps.' }
  if (-not (Test-Path -LiteralPath $sentinel)) { Fail 'The uninstaller removed a file of the user.' }
  if (Test-Path -LiteralPath $dataDirectory) {
    Step 'The application data was left in place (the delete box of the uninstaller is unchecked by default).'
  } elseif ($dataDirectoryExisted) {
    Fail 'The application data was removed by a silent uninstall.'
  }

  Write-Host 'Smoke test passed: install, run and uninstall.'
}
finally {
  if ($installed) {
    # A failed run must not leave the application on the runner or the machine.
    $leftover = Join-Path $InstallDir 'uninstall.exe'
    if (Test-Path -LiteralPath $leftover) {
      Start-Process -FilePath $leftover -ArgumentList @('/S', "_?=$InstallDir") -Wait | Out-Null
      Remove-Item -LiteralPath $leftover -Force -ErrorAction SilentlyContinue
      Remove-Item -LiteralPath $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
  Remove-Item -LiteralPath $sentinelDirectory -Recurse -Force -ErrorAction SilentlyContinue
}
