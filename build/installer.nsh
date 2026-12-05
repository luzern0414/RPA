!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "nsDialogs.nsh"

!define LUZ_ROOT "D:\Codes\RPA"
!define LUZ_LEGACY_DATA "${LUZ_ROOT}\data"
!define LUZ_SETUP_REG "Software\local.luz.rpa\Installer"
!define LUZ_STORAGE_FILE "luz-storage.ini"

Var LuzPath
Var LuzField
Var LuzExistingParent
Var LuzError
Var LuzOldProgram
Var LuzOldData
Var LuzLastData

!ifndef BUILD_UNINSTALLER
  Var LuzProgram
  Var LuzData
  Var LuzProgramInput
  Var LuzDataInput
!endif

!macro LuzFailSetup
  ${IfNot} ${Silent}
    MessageBox MB_OK|MB_ICONSTOP "$LuzError"
  ${EndIf}
  SetErrorLevel 2
  Quit
!macroend

# Compare folder boundaries after normalization. An empty saved location is optional.
!macro LuzDisallowOverlap LEFT RIGHT MESSAGE
  ${If} $LuzError == ""
  ${AndIf} "${LEFT}" != ""
  ${AndIf} "${RIGHT}" != ""
    StrCpy $R6 "${LEFT}\"
    StrCpy $R7 "${RIGHT}\"
    StrLen $R8 $R6
    StrCpy $R9 $R7 $R8
    ${If} $R9 == $R6
      StrCpy $LuzError "${MESSAGE}"
    ${Else}
      StrLen $R8 $R7
      StrCpy $R9 $R6 $R8
      ${If} $R9 == $R7
        StrCpy $LuzError "${MESSAGE}"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro LuzCheckProgramRoots PROGRAM
  !insertmacro LuzDisallowOverlap "${PROGRAM}" "${LUZ_LEGACY_DATA}" "程序目录不能占用已有数据目录。"
  !insertmacro LuzDisallowOverlap "${PROGRAM}" "${LUZ_ROOT}\release" "请选择独立的程序目录，安装包和旧版本保存在 release 中。"
  !insertmacro LuzDisallowOverlap "${PROGRAM}" "${LUZ_ROOT}\src" "程序目录不能放在源码目录中。"
  !insertmacro LuzDisallowOverlap "${PROGRAM}" "${LUZ_ROOT}\ui" "程序目录不能放在界面源码目录中。"
  !insertmacro LuzDisallowOverlap "${PROGRAM}" "${LUZ_ROOT}\config" "程序目录不能放在项目配置目录中。"
  !insertmacro LuzDisallowOverlap "${PROGRAM}" "${LUZ_ROOT}\scripts" "程序目录不能放在项目脚本目录中。"
  !insertmacro LuzDisallowOverlap "${PROGRAM}" "${LUZ_ROOT}\integrations" "程序目录不能放在项目组件目录中。"
  !insertmacro LuzDisallowOverlap "${PROGRAM}" "${LUZ_ROOT}\node_modules" "程序目录不能放在项目依赖目录中。"
  !insertmacro LuzDisallowOverlap "${PROGRAM}" "${LUZ_ROOT}\.runtime" "程序目录不能放在项目运行环境目录中。"
  !insertmacro LuzDisallowOverlap "${PROGRAM}" "${LUZ_ROOT}\.cache" "程序目录不能放在项目缓存目录中。"
!macroend

# Both setup and uninstall validate the target before removing or replacing files.
!macro LuzPathFunctions PREFIX
  Function ${PREFIX}LuzNormalizePath
    StrCpy $LuzExistingParent ""
    StrCpy $0 $LuzPath
    StrCpy $1 $0 2 1
    ${If} $1 != ":\"
    ${AndIf} $1 != ":/"
      Goto luz_path_not_allowed
    ${EndIf}

    System::Call 'kernel32::GetFullPathNameW(w r0, i ${NSIS_MAX_STRLEN}, w .r1, p 0) i.r2'
    ${If} $2 <= 3
    ${OrIf} $2 >= ${NSIS_MAX_STRLEN}
      Goto luz_path_not_allowed
    ${EndIf}
    StrCpy $0 $1
    StrCpy $1 $0 1 -1
    ${If} $1 == "\"
      StrCpy $0 $0 -1
    ${EndIf}
    StrCpy $3 ""

    luz_scan_ancestor:
      System::Call 'kernel32::GetFileAttributesW(w r0) i.r1 ?e'
      Pop $2
      ${If} $1 == -1
        ${If} $2 != 2
        ${AndIf} $2 != 3
          Goto luz_path_unavailable
        ${EndIf}
        StrLen $2 $0
        ${If} $2 <= 3
          Goto luz_path_unavailable
        ${EndIf}
        ${GetFileName} "$0" $4
        StrCpy $3 "\$4$3"
      ${Else}
        # Require a directory and reject reparse points.
        IntOp $2 $1 & 0x410
        ${If} $2 <> 0x10
          Goto luz_path_unavailable
        ${EndIf}
        ${If} $LuzExistingParent == ""
          System::Call 'kernel32::GetLongPathNameW(w r0, w .r4, i ${NSIS_MAX_STRLEN}) i.r2'
          ${If} $2 == 0
          ${OrIf} $2 >= ${NSIS_MAX_STRLEN}
            Goto luz_path_unavailable
          ${EndIf}
          StrCpy $LuzExistingParent $4
        ${EndIf}
      ${EndIf}
      StrLen $2 $0
      ${If} $2 > 3
        ${GetParent} "$0" $4
        ${If} $4 == $0
        ${OrIf} $4 == ""
          Goto luz_path_unavailable
        ${EndIf}
        StrCpy $0 $4
        StrLen $2 $0
        ${If} $2 == 2
          StrCpy $0 "$0\"
        ${EndIf}
        Goto luz_scan_ancestor
      ${EndIf}

    StrCpy $1 $LuzExistingParent 1 -1
    ${If} $1 == "\"
      StrCpy $LuzPath $LuzExistingParent -1
    ${Else}
      StrCpy $LuzPath $LuzExistingParent
    ${EndIf}
    StrCpy $LuzPath "$LuzPath$3"
    StrCpy $1 $LuzPath 3
    StrLen $2 "${LUZ_ROOT}\"
    StrCpy $2 $LuzPath $2
    ${If} $1 != "E:\"
    ${AndIf} $2 != "${LUZ_ROOT}\"
      Goto luz_path_not_allowed
    ${EndIf}
    Return

    luz_path_not_allowed:
      StrCpy $LuzError "$LuzField 须为 ${LUZ_ROOT} 下或 E 盘下的独立文件夹。"
      Return
    luz_path_unavailable:
      StrCpy $LuzError "无法访问 $LuzField。请检查磁盘是否连接，并选择实际文件夹。$\r$\n$LuzPath"
  FunctionEnd
!macroend

!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customPageAfterChangeDir
  Page custom LuzFolderPage LuzFolderPageLeave
!macroend

!macro customFinishPage
  !define MUI_FINISHPAGE_TEXT "安装已完成。双击桌面上的「Dealer」图标即可启动。"
  !insertmacro MUI_PAGE_FINISH
!macroend

# A running workbench may be writing data. Let the user close it normally.
!macro customCheckAppRunning
  luz_retry_app_check:
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $0
    ${If} $0 == 0
      ${IfNot} ${Silent}
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "请先退出「Dealer」，然后点击重试。" IDRETRY luz_retry_app_check
      ${EndIf}
      SetErrorLevel 2
      Quit
    ${EndIf}
!macroend

!macro customInit
  ${If} $hasPerMachineInstallation == "1"
    StrCpy $LuzError "检测到面向所有用户的旧安装。请先通过 Windows 卸载旧程序，再安装到当前用户。"
    !insertmacro LuzFailSetup
  ${EndIf}
  SetShellVarContext current
  Call LuzLoadDefaults
  ${If} ${Silent}
    Call LuzValidateSelection
    ${If} $LuzError != ""
      !insertmacro LuzFailSetup
    ${EndIf}
    StrCpy $INSTDIR $LuzProgram
  ${EndIf}
!macroend

!macro customInstall
  Call LuzSaveDataLocation
  ${If} $LuzError != ""
    !insertmacro LuzFailSetup
  ${EndIf}
!macroend

!macro customUnInstall
  ReadRegStr $LuzOldProgram HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  ${If} $LuzOldProgram == ""
  ${OrIf} $INSTDIR != $LuzOldProgram
    StrCpy $LuzError "无法确认此安装的程序目录。"
    !insertmacro LuzFailSetup
  ${EndIf}
  StrCpy $LuzPath $INSTDIR
  StrCpy $LuzField "程序目录"
  Call un.LuzNormalizePath
  !insertmacro LuzCheckProgramRoots "$LuzPath"
  ReadINIStr $LuzOldData "$INSTDIR\${LUZ_STORAGE_FILE}" "storage" "dataDir"
  ReadRegStr $LuzLastData HKCU "${LUZ_SETUP_REG}" "LastDataDirectory"
  !insertmacro LuzDisallowOverlap "$LuzPath" "$LuzOldData" "不能卸载和数据发生重叠的程序目录。"
  !insertmacro LuzDisallowOverlap "$LuzPath" "$LuzLastData" "不能卸载和数据发生重叠的程序目录。"
  ${If} $LuzError != ""
    !insertmacro LuzFailSetup
  ${EndIf}
  StrCpy $INSTDIR $LuzPath
!macroend

!macro customHeader
  !ifdef BUILD_UNINSTALLER
    !insertmacro LuzPathFunctions "un."
  !else
    !insertmacro LuzPathFunctions ""

    Function LuzLoadDefaults
      ReadRegStr $LuzOldProgram HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
      ReadRegStr $LuzLastData HKCU "${LUZ_SETUP_REG}" "LastDataDirectory"
      ${If} $LuzOldProgram != ""
        ReadINIStr $LuzOldData "$LuzOldProgram\${LUZ_STORAGE_FILE}" "storage" "dataDir"
      ${EndIf}

      StrCpy $LuzProgram $LuzOldProgram
      ${If} $LuzProgram == ""
        StrCpy $LuzProgram "${LUZ_ROOT}\Programs\${PRODUCT_NAME}"
        ${IfNot} ${FileExists} "D:\*.*"
          StrCpy $LuzProgram "E:\LuzRPA\Programs\${PRODUCT_NAME}"
        ${EndIf}
      ${EndIf}
      !insertmacro GetDParameter $0
      ${If} $0 != ""
        StrCpy $LuzProgram $0
      ${EndIf}

      StrCpy $LuzData $LuzOldData
      ${If} $LuzData == ""
        StrCpy $LuzData $LuzLastData
      ${EndIf}
      ${If} $LuzData == ""
        StrCpy $LuzData "${LUZ_LEGACY_DATA}"
        ${IfNot} ${FileExists} "D:\*.*"
          StrCpy $LuzData "E:\LuzRPA\Data"
        ${EndIf}
      ${EndIf}
    FunctionEnd

    Function LuzFolderPage
      !insertmacro MUI_HEADER_TEXT "选择存放位置" "将程序和数据存放在两个独立的文件夹。"
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        StrCpy $LuzError "无法打开目录选择界面。请重新运行安装程序。"
        !insertmacro LuzFailSetup
      ${EndIf}

      ${NSD_CreateLabel} 0 0 80% 12u "程序安装位置"
      Pop $0
      ${NSD_CreateDirRequest} 0 14u 80% 14u "$LuzProgram"
      Pop $LuzProgramInput
      ${NSD_CreateBrowseButton} -48u 13u 48u 16u "浏览..."
      Pop $0
      ${NSD_OnClick} $0 LuzBrowseProgram

      ${NSD_CreateLabel} 0 37u 80% 12u "数据存放位置"
      Pop $0
      ${NSD_CreateDirRequest} 0 51u 80% 14u "$LuzData"
      Pop $LuzDataInput
      ${NSD_CreateBrowseButton} -48u 50u 48u 16u "浏览..."
      Pop $0
      ${NSD_OnClick} $0 LuzBrowseData

      ${NSD_CreateLabel} 0 77u 100% 24u "选择原来的数据目录可继续使用已有记录。卸载时保留数据。"
      Pop $0
      nsDialogs::Show
    FunctionEnd

    Function LuzBrowseProgram
      Pop $0
      ${NSD_GetText} $LuzProgramInput $0
      nsDialogs::SelectFolderDialog "选择程序安装位置" "$0"
      Pop $0
      ${If} $0 != error
        ${NSD_SetText} $LuzProgramInput $0
      ${EndIf}
    FunctionEnd

    Function LuzBrowseData
      Pop $0
      ${NSD_GetText} $LuzDataInput $0
      nsDialogs::SelectFolderDialog "选择数据存放位置" "$0"
      Pop $0
      ${If} $0 != error
        ${NSD_SetText} $LuzDataInput $0
      ${EndIf}
    FunctionEnd

    Function LuzFolderPageLeave
      ${NSD_GetText} $LuzProgramInput $LuzProgram
      ${NSD_GetText} $LuzDataInput $LuzData
      Call LuzValidateSelection
      ${If} $LuzError != ""
        MessageBox MB_OK|MB_ICONEXCLAMATION "$LuzError"
        Abort
      ${EndIf}
      StrCpy $INSTDIR $LuzProgram
    FunctionEnd

    Function LuzValidateSelection
      StrCpy $LuzError ""
      StrCpy $LuzPath $LuzProgram
      StrCpy $LuzField "程序安装位置"
      Call LuzNormalizePath
      ${If} $LuzError != ""
        Return
      ${EndIf}
      StrCpy $LuzProgram $LuzPath
      StrCpy $R4 $LuzExistingParent
      !insertmacro LuzCheckProgramRoots "$LuzProgram"
      !insertmacro LuzDisallowOverlap "$LuzProgram" "$LuzOldData" "程序目录不能占用已有数据目录。"
      !insertmacro LuzDisallowOverlap "$LuzProgram" "$LuzLastData" "程序目录不能占用最近使用的数据目录。"
      ${If} $LuzError != ""
        Return
      ${EndIf}

      StrCpy $LuzPath $LuzData
      StrCpy $LuzField "数据存放位置"
      Call LuzNormalizePath
      ${If} $LuzError != ""
        Return
      ${EndIf}
      StrCpy $LuzData $LuzPath
      StrCpy $R5 $LuzExistingParent
      !insertmacro LuzDisallowOverlap "$LuzProgram" "$LuzData" "程序目录与数据目录不能相同或互相包含。"
      !insertmacro LuzDisallowOverlap "$LuzOldProgram" "$LuzData" "数据目录不能放在旧程序目录内，也不能包含旧程序目录。"
      ${If} $LuzError != ""
        Return
      ${EndIf}

      ${If} $LuzOldProgram != ""
        StrCpy $LuzPath $LuzOldProgram
        StrCpy $LuzField "旧程序目录"
        Call LuzNormalizePath
        !insertmacro LuzCheckProgramRoots "$LuzPath"
        !insertmacro LuzDisallowOverlap "$LuzPath" "$LuzOldData" "旧程序目录与原数据重叠，无法安全升级。"
        !insertmacro LuzDisallowOverlap "$LuzPath" "$LuzLastData" "旧程序目录与最近使用的数据重叠，无法安全升级。"
        ${If} $LuzError != ""
          Return
        ${EndIf}
        ${IfNot} ${FileExists} "$LuzPath\resources\app.asar"
        ${OrIfNot} ${FileExists} "$LuzPath\${UNINSTALL_FILENAME}"
          StrCpy $LuzError "无法确认旧程序目录，请先在 Windows 设置中处理旧安装。"
          Return
        ${EndIf}
      ${EndIf}

      ${If} $LuzProgram != $LuzOldProgram
        FindFirst $0 $1 "$LuzProgram\*"
        ${While} $1 != ""
          ${If} $1 != "."
          ${AndIf} $1 != ".."
            FindClose $0
            StrCpy $LuzError "请选择新的或空的程序目录，保护已有文件。"
            Return
          ${EndIf}
          FindNext $0 $1
        ${EndWhile}
        FindClose $0
      ${EndIf}

      StrCpy $LuzField "程序安装位置"
      StrCpy $LuzExistingParent $R4
      Call LuzCheckWritable
      ${If} $LuzError == ""
        StrCpy $LuzField "数据存放位置"
        StrCpy $LuzExistingParent $R5
        Call LuzCheckWritable
      ${EndIf}
    FunctionEnd

    Function LuzCheckWritable
      ClearErrors
      GetTempFileName $0 "$LuzExistingParent"
      IfErrors luz_write_denied
      Delete "$0"
      IfErrors luz_write_denied
      Return
      luz_write_denied:
        StrCpy $LuzError "$LuzField 没有写入权限，请改选其他文件夹。$\r$\n$LuzExistingParent"
    FunctionEnd

    Function LuzSaveDataLocation
      ClearErrors
      CreateDirectory "$LuzData"
      IfErrors luz_data_write_failed
      ClearErrors
      FileOpen $0 "$INSTDIR\${LUZ_STORAGE_FILE}.new" w
      IfErrors luz_data_write_failed
      FileWriteUTF16LE /BOM $0 "[storage]$\r$\ndataDir=$LuzData$\r$\n"
      IfErrors luz_close_config
      FileClose $0
      StrCpy $0 "$INSTDIR\${LUZ_STORAGE_FILE}.new"
      StrCpy $1 "$INSTDIR\${LUZ_STORAGE_FILE}"
      System::Call 'kernel32::MoveFileExW(w r0, w r1, i 9) i.r2'
      ${If} $2 == 0
        Goto luz_data_write_failed
      ${EndIf}
      WriteRegStr HKCU "${LUZ_SETUP_REG}" "LastDataDirectory" "$LuzData"
      Return

      luz_close_config:
        FileClose $0
      luz_data_write_failed:
        Delete "$INSTDIR\${LUZ_STORAGE_FILE}.new"
        StrCpy $LuzError "无法保存所选的数据目录。请检查写入权限，再运行安装程序。$\r$\n$LuzData"
    FunctionEnd
  !endif
!macroend
