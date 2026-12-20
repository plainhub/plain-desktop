# Windows camera inputs

The x64 desktop writer accepts 1280 × 720 top-down RGB24. The existing DirectShow
filter exposes bottom-up BGR24. Windows 11 can additionally publish a current-user,
session-scoped Media Foundation virtual camera. The media source advertises one
30 fps NV12 stream. The phone protocol is unchanged.

## Installation

- The EXE and MSI both install `PlainAppCamera.dll` in separate protected
  folders under Program Files. Each installer removes only its own registration.
- The Media Foundation camera appears while the phone camera is shared.
  When the Windows 11 interface is unavailable, DirectShow still works.
- The microphone is still a DirectShow audio source. This component does not
  install a Windows audio endpoint.

## Verification

Build from the repository root with Zig 0.14.1 and Bash.

    bash src-tauri/windows-input/build.sh ../target/windows-input

The build runs the three test executables on Windows. In the output directory
test-camera.exe runs against the in-process source with synthetic samples.
Use --installed to check machine COM activation after MSI setup.
Use --system in an interactive Windows 11 session with camera access enabled and
no active PlainApp share to exercise MFCreateVirtualCamera and the system source.
The two latter checks require installation. A passing in-process test alone
cannot establish that Frame Server loaded the source.

For a full test connect the phone camera, open Windows Camera, select the
PlainApp Windows Virtual Camera and switch lenses. Verify real motion and
orientation, close Camera and reopen it, then disconnect. Confirm that the
Media Foundation device disappears. Repeat with a DirectShow client and verify
that it continues to enumerate the legacy filter. Check uninstall and upgrade
on a clean machine using verify-installers.ps1 in the elevated release workflow.

## Optional Windows system audio

Both installers ship the original VB-CABLE ZIP and VB-CABLE.txt. Run
`node src-tauri/windows-audio/bundle.mjs` before packaging on a cross-build
host. The native Windows build does this automatically. For offline builds,
place VBCABLE_Driver_Pack46.zip in src-tauri/target/windows-input first.
The build verifies the pinned SHA-256 for both cached and downloaded files.
See https://vb-audio.com/Services/licensing.htm for distribution conditions.

PlainApp never runs the vendor setup on install or removes an existing cable.
When the cable is missing, the microphone row shows Install driver instead of Connect.
The same installer is available under Hardware Sharing → Help.
For an older driver, Update driver asks Windows PnPUtil to apply the bundled
signed INF to matching devices. It never removes the existing device.
After either action, check the process exit status, both active endpoints
and the present device's DriverVersion against the bundled DriverVer.
A failed check leaves the setup action available. Never downgrade.
PlainApp checks the archive hash and setup signature before opening the
official installer. Confirm installation and restart Windows. If Windows
switches to CABLE Input, select the computer speakers again for normal playback.
If setup cannot launch, use the manual fallback to extract the entire ZIP,
read readme.txt and run VBCABLE_Setup_x64.exe as administrator.

- When launched from the app, setup remembers the Windows playback and
  recording defaults for each role. After setup it restores any defaults
  that were taken over by the new cable. Launching the vendor installer
  manually bypasses this step.
- Speaker sharing follows the Windows default playback device. Choose CABLE
  Input for phone-only playback. Restore the previous output after use.
- Connect the phone microphone once. When both VB-CABLE endpoints are
  available and the cable is not the default playback device, the first
  phone audio packet switches Windows recording and communications defaults
  to CABLE Output. Disconnecting restores each previous default if the user
  has not changed it. Apps with a fixed input, or PCs where switching fails,
  may need CABLE Output selected manually. Without a usable cable, PlainApp
  falls back to PlainApp Microphone for DirectShow clients. The guide shows the active
  device. To change routes, change the playback device and reconnect.
- A cable carries all audio sent to it. Keep other apps off CABLE Input
  while using the microphone. Any app recording CABLE Output can receive
  the audio on that cable. Using the same cable for both directions can
  feed system audio back into a call.

On Windows, verify PlainApp Microphone without VB-CABLE and CABLE Output
with VB-CABLE installed. Check that setting CABLE Input as the default
playback device before connecting selects PlainApp Microphone and that
disconnecting the phone stops the recording signal. Verify both matching
and distinct Windows recording defaults before, during and after sharing.
Manually switch a default while connected and check that it is preserved.
