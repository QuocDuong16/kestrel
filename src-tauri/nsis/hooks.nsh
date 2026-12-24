!macro NSIS_HOOK_PREINSTALL
  ; Release file locks from background helper processes before NSIS installs/updates files.
  nsExec::ExecToLog 'taskkill /F /IM yt-dlp.exe /T'
  Pop $0
  nsExec::ExecToLog 'taskkill /F /IM ffmpeg.exe /T'
  Pop $0
  nsExec::ExecToLog 'taskkill /F /IM tesseract.exe /T'
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Ensure no helper processes keep locks on files inside $INSTDIR or %LocalAppData%\kestrel.
  nsExec::ExecToLog 'taskkill /F /IM yt-dlp.exe /T'
  Pop $0
  nsExec::ExecToLog 'taskkill /F /IM ffmpeg.exe /T'
  Pop $0
  nsExec::ExecToLog 'taskkill /F /IM tesseract.exe /T'
  Pop $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Preserve user data, settings, history, and downloaded tools during silent auto-updates (/UPDATE).
  ; On a real uninstall, leave zero Kestrel leftovers behind (while never touching Downloads or Pictures).
  ${If} $UpdateMode <> 1
    SetShellVarContext current

    ; Remove autostart and Windows StartupApproved tracking entries.
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${PRODUCTNAME}"

    ; Remove Windows Explorer right-click "Install & Trace with Kestrel" entries.
    DeleteRegKey HKCU "Software\Classes\exefile\shell\KestrelTraceInstall"
    DeleteRegKey HKCU "Software\Classes\Msi.Package\shell\KestrelTraceInstall"

    ; Clear NSIS install-location and language registry keys even if Delete App Data wasn't ticked.
    DeleteRegKey SHCTX "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty SHCTX "${MANUKEY}"

    ; If Kestrel itself installed Tesseract 5 via Settings, invoke its silent uninstaller too.
    ${If} ${FileExists} "$LOCALAPPDATA\kestrel\bin\tesseract_managed.marker"
      ${If} ${FileExists} "$PROGRAMFILES64\Tesseract-OCR\tesseract-uninstall.exe"
        ExecShell "runas" "$PROGRAMFILES64\Tesseract-OCR\tesseract-uninstall.exe" "/S"
      ${ElseIf} ${FileExists} "$PROGRAMFILES64\Tesseract-OCR\uninstall.exe"
        ExecShell "runas" "$PROGRAMFILES64\Tesseract-OCR\uninstall.exe" "/S"
      ${EndIf}
    ${EndIf}

    ; Remove all Kestrel local data (settings, history, shelf, jobs, managed FFmpeg & tessdata)
    ; and WebView2 runtime cache (%LocalAppData%\io.niand.kestrel).
    RMDir /r "$LOCALAPPDATA\kestrel"
    RMDir /r "$LOCALAPPDATA\${BUNDLEID}"
    RMDir /r "$APPDATA\${BUNDLEID}"

    ; Clean temporary kestrel-* capture/OCR/cleanup files and directories in %TEMP%.
    Delete "$TEMP\kestrel-*"
    ClearErrors
    FindFirst $0 $1 "$TEMP\kestrel-*"
    kestrel_uninst_temp_loop:
      StrCmp $1 "" kestrel_uninst_temp_done
      RMDir /r "$TEMP\$1"
      FindNext $0 $1
      Goto kestrel_uninst_temp_loop
    kestrel_uninst_temp_done:
    FindClose $0
  ${EndIf}
!macroend
