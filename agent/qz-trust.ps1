# Lets QZ Tray print for this POS without asking each time. Run once, as administrator.
#   powershell -ExecutionPolicy Bypass -File qz-trust.ps1 -Server https://your-pos.vercel.app
param([Parameter(Mandatory)][string]$Server)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$Server = $Server.TrimEnd('/')
if ($Server -notmatch '^https://') { throw 'The address must start with https://' }
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Open PowerShell with "Run as administrator" and run this again.' }
$dir = Join-Path $env:ProgramFiles 'QZ Tray'
if (-not (Test-Path (Join-Path $dir 'qz-tray.jar'))) { throw "QZ Tray is not installed in $dir. Get it from https://qz.io/download first." }

$cert = Join-Path $dir 'override.crt'
$new = Join-Path $env:TEMP 'pizzaro-qz.crt'
Invoke-WebRequest -UseBasicParsing "$Server/api/qz/certificate" -OutFile $new
if ((Get-Content -Raw $new) -notmatch 'BEGIN CERTIFICATE') { throw 'The POS did not send a certificate. Check the address.' }
if ((Test-Path $cert) -and ((Get-FileHash $cert).Hash -ne (Get-FileHash $new).Hash)) { Copy-Item $cert "$cert.before-pizzaro" -Force }
Copy-Item $new $cert -Force

# Pre-approves the certificate, so not even the first ticket asks.
$java = Join-Path $dir 'runtime\bin\java.exe'
if (Test-Path $java) {
  $p = Start-Process -FilePath $java -ArgumentList '-jar', "`"$(Join-Path $dir 'qz-tray.jar')`"", '--allow', "`"$cert`"" -Wait -PassThru -WindowStyle Hidden
  if ($p.ExitCode -ne 0) { Write-Host 'QZ Tray will ask once: press Allow and tick "Remember this decision".' }
} else { Write-Host 'QZ Tray will ask once: press Allow and tick "Remember this decision".' }
Write-Host 'Done. Now close QZ Tray (its icon near the clock, Exit) and start it again from the Start menu.'
