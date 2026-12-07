Add-Type -AssemblyName System.Drawing

$srcPath = 'C:\Users\kenan\.gemini\antigravity\brain\77ee6beb-374a-4506-a0dc-e2d76956c16b\.user_uploaded\media_1796502795726_2934ed4f.jpg'
if (-not (Test-Path $srcPath)) {
  throw "Source logo not found: $srcPath"
}

$assetsDir = Resolve-Path . | ForEach-Object { Join-Path $_.Path 'assets' }
$iconsDir = Resolve-Path . | ForEach-Object { Join-Path $_.Path 'public\icons' }
New-Item -ItemType Directory -Force -Path $assetsDir, $iconsDir | Out-Null

$srcImg = [System.Drawing.Image]::FromFile($srcPath)
$srcBmp = New-Object System.Drawing.Bitmap($srcImg)
$bgSample = $srcBmp.GetPixel(4, 4)

function New-ResizedPng {
  param(
    [System.Drawing.Image]$Image,
    [int]$Size,
    [string]$OutPath,
    [double]$InnerScale = 1.0,
    [System.Drawing.Color]$BgColor = [System.Drawing.Color]::Transparent,
    [double]$CornerRadiusFrac = 0.0
  )

  $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

  $g.Clear($BgColor)

  $drawSize = [int][Math]::Round($Size * $InnerScale)
  $offset = [int][Math]::Round(($Size - $drawSize) / 2.0)

  if ($CornerRadiusFrac -gt 0) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $r = [float]($drawSize * $CornerRadiusFrac)
    $d = $r * 2
    $x = [float]$offset
    $y = [float]$offset
    $w = [float]$drawSize
    $h = [float]$drawSize
    $path.AddArc($x, $y, $d, $d, 180, 90)
    $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    $g.SetClip($path)
  }

  $g.DrawImage($Image, $offset, $offset, $drawSize, $drawSize)
  $g.Dispose()
  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

function New-SolidPng {
  param([int]$Size, [System.Drawing.Color]$Color, [string]$OutPath)
  $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear($Color)
  $g.Dispose()
  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

# Master Capacitor & web assets
New-ResizedPng -Image $srcImg -Size 1024 -OutPath (Join-Path $assetsDir 'logo.png')
New-ResizedPng -Image $srcImg -Size 1024 -OutPath (Join-Path $assetsDir 'icon-only.png')
New-ResizedPng -Image $srcImg -Size 1024 -OutPath (Join-Path $assetsDir 'icon-foreground.png') -InnerScale 0.72 -BgColor $bgSample
New-SolidPng -Size 1024 -Color $bgSample -OutPath (Join-Path $assetsDir 'icon-background.png')

$creamColor = [System.Drawing.ColorTranslator]::FromHtml('#F7F4EC')
$nightColor = [System.Drawing.ColorTranslator]::FromHtml('#0F1419')
New-ResizedPng -Image $srcImg -Size 2732 -OutPath (Join-Path $assetsDir 'splash.png') -InnerScale 0.22 -BgColor $creamColor -CornerRadiusFrac 0.22
New-ResizedPng -Image $srcImg -Size 2732 -OutPath (Join-Path $assetsDir 'splash-dark.png') -InnerScale 0.22 -BgColor $nightColor -CornerRadiusFrac 0.22

# Web manifest & splash screen PNGs
New-ResizedPng -Image $srcImg -Size 512 -OutPath (Join-Path $iconsDir 'logo.png') -CornerRadiusFrac 0.22
New-ResizedPng -Image $srcImg -Size 512 -OutPath (Join-Path $iconsDir 'icon-512.png') -CornerRadiusFrac 0.22
New-ResizedPng -Image $srcImg -Size 192 -OutPath (Join-Path $iconsDir 'icon-192.png') -CornerRadiusFrac 0.22
New-ResizedPng -Image $srcImg -Size 512 -OutPath (Join-Path $iconsDir 'icon-512-maskable.png') -InnerScale 0.80 -BgColor $bgSample
New-ResizedPng -Image $srcImg -Size 192 -OutPath (Join-Path $iconsDir 'icon-192-maskable.png') -InnerScale 0.80 -BgColor $bgSample

$srcBmp.Dispose()
$srcImg.Dispose()

Get-ChildItem $assetsDir, $iconsDir | Select-Object Name, Length
