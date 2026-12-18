param([switch]$Probe)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class TraeWindow {
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
$process = Get-Process | Where-Object { $_.ProcessName -in @('Trae','Trae CN','TRAE-CN') -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (!$process) {throw 'Open the TRAE desktop chat panel first'}
$window = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
$scope = [Windows.Automation.TreeScope]::Descendants
$type = [Windows.Automation.AutomationElement]::ControlTypeProperty
function Find-TraeControls($kind) {
 $condition = [Windows.Automation.PropertyCondition]::new($type,$kind)
 return $window.FindAll($scope,$condition)
}
$edit = Find-TraeControls ([Windows.Automation.ControlType]::Edit) | Where-Object {
 !$_.Current.IsOffscreen -and ($_.Current.ClassName -match 'chat-input-v2-input-box-editable' -or $_.Current.AutomationId -match '^chat-input-v2-input-box-editable$' -or $_.Current.Name -match '^(Ask TRAE|Message TRAE|Ask Builder|Ask a question|向 TRAE 提问|向 Builder 提问)$')
} | Select-Object -First 1
if (!$edit) {throw 'TRAE chat editor unavailable through Windows UI Automation'}
if ($Probe) {'ready';exit}
$job = [Console]::In.ReadToEnd() | ConvertFrom-Json
$pattern = $null
if (!$edit.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -or $pattern.Current.IsReadOnly) {throw 'TRAE chat editor does not support UIA ValuePattern input'}
if ($pattern.Current.Value.Trim()) {throw 'Existing TRAE draft detected'}
[void][TraeWindow]::SetForegroundWindow($process.MainWindowHandle)
$edit.SetFocus()
$pattern.SetValue($job.prompt)
if ($pattern.Current.Value -ne $job.prompt -or !$edit.Current.HasKeyboardFocus -or [TraeWindow]::GetForegroundWindow() -ne $process.MainWindowHandle) {throw 'TRAE editor focus or value changed'}
[Windows.Forms.SendKeys]::SendWait('{ENTER}')
while ($true) {
 Start-Sleep -Milliseconds 850
 $lines = Find-TraeControls ([Windows.Automation.ControlType]::Text) | ForEach-Object {$_.Current.Name}
 $text = $lines -join "`n"
 $start = $text.IndexOf($job.begin)
 if ($start -lt 0) {continue}
 $start += $job.begin.Length
 $end = $text.IndexOf($job.end,$start)
 if ($end -gt $start) { $reply=$text.Substring($start,$end-$start).Trim();if($reply){[Console]::Write($reply);exit} }
}
