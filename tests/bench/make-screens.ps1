# Draws hard cases at a real 1920x1200: a browser toolbar with small icons, tabs, and a dense list. No real screen is captured.
param([string]$Out)
Add-Type -AssemblyName System.Drawing
New-Item -ItemType Directory -Force $Out | Out-Null
$W = 1920; $H = 1200
$cases = @()
$rand = New-Object System.Random 11
$icon = New-Object System.Drawing.Font 'Segoe MDL2 Assets', 12
$font = New-Object System.Drawing.Font 'Segoe UI', 11
$glyphs = [ordered]@{ 'Back' = 0xE72B; 'Forward' = 0xE72A; 'Reload' = 0xE72C; 'Home' = 0xE80F; 'Bookmark this page' = 0xE734; 'Downloads' = 0xE896; 'Extensions' = 0xEA86; 'Settings' = 0xE713 }
$xs = @{ 'Back' = 16; 'Forward' = 52; 'Reload' = 88; 'Home' = 124; 'Bookmark this page' = 1700; 'Downloads' = 1748; 'Extensions' = 1796; 'Settings' = 1868 }
$rows = 'Invoice 1042', 'Invoice 1043', 'Invoice 1044', 'Invoice 1045', 'Invoice 1046', 'Invoice 1047', 'Invoice 1048', 'Invoice 1049'
for ($n = 0; $n -lt 3; $n++) {
    $bmp = New-Object System.Drawing.Bitmap $W, $H
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.TextRenderingHint = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::White)
    $g.FillRectangle((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(222, 225, 230))), 0, 0, $W, 44)
    $g.FillRectangle((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(245, 246, 247))), 0, 44, $W, 48)
    $tabs = 'Inbox', 'Reports', 'Calendar', 'Notes'
    $boxes = @{}
    for ($i = 0; $i -lt 4; $i++) {
        $x = 12 + $i * 230
        $g.FillRectangle([System.Drawing.Brushes]::White, $x, 8, 222, 36)
        $g.DrawString($tabs[$i], $font, [System.Drawing.Brushes]::Black, $x + 12, 16)
        $g.DrawString([string][char]0xE8BB, (New-Object System.Drawing.Font 'Segoe MDL2 Assets', 8), [System.Drawing.Brushes]::Black, $x + 196, 20)
        $boxes["the close button of the $($tabs[$i]) tab"] = @(($x + 190), 14, 24, 24)
        $boxes["the $($tabs[$i]) tab"] = @($x, 8, 180, 36)
    }
    foreach ($name in $glyphs.Keys) {
        $g.DrawString([string][char]$glyphs[$name], $icon, [System.Drawing.Brushes]::Black, $xs[$name] + 6, 58)
        $boxes["the $name button in the browser toolbar"] = @($xs[$name], 52, 32, 32)
    }
    $g.FillRectangle([System.Drawing.Brushes]::White, 170, 52, 1500, 32)
    $g.DrawString('https://example.com/invoices', $font, [System.Drawing.Brushes]::Black, 184, 58)
    for ($r = 0; $r -lt $rows.Count; $r++) {
        $y = 150 + $r * 34
        $g.DrawString($rows[$r], $font, [System.Drawing.Brushes]::Black, 80, $y)
        $g.DrawString([string][char]0xE70F, $icon, [System.Drawing.Brushes]::DimGray, 1500, $y)
        $g.DrawString([string][char]0xE74D, $icon, [System.Drawing.Brushes]::DimGray, 1536, $y)
        $boxes["the edit (pencil) icon on the $($rows[$r]) row"] = @(1494, ($y - 4), 30, 30)
    }
    $g.Dispose()
    $bmp.Save((Join-Path $Out "screen$n.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    $wanted = @('the Reload button in the browser toolbar', 'the Forward button in the browser toolbar', 'the Back button in the browser toolbar', 'the Extensions button in the browser toolbar')
    $wanted += @($boxes.Keys | Where-Object { $wanted -notcontains $_ } | Sort-Object { $rand.Next() } | Select-Object -First 4)
    foreach ($t in $wanted) { $cases += @{ image = "screen$n.png"; command = "Click $t."; box = $boxes[$t] } }
}
[System.IO.File]::WriteAllText((Join-Path $Out 'cases.json'), (ConvertTo-Json @($cases) -Depth 4))
"made $($cases.Count) cases"
