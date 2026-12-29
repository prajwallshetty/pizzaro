# Sends a file of ESC/POS commands to an installed Windows printer, untouched by
# the driver, and waits for it to leave the print queue.
# Exit codes: 0 printed, 2 nothing was sent, 3 sent but the outcome is unknown.
param(
  [Parameter(Mandatory = $true)][string]$Printer,
  [Parameter(Mandatory = $true)][string]$File,
  [string]$Title = 'POS ticket'
)
$ErrorActionPreference = 'Stop'

function Stop-With([int]$Code, [string]$Message) {
  [Console]::Error.WriteLine($Message)
  exit $Code
}

try {
  $info = Get-CimInstance Win32_Printer | Where-Object { $_.Name -eq $Printer } | Select-Object -First 1
  if (-not $info) { Stop-With 2 "Printer '$Printer' is not installed on this computer" }
  if ($info.WorkOffline) { Stop-With 2 "Printer '$Printer' is offline (switched off or unplugged?)" }

  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class RawPrint {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool OpenPrinter(string name, out IntPtr h, IntPtr defaults);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern int StartDocPrinter(IntPtr h, int level, ref DOCINFO info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] data, int n, out int written);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  // Returns the spooler job id, 0 if nothing was sent, -1 if sending broke off.
  public static int Send(string printer, string title, byte[] data) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) return 0;
    try {
      var info = new DOCINFO { pDocName = title, pOutputFile = null, pDataType = "RAW" };
      int job = StartDocPrinter(h, 1, ref info);
      if (job == 0) return 0;
      int written = 0;
      bool ok = StartPagePrinter(h) && WritePrinter(h, data, data.Length, out written) && written == data.Length;
      EndPagePrinter(h);
      EndDocPrinter(h);
      return ok ? job : -1;
    } finally { ClosePrinter(h); }
  }
}
'@
  $bytes = [System.IO.File]::ReadAllBytes($File)
} catch {
  Stop-With 2 "Cannot use the printer: $($_.Exception.Message)"
}

try {
  $job = [RawPrint]::Send($Printer, $Title, $bytes)
} catch {
  Stop-With 3 "Printing failed: $($_.Exception.Message)"
}
if ($job -eq 0) { Stop-With 2 "Windows could not open printer '$Printer'" }
if ($job -lt 0) { Stop-With 3 'The printer stopped accepting data' }

for ($i = 0; $i -lt 40; $i++) {
  $pending = Get-PrintJob -PrinterName $Printer -ID $job -ErrorAction SilentlyContinue
  if (-not $pending -or "$($pending.JobStatus)" -match 'Printed|Complete') { exit 0 }
  Start-Sleep -Milliseconds 300
}
# Take it back so it does not come out later on its own.
Remove-PrintJob -PrinterName $Printer -ID $job -ErrorAction SilentlyContinue
Stop-With 3 'The printer did not finish (offline or out of paper?)'
