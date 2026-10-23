param([string]$InitialDirectory = 'D:\', [string]$ProbeRoot = '')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Get-Entry([string]$EntryPath) {
    $entry = Get-Item -LiteralPath $EntryPath -Force
    if (($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Linked paths are not supported' }
    [pscustomobject]@{ name = $entry.Name; path = $entry.FullName; isFolder = [bool]$entry.PSIsContainer }
}

if ($ProbeRoot) {
    $probe = @(Get-ChildItem -LiteralPath $ProbeRoot | ForEach-Object { Get-Entry $_.FullName })
    @{ items = $probe } | ConvertTo-Json -Depth 4 -Compress
    exit 0
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class MensLinkPickerWindow {
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
}
'@
$form = New-Object Windows.Forms.Form
$form.Text = '选择文件和文件夹 · MensLink'
$form.Width = 980; $form.Height = 720; $form.MinimumSize = New-Object Drawing.Size(760, 560)
$form.StartPosition = 'CenterScreen'
$form.Font = New-Object Drawing.Font('Microsoft YaHei UI', 10)
$layout = New-Object Windows.Forms.TableLayoutPanel
$layout.Dock = 'Fill'; $layout.ColumnCount = 1; $layout.RowCount = 6; $layout.Padding = New-Object Windows.Forms.Padding(16)
foreach ($height in @(44, 44, 0, 36, 110, 48)) {
    $style = New-Object Windows.Forms.RowStyle
    if ($height -eq 0) { $style.SizeType = 'Percent'; $style.Height = 100 } else { $style.SizeType = 'Absolute'; $style.Height = $height }
    [void]$layout.RowStyles.Add($style)
}
$form.Controls.Add($layout)
$hint = New-Object Windows.Forms.Label
$hint.Text = '浏览磁盘，Ctrl / Shift 多选文件和文件夹；双击目录进入，选中目录后可直接加入。'
$hint.AutoSize = $true; $layout.Controls.Add($hint, 0, 0)
$bar = New-Object Windows.Forms.FlowLayoutPanel; $bar.Dock = 'Fill'; $bar.WrapContents = $false
$up = New-Object Windows.Forms.Button; $up.Text = '上一级'; $up.Width = 90
$drive = New-Object Windows.Forms.ComboBox; $drive.DropDownStyle = 'DropDownList'; $drive.Width = 100
foreach ($disk in [IO.Directory]::GetLogicalDrives()) { [void]$drive.Items.Add($disk) }
$address = New-Object Windows.Forms.TextBox; $address.Width = 520
$go = New-Object Windows.Forms.Button; $go.Text = '前往'; $go.Width = 65
$bar.Controls.AddRange(@($up, $drive, $address, $go)); $layout.Controls.Add($bar, 0, 1)
$list = New-Object Windows.Forms.ListView
$list.Dock = 'Fill'; $list.View = 'Details'; $list.MultiSelect = $true; $list.FullRowSelect = $true; $list.HideSelection = $false
[void]$list.Columns.Add('名称', 440); [void]$list.Columns.Add('类型', 160); [void]$list.Columns.Add('大小', 100)
$layout.Controls.Add($list, 0, 2)
$status = New-Object Windows.Forms.Label; $status.AutoSize = $true
$status.Text = '只列出当前位置；不会递归扫描或读取正文。'; $layout.Controls.Add($status, 0, 3)
$basket = New-Object Windows.Forms.ListBox; $basket.Dock = 'Fill'; $basket.HorizontalScrollbar = $true
$layout.Controls.Add($basket, 0, 4)
$buttons = New-Object Windows.Forms.FlowLayoutPanel; $buttons.Dock = 'Fill'; $buttons.FlowDirection = 'RightToLeft'
$ok = New-Object Windows.Forms.Button; $ok.Text = '使用这些资料'; $ok.Width = 130
$cancel = New-Object Windows.Forms.Button; $cancel.Text = '取消'; $cancel.Width = 80
$add = New-Object Windows.Forms.Button; $add.Text = '加入选中项'; $add.Width = 120
$remove = New-Object Windows.Forms.Button; $remove.Text = '移除已加入项'; $remove.Width = 130
$buttons.Controls.AddRange(@($ok, $cancel, $add, $remove)); $layout.Controls.Add($buttons, 0, 5)
$script:current = ''; $script:selectedPaths = New-Object 'System.Collections.Generic.List[string]'
$script:accepted = $false
function Navigate([string]$Location) {
    try {
        $resolved = [IO.Path]::GetFullPath($Location)
        if ($resolved -notmatch '^[A-Za-z]:\\') { throw 'Only local drive paths are supported' }
        $node = Get-Item -LiteralPath $resolved -Force
        if (-not $node.PSIsContainer) { throw 'Choose a folder to browse' }
        for ($cursor = $node; $null -ne $cursor; $cursor = $cursor.Parent) {
            if (($cursor.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Linked folders are not supported' }
        }
        $list.BeginUpdate(); $list.Items.Clear(); $count = 0; $scanned = 0
        foreach ($childPath in [IO.Directory]::EnumerateFileSystemEntries($resolved)) {
            if (++$scanned -gt 2000) { break }
            $entry = Get-Item -LiteralPath $childPath -Force -ErrorAction Stop
            if (($entry.Attributes -band [IO.FileAttributes]::Hidden) -ne 0) { continue }
            $item = New-Object Windows.Forms.ListViewItem($entry.Name)
            [void]$item.SubItems.Add($(if ($entry.PSIsContainer) { '文件夹' } else { $entry.Extension + ' 文件' }))
            [void]$item.SubItems.Add($(if ($entry.PSIsContainer) { '' } else { '{0:N0} KB' -f ($entry.Length / 1KB) }))
            $item.Tag = $entry.FullName
            if (($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { $item.ForeColor = [Drawing.Color]::Gray }
            [void]$list.Items.Add($item); $count++
        }
        $script:current = $resolved; $address.Text = $resolved
        $status.Text = '当前位置共显示 ' + $count + ' 项（最多 2000）。Ctrl / Shift 多选；加入后可换目录继续选。'
    } catch { $status.Text = '无法进入该位置：' + $_.Exception.Message }
    finally { $list.EndUpdate() }
}
function Add-Selected {
    foreach ($row in @($list.SelectedItems)) {
        try {
            $entry = Get-Entry $row.Tag
            if ($script:selectedPaths.Count -ge 100) { $status.Text = '每批最多选择 100 项，请分批整理。'; break }
            if (-not $script:selectedPaths.Contains($entry.path)) { $script:selectedPaths.Add($entry.path); [void]$basket.Items.Add($entry.path) }
        } catch { $status.Text = '此项无法加入：' + $_.Exception.Message }
    }
}
$go.Add_Click({ Navigate $address.Text })
$address.Add_KeyDown({ if ($_.KeyCode -eq 'Enter') { Navigate $address.Text; $_.SuppressKeyPress = $true } })
$drive.Add_SelectedIndexChanged({ Navigate ([string]$drive.SelectedItem) })
$up.Add_Click({ if ($script:current) { $parent = [IO.Directory]::GetParent($script:current); if ($null -ne $parent) { Navigate $parent.FullName } } })
$list.Add_DoubleClick({ if ($list.SelectedItems.Count -eq 1) { $entry = Get-Item -LiteralPath $list.SelectedItems[0].Tag; if ($entry.PSIsContainer) { Navigate $entry.FullName } else { Add-Selected } } })
$add.Add_Click({ Add-Selected })
$remove.Add_Click({ $index = $basket.SelectedIndex; if ($index -ge 0) { $script:selectedPaths.RemoveAt($index); $basket.Items.RemoveAt($index) } })
$ok.Add_Click({ Add-Selected; if ($script:selectedPaths.Count -gt 0) { $script:accepted = $true; $form.Close() } else { $status.Text = '请选择至少一个文件或文件夹。' } })
$cancel.Add_Click({ $form.Close() }); $form.CancelButton = $cancel
$form.Add_Shown({
    # 显式显示 GUI；隐藏 PowerShell 控制台的启动标记也会隐藏其第一个窗口。
    [void][MensLinkPickerWindow]::ShowWindow($form.Handle, 5)
    [void][MensLinkPickerWindow]::SetForegroundWindow($form.Handle)
    [Console]::Error.WriteLine('MENSLINK_PICKER_READY')
    if (-not (Test-Path -LiteralPath $InitialDirectory -PathType Container)) { $InitialDirectory = [Environment]::GetFolderPath('MyDocuments') }
    Navigate $InitialDirectory
    $form.Activate()
})
[void]$form.ShowDialog()
$result = @(); if ($script:accepted) { $result = @($script:selectedPaths | ForEach-Object { Get-Entry $_ }) }
@{ items = $result } | ConvertTo-Json -Depth 4 -Compress
$form.Dispose()
