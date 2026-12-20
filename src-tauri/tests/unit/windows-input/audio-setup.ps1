# Run on Windows with a staged Pack46. Verify the real package; stub only the elevated launch.
param(
    [string]$ResourceDirectory = "$PSScriptRoot\..\..\..\target\windows-input",
    [string]$SetupScript = "$PSScriptRoot\..\..\..\windows-audio\open-setup.ps1"
)
$ErrorActionPreference = 'Stop'
$originalAction = $env:PLAINAPP_DRIVER_ACTION
$originalDirectory = $env:PLAINAPP_RESOURCE_DIR
$originalPreference = $ProgressPreference
$launches = [Collections.Generic.List[object]]::new()
function Start-Process {
    param($FilePath, $WorkingDirectory, $Verb, $ArgumentList, [switch]$Wait, [switch]$PassThru)
    if ($Verb -ne 'RunAs' -or !$Wait -or !$PassThru) { throw 'Missing elevation or exit check' }
    switch ($env:PLAINAPP_DRIVER_ACTION) {
        'install' {
            if ($FilePath -ne (Join-Path $WorkingDirectory 'VBCABLE_Setup_x64.exe') -or $ArgumentList) {
                throw 'Expected interactive vendor installer'
            }
            $folder = $WorkingDirectory
        }
        'update' {
            if ($FilePath -ne "$env:SystemRoot\System32\pnputil.exe" -or
                $ArgumentList -notmatch '^/add-driver "([^"]+vbMmeCable64_win10\.inf)" /install$') {
                throw 'Expected signed INF update'
            }
            $inf = $Matches[1]
            if ((Get-Content -LiteralPath $inf -Raw) -notmatch '(?im)^DriverVer\s*=\s*[^,]+,3\.5\.2\.0\s*$') {
                throw 'Unexpected bundled DriverVer'
            }
            $folder = Split-Path $inf
        }
        default { throw 'Unexpected action' }
    }
    $launches.Add([pscustomobject]@{ action = $env:PLAINAPP_DRIVER_ACTION; directory = $folder })
    [pscustomobject]@{ ExitCode = $simulatedExit }
}
try {
    $env:PLAINAPP_RESOURCE_DIR = $ResourceDirectory
    foreach ($action in 'install','update') {
        $env:PLAINAPP_DRIVER_ACTION = $action
        foreach ($simulatedExit in 0,1,3010) {
            $launches.Clear()
            # Use the same -Command execution model as the desktop app. A child
            # process isolates exit codes and the Start-Process stub from the caller.
            $command = @"
`$ErrorActionPreference = 'Stop'
`$simulatedExit = $simulatedExit
`$launches = [Collections.Generic.List[object]]::new()
function Start-Process {
$((Get-Item Function:Start-Process).Definition)
}
try {
$(Get-Content -LiteralPath $SetupScript -Raw)
} finally {
    if (`$launches.Count -eq 1) { `$launches[0] | ConvertTo-Json -Compress }
}
"@
            $result = & "$PSHOME\powershell.exe" -NoProfile -NonInteractive -Command ([scriptblock]::Create($command))
            $code = $LASTEXITCODE
            if ($result) { $launches.Add(($result | ConvertFrom-Json)) }
            if ($launches.Count -ne 1 -or $launches[0].action -ne $action) { throw "Incorrect launch for $action" }
            if (($code -eq 0) -ne ($simulatedExit -eq 0)) { throw "Ignored exit code $simulatedExit" }
            if (Test-Path $launches[0].directory) { throw 'Temporary driver files left behind' }
            "$action/$simulatedExit passed"
        }
    }
} finally {
    $env:PLAINAPP_DRIVER_ACTION = $originalAction
    $env:PLAINAPP_RESOURCE_DIR = $originalDirectory
    $ProgressPreference = $originalPreference
}
