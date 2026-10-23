param([int]$TargetProcessId)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class MensLinkPickerProbe {
 public delegate bool Callback(IntPtr h,IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumWindows(Callback c,IntPtr p);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder b,int n);
 public static int State(uint wanted) {int result=0;EnumWindows((h,p)=>{uint id;GetWindowThreadProcessId(h,out id);if(id==wanted){var b=new StringBuilder(1024);GetWindowText(h,b,1024);if(b.ToString().Contains("MensLink"))result=IsWindowVisible(h)?2:1;}return true;},IntPtr.Zero);return result;}
}
'@
$until = [DateTime]::UtcNow.AddSeconds(6)
$state = 0
while ($state -ne 2 -and [DateTime]::UtcNow -lt $until) {
    $state = [MensLinkPickerProbe]::State($TargetProcessId)
    if ($state -ne 2) { Start-Sleep -Milliseconds 100 }
}
@{found=($state -gt 0);visible=($state -eq 2)} | ConvertTo-Json -Compress
