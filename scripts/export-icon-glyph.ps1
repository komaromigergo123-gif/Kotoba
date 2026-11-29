# Convert the installed Japanese Meiryo Bold glyph to vector geometry.
# No font file is copied or needed at runtime.
Add-Type -AssemblyName System.Drawing
$glyph = New-Object System.Drawing.Drawing2D.GraphicsPath
$family = New-Object System.Drawing.FontFamily('Meiryo')
$glyph.AddString([string][char]0x8A00, $family, [int][System.Drawing.FontStyle]::Bold, 400, [System.Drawing.PointF]::new(0, 0), [System.Drawing.StringFormat]::GenericTypographic)
$bounds = $glyph.GetBounds()
$scale = 280 / [Math]::Max($bounds.Width, $bounds.Height)
$transform = [System.Drawing.Drawing2D.Matrix]::new()
$transform.Translate([single](256 - $bounds.Width * $scale / 2), [single](256 - $bounds.Height * $scale / 2))
$transform.Scale([single]$scale, [single]$scale)
$transform.Translate(-$bounds.X, -$bounds.Y)
$glyph.Transform($transform)
$points = $glyph.PathPoints
$types = $glyph.PathTypes
$path = [System.Text.StringBuilder]::new()
$culture = [System.Globalization.CultureInfo]::InvariantCulture
function Pair($point) { return $point.X.ToString('0.###', $culture) + ' ' + $point.Y.ToString('0.###', $culture) }
for ($i = 0; $i -lt $points.Length; $i++) {
  $kind = $types[$i] -band 7
  if ($kind -eq 0) { [void]$path.Append('M' + (Pair $points[$i])) }
  elseif ($kind -eq 1) { [void]$path.Append('L' + (Pair $points[$i])) }
  elseif ($kind -eq 3) {
    [void]$path.Append('C' + (Pair $points[$i]) + ' ' + (Pair $points[$i+1]) + ' ' + (Pair $points[$i+2]))
    $i += 2
  }
  if ($types[$i] -band 128) { [void]$path.Append('Z') }
}
$svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><!-- U+8A00, Meiryo Bold Japanese glyph converted to outlines. --><rect width="512" height="512" fill="#101016"/><path fill="#a18af5" fill-rule="evenodd" d="' + $path.ToString() + '"/></svg>'
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot '../public/icon.svg'), $svg + "`n", [System.Text.UTF8Encoding]::new($false))
$glyph.Dispose()
$family.Dispose()
$transform.Dispose()
