; Ionity Fusion — branded NSIS installer hooks
; Included by Tauri's NSIS template before MUI pages are inserted.

; --- Branded wizard copy -----------------------------------------------------
!define MUI_WELCOMEPAGE_TITLE "Welcome to Ionity Fusion"
!define MUI_WELCOMEPAGE_TEXT "Ionity Fusion is the native-AI workspace of 2027: append-only .ionity.ai folder memory, hybrid semantic recall, an encrypted vault, MCP connectors, skills and the bundled OpenCode agent engine.$\r$\n$\r$\nThis wizard installs Ionity Fusion 1.0.0 for your Windows account (no administrator rights required).$\r$\n$\r$\nPolicy 986 AED · Licence AED 900 · Published by Ionity Global (Pty) Ltd, Centurion, South Africa."

!define MUI_LICENSEPAGE_CHECKBOX
!define MUI_LICENSEPAGE_CHECKBOX_TEXT "I accept the Ionity Fusion EULA, Policy 986 AED and Licence AED 900"
!define MUI_LICENSEPAGE_TEXT_TOP "Review and accept the Ionity Fusion legal pack. It combines the www.ionity.co.za Terms of Use and Privacy Notice with Policy 986 AED v8.0 and Licence AED 900. The full pack is installed in the legal folder."

!define MUI_FINISHPAGE_TITLE "Ionity Fusion is ready"
!define MUI_FINISHPAGE_TEXT "Ionity Fusion 1.0.0 is installed.$\r$\n$\r$\nOn first launch you will create your encrypted vault passphrase and accept the legal pack. Your folders are never uploaded; API keys and memory stay encrypted on this PC.$\r$\n$\r$\nThank you for building with Ionity."

; --- Registry: file association (Open with), folder verbs, App Paths --------
!macro NSIS_HOOK_POSTINSTALL
  ; .ionity.ai and HTML .ai documents: register an OpenWith ProgID without hijacking the default .ai handler.
  WriteRegStr SHCTX "Software\Classes\IonityFusion.ai" "" "Ionity Fusion AI Document"
  WriteRegStr SHCTX "Software\Classes\IonityFusion.ai" "FriendlyTypeName" "Ionity Fusion AI Document"
  WriteRegStr SHCTX "Software\Classes\IonityFusion.ai\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\IonityFusion.ai\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr SHCTX "Software\Classes\.ai\OpenWithProgids" "IonityFusion.ai" ""
  WriteRegStr SHCTX "Software\Classes\.ionity.ai" "" "IonityFusion.ai"
  WriteRegStr SHCTX "Software\Classes\.ionity.ai\OpenWithProgids" "IonityFusion.ai" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".ai" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".ionity.ai" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "${PRODUCTNAME}"

  ; Right-click a folder -> Open in Ionity Fusion.
  WriteRegStr SHCTX "Software\Classes\Directory\shell\IonityFusion" "" "Open in Ionity Fusion"
  WriteRegStr SHCTX "Software\Classes\Directory\shell\IonityFusion" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\Directory\shell\IonityFusion\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr SHCTX "Software\Classes\Directory\Background\shell\IonityFusion" "" "Open in Ionity Fusion"
  WriteRegStr SHCTX "Software\Classes\Directory\Background\shell\IonityFusion" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\Directory\Background\shell\IonityFusion\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%V"'

  ; App Paths so "IonityFusion" works from Win+R and automation.
  WriteRegStr SHCTX "Software\Microsoft\Windows\CurrentVersion\App Paths\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe"
  WriteRegStr SHCTX "Software\Microsoft\Windows\CurrentVersion\App Paths\${MAINBINARYNAME}.exe" "Path" "$INSTDIR"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey SHCTX "Software\Classes\IonityFusion.ai"
  DeleteRegValue SHCTX "Software\Classes\.ai\OpenWithProgids" "IonityFusion.ai"
  DeleteRegValue SHCTX "Software\Classes\.ionity.ai\OpenWithProgids" "IonityFusion.ai"
  DeleteRegKey SHCTX "Software\Classes\.ionity.ai"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
  DeleteRegKey SHCTX "Software\Classes\Directory\shell\IonityFusion"
  DeleteRegKey SHCTX "Software\Classes\Directory\Background\shell\IonityFusion"
  DeleteRegKey SHCTX "Software\Microsoft\Windows\CurrentVersion\App Paths\${MAINBINARYNAME}.exe"
!macroend
