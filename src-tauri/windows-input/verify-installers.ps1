# Run only on a clean, elevated x64 Windows release runner.
#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
if (!$env:GITHUB_ACTIONS -or ![Environment]::Is64BitProcess) { throw 'Expected a 64-bit GitHub runner' }

function Invoke-Installer($File, $Arguments) {
    $process = Start-Process -FilePath $File -ArgumentList $Arguments -PassThru -Wait
    if ($process.ExitCode -ne 0) { throw "$File failed with exit code $($process.ExitCode)" }
}

function Get-Installer($Pattern) {
    $files = @(Get-ChildItem "release-artifacts/PlainApp-*.$Pattern")
    if ($files.Count -ne 1) { throw "Expected one $Pattern installer" }
    return $files[0].FullName
}

$setup = Get-Installer 'exe'
$msi = Get-Installer 'msi'
$expected = (Get-FileHash "$PSScriptRoot/../target/windows-input/PlainAppInput.dll").Hash
$classes = 'Registry::HKEY_CURRENT_USER\SOFTWARE\Classes\CLSID'
$devices = @{
    '{30C5408B-0462-4AEF-9400-0EB7DB91B092}' = '{33D9A762-90C8-11D0-BD43-00A0C911CE86}'
    '{6CB2914C-41C7-415E-921C-522F5F27C43F}' = '{860BB310-5D01-11D0-BD3B-00A0C911CE86}'
}

function Assert-Inputs([bool] $Installed) {
    $source = "$classes\{38A99BD1-FD77-49B2-B52C-9A45B4727B29}\InprocServer32"
    if ($Installed -and $classes -like '*HKEY_LOCAL_MACHINE*') {
        $camera = (Get-Item $source).GetValue('')
        if ($camera -ne "$env:ProgramFiles\PlainApp Camera\PlainAppCamera.dll") { throw "Unexpected source path $camera" }
        $binary = "$PSScriptRoot/../target/windows-input/PlainAppCamera.dll"
        if ((Get-FileHash $camera).Hash -ne (Get-FileHash $binary).Hash) { throw 'Wrong camera source DLL' }
        & "$PSScriptRoot/../target/windows-input/test-camera.exe" --installed
        if ($LASTEXITCODE -ne 0) { throw 'Failed to activate Media Foundation camera source' }
    } elseif (Test-Path $source) { throw 'Unexpected camera source registration' }

    foreach ($id in $devices.Keys) {
        $filter = "$classes\$($devices[$id])\Instance\$id"
        if (!$Installed) {
            if ((Test-Path "$classes\$id") -or (Test-Path $filter)) { throw "Unexpected registration for $id" }
            continue
        }
        $dll = (Get-Item "$classes\$id\InprocServer32").GetValue('')
        if ((Get-FileHash -LiteralPath $dll).Hash -ne $expected) { throw "Wrong DLL for $id" }
        if (!(Get-Item $filter).GetValue('FilterData')) { throw "Missing DirectShow data for $id" }
    }
    if ($Installed) {
        # Use a separate process so COM cannot keep the DLL mapped during removal.
        & "$PSScriptRoot/../target/windows-input/test-source.exe" --installed
        if ($LASTEXITCODE -ne 0) { throw 'Failed to activate the installed DirectShow filters' }
    }
}

Assert-Inputs $false
$dir = Join-Path $env:LOCALAPPDATA 'PlainApp'
Invoke-Installer $setup "/S /D=$dir"
try { Assert-Inputs $true }
finally { Invoke-Installer "$dir\uninstall.exe" "/S _?=$dir" }
Assert-Inputs $false

$classes = 'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Classes\CLSID'
Assert-Inputs $false
Invoke-Installer msiexec.exe "/i `"$msi`" /qn /norestart"
try { Assert-Inputs $true }
finally { Invoke-Installer msiexec.exe "/x `"$msi`" /qn /norestart" }
Assert-Inputs $false
