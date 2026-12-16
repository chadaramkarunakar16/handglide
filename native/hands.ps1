# HandGlide's hands: moves the mouse, clicks, types and arranges windows when the app asks, and nothing else.
# One JSON command per line on stdin, one JSON reply per line on stdout. Pressing Esc twice sends {"event":"esc"}.
# It decides nothing: the safety rules live in the app (src/core).
param([int]$OwnPid = 0)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms, UIAutomationClient, UIAutomationTypes, WindowsBase

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class Hands {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hgt, uint flags);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);

  public static uint Own;
  // what the user themselves did (left click, right click, Enter), counted so a walkthrough can carry on
  public static volatile int Clicks, ClickX, ClickY;
  static volatile bool ours;                 // we are injecting input: do not mistake it for the user
  static int lastX = -1, lastY = -1;
  static IntPtr lastOther = IntPtr.Zero;     // the last window in front that is not HandGlide
  public static readonly object Out = new object();
  public static void Line(string s) { lock (Out) { Console.Out.WriteLine(s); Console.Out.Flush(); } }

  static uint PidOf(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  static string Title(IntPtr h) { StringBuilder t = new StringBuilder(512); GetWindowText(h, t, 512); return t.ToString(); }
  static string Program(IntPtr h) { try { return System.Diagnostics.Process.GetProcessById((int)PidOf(h)).ProcessName; } catch { return ""; } }
  static bool Cloaked(IntPtr h) { int c; DwmGetWindowAttribute(h, 14, out c, 4); return c != 0; }

  // Watches, all the time, for Esc twice within a second and for which window the user was last in.
  public static void Watch() {
    Thread th = new Thread(delegate() {
      bool was = false; long first = 0; bool heldL = false, heldR = false, heldE = false;
      while (true) {
        bool down = !ours && (GetAsyncKeyState(0x1B) & 0x8000) != 0;
        if (down && !was) {
          long now = Environment.TickCount;
          if (first != 0 && now - first < 1000) { Line("{\"event\":\"esc\"}"); first = 0; } else first = now;
        }
        was = down;
        // a touchpad tap can be over between two looks: the low bit says a button went down since the last one
        short sl = GetAsyncKeyState(0x01), sr = GetAsyncKeyState(0x02), se = GetAsyncKeyState(0x0D);
        bool l = !ours && (sl & 0x8000) != 0, r = !ours && (sr & 0x8000) != 0, e = !ours && (se & 0x8000) != 0;
        bool tap = !ours && ((!l && !heldL && (sl & 1) != 0) || (!r && !heldR && (sr & 1) != 0));
        if (tap || (l && !heldL) || (r && !heldR) || (e && !heldE)) { POINT at; GetCursorPos(out at); ClickX = at.X; ClickY = at.Y; Clicks++; }
        heldL = l; heldR = r; heldE = e;
        IntPtr f = GetForegroundWindow();
        if (f != IntPtr.Zero && PidOf(f) != Own) lastOther = f;
        Thread.Sleep(30);
      }
    });
    th.IsBackground = true; th.Start();
  }

  // HandGlide's bar has the keyboard after the user types a request: give it back before pressing any key.
  public static void GiveBack() {
    IntPtr f = GetForegroundWindow();
    if (f != IntPtr.Zero && PidOf(f) != Own) return;
    IntPtr back = Other();
    if (back != IntPtr.Zero) Bring(back);
  }

  [DllImport("user32.dll", EntryPoint = "GetWindowLong")] static extern int Style(IntPtr h, int index);
  // The window the user was working in. A helper started while the bar already had the keyboard has not seen one,
  // so take the topmost ordinary window instead.
  static IntPtr Other() {
    if (lastOther != IntPtr.Zero && IsWindow(lastOther) && IsWindowVisible(lastOther) && !IsIconic(lastOther)) return lastOther;
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || IsIconic(h) || Cloaked(h) || PidOf(h) == Own) return true;
      string t = Title(h); if (t.Length == 0 || t == "Program Manager") return true;
      if ((Style(h, -20) & (0x80 | 0x08000000)) != 0) return true;   // tool windows and ones that never take the keyboard
      found = h; return false;
    }, IntPtr.Zero);
    return found;
  }
  static void Bring(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    ours = true;
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);   // a tap on Alt lets this window take the front
    SetForegroundWindow(h);
    Thread.Sleep(120); ours = false;
  }

  public static bool Focus(long h) {
    IntPtr w = new IntPtr(h);
    if (GetForegroundWindow() != w) Bring(w);
    return GetForegroundWindow() == w;
  }

  public static bool Down(int[] keys) { foreach (int k in keys) if ((GetAsyncKeyState(k) & 0x8000) == 0) return false; return keys.Length > 0; }
  public static int[] Cursor() { POINT p; GetCursorPos(out p); return new int[] { p.X, p.Y }; }
  public static void Rebase() { POINT p; GetCursorPos(out p); lastX = p.X; lastY = p.Y; }
  public static bool UserMoved() {
    if (lastX < 0) return false;
    POINT p; GetCursorPos(out p);
    return Math.Abs(p.X - lastX) > 8 || Math.Abs(p.Y - lastY) > 8;
  }

  static void Send(INPUT i) { SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT))); }
  static INPUT Mouse(uint flags, uint data) { INPUT i = new INPUT(); i.type = 0; i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; return i; }
  static INPUT Key(ushort vk, ushort scan, uint flags) { INPUT i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; return i; }

  public static void MoveTo(int x, int y, int ms) {
    ours = true;
    try {
      POINT p; GetCursorPos(out p);
      int steps = ms <= 0 ? 1 : Math.Max(2, ms / 12);
      for (int s = 1; s <= steps; s++) {
        double t = (double)s / steps; t = t * t * (3 - 2 * t);
        SetCursorPos((int)(p.X + (x - p.X) * t), (int)(p.Y + (y - p.Y) * t));
        Send(Mouse(0x0001, 0));   // a move of nothing: apps that read input, not the pointer, see the drag
        if (steps > 1) Thread.Sleep(12);
      }
      SetCursorPos(x, y);
      Send(Mouse(0x0001, 0));
      lastX = x; lastY = y;
    } finally { ours = false; }
  }
  public static void Click(string button, int count) {
    ours = true;
    try {
      uint down = button == "right" ? 0x0008u : 0x0002u, up = button == "right" ? 0x0010u : 0x0004u;
      for (int n = 0; n < count; n++) { Send(Mouse(down, 0)); Thread.Sleep(30); Send(Mouse(up, 0)); Thread.Sleep(60); }
    } finally { ours = false; }
  }
  public static void Drag(int x1, int y1, int x2, int y2, int ms) {
    MoveTo(x1, y1, ms); ours = true;
    try { Send(Mouse(0x0002, 0)); Thread.Sleep(80); } finally { ours = false; }
    MoveTo(x2, y2, Math.Max(ms, 300)); ours = true;
    try { Thread.Sleep(80); Send(Mouse(0x0004, 0)); } finally { ours = false; }
  }
  public static void Scroll(int notches) {
    ours = true;
    try { Send(Mouse(0x0800, (uint)(notches * 120))); } finally { ours = false; }
  }
  public static void TypeText(string text) {
    ours = true;
    try {
      foreach (char c in text) {
        Send(Key(0, c, 0x0004)); Send(Key(0, c, 0x0004 | 0x0002));
        Thread.Sleep(22);   // slow enough that no letter is lost
      }
    } finally { ours = false; }
  }
  public static void Press(ushort[] mods, ushort vk) {
    ours = true;
    try {
      foreach (ushort m in mods) Send(Key(m, 0, 0));
      Send(Key(vk, 0, 0)); Thread.Sleep(30); Send(Key(vk, 0, 0x0002));
      for (int i = mods.Length - 1; i >= 0; i--) Send(Key(mods[i], 0, 0x0002));
      Thread.Sleep(40);   // let Watch see that an Esc of ours is over
    } finally { ours = false; }
  }

  // The first protected word in the title of any window you can see, or "".
  public static string Protected(string[] terms) {
    string hit = "";
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || IsIconic(h) || Cloaked(h) || PidOf(h) == Own) return true;
      string title = Title(h).ToLower(); if (title.Length == 0) return true;
      foreach (string w in terms) if (w.Length > 1 && title.Contains(w)) { hit = w; return false; }
      return true;
    }, IntPtr.Zero);
    return hit;
  }
  public static string Front() { IntPtr h = GetForegroundWindow(); if (h == IntPtr.Zero || PidOf(h) == Own) h = Other(); if (h == IntPtr.Zero) return "";
    StringBuilder c = new StringBuilder(64); GetClassName(h, c, 64); string k = c.ToString();
    return k == "ConsoleWindowClass" || k == "CASCADIA_HOSTING_WINDOW_CLASS" ? "console" : Program(h); }

  // A program often opens its window behind the others: find it by name and bring it forward.
  public static bool BringByPid(uint pid, int waitMs) {
    int end = Environment.TickCount + waitMs;
    do {
      IntPtr found = IntPtr.Zero;
      EnumWindows(delegate(IntPtr h, IntPtr l) {
        if (!IsWindowVisible(h) || Cloaked(h) || PidOf(h) != pid || Title(h).Length == 0) return true;
        found = h; return false;
      }, IntPtr.Zero);
      if (found != IntPtr.Zero) { Bring(found); return true; }
      Thread.Sleep(150);
    } while (Environment.TickCount < end);
    return false;
  }

  public static string BringByName(string name, int waitMs) {
    int end = Environment.TickCount + waitMs;
    do {
      IntPtr found = IntPtr.Zero; string title = "";
      EnumWindows(delegate(IntPtr h, IntPtr l) {
        if (!IsWindowVisible(h) || Cloaked(h) || PidOf(h) == Own) return true;
        string t = Title(h); if (t.Length == 0) return true;
        if (t.ToLower().Contains(name) || Program(h).ToLower().Contains(name)) { found = h; title = t; return false; }
        return true;
      }, IntPtr.Zero);
      if (found != IntPtr.Zero) { Bring(found); return title; }
      Thread.Sleep(150);
    } while (Environment.TickCount < end);
    return "";
  }

  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  public static uint PidAtPoint(int x, int y) { POINT p; p.X = x; p.Y = y; IntPtr h = WindowFromPoint(p); return h == IntPtr.Zero ? 0 : PidOf(GetAncestor(h, 2)); }
  public static uint PidInFront() { IntPtr h = GetForegroundWindow(); return h == IntPtr.Zero ? 0 : PidOf(h); }
  public static IntPtr RootAt(int x, int y) {
    POINT p; p.X = x; p.Y = y;
    IntPtr h = WindowFromPoint(p);
    h = h == IntPtr.Zero ? h : GetAncestor(h, 2);
    return h != IntPtr.Zero && PidOf(h) == Own ? IntPtr.Zero : h;
  }

  public static string Place(string how, int wx, int wy, int ww, int wh) {
    GiveBack();
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero || PidOf(h) == Own) return "there is no window to move";
    if (how == "minimize") { ShowWindow(h, 6); return ""; }
    if (how == "full") { ShowWindow(h, 3); return ""; }
    int x = wx, y = wy, w = ww, hh = wh;
    switch (how) {
      case "left": w = ww / 2; break;
      case "right": x = wx + ww / 2; w = ww / 2; break;
      case "top": hh = wh / 2; break;
      case "bottom": y = wy + wh / 2; hh = wh / 2; break;
      case "top-left": w = ww / 2; hh = wh / 2; break;
      case "top-right": x = wx + ww / 2; w = ww / 2; hh = wh / 2; break;
      case "bottom-left": y = wy + wh / 2; w = ww / 2; hh = wh / 2; break;
      case "bottom-right": x = wx + ww / 2; y = wy + wh / 2; w = ww / 2; hh = wh / 2; break;
      case "center": w = ww * 6 / 10; hh = wh * 7 / 10; x = wx + (ww - w) / 2; y = wy + (wh - hh) / 2; break;
      default: return "that is not a place for a window";
    }
    ShowWindow(h, 9);
    SetWindowPos(h, IntPtr.Zero, x, y, w, hh, 0x0004 | 0x0010);
    return "";
  }
}
"@

[void][Hands]::SetProcessDPIAware()
[Hands]::Own = [uint32]$OwnPid

$vk = @{
  enter = 0x0D; tab = 0x09; esc = 0x1B; space = 0x20; backspace = 0x08; delete = 0x2E; home = 0x24; end = 0x23
  pageup = 0x21; pagedown = 0x22; left = 0x25; up = 0x26; right = 0x27; down = 0x28; win = 0x5B; plus = 0xBB; minus = 0xBD
  f1 = 0x70; f2 = 0x71; f3 = 0x72; f4 = 0x73; f5 = 0x74; f6 = 0x75; f7 = 0x76; f8 = 0x77; f9 = 0x78; f10 = 0x79; f11 = 0x7A; f12 = 0x7B
}
$mod = @{ ctrl = 0x11; shift = 0x10; alt = 0x12 }
$apps = $null
$A = [System.Windows.Automation.AutomationElement]
# every visible element: ordinary Windows programs report their buttons as plain panes, so asking by type would miss them
$visible = New-Object System.Windows.Automation.PropertyCondition($A::IsOffscreenProperty, $false)

# Typing with nothing to receive it turns into shortcuts, or goes nowhere, and looks as if it worked.
function CanType {
  if ([Hands]::Front() -eq "console") { return $true }
  try {
    $f = $A::FocusedElement
    if ($null -eq $f) { return $false }
    $kind = $f.Current.ControlType
    # lists and cells take typed letters to pick or fill in
    if ($kind -in [System.Windows.Automation.ControlType]::ComboBox, [System.Windows.Automation.ControlType]::List, [System.Windows.Automation.ControlType]::ListItem, [System.Windows.Automation.ControlType]::DataItem, [System.Windows.Automation.ControlType]::Spinner) { return $true }
    $p = $null
    if ($f.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { return -not $p.Current.IsReadOnly }
    if ($kind -eq [System.Windows.Automation.ControlType]::Edit) { return $true }
    return $kind -eq [System.Windows.Automation.ControlType]::Document -and $f.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$p)
  } catch { return $true }
}

# The named controls close to a point, read from the window that is there.
function Controls($x, $y) {
  $h = [Hands]::RootAt($x, $y)
  if ($h -eq [IntPtr]::Zero) { return @() }
  $cache = New-Object System.Windows.Automation.CacheRequest
  $cache.Add($A::NameProperty); $cache.Add($A::BoundingRectangleProperty)
  $scope = $cache.Activate()
  try { $found = $A::FromHandle($h).FindAll([System.Windows.Automation.TreeScope]::Descendants, $visible) } finally { $scope.Dispose() }
  $near = New-Object System.Collections.ArrayList
  foreach ($e in $found) {
    $r = $e.Cached.BoundingRectangle
    $name = $e.Cached.Name
    # whole panes, documents and windows are not things to click
    if (-not $name -or $r.IsEmpty -or $r.Width -lt 1 -or $r.Width -gt 900 -or $r.Height -gt 200) { continue }
    if ([Math]::Abs($r.X + $r.Width / 2 - $x) -gt 500 -or [Math]::Abs($r.Y + $r.Height / 2 - $y) -gt 250) { continue }
    if ($name.Length -gt 120) { $name = $name.Substring(0, 120) }
    [void]$near.Add(@{ name = $name; x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height })
    if ($near.Count -ge 150) { break }
  }
  return $near.ToArray()
}

# Live tests set this: the mouse and keyboard then work on those processes' windows and nowhere else.
$only = @($env:HANDGLIDE_ONLY_PID -split ',' | Where-Object { $_ } | ForEach-Object { [uint32]$_ })
function Fence($c) {
  if (-not $only.Count) { return }
  switch ($c.op) {
    { $_ -in "click", "scroll" } { if ([Hands]::PidAtPoint([int]$c.x, [int]$c.y) -notin $only) { throw "outside the test window" } }
    "drag" { if ([Hands]::PidAtPoint([int]$c.x, [int]$c.y) -notin $only -or [Hands]::PidAtPoint([int]$c.x2, [int]$c.y2) -notin $only) { throw "outside the test window" } }
    { $_ -in "type", "key" } { [Hands]::GiveBack(); if ([Hands]::PidInFront() -notin $only) { throw "the test window is not in front" } }
    "window" { [Hands]::GiveBack(); if ([Hands]::PidInFront() -notin $only) { throw "the test window is not in front" } }
    { $_ -in "app", "browser" } { throw "not allowed during a test" }
  }
}

function Reply($o) { [Hands]::Line(($o | ConvertTo-Json -Compress -Depth 4)) }

[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
[Hands]::Watch()
Reply @{ ready = $true }

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $id = 0
  try {
    $c = $line.TrimStart([char]0xFEFF) | ConvertFrom-Json
    $id = $c.id
    $r = @{ ok = $true }
    Fence $c
    switch ($c.op) {
      "screen" {
        $s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $r.left = $s.Left; $r.top = $s.Top; $r.width = $s.Width; $r.height = $s.Height
        $terms = [string[]]@($c.protect | Where-Object { $_ })
        $r.blocked = [Hands]::Protected($terms)
        $r.program = [Hands]::Front()
      }
      "rebase" { [Hands]::Rebase() }
      "controls" { $r.controls = @(Controls ([int]$c.x) ([int]$c.y)) }
      "moved" { $r.moved = [Hands]::UserMoved() }
      "cursor" { $p = [Hands]::Cursor(); $r.x = $p[0]; $r.y = $p[1] }
      "clicks" { $r.n = [Hands]::Clicks; $r.x = [Hands]::ClickX; $r.y = [Hands]::ClickY }
      "held" { $r.held = [Hands]::Down([int[]]@($c.keys)) }
      "click" { [Hands]::MoveTo([int]$c.x, [int]$c.y, [int]$c.ms); Start-Sleep -Milliseconds 40; [Hands]::Click([string]$c.button, [int]$c.count) }
      "drag" { [Hands]::Drag([int]$c.x, [int]$c.y, [int]$c.x2, [int]$c.y2, [int]$c.ms) }
      "scroll" { [Hands]::MoveTo([int]$c.x, [int]$c.y, [int]$c.ms); [Hands]::Scroll([int]$c.notches) }
      "type" { [Hands]::GiveBack(); if ([Hands]::PidInFront() -eq [uint32]$OwnPid) { throw "there is no window to type in: click where the text should go" }; if (-not (CanType)) { throw "no text box is selected, so nothing was typed: click where the text belongs (in a drawing program, pick the text tool and drag a box) and then type" }; [Hands]::TypeText([string]$c.text) }
      "key" {
        [Hands]::GiveBack()
        $mods = @(); foreach ($m in @($c.mods)) { if ($m) { $mods += [uint16]$mod[[string]$m] } }
        $name = [string]$c.key
        if ($vk.ContainsKey($name)) { $code = [uint16]$vk[$name] } elseif ($name -match '^[a-z0-9]$') { $code = [uint16][char]$name.ToUpper() } else { throw "unknown key $name" }
        [Hands]::Press([uint16[]]$mods, $code)
      }
      # Windows voice typing (Win+H), into HandGlide's own box. Only HandGlide asks for this, never the model.
      "dictate" {
        # a shortcut still held would turn Win+H into something else: wait for Ctrl, Shift, Alt, Space and Win to be let go
        for ($i = 0; $i -lt 200 -and @(0x11, 0x10, 0x12, 0x20, 0x5B | Where-Object { [Hands]::Down([int[]]@($_)) }).Count; $i++) { Start-Sleep -Milliseconds 50 }
        if (-not [Hands]::Focus([long]$c.window)) { throw "HandGlide's box could not be selected. Click it, then press Windows + H" }
        Start-Sleep -Milliseconds 120
        [Hands]::Press([uint16[]]@(0x5B), [uint16]0x48)
      }
      "app" {
        if ($null -eq $apps) { $apps = @(Get-StartApps) }
        $want = ([string]$c.name).ToLower()
        $hit = $apps | Where-Object { $_.Name.ToLower() -eq $want } | Select-Object -First 1
        if (-not $hit) { $hit = $apps | Where-Object { $_.Name.ToLower().StartsWith($want) } | Sort-Object { $_.Name.Length } | Select-Object -First 1 }
        if (-not $hit) { $hit = $apps | Where-Object { $_.Name.ToLower().Contains($want) } | Sort-Object { $_.Name.Length } | Select-Object -First 1 }
        if (-not $hit) { $r.ok = $false; $r.reason = "there is no installed program called $($c.name)" }
        else {
          Start-Process "shell:AppsFolder\$($hit.AppID)"
          $r.title = [Hands]::BringByName($hit.Name.ToLower(), 4000)
          $r.name = $hit.Name
        }
      }
      "browser" {
        $prog = (Get-ItemProperty "HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice" -ErrorAction SilentlyContinue).ProgId
        $name = switch -Wildcard ($prog) { "Chrome*" { "chrome" } "MSEdge*" { "msedge" } "Firefox*" { "firefox" } "Brave*" { "brave" } default { "" } }
        if ($c.name) { $name = @{ chrome = "chrome"; edge = "msedge"; firefox = "firefox"; brave = "brave" }[[string]$c.name] }
        Start-Sleep -Milliseconds 400
        if ($c.pid -and [Hands]::BringByPid([uint32]$c.pid, 3000)) {}
        elseif ($name) { [void][Hands]::BringByName($name, 2500) }
      }
      "window" {
        $w = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
        $why = [Hands]::Place([string]$c.how, $w.Left, $w.Top, $w.Width, $w.Height)
        if ($why) { $r.ok = $false; $r.reason = $why }
      }
      default { $r.ok = $false; $r.reason = "unknown command" }
    }
    $r.id = $id
    Reply $r
  } catch {
    Reply @{ id = $id; ok = $false; reason = $_.Exception.Message }
  }
}
