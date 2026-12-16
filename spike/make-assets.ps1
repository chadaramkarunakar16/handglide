# Draws fake desktop screens (no real screen is captured) and speaks the commands into wav files (nothing is played).
Add-Type -AssemblyName System.Drawing, System.Speech
$out = Join-Path $PSScriptRoot 'out'
New-Item -ItemType Directory -Force $out | Out-Null

$labels = 'Save', 'Send', 'Settings', 'Dark mode', 'Export', 'Search', 'New file', 'Share'
$rand = New-Object System.Random 7
$cases = @()
for ($n = 0; $n -lt 6; $n++) {
    $bmp = New-Object System.Drawing.Bitmap 1280, 720
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear([System.Drawing.Color]::FromArgb(245, 246, 248))
    $font = New-Object System.Drawing.Font 'Segoe UI', 12
    $fmt = New-Object System.Drawing.StringFormat
    $fmt.Alignment = 'Center'; $fmt.LineAlignment = 'Center'
    $g.FillRectangle([System.Drawing.Brushes]::White, 0, 0, 1280, 56)
    $g.DrawString('Project notes', $font, [System.Drawing.Brushes]::Black, 24, 18)
    # one button per grid cell, so none overlap
    $cells = 0..15 | Sort-Object { $rand.Next() } | Select-Object -First $labels.Count
    $boxes = @{}
    for ($i = 0; $i -lt $labels.Count; $i++) {
        $x = ($cells[$i] % 4) * 300 + 60 + $rand.Next(0, 100)
        $y = [Math]::Floor($cells[$i] / 4) * 150 + 90 + $rand.Next(0, 70)
        $r = New-Object System.Drawing.Rectangle $x, $y, 130, 38
        $g.FillRectangle([System.Drawing.Brushes]::White, $r)
        $g.DrawRectangle([System.Drawing.Pens]::SlateGray, $r)
        $g.DrawString($labels[$i], $font, [System.Drawing.Brushes]::Black, [System.Drawing.RectangleF]$r, $fmt)
        $boxes[$labels[$i]] = @($x, $y, 130, 38)
    }
    $g.Dispose()
    $bmp.Save((Join-Path $out "screen$n.jpg"), [System.Drawing.Imaging.ImageFormat]::Jpeg)
    $bmp.Dispose()
    $target = $labels[$rand.Next(0, $labels.Count)]
    $cases += @{ image = "screen$n.jpg"; audio = "say$n.wav"; command = "Click the $target button."; box = $boxes[$target] }
}

$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo 16000, ([System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen), ([System.Speech.AudioFormat.AudioChannel]::Mono)
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
for ($n = 0; $n -lt $cases.Count; $n++) {
    $voice.SetOutputToWaveFile((Join-Path $out "say$n.wav"), $format)
    $voice.Speak($cases[$n].command)
    $voice.SetOutputToNull()
}
$voice.Dispose()
[System.IO.File]::WriteAllText((Join-Path $out 'cases.json'), (ConvertTo-Json @($cases) -Depth 4))
"made $($cases.Count) cases"
