# Bet Beach: install or update on a Windows server.
# In an administrator PowerShell, inside the unpacked folder:
#   powershell -ExecutionPolicy Bypass -File .\deploy\windows\setup.ps1
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host 'Open PowerShell with "Run as administrator" and run this again.'; exit 1 }

# Node.js runs the rest. Install the pinned version if it is missing or too old.
$node = Join-Path $env:ProgramFiles 'nodejs\node.exe'
$major = 0
if (Test-Path $node) { $major = [int](& $node -p 'process.versions.node.split(String.fromCharCode(46))[0]') }
if ($major -lt 24) {
  $item = (Get-Content (Join-Path $PSScriptRoot 'downloads.json') -Raw | ConvertFrom-Json).node
  $file = Join-Path $env:TEMP $item.file
  Write-Host "Downloading Node.js $($item.version)..."
  Invoke-WebRequest -Uri $item.url -OutFile $file -UseBasicParsing
  if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $item.sha256) { throw 'Node.js did not match its published checksum. Nothing was installed.' }
  $install = Start-Process msiexec.exe -ArgumentList '/i', "`"$file`"", '/qn', '/norestart' -Wait -PassThru
  if ($install.ExitCode -notin 0, 3010) { throw "Node.js did not install (code $($install.ExitCode))." }
}

& $node (Join-Path $PSScriptRoot 'setup.mjs') @args
exit $LASTEXITCODE
