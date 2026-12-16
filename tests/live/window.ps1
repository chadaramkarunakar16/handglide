# A full-screen test window: it covers everything, so the pictures sent to the model show only this.
# It logs what happens to the log file and closes itself after -Seconds.
param([string]$Log, [int]$Seconds = 120)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Test -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[void][Test.Win]::SetProcessDPIAware()
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$form = New-Object System.Windows.Forms.Form
$form.Text = 'HandGlide test window'; $form.FormBorderStyle = 'None'; $form.StartPosition = 'Manual'; $form.Bounds = $bounds
$form.TopMost = $true; $form.BackColor = [System.Drawing.Color]::FromArgb(245, 246, 248); $form.AutoScaleMode = 'None'
$form.Font = New-Object System.Drawing.Font 'Segoe UI', 14
function Note($t) { [System.IO.File]::AppendAllText($Log, "$t`r`n") }
$title = New-Object System.Windows.Forms.Label
$title.Text = 'HandGlide test window - closes by itself. Do not touch the mouse.'; $title.AutoSize = $true; $title.Location = '60,200'
$form.Controls.Add($title)
$x = 60
foreach ($name in 'Export', 'Delete', 'Refresh') {
    $b = New-Object System.Windows.Forms.Button
    $b.Text = $name; $b.Size = '220,70'; $b.Location = New-Object System.Drawing.Point $x, 300; $b.BackColor = 'White'
    $b.Add_Click({ Note "clicked $($this.Text)" })
    $form.Controls.Add($b); $x += 300
}
$label = New-Object System.Windows.Forms.Label
$label.Text = 'Name'; $label.AutoSize = $true; $label.Location = '60,430'
$form.Controls.Add($label)
$box = New-Object System.Windows.Forms.TextBox
$box.Location = '60,470'; $box.Width = 520
$box.Add_TextChanged({ Note "text $($this.Text)" })
$form.Controls.Add($box)
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = $Seconds * 1000
$timer.Add_Tick({ $form.Close() })
$timer.Start()
$form.Add_MouseDown({ param($s, $e) Note "mousedown $($e.X),$($e.Y)" })
$title.Add_MouseDown({ param($s, $e) Note "mousedown on title" })
$form.Add_Shown({ $form.Activate(); Note 'ready' })
[System.Windows.Forms.Application]::Run($form)
