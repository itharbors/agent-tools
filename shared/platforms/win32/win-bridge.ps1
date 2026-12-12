#Requires -Version 5.1
[Console]::InputEncoding  = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$ErrorActionPreference = "Stop"

function Write-Ok($Data) {
  $obj = @{ ok = $true; data = $Data }
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Depth 12 -Compress))
  exit 0
}

function Write-Fail([string]$Code, [string]$Message, $Details = $null) {
  $err = @{ code = $Code; message = $Message }
  if ($null -ne $Details) { $err["details"] = $Details }
  $obj = @{ ok = $false; error = $err }
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Depth 10 -Compress))
  exit 1
}

function Parse-BridgeArgs([string[]]$Raw) {
  $pos = New-Object System.Collections.Generic.List[string]
  $flags = @{}
  $bools = New-Object System.Collections.Generic.HashSet[string]
  $i = 0
  while ($i -lt $Raw.Count) {
    $a = $Raw[$i]
    if ($a.StartsWith("--")) {
      $body = $a.Substring(2)
      $eq = $body.IndexOf("=")
      if ($eq -ge 0) {
        $flags[$body.Substring(0, $eq)] = $body.Substring($eq + 1)
        $i++
      } elseif (($i + 1 -lt $Raw.Count) -and (-not $Raw[$i + 1].StartsWith("--"))) {
        $flags[$body] = $Raw[$i + 1]
        $i += 2
      } else {
        [void]$bools.Add($body)
        $i++
      }
    } else {
      $pos.Add($a)
      $i++
    }
  }
  return @{ Positionals = $pos; Flags = $flags; Bools = $bools }
}

function Get-Flag($P, [string]$Key, $Default = $null) {
  if ($P.Flags.ContainsKey($Key)) { return $P.Flags[$Key] }
  return $Default
}
function Has-Flag($P, [string]$Key) {
  return $P.Bools.Contains($Key) -or $P.Flags.ContainsKey($Key)
}
function Read-StdinText() {
  return [Console]::In.ReadToEnd()
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class WinBridgeNative {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder strText, int maxCount);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);
  [DllImport("gdi32.dll")]  public static extern int GetDeviceCaps(IntPtr hdc, int nIndex);

  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT {
    public uint type;
    public INPUTUNION U;
  }
  [StructLayout(LayoutKind.Explicit)]
  public struct INPUTUNION {
    [FieldOffset(0)] public KEYBDINPUT ki;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }
  [DllImport("user32.dll", SetLastError = true)]
  public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

  public static void SendUnicodeChar(char ch) {
    INPUT[] inputs = new INPUT[2];
    inputs[0].type = 1;
    inputs[0].U.ki.wVk = 0;
    inputs[0].U.ki.wScan = (ushort)ch;
    inputs[0].U.ki.dwFlags = 0x0004; // KEYEVENTF_UNICODE
    inputs[1].type = 1;
    inputs[1].U.ki.wVk = 0;
    inputs[1].U.ki.wScan = (ushort)ch;
    inputs[1].U.ki.dwFlags = 0x0004 | 0x0002; // KEYEVENTF_UNICODE | KEYEVENTF_KEYUP
    SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
  }

  public static string ReadWindowTitle(IntPtr hWnd) {
    int len = GetWindowTextLength(hWnd);
    if (len <= 0) return "";
    StringBuilder sb = new StringBuilder(len + 1);
    GetWindowText(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }
}
"@ | Out-Null

[void][WinBridgeNative]::SetProcessDPIAware()

function Get-DisplaysData() {
  $screens = [System.Windows.Forms.Screen]::AllScreens
  $list = New-Object System.Collections.Generic.List[object]
  $idx = 1
  foreach ($s in $screens) {
    $b = $s.Bounds
    $g = [System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero)
    $hdc = $g.GetHdc()
    $dpiX = [WinBridgeNative]::GetDeviceCaps($hdc, 88) # LOGPIXELSX
    $g.ReleaseHdc($hdc)
    $g.Dispose()
    $scale = if ($dpiX -gt 0) { [Math]::Round($dpiX / 96.0, 2) } else { 1.0 }
    if ($scale -lt 1.0) { $scale = 1.0 }
    $logW = [Math]::Round($b.Width / $scale)
    $logH = [Math]::Round($b.Height / $scale)
    $list.Add(@{
      index = $idx
      id = $idx
      isMain = [bool]$s.Primary
      x = [double]$b.X
      y = [double]$b.Y
      width = [double]$b.Width
      height = [double]$b.Height
      pixelWidth = [int]$b.Width
      pixelHeight = [int]$b.Height
      logicalWidth = [int]$logW
      logicalHeight = [int]$logH
      scaleFactor = [double]$scale
    })
    $idx++
  }
  return ,$list.ToArray()
}

function Get-VkCode([string]$Name) {
  $k = $Name.ToLower()
  if ($k.Length -eq 1) {
    $ch = [char]$k.ToUpper()[0]
    if (($ch -ge 'A' -and $ch -le 'Z') -or ($ch -ge '0' -and $ch -le '9')) { return [byte][int]$ch }
  }
  $map = @{
    "enter"=0x0D; "return"=0x0D; "tab"=0x09; "space"=0x20; " "=0x20;
    "backspace"=0x08; "delete"=0x08; "forwarddelete"=0x2E;
    "esc"=0x1B; "escape"=0x1B;
    "left"=0x25; "arrowleft"=0x25; "up"=0x26; "arrowup"=0x26;
    "right"=0x27; "arrowright"=0x27; "down"=0x28; "arrowdown"=0x28;
    "home"=0x24; "end"=0x23; "pageup"=0x21; "pagedown"=0x22;
    "capslock"=0x14;
    "f1"=0x70; "f2"=0x71; "f3"=0x72; "f4"=0x73; "f5"=0x74; "f6"=0x75;
    "f7"=0x76; "f8"=0x77; "f9"=0x78; "f10"=0x79; "f11"=0x7A; "f12"=0x7B;
    '-'=0xBD; 'minus'=0xBD; '='=0xBB; 'equal'=0xBB; 'plus'=0xBB;
    '['=0xDB; ']'=0xDD; '\'=0xDC; ';'=0xBA; "'"=0xDE; ','=0xBC; '.'=0xBE; '/'=0xBF; '`'=0xC0; 'grave'=0xC0
  }
  if ($map.ContainsKey($k)) { return [byte]$map[$k] }
  return $null
}

function Get-ModVks([string]$ModSpec) {
  $vks = @()
  if ([string]::IsNullOrWhiteSpace($ModSpec)) { return $vks }
  foreach ($raw in $ModSpec.Split(",")) {
    switch ($raw.Trim().ToLower()) {
      "ctrl"    { $vks += [byte]0x11 }
      "control" { $vks += [byte]0x11 }
      "shift"   { $vks += [byte]0x10 }
      "alt"     { $vks += [byte]0x12 }
      "opt"     { $vks += [byte]0x12 }
      "option"  { $vks += [byte]0x12 }
      "cmd"     { $vks += [byte]0x5B } # VK_LWIN
      "command" { $vks += [byte]0x5B }
      "meta"    { $vks += [byte]0x5B }
      "super"   { $vks += [byte]0x5B }
    }
  }
  return $vks
}

function Enum-VisibleWindows([string]$AppFilter = $null, [int]$PidFilter = -1, [bool]$IncludeAll = $false) {
  $wins = New-Object System.Collections.Generic.List[object]
  $cb = [WinBridgeNative+EnumWindowsProc]{
    param([IntPtr]$hWnd, [IntPtr]$lParam)
    if ((-not $IncludeAll) -and (-not [WinBridgeNative]::IsWindowVisible($hWnd))) { return $true }
    $rect = New-Object WinBridgeNative+RECT
    [void][WinBridgeNative]::GetWindowRect($hWnd, [ref]$rect)
    $w = $rect.Right - $rect.Left
    $h = $rect.Bottom - $rect.Top
    if ((-not $IncludeAll) -and ($w -lt 20 -or $h -lt 20)) { return $true }
    [uint32]$wpid = 0
    [void][WinBridgeNative]::GetWindowThreadProcessId($hWnd, [ref]$wpid)
    if ($PidFilter -ge 0 -and ([int]$wpid -ne $PidFilter)) { return $true }
    $appName = ""
    try { $appName = (Get-Process -Id ([int]$wpid) -ErrorAction SilentlyContinue).ProcessName } catch {}
    if ((-not [string]::IsNullOrEmpty($AppFilter)) -and ($appName.ToLower().IndexOf($AppFilter.ToLower()) -lt 0)) { return $true }
    $title = [WinBridgeNative]::ReadWindowTitle($hWnd)
    $wins.Add(@{
      windowId = [int64]$hWnd
      pid = [int]$wpid
      app = [string]$appName
      title = [string]$title
      layer = 0
      isOnScreen = [bool][WinBridgeNative]::IsWindowVisible($hWnd)
      x = [double]$rect.Left
      y = [double]$rect.Top
      width = [double]$w
      height = [double]$h
    })
    return $true
  }
  [void][WinBridgeNative]::EnumWindows($cb, [IntPtr]::Zero)
  return ,$wins.ToArray()
}

function Normalize-RoleMatch([string]$ControlTypeName, [string]$RoleFilter) {
  if ([string]::IsNullOrEmpty($RoleFilter)) { return $true }
  $rf = $RoleFilter.ToLower().Replace("ax", "").Replace("controltype.", "").Replace(" ", "")
  $ct = $ControlTypeName.ToLower().Replace("controltype.", "").Replace(" ", "")
  if ($ct -eq $rf -or $ct.Contains($rf)) { return $true }
  if (($rf -eq "textfield" -or $rf -eq "textarea" -or $rf -eq "searchfield") -and ($ct -eq "edit" -or $ct -eq "document")) { return $true }
  return $false
}

function Serialize-UiaNode([System.Windows.Automation.AutomationElement]$El, [string]$Path) {
  $c = $El.Current
  $ctName = $c.ControlType.ProgrammaticName.Replace("ControlType.", "")
  $node = @{
    path = $Path
    role = "AX$ctName"
    nativeRole = $ctName
    enabled = [bool]$c.IsEnabled
  }
  if (-not [string]::IsNullOrEmpty($c.Name)) { $node["title"] = $c.Name }
  if (-not [string]::IsNullOrEmpty($c.AutomationId)) { $node["identifier"] = $c.AutomationId }
  if ($c.HasKeyboardFocus) { $node["focused"] = $true }
  $vp = $null
  if ($El.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
    $v = $vp.Current.Value
    if (-not [string]::IsNullOrEmpty($v)) {
      $node["value"] = if ($v.Length -gt 200) { $v.Substring(0, 200) + "..." } else { $v }
    }
  }
  $r = $c.BoundingRectangle
  if ((-not [double]::IsInfinity($r.Width)) -and $r.Width -gt 0 -and $r.Height -gt 0) {
    $node["frame"] = @{
      x = [Math]::Round($r.X, 1)
      y = [Math]::Round($r.Y, 1)
      width = [Math]::Round($r.Width, 1)
      height = [Math]::Round($r.Height, 1)
      centerX = [Math]::Round($r.X + $r.Width / 2.0, 1)
      centerY = [Math]::Round($r.Y + $r.Height / 2.0, 1)
    }
  }
  $acts = @()
  $tmp = $null
  if ($El.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$tmp)) { $acts += "AXPress" }
  if ($El.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$tmp)) { $acts += "AXPress" }
  if ($El.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$tmp)) { $acts += "AXSetValue" }
  if ($acts.Count -gt 0) { $node["actions"] = ($acts | Select-Object -Unique) }
  return $node
}

function Resolve-TargetUiaRoot($P) {
  $appName = Get-Flag $P "app" (Get-Flag $P "name" $null)
  $pidStr = Get-Flag $P "pid" $null
  if ($null -ne $pidStr -or $null -ne $appName) {
    $pf = if ($null -ne $pidStr) { [int]$pidStr } else { -1 }
    $wins = Enum-VisibleWindows $appName $pf $false
    if ($wins.Count -eq 0) { Write-Fail "NOT_FOUND" "Target application window not found" }
    return [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]([int64]$wins[0].windowId))
  }
  $fg = [WinBridgeNative]::GetForegroundWindow()
  if ($fg -eq [IntPtr]::Zero) { Write-Fail "NOT_FOUND" "No foreground window" }
  return [System.Windows.Automation.AutomationElement]::FromHandle($fg)
}

if ($args.Count -eq 0) {
  Write-Fail "INVALID_ARGS" "Usage: win-bridge.ps1 <permissions|displays|screenshot|mouse|keyboard|clipboard|apps|windows|ax|ocr> ..."
}

$Domain = $args[0]
$Rest = if ($args.Count -gt 1) { $args[1..($args.Count - 1)] } else { @() }
$P = Parse-BridgeArgs $Rest

try {
  switch ($Domain) {
    "permissions" {
      $interactive = [Environment]::UserInteractive
      Write-Ok @{
        accessibility = [bool]$interactive
        screenRecording = [bool]$interactive
        backend = "win32-user32-uia-winrt"
      }
    }

    "displays" {
      $dArr = Get-DisplaysData
      Write-Ok @{ displays = [object[]]$dArr }
    }

    "screenshot" {
      $outPath = Get-Flag $P "out" ([System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), "agent-screen-$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()).png"))
      $region = Get-Flag $P "region" $null
      $appName = Get-Flag $P "app" $null
      $winIdStr = Get-Flag $P "window-id" $null
      $dispIdx = Get-Flag $P "display" $null
      $displays = Get-DisplaysData
      $main = ($displays | Where-Object { $_.isMain } | Select-Object -First 1)
      if ($null -eq $main) { $main = $displays[0] }

      $bx = [int]$main.x; $by = [int]$main.y; $bw = [int]$main.width; $bh = [int]$main.height
      if ($null -ne $winIdStr -or $null -ne $appName) {
        $wins = Enum-VisibleWindows $appName -1 $false
        $target = if ($null -ne $winIdStr) { $wins | Where-Object { $_.windowId -eq [int64]$winIdStr } | Select-Object -First 1 } else { $wins | Select-Object -First 1 }
        if ($null -eq $target) { Write-Fail "WINDOW_NOT_FOUND" "Target window not found" }
        $bx = [int]$target.x; $by = [int]$target.y; $bw = [int]$target.width; $bh = [int]$target.height
      } elseif ($null -ne $region) {
        $parts = $region.Split(",") | ForEach-Object { [int]$_.Trim() }
        if ($parts.Count -ne 4) { Write-Fail "INVALID_ARGS" "region must be x,y,width,height" }
        $bx = $parts[0]; $by = $parts[1]; $bw = $parts[2]; $bh = $parts[3]
      } elseif ($null -ne $dispIdx) {
        $d = $displays | Where-Object { $_.index -eq [int]$dispIdx } | Select-Object -First 1
        if ($null -ne $d) { $bx = [int]$d.x; $by = [int]$d.y; $bw = [int]$d.width; $bh = [int]$d.height }
      }

      $bmp = New-Object System.Drawing.Bitmap($bw, $bh)
      $gfx = [System.Drawing.Graphics]::FromImage($bmp)
      $gfx.CopyFromScreen($bx, $by, 0, 0, (New-Object System.Drawing.Size($bw, $bh)))
      $gfx.Dispose()
      $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
      $bmp.Dispose()
      $bytes = (Get-Item $outPath).Length
      # Because SetProcessDPIAware() is active, Win32 SetCursorPos & CopyFromScreen share the exact same physical/DPI-aware coordinate space 1:1
      Write-Ok @{
        path = $outPath
        bytes = [int64]$bytes
        logicalBounds = @{ x = $bx; y = $by; width = $bw; height = $bh }
        imageWidth = $bw
        imageHeight = $bh
        scaleFactor = 1
        coordinateSpace = "logical-points-1to1"
      }
    }

    "mouse" {
      if ($P.Positionals.Count -eq 0) { Write-Fail "INVALID_ARGS" "mouse requires subcommand" }
      $sub = $P.Positionals[0]
      $pt = New-Object WinBridgeNative+POINT
      [void][WinBridgeNative]::GetCursorPos([ref]$pt)

      switch ($sub) {
        "pos" { Write-Ok @{ x = [double]$pt.X; y = [double]$pt.Y } }
        "move" {
          $x = [int][double](Get-Flag $P "x" $pt.X)
          $y = [int][double](Get-Flag $P "y" $pt.Y)
          $steps = [Math]::Max(1, [int](Get-Flag $P "steps" 1))
          $dur = [Math]::Max(0, [int](Get-Flag $P "duration-ms" 60))
          if ($steps -le 1) {
            [void][WinBridgeNative]::SetCursorPos($x, $y)
          } else {
            $sleepMs = [Math]::Max(1, [int]($dur / $steps))
            for ($s = 1; $s -le $steps; $s++) {
              $t = $s / [double]$steps
              $cx = [int]($pt.X + ($x - $pt.X) * $t)
              $cy = [int]($pt.Y + ($y - $pt.Y) * $t)
              [void][WinBridgeNative]::SetCursorPos($cx, $cy)
              Start-Sleep -Milliseconds $sleepMs
            }
          }
          Write-Ok @{ x = $x; y = $y }
        }
        "click" {
          $x = [int][double](Get-Flag $P "x" $pt.X)
          $y = [int][double](Get-Flag $P "y" $pt.Y)
          $btn = (Get-Flag $P "button" "left").ToLower()
          $cnt = [Math]::Max(1, [int](Get-Flag $P "count" 1))
          $mods = Get-ModVks (Get-Flag $P "modifiers" "")
          [void][WinBridgeNative]::SetCursorPos($x, $y)
          Start-Sleep -Milliseconds 15
          $downFlag = switch ($btn) { "right" { 0x0008 } "middle" { 0x0020 } default { 0x0002 } }
          $upFlag   = switch ($btn) { "right" { 0x0010 } "middle" { 0x0040 } default { 0x0004 } }
          foreach ($vk in $mods) { [WinBridgeNative]::keybd_event($vk, 0, 0, [UIntPtr]::Zero) }
          for ($c = 0; $c -lt $cnt; $c++) {
            [WinBridgeNative]::mouse_event($downFlag, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 20
            [WinBridgeNative]::mouse_event($upFlag, 0, 0, 0, [UIntPtr]::Zero)
            if ($c + 1 -lt $cnt) { Start-Sleep -Milliseconds 40 }
          }
          foreach ($vk in $mods) { [WinBridgeNative]::keybd_event($vk, 0, 2, [UIntPtr]::Zero) }
          Write-Ok @{ x = $x; y = $y; button = $btn; count = $cnt }
        }
        { $_ -eq "down" -or $_ -eq "up" } {
          $x = [int][double](Get-Flag $P "x" $pt.X)
          $y = [int][double](Get-Flag $P "y" $pt.Y)
          $btn = (Get-Flag $P "button" "left").ToLower()
          [void][WinBridgeNative]::SetCursorPos($x, $y)
          $flag = if ($sub -eq "down") {
            switch ($btn) { "right" { 0x0008 } "middle" { 0x0020 } default { 0x0002 } }
          } else {
            switch ($btn) { "right" { 0x0010 } "middle" { 0x0040 } default { 0x0004 } }
          }
          [WinBridgeNative]::mouse_event($flag, 0, 0, 0, [UIntPtr]::Zero)
          Write-Ok @{ action = $sub; x = $x; y = $y; button = $btn }
        }
        "drag" {
          $fx = [int][double](Get-Flag $P "from-x" 0); $fy = [int][double](Get-Flag $P "from-y" 0)
          $tx = [int][double](Get-Flag $P "to-x" 0);   $ty = [int][double](Get-Flag $P "to-y" 0)
          $btn = (Get-Flag $P "button" "left").ToLower()
          $steps = [Math]::Max(5, [int](Get-Flag $P "steps" 20))
          $dur = [Math]::Max(50, [int](Get-Flag $P "duration-ms" 250))
          $downFlag = if ($btn -eq "right") { 0x0008 } else { 0x0002 }
          $upFlag   = if ($btn -eq "right") { 0x0010 } else { 0x0004 }
          [void][WinBridgeNative]::SetCursorPos($fx, $fy)
          Start-Sleep -Milliseconds 20
          [WinBridgeNative]::mouse_event($downFlag, 0, 0, 0, [UIntPtr]::Zero)
          $sleepMs = [Math]::Max(2, [int]($dur / $steps))
          for ($s = 1; $s -le $steps; $s++) {
            $t = $s / [double]$steps
            [void][WinBridgeNative]::SetCursorPos([int]($fx + ($tx - $fx) * $t), [int]($fy + ($ty - $fy) * $t))
            Start-Sleep -Milliseconds $sleepMs
          }
          [WinBridgeNative]::mouse_event($upFlag, 0, 0, 0, [UIntPtr]::Zero)
          Write-Ok @{ from = @{ x = $fx; y = $fy }; to = @{ x = $tx; y = $ty }; button = $btn }
        }
        "scroll" {
          $dx = [int](Get-Flag $P "dx" 0)
          $dy = [int](Get-Flag $P "dy" 0)
          if (Has-Flag $P "x") {
            [void][WinBridgeNative]::SetCursorPos([int][double](Get-Flag $P "x" $pt.X), [int][double](Get-Flag $P "y" $pt.Y))
          }
          if ($dy -ne 0) { [WinBridgeNative]::mouse_event(0x0800, 0, 0, $dy, [UIntPtr]::Zero) }   # MOUSEEVENTF_WHEEL
          if ($dx -ne 0) { [WinBridgeNative]::mouse_event(0x01000, 0, 0, $dx, [UIntPtr]::Zero) }  # MOUSEEVENTF_HWHEEL
          Write-Ok @{ dx = $dx; dy = $dy }
        }
        default { Write-Fail "INVALID_ARGS" "Unknown mouse subcommand: $sub" }
      }
    }

    "keyboard" {
      if ($P.Positionals.Count -eq 0) { Write-Fail "INVALID_ARGS" "keyboard requires press|type" }
      $sub = $P.Positionals[0]
      switch ($sub) {
        "press" {
          $key = Get-Flag $P "key" $null
          if ([string]::IsNullOrEmpty($key)) { Write-Fail "INVALID_ARGS" "keyboard press requires --key" }
          $vk = Get-VkCode $key
          if ($null -eq $vk) { Write-Fail "INVALID_KEY" "Unknown key name: $key" }
          $mods = Get-ModVks (Get-Flag $P "modifiers" "")
          if ($key.ToLower() -eq "plus") { $mods += [byte]0x10 }
          $rep = [Math]::Max(1, [int](Get-Flag $P "repeat" 1))
          for ($r = 0; $r -lt $rep; $r++) {
            foreach ($m in $mods) { [WinBridgeNative]::keybd_event($m, 0, 0, [UIntPtr]::Zero) }
            [WinBridgeNative]::keybd_event($vk, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 15
            [WinBridgeNative]::keybd_event($vk, 0, 2, [UIntPtr]::Zero)
            foreach ($m in $mods) { [WinBridgeNative]::keybd_event($m, 0, 2, [UIntPtr]::Zero) }
            if ($r + 1 -lt $rep) { Start-Sleep -Milliseconds 30 }
          }
          Write-Ok @{ key = $key; modifiers = (Get-Flag $P "modifiers" ""); repeat = $rep }
        }
        "type" {
          $txt = if (Has-Flag $P "stdin") { Read-StdinText } else { Get-Flag $P "text" "" }
          $delay = [Math]::Max(0, [int](Get-Flag $P "delay-ms" 6))
          foreach ($ch in $txt.ToCharArray()) {
            if ($ch -eq "`r") { continue }
            if ($ch -eq "`n") {
              [WinBridgeNative]::keybd_event(0x0D, 0, 0, [UIntPtr]::Zero)
              [WinBridgeNative]::keybd_event(0x0D, 0, 2, [UIntPtr]::Zero)
            } elseif ($ch -eq "`t") {
              [WinBridgeNative]::keybd_event(0x09, 0, 0, [UIntPtr]::Zero)
              [WinBridgeNative]::keybd_event(0x09, 0, 2, [UIntPtr]::Zero)
            } else {
              [WinBridgeNative]::SendUnicodeChar($ch)
            }
            if ($delay -gt 0) { Start-Sleep -Milliseconds $delay }
          }
          Write-Ok @{ length = $txt.Length }
        }
        default { Write-Fail "INVALID_ARGS" "Unknown keyboard subcommand: $sub" }
      }
    }

    "clipboard" {
      $sub = if ($P.Positionals.Count -gt 0) { $P.Positionals[0] } else { "get" }
      switch ($sub) {
        "get" {
          $txt = if ([System.Windows.Forms.Clipboard]::ContainsText()) { [System.Windows.Forms.Clipboard]::GetText() } else { $null }
          $files = @()
          if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
            foreach ($f in [System.Windows.Forms.Clipboard]::GetFileDropList()) { $files += [string]$f }
          }
          $hasImg = [System.Windows.Forms.Clipboard]::ContainsImage()
          $types = @()
          $do = [System.Windows.Forms.Clipboard]::GetDataObject()
          if ($null -ne $do) { $types = $do.GetFormats() }
          Write-Ok @{ text = $txt; files = $files; hasImage = [bool]$hasImg; types = $types }
        }
        "set" {
          $txt = if (Has-Flag $P "stdin") { Read-StdinText } else { Get-Flag $P "text" "" }
          if ([string]::IsNullOrEmpty($txt)) { [System.Windows.Forms.Clipboard]::Clear() }
          else { [System.Windows.Forms.Clipboard]::SetText($txt) }
          Write-Ok @{ length = $txt.Length }
        }
        "set-image" {
          $path = Get-Flag $P "path" $null
          if ([string]::IsNullOrEmpty($path) -or (-not (Test-Path $path))) { Write-Fail "FILE_ERROR" "Image not found: $path" }
          $img = [System.Drawing.Image]::FromFile($path)
          [System.Windows.Forms.Clipboard]::SetImage($img)
          $img.Dispose()
          Write-Ok @{ path = $path }
        }
        "save-image" {
          $path = Get-Flag $P "path" $null
          if (-not [System.Windows.Forms.Clipboard]::ContainsImage()) { Write-Fail "NO_IMAGE" "Clipboard does not contain an image" }
          $img = [System.Windows.Forms.Clipboard]::GetImage()
          $img.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
          $img.Dispose()
          Write-Ok @{ path = $path; bytes = (Get-Item $path).Length }
        }
        "clear" {
          [System.Windows.Forms.Clipboard]::Clear()
          Write-Ok @{ cleared = $true }
        }
        default { Write-Fail "INVALID_ARGS" "Unknown clipboard subcommand: $sub" }
      }
    }

    "apps" {
      $sub = if ($P.Positionals.Count -gt 0) { $P.Positionals[0] } else { "list" }
      $fg = [WinBridgeNative]::GetForegroundWindow()
      [uint32]$fgPid = 0
      if ($fg -ne [IntPtr]::Zero) { [void][WinBridgeNative]::GetWindowThreadProcessId($fg, [ref]$fgPid) }

      switch ($sub) {
        "list" {
          $all = Has-Flag $P "all"
          $procs = Get-Process | Where-Object { $all -or ($_.MainWindowHandle -ne [IntPtr]::Zero) }
          $apps = New-Object System.Collections.Generic.List[object]
          foreach ($pr in $procs) {
            $apps.Add(@{
              pid = [int]$pr.Id
              name = [string]$pr.ProcessName
              title = [string]$pr.MainWindowTitle
              isActive = ($pr.Id -eq [int]$fgPid)
              isHidden = ($pr.MainWindowHandle -eq [IntPtr]::Zero)
            })
          }
          Write-Ok @{ apps = [object[]]$apps.ToArray() }
        }
        "frontmost" {
          if ($fgPid -eq 0) { Write-Fail "NOT_FOUND" "No foreground application" }
          $pr = Get-Process -Id ([int]$fgPid)
          Write-Ok @{ pid = [int]$pr.Id; name = [string]$pr.ProcessName; title = [string]$pr.MainWindowTitle; isActive = $true; isHidden = $false }
        }
        "activate" {
          $name = Get-Flag $P "name" (Get-Flag $P "app" $null)
          $pidVal = Get-Flag $P "pid" $null
          $pf = if ($null -ne $pidVal) { [int]$pidVal } else { -1 }
          $wins = Enum-VisibleWindows $name $pf $false
          if ($wins.Count -eq 0) { Write-Fail "NOT_FOUND" "Matching window not found" }
          $hwnd = [IntPtr]([int64]$wins[0].windowId)
          [void][WinBridgeNative]::ShowWindow($hwnd, 9) # SW_RESTORE
          $okAct = [WinBridgeNative]::SetForegroundWindow($hwnd)
          Write-Ok @{ activated = [bool]$okAct; app = $wins[0] }
        }
        "launch" {
          $name = Get-Flag $P "name" (Get-Flag $P "app" $null)
          if ([string]::IsNullOrEmpty($name)) { Write-Fail "INVALID_ARGS" "apps launch requires --name" }
          $pr = Start-Process -FilePath $name -PassThru
          Write-Ok @{ launched = $true; pid = [int]$pr.Id; name = $name }
        }
        "quit" {
          $name = Get-Flag $P "name" (Get-Flag $P "app" $null)
          $pidVal = Get-Flag $P "pid" $null
          $force = Has-Flag $P "force"
          $target = if ($null -ne $pidVal) { Get-Process -Id ([int]$pidVal) } else { Get-Process | Where-Object { $_.ProcessName -like "*$name*" } | Select-Object -First 1 }
          if ($null -eq $target) { Write-Fail "NOT_FOUND" "Target process not found" }
          if ($force) { Stop-Process -Id $target.Id -Force } else { [void]$target.CloseMainWindow() }
          Write-Ok @{ terminated = $true; force = [bool]$force; pid = [int]$target.Id; name = $target.ProcessName }
        }
        "hide" {
          $name = Get-Flag $P "name" (Get-Flag $P "app" $null)
          $pidVal = Get-Flag $P "pid" $null
          $pf = if ($null -ne $pidVal) { [int]$pidVal } else { -1 }
          $wins = Enum-VisibleWindows $name $pf $false
          if ($wins.Count -eq 0) { Write-Fail "NOT_FOUND" "Matching window not found" }
          [void][WinBridgeNative]::ShowWindow([IntPtr]([int64]$wins[0].windowId), 6) # SW_MINIMIZE
          Write-Ok @{ hidden = $true; app = $wins[0] }
        }
        default { Write-Fail "INVALID_ARGS" "Unknown apps subcommand: $sub" }
      }
    }

    "windows" {
      $sub = if ($P.Positionals.Count -gt 0) { $P.Positionals[0] } else { "list" }
      switch ($sub) {
        "list" {
          $appF = Get-Flag $P "app" $null
          $pidF = if (Has-Flag $P "pid") { [int](Get-Flag $P "pid" -1) } else { -1 }
          $wArr = Enum-VisibleWindows $appF $pidF (Has-Flag $P "all")
          Write-Ok @{ windows = [object[]]$wArr }
        }
        { $_ -eq "focus" -or $_ -eq "move" } {
          $appF = Get-Flag $P "app" $null
          $pidF = if (Has-Flag $P "pid") { [int](Get-Flag $P "pid" -1) } else { -1 }
          $titleF = Get-Flag $P "title" $null
          $idx = [int](Get-Flag $P "index" 0)
          $wins = Enum-VisibleWindows $appF $pidF $false
          if (-not [string]::IsNullOrEmpty($titleF)) {
            $wins = @($wins | Where-Object { $_.title.ToLower().Contains($titleF.ToLower()) })
          }
          if ($wins.Count -eq 0) { Write-Fail "NOT_FOUND" "Matching window not found" }
          $w = if ($idx -ge 0 -and $idx -lt $wins.Count) { $wins[$idx] } else { $wins[0] }
          $hwnd = [IntPtr]([int64]$w.windowId)
          [void][WinBridgeNative]::ShowWindow($hwnd, 9)
          if ($sub -eq "move") {
            $nx = [int][double](Get-Flag $P "x" $w.x)
            $ny = [int][double](Get-Flag $P "y" $w.y)
            $nw = [int][double](Get-Flag $P "width" $w.width)
            $nh = [int][double](Get-Flag $P "height" $w.height)
            [void][WinBridgeNative]::MoveWindow($hwnd, $nx, $ny, $nw, $nh, $true)
            $w.x = $nx; $w.y = $ny; $w.width = $nw; $w.height = $nh
          }
          [void][WinBridgeNative]::SetForegroundWindow($hwnd)
          Write-Ok @{ app = $w.app; pid = $w.pid; title = $w.title; frame = @{ x = $w.x; y = $w.y; width = $w.width; height = $w.height } }
        }
        default { Write-Fail "INVALID_ARGS" "Unknown windows subcommand: $sub" }
      }
    }

    "ax" {
      $sub = if ($P.Positionals.Count -gt 0) { $P.Positionals[0] } else { "tree" }
      $root = Resolve-TargetUiaRoot $P
      $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker

      function Resolve-ByPath($RootEl, [string]$PathStr) {
        if ([string]::IsNullOrEmpty($PathStr) -or $PathStr -eq "root") { return $RootEl }
        $cur = $RootEl
        foreach ($seg in $PathStr.Split(".")) {
          $targetIdx = [int]$seg
          $child = $walker.GetFirstChild($cur)
          $k = 0
          while ($null -ne $child -and $k -lt $targetIdx) {
            $child = $walker.GetNextSibling($child)
            $k++
          }
          if ($null -eq $child) { return $null }
          $cur = $child
        }
        return $cur
      }

      function Find-UiaNodes($RootEl, [string]$RoleF, [string]$TitleF, [string]$TextF, [int]$MaxDepth, [int]$MaxRes) {
        $found = New-Object System.Collections.Generic.List[object]
        function Walk($El, [string]$PathStr, [int]$D) {
          if ($found.Count -ge $MaxRes -or $null -eq $El) { return }
          $c = $El.Current
          $ct = $c.ControlType.ProgrammaticName.Replace("ControlType.", "")
          $nm = if ($null -ne $c.Name) { $c.Name } else { "" }
          $aid = if ($null -ne $c.AutomationId) { $c.AutomationId } else { "" }
          $okM = Normalize-RoleMatch $ct $RoleF
          if ($okM -and (-not [string]::IsNullOrEmpty($TitleF)) -and ($nm.ToLower().IndexOf($TitleF.ToLower()) -lt 0)) { $okM = $false }
          if ($okM -and (-not [string]::IsNullOrEmpty($TextF)) -and (("$nm $aid").ToLower().IndexOf($TextF.ToLower()) -lt 0)) { $okM = $false }
          if ($okM -and (-not [string]::IsNullOrEmpty($PathStr))) {
            $found.Add(@{ El = $El; Path = $PathStr })
          }
          if ($D -ge $MaxDepth -or $found.Count -ge $MaxRes) { return }
          $ch = $walker.GetFirstChild($El)
          $idx = 0
          while ($null -ne $ch -and $found.Count -lt $MaxRes) {
            $cp = if ([string]::IsNullOrEmpty($PathStr)) { "$idx" } else { "$PathStr.$idx" }
            Walk $ch $cp ($D + 1)
            $ch = $walker.GetNextSibling($ch)
            $idx++
          }
        }
        Walk $RootEl "" 0
        return ,$found.ToArray()
      }

      switch ($sub) {
        "tree" {
          $maxD = [int](Get-Flag $P "depth" 5)
          $maxN = [int](Get-Flag $P "max-nodes" 300)
          $interOnly = Has-Flag $P "interactive"
          $interTypes = @("Button","Edit","Document","CheckBox","RadioButton","ComboBox","MenuItem","Hyperlink","TabItem","ListItem","Slider")
          $nodes = New-Object System.Collections.Generic.List[object]
          function WalkTree($El, [string]$PathStr, [int]$D) {
            if ($nodes.Count -ge $maxN -or $null -eq $El) { return }
            $ct = $El.Current.ControlType.ProgrammaticName.Replace("ControlType.", "")
            if ((-not $interOnly) -or ($interTypes -contains $ct)) {
              $n = Serialize-UiaNode $El $(if ([string]::IsNullOrEmpty($PathStr)) { "root" } else { $PathStr })
              $n["depth"] = $D
              $nodes.Add($n)
            }
            if ($D -ge $maxD -or $nodes.Count -ge $maxN) { return }
            $ch = $walker.GetFirstChild($El)
            $idx = 0
            while ($null -ne $ch -and $nodes.Count -lt $maxN) {
              $cp = if ([string]::IsNullOrEmpty($PathStr)) { "$idx" } else { "$PathStr.$idx" }
              WalkTree $ch $cp ($D + 1)
              $ch = $walker.GetNextSibling($ch)
              $idx++
            }
          }
          WalkTree $root "" 0
          Write-Ok @{ app = $root.Current.Name; pid = $root.Current.ProcessId; count = $nodes.Count; truncated = ($nodes.Count -ge $maxN); nodes = $nodes.ToArray() }
        }
        "find" {
          $matches = Find-UiaNodes $root (Get-Flag $P "role" "") (Get-Flag $P "title" "") (Get-Flag $P "text" "") ([int](Get-Flag $P "depth" 8)) ([int](Get-Flag $P "max-results" 30))
          $ser = @($matches | ForEach-Object { Serialize-UiaNode $_.El $_.Path })
          Write-Ok @{ app = $root.Current.Name; pid = $root.Current.ProcessId; count = $ser.Count; matches = $ser }
        }
        "action" {
          $pathStr = Get-Flag $P "path" $null
          $targetEl = $null; $targetPath = ""
          if (-not [string]::IsNullOrEmpty($pathStr)) {
            $targetEl = Resolve-ByPath $root $pathStr; $targetPath = $pathStr
          } else {
            $idx = [int](Get-Flag $P "index" 0)
            $m = Find-UiaNodes $root (Get-Flag $P "role" "") (Get-Flag $P "title" "") (Get-Flag $P "text" "") ([int](Get-Flag $P "depth" 8)) ($idx + 1)
            if ($idx -lt $m.Count) { $targetEl = $m[$idx].El; $targetPath = $m[$idx].Path }
          }
          if ($null -eq $targetEl) { Write-Fail "NOT_FOUND" "Target UIAutomation element not found" }
          $ser = Serialize-UiaNode $targetEl $targetPath
          $pat = $null
          if ($targetEl.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pat)) {
            $pat.Invoke()
            Write-Ok @{ action = "Invoke"; element = $ser }
          } elseif ($targetEl.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pat)) {
            $pat.Toggle()
            Write-Ok @{ action = "Toggle"; element = $ser }
          } elseif ($targetEl.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pat)) {
            $pat.Select()
            Write-Ok @{ action = "Select"; element = $ser }
          } else {
            Write-Fail "AX_ACTION_FAILED" "Element does not support Invoke/Toggle/Select pattern" @{ element = $ser }
          }
        }
        "set" {
          $val = if (Has-Flag $P "stdin") { Read-StdinText } else { Get-Flag $P "value" "" }
          $pathStr = Get-Flag $P "path" $null
          $targetEl = $null; $targetPath = ""
          if (-not [string]::IsNullOrEmpty($pathStr)) {
            $targetEl = Resolve-ByPath $root $pathStr; $targetPath = $pathStr
          } else {
            $idx = [int](Get-Flag $P "index" 0)
            $m = Find-UiaNodes $root (Get-Flag $P "role" "") (Get-Flag $P "title" "") (Get-Flag $P "text" "") ([int](Get-Flag $P "depth" 8)) ($idx + 1)
            if ($idx -lt $m.Count) { $targetEl = $m[$idx].El; $targetPath = $m[$idx].Path }
          }
          if ($null -eq $targetEl) { Write-Fail "NOT_FOUND" "Target UIAutomation element not found" }
          if (Has-Flag $P "focus") { try { $targetEl.SetFocus() } catch {} }
          $vp = $null
          if (-not $targetEl.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
            Write-Fail "AX_SET_FAILED" "Element does not support ValuePattern" @{ element = (Serialize-UiaNode $targetEl $targetPath) }
          }
          $vp.SetValue($val)
          Write-Ok @{ set = $true; element = (Serialize-UiaNode $targetEl $targetPath) }
        }
        default { Write-Fail "INVALID_ARGS" "Unknown ax subcommand: $sub" }
      }
    }

    "ocr" {
      $imagePath = Get-Flag $P "image" $null
      if ([string]::IsNullOrEmpty($imagePath) -or (-not (Test-Path $imagePath))) {
        Write-Fail "FILE_ERROR" "Image not found: $imagePath"
      }
      $img = [System.Drawing.Image]::FromFile($imagePath)
      $imgW = [double]$img.Width; $imgH = [double]$img.Height
      $img.Dispose()
      $ox = [double](Get-Flag $P "origin-x" 0)
      $oy = [double](Get-Flag $P "origin-y" 0)
      $lw = [double](Get-Flag $P "logical-width" $imgW)
      $lh = [double](Get-Flag $P "logical-height" $imgH)
      $sx = if ($imgW -gt 0) { $lw / $imgW } else { 1.0 }
      $sy = if ($imgH -gt 0) { $lh / $imgH } else { 1.0 }

      # Built-in Windows 10/11 WinRT Windows.Media.Ocr
      Add-Type -AssemblyName System.Runtime.WindowsRuntime
      [void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
      [void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
      [void][Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]

      $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
      })[0]
      function Await-WinRt($WinRtOp, [Type]$ResultType) {
        $netTask = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtOp))
        $netTask.Wait(-1) | Out-Null
        return $netTask.Result
      }

      $fullPath = (Resolve-Path $imagePath).Path
      $sFile = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($fullPath)) ([Windows.Storage.StorageFile])
      $stream = Await-WinRt ($sFile.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
      $decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $softBmp = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
      if ($null -eq $engine) {
        Write-Fail "OCR_ERROR" "WinRT OcrEngine unavailable for current Windows language pack"
      }
      $ocrRes = Await-WinRt ($engine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])
      $stream.Dispose()

      $items = @()
      foreach ($line in $ocrRes.Lines) {
        if ($line.Words.Count -eq 0) { continue }
        $minX = [double]::MaxValue; $minY = [double]::MaxValue; $maxR = 0.0; $maxB = 0.0
        foreach ($w in $line.Words) {
          $r = $w.BoundingRect
          if ($r.X -lt $minX) { $minX = $r.X }
          if ($r.Y -lt $minY) { $minY = $r.Y }
          if (($r.X + $r.Width) -gt $maxR) { $maxR = $r.X + $r.Width }
          if (($r.Y + $r.Height) -gt $maxB) { $maxB = $r.Y + $r.Height }
        }
        $x = $ox + $minX * $sx
        $y = $oy + $minY * $sy
        $bw = ($maxR - $minX) * $sx
        $bh = ($maxB - $minY) * $sy
        $items += @{
          text = [string]$line.Text
          confidence = 0.9
          x = [Math]::Round($x, 1)
          y = [Math]::Round($y, 1)
          width = [Math]::Round($bw, 1)
          height = [Math]::Round($bh, 1)
          centerX = [Math]::Round($x + $bw / 2.0, 1)
          centerY = [Math]::Round($y + $bh / 2.0, 1)
        }
      }
      Write-Ok @{
        imageWidth = [int]$imgW
        imageHeight = [int]$imgH
        logicalBounds = @{ x = $ox; y = $oy; width = $lw; height = $lh }
        count = $items.Count
        text = [string]$ocrRes.Text
        items = $items
      }
    }

    default { Write-Fail "INVALID_ARGS" "Unknown command: $Domain" }
  }
} catch {
  Write-Fail "WIN32_BRIDGE_ERROR" $_.Exception.Message
}
