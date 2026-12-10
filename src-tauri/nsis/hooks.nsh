!macro NSIS_HOOK_PREINSTALL
  ; Ensure background sidecar daemons from any running Kestrel instance release
  ; file locks on aria2c.exe and yt-dlp.exe before NSIS overwrites them.
  nsExec::ExecToLog 'taskkill /F /IM aria2c.exe /T'
  Pop $0
  nsExec::ExecToLog 'taskkill /F /IM yt-dlp.exe /T'
  Pop $0
!macroend
