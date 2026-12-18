# Run from Windows PowerShell with an extracted, verified Node.js Windows x64 release.
param(
    [Parameter(Mandatory=$true)][string]$NodeFolder,
    [string]$OutputFolder
)
$ErrorActionPreference = 'Stop'
$source = Split-Path $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $source 'package.json') -Raw | ConvertFrom-Json).version
$runtime = (Resolve-Path -LiteralPath $NodeFolder).Path
$node = Join-Path $runtime 'node.exe'
$license = @('LICENSE','LICENSE.txt','LICENSE.rtf') | Where-Object { Test-Path -LiteralPath (Join-Path $runtime $_) } | Select-Object -First 1
if (!$license -or !(Test-Path -LiteralPath $node)) { throw 'Supply node.exe and its matching full LICENSE in NodeFolder.' }
$nodeVersion = & $node -p "process.arch==='x64' && process.platform==='win32' ? process.version : ''"
if (!$nodeVersion -or [version]$nodeVersion.TrimStart('v') -lt [version]'22.0.0') { throw 'Use a supported Node.js x64 release (22 or newer).' }
if (!$OutputFolder) { $OutputFolder = Join-Path $source ('artifacts\portable-' + (Get-Date -Format yyyyMMdd-HHmmss)) }
$build = (New-Item -ItemType Directory -Path $OutputFolder).FullName
$folder = Join-Path $build 'Downstream'
$app = Join-Path $folder 'app'
$null = New-Item -ItemType Directory -Path $folder,$app,(Join-Path $app 'tools'),(Join-Path $folder 'examples')
$utf8 = New-Object System.Text.UTF8Encoding($false)
function Write-DistributionFile([string]$Name,[string]$Contents) {
    [IO.File]::WriteAllText((Join-Path $folder $Name),$Contents,$utf8)
}
function Read-SourceFile([string]$Name) {
    return [IO.File]::ReadAllText((Join-Path $source $Name))
}
# Deliberately copy only runtime dependencies and the shipped examples.
foreach ($file in 'engine.js','style.css','sort-worker.js','server.cjs','encoder-setup.cjs','export-service.cjs','tools\ffmpeg-provenance.json') {
    Copy-Item -LiteralPath (Join-Path $source $file) -Destination (Join-Path $app $file)
}
foreach ($example in 'Advection','Color migration','Contours','Gravity','Incoming edges','Reconstruction','Three methods') {
    Copy-Item -LiteralPath (Join-Path $source "examples\$example.downstream") -Destination (Join-Path $folder 'examples')
}
Copy-Item -LiteralPath $node -Destination $app
$notice = if ($license -eq 'LICENSE.rtf') { 'Node-LICENSE.rtf' } else { 'Node-LICENSE.txt' }
Copy-Item -LiteralPath (Join-Path $runtime $license) -Destination (Join-Path $app $notice)
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'tray-server.cjs') -Destination $app
$html = (Read-SourceFile 'index.html').Replace('Downstream Dev','Downstream').Replace('<span>DEV</span>',"<span>BETA $version</span>")
$html = $html.Replace('Keep Start Downstream.cmd running.', 'Keep Downstream running in the system tray.').Replace('<code>tools</code> beside the Downstream launcher','<code>app\tools</code> in the Downstream folder')
Write-DistributionFile 'app\index.html' $html
$js = (Read-SourceFile 'app.js').Replace('Keep Start Downstream Dev.cmd running; if it is running, check the firewall.', 'Start Downstream.exe again or check the firewall.').Replace('Downstream Dev','Downstream').Replace("'tools/'+info.directory","'app/tools/'+info.directory")
Write-DistributionFile 'app\app.js' $js
$guide = Read-SourceFile 'README.md'
$guide = $guide.Substring($guide.IndexOf('## First run and privacy')).Split([string[]]@('## Checks'),[StringSplitOptions]::None)[0]
$guide = $guide.Replace('tools\ffmpeg-','app\tools\ffmpeg-').Replace('tools/ffmpeg-provenance','app/tools/ffmpeg-provenance').Replace('tools` folder','app\tools` folder').Replace('`.exports/', '`app/.exports/')
Write-DistributionFile 'Guide.md' ("# Downstream Beta $version`r`n`r`n" + $guide)
Write-DistributionFile 'Read me.txt' @"
Downstream Beta $version  |  Windows x64

Extract the whole ZIP to a writable folder. Double-click Downstream.exe.
Your browser opens http://127.0.0.1:8770/ on this PC. Leave the app folder beside the EXE.

Double-click the orange bars in the system tray to reopen the editor.
Windows may put the icon under the arrow beside the clock.
Closing a browser tab leaves the local server running. Save your project before closing the tab.
To stop the server, right-click the icon and choose Quit Downstream.
Finish exports and setup first. Quit stops active work and leaves browser tabs open.

The only internet download is optional FFmpeg setup for MP4, WebM and GIF.
You can skip it or install manually. See Guide.md for instructions.
Your images and exports stay on this computer.

The bundled Node.js $nodeVersion runtime needs no installation.
Its license and third-party notices are in app\$notice.
"@

# Rasterize the editor's orange bar mark at native taskbar and Explorer sizes.
Add-Type -AssemblyName System.Drawing
$ico = Join-Path $build 'Downstream.ico'
$sizes = @(16,20,24,32,48,64,128,256)
$writer = New-Object IO.BinaryWriter([IO.File]::Create($ico))
try {
    $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    $images = @()
    foreach ($size in $sizes) {
        $bitmap = New-Object Drawing.Bitmap($size,$size)
        $g = [Drawing.Graphics]::FromImage($bitmap)
        $g.ScaleTransform($size/32.0,$size/32.0)
        $g.SmoothingMode = 'AntiAlias'
        $brush = New-Object Drawing.SolidBrush([Drawing.Color]::FromArgb(243,146,75))
        $dark = New-Object Drawing.SolidBrush([Drawing.Color]::FromArgb(38,39,43))
        $g.FillRectangle($dark,4,0,24,32); $g.FillRectangle($dark,0,4,32,24)
        foreach ($x in 0,24) { foreach ($y in 0,24) { $g.FillEllipse($dark,$x,$y,8,8) } }
        $heights = @(13,23,17,22,11)
        $tops = @(6,3,9,5,10)
        for ($i=0; $i -lt 5; $i++) { $g.FillRectangle($brush,4+5*$i,$tops[$i],4,$heights[$i]) }
        $g.FillRectangle($brush,4,21,4,4)
        $stream = New-Object IO.MemoryStream
        $bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
        $images += ,$stream.ToArray()
        $writer.Write([byte]($size % 256)); $writer.Write([byte]($size % 256))
        $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]32)
        $writer.Write([int]$stream.Length); $writer.Write([int]$offset)
        $offset += $stream.Length
        $stream.Dispose(); $brush.Dispose(); $dark.Dispose(); $g.Dispose(); $bitmap.Dispose()
    }
    foreach ($bytes in $images) { $writer.Write([byte[]]$bytes) }
} finally { $writer.Dispose() }
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$exe = Join-Path $folder 'Downstream.exe'
& $compiler /nologo /target:winexe /optimize+ /platform:x64 "/win32icon:$ico" "/out:$exe" (Join-Path $PSScriptRoot 'Tray.cs')
if ($LASTEXITCODE) { throw 'Launcher compilation failed.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = Join-Path $build "Downstream-Beta-$version-Windows-x64.zip"
[IO.Compression.ZipFile]::CreateFromDirectory($folder,$zip,[IO.Compression.CompressionLevel]::Optimal,$true)
$hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
[IO.File]::WriteAllText("$zip.sha256","$hash  " + [IO.Path]::GetFileName($zip) + "`n",$utf8)
Write-Output $zip
