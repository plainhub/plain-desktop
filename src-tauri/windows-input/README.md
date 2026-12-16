# Windows camera inputs

The x64 desktop writer accepts 1280 × 720 top-down RGB24. The existing DirectShow
filter exposes bottom-up BGR24. Windows 11 can additionally publish a current-user,
session-scoped Media Foundation virtual camera. The media source advertises one
30 fps NV12 stream. The phone protocol is unchanged.

## Installation

- MSI installs PlainAppCamera.dll under Program Files and registers its COM class
  for the system Frame Server. The virtual device lives only while the writer is open.
- The per-user EXE registers DirectShow. It does not register a user-writable DLL
  for a Windows service. Without the machine component or the Windows 11 API the
  writer continues to serve DirectShow.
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
