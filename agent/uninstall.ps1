# Stops and removes the PIZZARO print agent from this Windows user.
$task = 'PIZZARO Print Agent'
if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $task
  Unregister-ScheduledTask -TaskName $task -Confirm:$false
}
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*pizzaro-agent.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId }
Remove-Item -Recurse -Force (Join-Path $env:LOCALAPPDATA 'PizzaroAgent')
Write-Host 'Removed. Also remove this computer on the Printers screen.'
