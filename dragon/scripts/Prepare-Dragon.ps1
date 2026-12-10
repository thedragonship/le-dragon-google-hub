param([switch]$SkipDownload)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$cache=Join-Path $root '.browser-cache\dragon'
$package=Join-Path $root 'release\Le Dragon Google Hub Browser'
$lock=Get-Content -LiteralPath (Join-Path $root 'dragon\runtime.lock.json') -Raw | ConvertFrom-Json
New-Item -ItemType Directory -Path $cache -Force | Out-Null
foreach($dependency in @($lock.python)+@($lock.packages)) {
 $archive=Join-Path $cache $dependency.file
 if(!(Test-Path -LiteralPath $archive)) {
  if($SkipDownload){throw "Missing cached dependency: $($dependency.file)"}
  Invoke-WebRequest -Uri $dependency.url -OutFile $archive -UseBasicParsing
 }
 if((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $dependency.sha256){throw "Checksum mismatch: $($dependency.file)"}
}
$python=Join-Path $package 'runtime\python'
New-Item -ItemType Directory -Path $python -Force | Out-Null
Expand-Archive -LiteralPath (Join-Path $cache $lock.python.file) -DestinationPath $python -Force
$site=Join-Path $python 'Lib\site-packages'
New-Item -ItemType Directory -Path $site -Force | Out-Null
foreach($wheel in $lock.packages) {
 $archive=Join-Path $cache $wheel.file
 if((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $wheel.sha256){throw "Checksum mismatch: $($wheel.name)"}
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 $zipArchive=[IO.Compression.ZipFile]::OpenRead($archive)
 try {
  $siteRoot=[IO.Path]::GetFullPath($site)+[IO.Path]::DirectorySeparatorChar
  foreach($entry in $zipArchive.Entries) {
   $target=[IO.Path]::GetFullPath((Join-Path $site $entry.FullName))
   if(!$target.StartsWith($siteRoot,[StringComparison]::OrdinalIgnoreCase)){throw 'Unsafe wheel path.'}
   if(!$entry.Name){New-Item -ItemType Directory -Path $target -Force | Out-Null;continue}
   New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
   [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$target,$true)
  }
 } finally {$zipArchive.Dispose()}
}
$pth=Get-ChildItem -LiteralPath $python -Filter 'python*._pth' | Select-Object -First 1
$zip=Get-ChildItem -LiteralPath $python -Filter 'python*.zip' | Select-Object -First 1
[IO.File]::WriteAllText($pth.FullName,($zip.Name+"`n.`nLib\site-packages`n..\..\app`nimport site`n"),[Text.UTF8Encoding]::new($false))
Write-Output "Prepared native Qt/Chromium runtime in $package"
