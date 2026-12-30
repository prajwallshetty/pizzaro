# Installs the PIZZARO print agent for the signed-in Windows user. Needs Node.js 22 or newer.
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Server https://your-pos.vercel.app -Code ABCDE-FGHJK
param([Parameter(Mandatory)][string]$Server, [string]$Code)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$Server = $Server.TrimEnd('/')
if ($Server -notmatch '^https://') { throw 'The address must start with https://' }
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'Install Node.js 22 or newer from https://nodejs.org first.' }
if ([int]((& $node --version) -replace '^v(\d+).*', '$1') -lt 22) { throw 'Node.js 22 or newer is needed.' }

$dir = Join-Path $env:LOCALAPPDATA 'PizzaroAgent'
New-Item -ItemType Directory -Force $dir | Out-Null
$task = 'PIZZARO Print Agent'
if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $task }
foreach ($f in 'pizzaro-agent.mjs', 'windows-raw-print.ps1') {
  Invoke-WebRequest -UseBasicParsing "$Server/agent/$f" -OutFile (Join-Path $dir $f)
}
$agent = Join-Path $dir 'pizzaro-agent.mjs'
if ($Code) {
  & $node $agent pair $Server $Code
  if ($LASTEXITCODE -ne 0) { throw 'Pairing failed.' }
} elseif (-not (Test-Path (Join-Path $dir 'config.json'))) { throw 'Give the pairing code with -Code.' }

# Starts at sign-in, without a window, and again if it ever stops.
$vbs = Join-Path $dir 'start.vbs'
Set-Content -Encoding ASCII $vbs "WScript.Quit CreateObject(""WScript.Shell"").Run(""""""$node"""" """"$agent"""""", 0, True)"
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbs`""
$triggers = @(
  (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME),
  (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1))
)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -Force -TaskName $task -Action $action -Trigger $triggers -Settings $settings | Out-Null
Start-ScheduledTask -TaskName $task
Write-Host "Installed. It starts when $env:USERNAME signs in to Windows. Log: $dir\agent.log"
