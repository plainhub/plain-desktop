$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$archive = Join-Path $env:PLAINAPP_RESOURCE_DIR 'VBCABLE_Driver_Pack46.zip'
$expected = 'bc44e8974191a5a2427d6c979e2dab08dbb09925f3f435dfa2f0ba3e45b6eb90'
$dir = Join-Path ([IO.Path]::GetTempPath()) ('PlainApp-Cable-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $dir | Out-Null
try {
    # Check the private copy before extracting anything. The original stays intact.
    $zip = Join-Path $dir 'driver.zip'
    Copy-Item -LiteralPath $archive -Destination $zip
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $expected) { throw 'Invalid driver archive' }
    $pack = Join-Path $dir 'pack'
    Expand-Archive -LiteralPath $zip -DestinationPath $pack
    $setup = Join-Path $pack 'VBCABLE_Setup_x64.exe'
    if ((Get-AuthenticodeSignature -LiteralPath $setup).Status -ne 'Valid') { throw 'Invalid setup signature' }
    if ($env:PLAINAPP_DRIVER_ACTION -eq 'update') {
        # The vendor GUI may offer removal on an existing device. Ask Windows
        # to rank and apply the signed INF to matching devices without removal.
        $inf = Join-Path $pack 'vbMmeCable64_win10.inf'
        $tool = Join-Path $env:SystemRoot 'System32\pnputil.exe'
        $process = Start-Process -FilePath $tool -ArgumentList ('/add-driver "' + $inf + '" /install') -Verb RunAs -Wait -PassThru
    } elseif ($env:PLAINAPP_DRIVER_ACTION -eq 'install') {
        $process = Start-Process -FilePath $setup -WorkingDirectory $pack -Verb RunAs -Wait -PassThru
    } else {
        throw 'Missing setup action'
    }
    if ($process.ExitCode -ne 0) { exit 1 }
} catch {
    if ($_.Exception.NativeErrorCode -eq 1223) { exit 1 }
    exit 2
} finally {
    Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
}
