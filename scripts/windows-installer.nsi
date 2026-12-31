Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "${CLEANUP}"
!define PRODUCT "皮皮猫浏览器"
!define MUI_ICON "${__FILEDIR__}\pipimao.ico"
!define MUI_UNICON "${__FILEDIR__}\pipimao.ico"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\PipimaoBrowser"
Name "${PRODUCT}"
OutFile "${TARGET}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\PipimaoBrowser"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
SetCompressor zlib
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "${PRODUCT}"
VIAddVersionKey /LANG=2052 "FileDescription" "${PRODUCT} 安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "皮皮猫浏览器"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "创建桌面快捷方式"
!define MUI_FINISHPAGE_RUN_FUNCTION CreateDesktopShortcut
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE FinishShortcutChoice
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function CreateDesktopShortcut
  SetOutPath "$INSTDIR\app"
  ClearErrors
  CreateShortcut "$DESKTOP\皮皮猫浏览器.lnk" "$INSTDIR\app\皮皮猫浏览器.exe"
  ${If} ${Errors}
    MessageBox MB_ICONEXCLAMATION|MB_OK "桌面快捷方式创建失败，可从开始菜单打开应用。"
  ${Else}
    WriteRegDWORD HKCU "${UNINSTALL_KEY}" "DesktopShortcut" 1
  ${EndIf}
FunctionEnd

Function FinishShortcutChoice
  ${NSD_GetState} $mui.FinishPage.Run $0
  ${If} $0 == ${BST_UNCHECKED}
    ReadRegDWORD $1 HKCU "${UNINSTALL_KEY}" "DesktopShortcut"
    ${If} $1 == 1
      Delete "$DESKTOP\皮皮猫浏览器.lnk"
      DeleteRegValue HKCU "${UNINSTALL_KEY}" "DesktopShortcut"
    ${EndIf}
  ${EndIf}
FunctionEnd

Section
  SetShellVarContext current
  CreateDirectory "$INSTDIR"
  ClearErrors
  GetTempFileName $0 "$INSTDIR"
  IfErrors noStage
  Delete "$0"
  SetOutPath "$0"
  File /r "${PAYLOAD}\*"
  WriteUninstaller "$0\卸载.exe"
  SetOutPath "$INSTDIR"

  ; Switch only after extracting the complete build on the installation volume.
  StrCpy $1 ""
  IfFileExists "$INSTDIR\app\*.*" 0 activate
  IfFileExists "$INSTDIR\app\皮皮猫浏览器.exe" 0 installFailed
  ClearErrors
  FileOpen $2 "$INSTDIR\app\皮皮猫浏览器.exe" a
  IfErrors installFailed
  FileClose $2
  ClearErrors
  GetTempFileName $1 "$INSTDIR"
  IfErrors installFailed
  Delete "$1"
  ClearErrors
  Rename "$INSTDIR\app" "$1"
  IfErrors installFailed
  activate:
  ClearErrors
  Rename "$0" "$INSTDIR\app"
  ${If} ${Errors}
    StrCmp $1 "" installFailed
    Rename "$1" "$INSTDIR\app"
    Goto installFailed
  ${EndIf}
  CreateShortcut "$SMPROGRAMS\皮皮猫浏览器.lnk" "$INSTDIR\app\皮皮猫浏览器.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\app\皮皮猫浏览器.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\app\卸载.exe"'
  ${If} $1 != ""
    !insertmacro RemovePayload "$1"
  ${EndIf}
  Goto done
  installFailed:
  !insertmacro RemovePayload "$0"
  noStage:
  MessageBox MB_OK|MB_ICONEXCLAMATION "无法更新安装目录。请退出皮皮猫浏览器后重试。" /SD IDOK
  SetErrorLevel 1
  Abort
  done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  IfFileExists "$INSTDIR\皮皮猫浏览器.exe" 0 remove
  ClearErrors
  FileOpen $2 "$INSTDIR\皮皮猫浏览器.exe" a
  IfErrors busy
  FileClose $2
  remove:
  ReadRegStr $3 HKCU "${UNINSTALL_KEY}" "InstallLocation"
  StrCmp "$3\app" "$INSTDIR" 0 files
  Delete "$SMPROGRAMS\皮皮猫浏览器.lnk"
  ReadRegDWORD $1 HKCU "${UNINSTALL_KEY}" "DesktopShortcut"
  ${If} $1 == 1
    Delete "$DESKTOP\皮皮猫浏览器.lnk"
  ${EndIf}
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  files:
  GetFullPathName $4 "$INSTDIR\.."
  !insertmacro RemovePayload "$INSTDIR"
  RMDir "$4"
  Goto finished
  busy:
  MessageBox MB_OK|MB_ICONEXCLAMATION "请先退出皮皮猫浏览器，再卸载。" /SD IDOK
  SetErrorLevel 1
  Abort
  finished:
SectionEnd
