# Makes QZ Tray on this computer trust the POS's certificate, so it stops asking. Run once;
# again after the certificate was replaced. QZ Tray still checks every signature.
#   powershell -ExecutionPolicy Bypass -File qz-trust.ps1 -Server https://your-pos.vercel.app
param([Parameter(Mandatory)][string]$Server)
$ErrorActionPreference = 'Stop'
$Server = $Server.TrimEnd('/')

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Write-Host 'Windows asks for permission now. Press Yes.'
  Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Server', "`"$Server`""
  return
}

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  if ($Server -notmatch '^https://[^\s"]+$') { throw 'The address must start with https://' }
  $dir = Join-Path $env:ProgramFiles 'QZ Tray'
  $jar = Join-Path $dir 'qz-tray.jar'
  if (-not (Test-Path $jar)) { throw "QZ Tray is not installed in $dir. Get it from https://qz.io/download first." }

  # The public certificate. The private key never leaves the server.
  $cert = Join-Path $dir 'override.crt'
  $new = Join-Path $env:TEMP 'pizzaro-qz.crt'
  try { Invoke-WebRequest -UseBasicParsing "$Server/api/qz/certificate" -OutFile $new } catch { throw "The POS gave no certificate: $($_.Exception.Message). Open Printer settings in the POS to see why." }
  if ((Get-Content -Raw $new) -notmatch 'BEGIN CERTIFICATE') { throw 'The POS did not send a certificate. Use the address where you open the POS.' }
  $x = New-Object Security.Cryptography.X509Certificates.X509Certificate2 $new
  if ($x.NotAfter -lt (Get-Date)) { throw "The certificate expired on $($x.NotAfter). Make a new one first." }
  if ((Test-Path $cert) -and ((Get-FileHash $cert).Hash -ne (Get-FileHash $new).Hash)) { Copy-Item $cert "$cert.before-pizzaro" -Force }
  Copy-Item $new $cert -Force

  # QZ Tray reads the file only when it starts.
  Get-CimInstance Win32_Process | Where-Object { ($_.ExecutablePath -like "$dir\*") -or ($_.CommandLine -like '*qz-tray.jar*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2

  # The same as pressing Allow with "Remember this decision", which QZ Tray only honours for a trusted certificate.
  $java = Join-Path $dir 'runtime\bin\java.exe'
  $saved = $false
  if (Test-Path $java) {
    $p = Start-Process -FilePath $java -ArgumentList '-jar', "`"$jar`"", '--allow', "`"$cert`"" -Wait -PassThru -WindowStyle Hidden
    $saved = $p.ExitCode -eq 0
  }

  # Through Explorer, so that QZ Tray does not run as administrator.
  Start-Process explorer.exe -ArgumentList "`"$(Join-Path $dir 'qz-tray.exe')`""
  Write-Host "Done. QZ Tray trusts $($x.Subject) until $($x.NotAfter.ToShortDateString()) and is starting again."
  if (-not $saved) { Write-Host 'It asks one last time: tick "Remember this decision" and press Allow.' }
} catch {
  Write-Host "It did not work: $($_.Exception.Message)" -ForegroundColor Red
}
Read-Host 'Press Enter to close'
