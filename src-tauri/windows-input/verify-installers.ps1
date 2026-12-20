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

$user = 'Registry::HKEY_CURRENT_USER\SOFTWARE\Classes\CLSID'
$machine = 'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Classes\CLSID'
$mic = '{30C5408B-0462-4AEF-9400-0EB7DB91B092}'
$camera = '{6CB2914C-41C7-415E-921C-522F5F27C43F}'
$audio = '{33D9A762-90C8-11D0-BD43-00A0C911CE86}'
$video = '{860BB310-5D01-11D0-BD3B-00A0C911CE86}'
$sources = @{
    msi = "$machine\{38A99BD1-FD77-49B2-B52C-9A45B4727B29}"
    exe = "$machine\{78028EE5-A7BA-4287-8E70-91E4F9BC4C6D}"
}
$probe = "$PSScriptRoot/../target/windows-input/test-microphone-registration.exe"
$env:PLAINAPP_TEST_MIC_DLL = $null
rustc --edition=2024 --test "$PSScriptRoot/../src/commands/native/windows_microphone.rs" -o $probe
if ($LASTEXITCODE -ne 0) { throw 'Failed to compile microphone registration tests' }
& $probe
if ($LASTEXITCODE -ne 0) { throw 'Failed microphone registration policy tests' }

function Assert-Filter($Root, $Id, $Category, $Dll) {
    $registered = (Get-Item "$Root\$Id\InprocServer32").GetValue('')
    if ($registered -ne $Dll -or (Get-FileHash -LiteralPath $registered).Hash -ne $expected) {
        throw "Wrong DLL for $Id at $registered"
    }
    if (!(Get-Item "$Root\$Category\Instance\$Id").GetValue('FilterData')) {
        throw "Missing DirectShow data for $Id"
    }
}

function Assert-NoInputs {
    foreach ($root in @($user, $machine)) {
        foreach ($key in @($mic, $camera, "$audio\Instance\$mic", "$video\Instance\$camera")) {
            if (Test-Path "$root\$key") { throw "Unexpected registration: $root\$key" }
        }
    }
    foreach ($source in $sources.Values) {
        if (Test-Path $source) { throw "Unexpected Media Foundation registration: $source" }
    }
    foreach ($folder in @('PlainApp Camera', 'PlainApp Camera (EXE)')) {
        if (Test-Path (Join-Path $env:ProgramFiles "$folder\PlainAppCamera.dll")) {
            throw "Media Foundation DLL left installed in $folder"
        }
    }
}

function Set-LegacyMicrophone($Dll) {
    New-Item -Path "$user\$mic\InprocServer32" -Force | Out-Null
    Set-Item -Path "$user\$mic\InprocServer32" -Value $Dll
    New-Item -Path "$user\$audio\Instance\$mic" -Force | Out-Null
}

function Assert-Inputs($Kind, $Dir) {
    $archive = Join-Path $Dir 'VBCABLE_Driver_Pack46.zip'
    if ((Get-FileHash $archive).Hash -ne 'bc44e8974191a5a2427d6c979e2dab08dbb09925f3f435dfa2f0ba3e45b6eb90' -or
        !(Test-Path (Join-Path $Dir 'VB-CABLE.txt'))) { throw "Invalid VB-CABLE package in $Kind" }
    $audioTest = "$PSScriptRoot/../tests/unit/windows-input/audio-setup.ps1"
    & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -File $audioTest -ResourceDirectory $Dir
    if ($LASTEXITCODE -ne 0) { throw "Windows audio setup tests failed for $Kind" }
    $dll = Join-Path $Dir 'PlainAppInput.dll'
    Assert-Filter $machine $mic $audio $dll
    Assert-Filter $(if ($Kind -eq 'msi') { $machine } else { $user }) $camera $video $dll
    $key = Get-Item "$($sources[$Kind])\InprocServer32"
    $cameraDll = $key.GetValue('')
    $folder = if ($Kind -eq 'msi') { 'PlainApp Camera' } else { 'PlainApp Camera (EXE)' }
    if ($cameraDll -ne (Join-Path $env:ProgramFiles "$folder\PlainAppCamera.dll") -or
        $key.GetValue('ThreadingModel') -ne 'Both') {
        throw "Wrong Media Foundation registration for $Kind at $cameraDll"
    }
    if ((Get-FileHash $cameraDll).Hash -ne (Get-FileHash "$PSScriptRoot/../target/windows-input/PlainAppCamera.dll").Hash) {
        throw 'Wrong Media Foundation DLL'
    }
    & "$PSScriptRoot/../target/windows-input/test-camera.exe" --installed $Kind
    if ($LASTEXITCODE -ne 0) { throw 'Failed to activate Media Foundation camera source' }

    $env:PLAINAPP_TEST_MIC_DLL = $dll
    try {
        & $probe --exact tests::migrate_installed_microphone_for_current_user
        if ($LASTEXITCODE -ne 0 -or (Test-Path "$user\$mic") -or (Test-Path "$user\$audio\Instance\$mic")) {
            throw 'Failed to migrate the current user microphone registration'
        }
    } finally { $env:PLAINAPP_TEST_MIC_DLL = $null }

    & "$PSScriptRoot/../target/windows-input/test-source.exe" --installed $dll
    if ($LASTEXITCODE -ne 0) { throw 'DirectShow loaded the wrong DLL or activation failed' }
}

function Test-Installer($Kind, $Dir, $OldDll) {
    if ($OldDll) { Set-LegacyMicrophone $OldDll }
    if ($Kind -eq 'msi') {
        Invoke-Installer msiexec.exe "/i `"$msi`" INSTALLDIR=`"$Dir`" /qn /norestart"
    } else {
        Invoke-Installer $setup "/S /D=$Dir"
    }
    try { Assert-Inputs $Kind $Dir }
    finally {
        if ($Kind -eq 'msi') { Invoke-Installer msiexec.exe "/x `"$msi`" /qn /norestart" }
        else { Invoke-Installer "$Dir\uninstall.exe" "/S _?=$Dir" }
    }
    Assert-NoInputs
}

Assert-NoInputs
$exeDir = Join-Path $env:ProgramFiles 'PlainApp EXE verification'
$msiDir = Join-Path $env:ProgramFiles 'PlainApp MSI verification'
$oldExe = Join-Path $exeDir 'PlainAppInput.dll'
$oldMsi = Join-Path $msiDir 'PlainAppInput.dll'
foreach ($keepOldDll in @($false, $true)) {
    Test-Installer 'exe' $exeDir $null
    if ($keepOldDll) {
        New-Item -ItemType Directory -Force $exeDir | Out-Null
        Copy-Item "$PSScriptRoot/../target/windows-input/PlainAppInput.dll" $oldExe
    }
    try { Test-Installer 'msi' $msiDir $oldExe }
    finally { if ($keepOldDll) { Remove-Item -LiteralPath $oldExe -Force } }

    if ($keepOldDll) {
        New-Item -ItemType Directory -Force $msiDir | Out-Null
        Copy-Item "$PSScriptRoot/../target/windows-input/PlainAppInput.dll" $oldMsi
    }
    try { Test-Installer 'exe' $exeDir $oldMsi }
    finally { if ($keepOldDll) { Remove-Item -LiteralPath $oldMsi -Force } }
}
