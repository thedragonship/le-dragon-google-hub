$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$source=Join-Path $root 'release\Le Dragon Google Hub Browser\runtime\python'
$out=Join-Path $root 'release\Le Dragon Studio'
if(!(Test-Path -LiteralPath $source)){throw 'Prepare the Python runtime first: dragon/scripts/Prepare-Dragon.ps1'}
$python=Join-Path $out 'runtime\python'
$site=Join-Path $python 'Lib\site-packages'
$qt=Join-Path $site 'PySide6'
New-Item -ItemType Directory -Force -Path $python,$site,$qt,(Join-Path $out 'app'),(Join-Path $out 'distribution') | Out-Null
Get-ChildItem -LiteralPath $source -File | Copy-Item -Destination $python -Force
Copy-Item -LiteralPath (Join-Path $source 'Lib\site-packages\shiboken6') -Destination $site -Recurse -Force
$sourceQt=Join-Path $source 'Lib\site-packages\PySide6'
foreach($pattern in @('*.py','QtCore.pyd','QtGui.pyd','QtWidgets.pyd','pyside6.abi3.dll','Qt6Core.dll','Qt6Gui.dll','Qt6Widgets.dll','msvcp*.dll','vcruntime*.dll','concrt*.dll','opengl32sw.dll')) {
 Get-ChildItem -LiteralPath $sourceQt -Filter $pattern -File | Copy-Item -Destination $qt -Force
}
foreach($folder in @('support','plugins\platforms','plugins\styles','plugins\imageformats','translations','resources')) {
 $from=Join-Path $sourceQt $folder
 if((Test-Path -LiteralPath $from) -and $folder -ne 'resources') {
  $to=Join-Path $qt $folder
  New-Item -ItemType Directory -Path $to -Force | Out-Null
  Copy-Item -Path (Join-Path $from '*') -Destination $to -Recurse -Force
 }
}
$nodeSource=Join-Path $root 'release\Central Hub Browser\runtime\node.exe'
if(!(Test-Path -LiteralPath $nodeSource)){$nodeSource=(Get-Command node.exe -ErrorAction Stop).Source}
Copy-Item -LiteralPath $nodeSource -Destination (Join-Path $out 'runtime\node.exe') -Force
$nodeLicense=Join-Path (Split-Path -Parent $nodeSource) 'LICENSE'
if(Test-Path -LiteralPath $nodeLicense){Copy-Item -LiteralPath $nodeLicense -Destination (Join-Path $out 'LICENSE-Node.txt') -Force}
Copy-Item -Path (Join-Path $root 'dragon\distribution\*.cjs') -Destination (Join-Path $out 'distribution') -Force
Copy-Item -LiteralPath (Join-Path $root 'dragon\app\studio.py'),(Join-Path $root 'dragon\app\release_build.py') -Destination (Join-Path $out 'app') -Force
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $compiler /nologo /target:winexe /optimize+ /reference:System.Windows.Forms.dll "/out:$out\Le Dragon Studio.exe" (Join-Path $PSScriptRoot 'StudioLauncher.cs')
if($LASTEXITCODE -ne 0){throw 'Studio launcher compilation failed.'}
& (Join-Path $python 'python.exe') -m py_compile (Join-Path $out 'app\studio.py') (Join-Path $out 'app\release_build.py')
if($LASTEXITCODE -ne 0){throw 'Studio Python compilation failed.'}
Copy-Item -LiteralPath (Join-Path $root 'LICENSE') -Destination $out -Force
Copy-Item -LiteralPath (Join-Path $source 'LICENSE.txt') -Destination (Join-Path $out 'LICENSE-Python.txt') -Force
$licenses=Join-Path $out 'licenses'
New-Item -ItemType Directory -Path $licenses -Force | Out-Null
Get-ChildItem -LiteralPath (Join-Path $source 'Lib\site-packages') -Directory -Filter '*.dist-info' | ForEach-Object {
 $licenseDir=Join-Path $_.FullName 'licenses'
 if(Test-Path -LiteralPath $licenseDir){Copy-Item -LiteralPath $licenseDir -Destination (Join-Path $licenses $_.Name) -Recurse -Force}
}
Write-Output "Built $out\Le Dragon Studio.exe"
