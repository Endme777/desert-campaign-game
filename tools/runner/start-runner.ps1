# Starts the test runner as its own Windows process, outside any terminal, so it keeps going when
# they end. It is started through WMI, which makes it a process of its own rather than a child of this shell.
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$pidFile = Join-Path $repo "runs\runner.pid"
if (Test-Path $pidFile) {
  $old = Get-Content $pidFile -ErrorAction SilentlyContinue
  if ($old -and (Get-Process -Id $old -ErrorAction SilentlyContinue)) { Write-Host "The test runner is already going (process $old)."; exit 0 }
}
$node = (Get-Command node).Source
$cmd = "`"$node`" `"$repo\tools\runner\runner.mjs`""
$hidden = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; CurrentDirectory = $repo; ProcessStartupInformation = $hidden }
if ($r.ReturnValue -eq 0) { Write-Host "Test runner started (process $($r.ProcessId))." } else { Write-Host "Could not start the test runner (code $($r.ReturnValue))." }
