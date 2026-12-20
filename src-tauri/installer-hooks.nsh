; NSIS is 32-bit. Use the native registrar for the x64 DirectShow filters.
!define INPUT_DLL "${__FILEDIR__}\target\windows-input\PlainAppInput.dll"
!define CAMERA_DLL "${__FILEDIR__}\target\windows-input\PlainAppCamera.dll"
!define CABLE_ARCHIVE "${__FILEDIR__}\target\windows-input\VBCABLE_Driver_Pack46.zip"
!define CABLE_NOTICE "${__FILEDIR__}\windows-audio\VB-CABLE.txt"
!define CAMERA_DIR "$PROGRAMFILES64\PlainApp Camera (EXE)"
!define CAMERA_CLASS "Software\Classes\CLSID\{78028EE5-A7BA-4287-8E70-91E4F9BC4C6D}"

!macro RegisterInput DEVICE FLAGS
  Push $0
  StrCpy $0 -1
  ClearErrors
  ExecWait '"$WINDIR\Sysnative\regsvr32.exe" /s /n /i:${DEVICE} ${FLAGS} "$INSTDIR\PlainAppInput.dll"' $0
  ${If} ${Errors}
  ${OrIf} $0 != 0
    DetailPrint "PlainAppInput.dll ${DEVICE} registration failed (${FLAGS}, $0)"
    SetErrorLevel 1
    Abort "PlainAppInput.dll ${DEVICE} registration failed ($0)"
  ${EndIf}
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  SetOutPath "$INSTDIR"
  File "${CABLE_ARCHIVE}"
  File "${CABLE_NOTICE}"
  File "${INPUT_DLL}"
  !insertmacro RegisterInput microphone ""
  !insertmacro RegisterInput camera-user ""
  ClearErrors
  SetOutPath "${CAMERA_DIR}"
  File "${CAMERA_DLL}"
  SetRegView 64
  WriteRegStr HKLM "${CAMERA_CLASS}\InprocServer32" "ThreadingModel" "Both"
  WriteRegStr HKLM "${CAMERA_CLASS}\InprocServer32" "" "${CAMERA_DIR}\PlainAppCamera.dll"
  SetRegView lastused
  ${If} ${Errors}
    SetErrorLevel 1
    Abort "PlainAppCamera.dll installation failed"
  ${EndIf}
  SetOutPath "$INSTDIR"
  ; Firewall rules remain best effort.
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name=all dir=in program="$INSTDIR\PlainApp.exe"'
  Pop $0
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="PlainApp" dir=in action=allow program="$INSTDIR\PlainApp.exe" enable=yes profile=any'
  Pop $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\VBCABLE_Driver_Pack46.zip"
  Delete "$INSTDIR\VB-CABLE.txt"
  SetRegView 64
  DeleteRegKey HKLM "${CAMERA_CLASS}"
  SetRegView lastused
  Delete /REBOOTOK "${CAMERA_DIR}\PlainAppCamera.dll"
  RMDir "${CAMERA_DIR}"
  ${If} ${FileExists} "$INSTDIR\PlainAppInput.dll"
    !insertmacro RegisterInput microphone "/u"
    !insertmacro RegisterInput camera-user "/u"
    Delete /REBOOTOK "$INSTDIR\PlainAppInput.dll"
    RMDir "$INSTDIR"
  ${EndIf}
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name=all dir=in program="$INSTDIR\PlainApp.exe"'
  Pop $0
!macroend
