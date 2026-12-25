# Packs the playtest web build into one Windows program, DesertCampaign-Playtest.exe.
# Uses only the C# compiler that ships with Windows (.NET Framework 4); nothing is downloaded.
# Run from packages/client after `pnpm build:playtest`:  powershell -File launcher/build-launcher.ps1 [-Out <path>]
param([string]$Out = "$PSScriptRoot\..\dist-launcher\DesertCampaign-Playtest.exe")
$ErrorActionPreference = "Stop"
$dist = Resolve-Path "$PSScriptRoot\..\dist-playtest"
$work = Join-Path $env:TEMP "desert-campaign-launcher"
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory $work | Out-Null
$zip = Join-Path $work "game.zip"
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($dist, $zip)
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$fw = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
New-Item -ItemType Directory -Force (Split-Path $Out) | Out-Null
& $csc /nologo /target:winexe /optimize+ "/out:$Out" "/resource:$zip,game.zip" "/r:$fw\System.IO.Compression.dll" "/r:$fw\System.Windows.Forms.dll" "/r:$fw\System.Management.dll" "$PSScriptRoot\Launcher.cs"
if ($LASTEXITCODE -ne 0) { throw "The compiler failed" }
Remove-Item -Recurse -Force $work
Get-Item $Out | Select-Object FullName, Length
