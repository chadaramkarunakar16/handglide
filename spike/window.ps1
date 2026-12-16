# A test window of our own: saves a picture of itself (not of the screen), clicks the point it is told to,
# records which button received the click, puts the mouse back and closes. Closes by itself after 40 s.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Spike -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
[DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(System.Drawing.Point p);
[DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
'@ -ReferencedAssemblies System.Drawing
[void][Spike.Win]::SetProcessDPIAware()
$out = Join-Path $PSScriptRoot 'out\window'
New-Item -ItemType Directory -Force $out | Out-Null
Remove-Item (Join-Path $out '*') -ErrorAction SilentlyContinue

$form = New-Object System.Windows.Forms.Form
$form.FormBorderStyle = 'None'; $form.StartPosition = 'CenterScreen'; $form.TopMost = $true
$form.ClientSize = New-Object System.Drawing.Size 1280, 720
$form.AutoScaleMode = 'None'
$form.BackColor = [System.Drawing.Color]::FromArgb(245, 246, 248)
$form.Text = 'HandGlide test window'
$title = New-Object System.Windows.Forms.Label
$title.Text = 'HandGlide test window - closes by itself'; $title.AutoSize = $true; $title.Location = '24,18'
$form.Controls.Add($title)
$places = @{ 'Save' = '120,120'; 'Send' = '900,180'; 'Settings' = '420,300'; 'Export' = '760,470'; 'Share' = '200,560'; 'Search' = '1040,600' }
foreach ($name in $places.Keys) {
    $b = New-Object System.Windows.Forms.Button
    $b.Text = $name; $b.Size = '130,38'; $b.Location = $places[$name]; $b.BackColor = 'White'
    $b.Add_Click({ [System.IO.File]::WriteAllText((Join-Path $out 'clicked.txt'), $this.Text); $script:closeAt = (Get-Date).AddMilliseconds(400) })
    $form.Controls.Add($b)
}

$born = Get-Date
$script:closeAt = $born.AddSeconds(40)
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 50
$timer.Add_Tick({
    $ready = Join-Path $out 'shot.jpg'
    if (-not (Test-Path $ready)) {
        $bmp = New-Object System.Drawing.Bitmap 1280, 720
        $form.DrawToBitmap($bmp, (New-Object System.Drawing.Rectangle 0, 0, 1280, 720))
        $bmp.Save("$ready.tmp", [System.Drawing.Imaging.ImageFormat]::Jpeg)
        $bmp.Dispose()
        Move-Item "$ready.tmp" $ready
    }
    $ask = Join-Path $out 'click.txt'
    if (Test-Path $ask) {
        $p = (Get-Content $ask) -split ','
        Remove-Item $ask
        $at = $form.PointToScreen((New-Object System.Drawing.Point ([int]$p[0]), ([int]$p[1])))
        # never click anything that is not this window
        if ([Spike.Win]::GetAncestor([Spike.Win]::WindowFromPoint($at), 2) -eq $form.Handle) {
            $was = [System.Windows.Forms.Cursor]::Position
            [void][Spike.Win]::SetCursorPos($at.X, $at.Y)
            [Spike.Win]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero)
            [Spike.Win]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
            Start-Sleep -Milliseconds 80
            [void][Spike.Win]::SetCursorPos($was.X, $was.Y)
            $script:closeAt = (Get-Date).AddSeconds(2)
        } else {
            [System.IO.File]::WriteAllText((Join-Path $out 'clicked.txt'), 'REFUSED: another window was in the way')
            $script:closeAt = Get-Date
        }
    }
    if ((Get-Date) -gt $script:closeAt) { $timer.Stop(); $form.Close() }
})
$timer.Start()
[System.Windows.Forms.Application]::Run($form)
