# SEENALYZE STUDIO Windows installer: one compact window instead of the standard wizard, in the
# same layout as Seenalyze Input's and Clipper's installers: near-black pages under a dot-grid
# hero (build/source/installer-hero.svg) with this app's purple accent on the primary pill.
# Welcome -> (optional Options) -> Installing -> Done. Everything is drawn
# on the stock window with nsDialogs; the stock buttons, header and branding are hidden. Silent
# installs and in-app updates never show these pages. Always installs for the current user, so
# no administrator prompt.
# Strings exist for every language in nsis.installerLanguages (src/main/installer-script.test.ts checks this).
#
# Sharp at every display scale: the installer is DPI-aware, so Windows does not stretch it. It
# reads the screen's scale once (stFrame), picks the closest art folder at or above it
# (build/installer/<scale>, rendered by scripts/render-installer-art.sh) and lays every control
# out in logical pixels multiplied by that scale. Rounded shapes (buttons, the location field,
# check boxes, the progress bar ends) are those anti-aliased pictures, flattened onto the page
# colour; the text on them stays a native, localized label, sized to fit inside the shape so the
# label's solid background never reaches a rounded corner.

# NSIS 3.12's Croatian catalog lacks the five standard install-mode strings.
# Supply them when that catalog is selected; keep compiler warnings fatal.
!include MUI2.nsh
!macroundef MUI_LANGUAGE
!macro MUI_LANGUAGE NLFID
  !if "${NLFID}" == "Croatian"
    !define MULTIUSER_TEXT_INSTALLMODE_TITLE "Odabir korisnika"
    !define MULTIUSER_TEXT_INSTALLMODE_SUBTITLE "Odaberite za koje korisnike želite instalirati $(^NameDA)."
    !define MULTIUSER_INNERTEXT_INSTALLMODE_TOP "Odaberite želite li instalirati $(^NameDA) samo za sebe ili za sve korisnike ovog računala. $(^ClickNext)"
    !define MULTIUSER_INNERTEXT_INSTALLMODE_ALLUSERS "Instaliraj za sve korisnike ovog računala"
    !define MULTIUSER_INNERTEXT_INSTALLMODE_CURRENTUSER "Instaliraj samo za mene"
  !endif
  !insertmacro MUI_LANGUAGEEX "${NSISDIR}\Contrib\Language files" "${NLFID}"
!macroend

# Palette (RRGGBB for SetCtlColors). The progress bar takes COLORREF values (0x00BBGGRR) in stInstShow;
# the pictures use the same colours (scripts/render-installer-art.sh).
!define ST_PAGE "0B0B0C"
!define ST_TEXT "FFFFFF"
!define ST_MUTED "9B9B9F"
!define ST_LINK "A0A0A4"
!define ST_ACCENT "C9A6FF"
!define ST_INK "1E0B3D"
!define ST_SECONDARY "232327"
!define ST_SECONDARY_TEXT "E0E0E2"
!define ST_FIELD "17171A"
!define ST_FIELD_TEXT "D9D9DB"
!define ST_CHECK_TEXT "D3D3D6"
# The art files every scale folder holds (the test checks each one exists in every folder).
!define ST_ART_FILES "hero.bmp btn-accent-170x38.bmp btn-accent-190x38.bmp btn-accent-110x34.bmp btn-pill-100x34.bmp btn-round-100x32.bmp field-330x32.bmp cap-left.bmp cap-right.bmp check-0.bmp check-1.bmp check-2.bmp check-3.bmp check-4.bmp check-5.bmp check-6.bmp"
# The last check box frame (check-0 is empty, check-6 checked).
!define ST_CHECK_LAST 6

# Logical pixels -> device pixels at the chosen scale (the same floor rounding as the art).
!macro stPx OUT VALUE
  IntOp ${OUT} ${VALUE} * $stScale
  IntOp ${OUT} ${OUT} / 100
!macroend

# $1..$4 = X, Y, W, H in device pixels.
!macro stBox X Y W H
  !insertmacro stPx $1 ${X}
  !insertmacro stPx $2 ${Y}
  !insertmacro stPx $3 ${W}
  !insertmacro stPx $4 ${H}
!macroend

# Puts a control on top of its overlapping siblings (HWND_TOP; SWP_NOSIZE|SWP_NOMOVE|SWP_NOACTIVATE).
!macro stRaise HWND
  System::Call 'user32::SetWindowPos(p ${HWND}, p 0, i 0, i 0, i 0, i 0, i 0x13)'
!macroend

!macro stLabel X Y W H TEXT FONT FG
  !insertmacro stBox ${X} ${Y} ${W} ${H}
  ${NSD_CreateLabel} $1px $2px $3px $4px "${TEXT}"
  Pop $R1
  SetCtlColors $R1 "${FG}" "${ST_PAGE}"
  SendMessage $R1 ${WM_SETFONT} ${FONT} 1
  ${NSD_AddStyle} $R1 0x1
!macroend

# A picture control showing BITMAP (a handle loaded in stFrame). Leaves the control in $R2.
!macro stImage X Y W H BITMAP
  !insertmacro stBox ${X} ${Y} ${W} ${H}
  ${NSD_CreateBitmap} $1px $2px $3px $4px ""
  Pop $R2
  SendMessage $R2 ${STM_SETIMAGE} 0 ${BITMAP}
!macroend

# A clickable button: the anti-aliased shape picture BITMAP (W x H logical pixels) with the
# localized TEXT as a centred native label on top. The label is the font's line height
# (at most 60 % of the button) and inset H/8 + 2 px from the ends, which keeps its square
# corners inside the rounded shape. LINE is the font's line height from stLineHeight.
!macro stButton X Y W H TEXT BITMAP BG FG FONT LINE HANDLER
  !insertmacro stImage ${X} ${Y} ${W} ${H} ${BITMAP}
  ${NSD_OnClick} $R2 ${HANDLER}
  StrCpy $5 ${LINE}
  IntOp $6 $4 * 6
  IntOp $6 $6 / 10
  ${If} $5 > $6
    StrCpy $5 $6
  ${EndIf}
  IntOp $6 $4 / 8
  !insertmacro stPx $7 2
  IntOp $6 $6 + $7
  IntOp $1 $1 + $6
  IntOp $3 $3 - $6
  IntOp $3 $3 - $6
  IntOp $7 $4 - $5
  IntOp $7 $7 / 2
  IntOp $2 $2 + $7
  ${NSD_CreateLabel} $1px $2px $3px $5px "${TEXT}"
  Pop $R3
  SetCtlColors $R3 "${FG}" "${BG}"
  SendMessage $R3 ${WM_SETFONT} ${FONT} 1
  ${NSD_AddStyle} $R3 0x301
  ${NSD_OnClick} $R3 ${HANDLER}
  !insertmacro stRaise $R3
!macroend

# A plain text link on the page colour.
!macro stLink X Y W H TEXT FONT HANDLER
  !insertmacro stLabel ${X} ${Y} ${W} ${H} "${TEXT}" ${FONT} ${ST_LINK}
  ${NSD_AddStyle} $R1 0x300
  ${NSD_OnClick} $R1 ${HANDLER}
!macroend

# A check box: the real control keeps focus, Space, its focus rectangle and the screen reader
# name, and the animated picture covers its native box. The text starts with spaces so it
# clears the picture. Leaves the check box in $R4 and the picture in $R5.
!macro stCheck Y TEXT STATE FRAME HANDLER
  !insertmacro stBox 30 ${Y} 440 22
  ${NSD_CreateCheckbox} $1px $2px $3px $4px "   ${TEXT}"
  Pop $R4
  # Unthemed, so SetCtlColors also colours the text on the dark page.
  System::Call 'uxtheme::SetWindowTheme(p $R4, w "", w "")'
  SetCtlColors $R4 "${ST_CHECK_TEXT}" "${ST_PAGE}"
  SendMessage $R4 ${WM_SETFONT} $stFontBody 1
  ${NSD_SetState} $R4 ${STATE}
  ${NSD_OnClick} $R4 stCheckChanged
  IntOp ${FRAME} ${STATE} * ${ST_CHECK_LAST}
  StrCpy $R1 ${FRAME}
  Call stCheckBitmap
  IntOp $R6 ${Y} + 2
  !insertmacro stImage 30 $R6 18 18 $R1
  ${NSD_OnClick} $R2 ${HANDLER}
  !insertmacro stRaise $R2
  StrCpy $R5 $R2
!macroend

# Copies one scale's art into the plugins folder (the folder is removed when the installer exits).
!macro stArtFile SCALE NAME
  File "/oname=$PLUGINSDIR\st-${NAME}" "${BUILD_RESOURCES_DIR}\installer\${SCALE}\${NAME}"
!macroend

!macro stArtScale SCALE
  !insertmacro stArtFile ${SCALE} hero.bmp
  !insertmacro stArtFile ${SCALE} btn-accent-170x38.bmp
  !insertmacro stArtFile ${SCALE} btn-accent-190x38.bmp
  !insertmacro stArtFile ${SCALE} btn-accent-110x34.bmp
  !insertmacro stArtFile ${SCALE} btn-pill-100x34.bmp
  !insertmacro stArtFile ${SCALE} btn-round-100x32.bmp
  !insertmacro stArtFile ${SCALE} field-330x32.bmp
  !insertmacro stArtFile ${SCALE} cap-left.bmp
  !insertmacro stArtFile ${SCALE} cap-right.bmp
  !insertmacro stArtFile ${SCALE} check-0.bmp
  !insertmacro stArtFile ${SCALE} check-1.bmp
  !insertmacro stArtFile ${SCALE} check-2.bmp
  !insertmacro stArtFile ${SCALE} check-3.bmp
  !insertmacro stArtFile ${SCALE} check-4.bmp
  !insertmacro stArtFile ${SCALE} check-5.bmp
  !insertmacro stArtFile ${SCALE} check-6.bmp
!macroend

# Loads an extracted picture; the handles live until the installer exits.
!macro stLoad VAR NAME
  System::Call 'user32::LoadImage(p 0, t "$PLUGINSDIR\st-${NAME}", i 0, i 0, i 0, i 0x10)p .s'
  Pop ${VAR}
!macroend

!macro customInstallMode
  # Always for the current user: no administrator prompt, no mode page.
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customInit
  StrCpy $stFramed "0"
  StrCpy $stSkipOptions "1"
  StrCpy $stDesktop "1"
  StrCpy $stStart "1"
  StrCpy $stTitle "$(STUDIO_TITLE)"
  StrCpy $stTagline "$(STUDIO_TAGLINE)"
  StrCpy $stInstallText "$(STUDIO_INSTALL)"
  StrCpy $stOptionsText "$(STUDIO_OPTIONS)"
  StrCpy $stBackText "$(STUDIO_BACK)"
  StrCpy $stLocationText "$(STUDIO_LOCATION)"
  StrCpy $stBrowseText "$(STUDIO_BROWSE)"
  StrCpy $stDesktopText "$(STUDIO_DESKTOP)"
  StrCpy $stStartText "$(STUDIO_STARTMENU)"
  StrCpy $stInstallingText "$(STUDIO_INSTALLING)"
  StrCpy $stDoneText "$(STUDIO_DONE)"
  StrCpy $stOpenText "$(STUDIO_OPEN)"
  StrCpy $stOpeningText "$(STUDIO_OPENING)"
  StrCpy $stDoneSubText "$(STUDIO_DONESUB)"
!macroend

# Honor the Options choices after the stock install created its shortcuts.
!macro customInstall
  ${If} $stDesktop != "1"
    Delete "$newDesktopLink"
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${EndIf}
  ${If} $stStart != "1"
    Delete "$newStartMenuLink"
    StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${EndIf}
!macroend

!macro customHeader
  !ifndef BUILD_UNINSTALLER
    !include nsDialogs.nsh
    !include LogicLib.nsh
    !include WinMessages.nsh

    # Lay out in real pixels instead of letting Windows stretch (blur) a 96 DPI window.
    ManifestDPIAware true

    Var stFramed
    Var stScale
    Var stSkipOptions
    Var stDesktop
    Var stStart
    Var stDlg
    Var stDirField
    Var stDesktopBox
    Var stStartBox
    Var stDesktopImage
    Var stStartImage
    Var stDesktopFrame
    Var stStartFrame
    Var stFontTitle
    Var stFontBody
    Var stFontButton
    Var stLineBody
    Var stLineButton
    Var stBmpHero
    Var stBmpInstall
    Var stBmpOpen
    Var stBmpOptionsInstall
    Var stBmpBack
    Var stBmpBrowse
    Var stBmpField
    Var stBmpCapLeft
    Var stBmpCapRight
    Var stBmpCheck0
    Var stBmpCheck1
    Var stBmpCheck2
    Var stBmpCheck3
    Var stBmpCheck4
    Var stBmpCheck5
    Var stBmpCheck6
    Var stTitle
    Var stTagline
    Var stInstallText
    Var stOptionsText
    Var stBackText
    Var stLocationText
    Var stBrowseText
    Var stDesktopText
    Var stStartText
    Var stInstallingText
    Var stDoneText
    Var stOpenText
    Var stOpeningText
    Var stDoneTitle
    Var stOpenTicks
    Var stDoneSubText

    LangString STUDIO_TITLE ${LANG_ENGLISH} "Install SEENALYZE STUDIO"
    LangString STUDIO_TITLE ${LANG_HUNGARIAN} "SEENALYZE STUDIO telepítése"
    LangString STUDIO_TITLE ${LANG_GERMAN} "SEENALYZE STUDIO installieren"
    LangString STUDIO_TITLE ${LANG_CZECH} "Nainstalovat SEENALYZE STUDIO"
    LangString STUDIO_TITLE ${LANG_SPANISHINTERNATIONAL} "Instalar SEENALYZE STUDIO"
    LangString STUDIO_TITLE ${LANG_PORTUGUESEBR} "Instalar o SEENALYZE STUDIO"
    LangString STUDIO_TITLE ${LANG_CROATIAN} "Instaliraj SEENALYZE STUDIO"
    LangString STUDIO_TAGLINE ${LANG_ENGLISH} "Stream, record and edit, all from one studio on your PC."
    LangString STUDIO_TAGLINE ${LANG_HUNGARIAN} "Közvetítés, felvétel és vágás, egyetlen stúdióban a számítógépeden."
    LangString STUDIO_TAGLINE ${LANG_GERMAN} "Streamen, aufnehmen und schneiden, alles in einem Studio auf deinem PC."
    LangString STUDIO_TAGLINE ${LANG_CZECH} "Streamujte, nahrávejte a stříhejte v jednom studiu ve svém počítači."
    LangString STUDIO_TAGLINE ${LANG_SPANISHINTERNATIONAL} "Transmite, graba y edita, todo desde un estudio en tu PC."
    LangString STUDIO_TAGLINE ${LANG_PORTUGUESEBR} "Transmita, grave e edite, tudo em um só estúdio no seu PC."
    LangString STUDIO_TAGLINE ${LANG_CROATIAN} "Emitiraj, snimaj i uređuj, sve iz jednog studija na svom računalu."
    LangString STUDIO_INSTALL ${LANG_ENGLISH} "Install"
    LangString STUDIO_INSTALL ${LANG_HUNGARIAN} "Telepítés"
    LangString STUDIO_INSTALL ${LANG_GERMAN} "Installieren"
    LangString STUDIO_INSTALL ${LANG_CZECH} "Instalovat"
    LangString STUDIO_INSTALL ${LANG_SPANISHINTERNATIONAL} "Instalar"
    LangString STUDIO_INSTALL ${LANG_PORTUGUESEBR} "Instalar"
    LangString STUDIO_INSTALL ${LANG_CROATIAN} "Instaliraj"
    LangString STUDIO_OPTIONS ${LANG_ENGLISH} "Options"
    LangString STUDIO_OPTIONS ${LANG_HUNGARIAN} "Beállítások"
    LangString STUDIO_OPTIONS ${LANG_GERMAN} "Optionen"
    LangString STUDIO_OPTIONS ${LANG_CZECH} "Možnosti"
    LangString STUDIO_OPTIONS ${LANG_SPANISHINTERNATIONAL} "Opciones"
    LangString STUDIO_OPTIONS ${LANG_PORTUGUESEBR} "Opções"
    LangString STUDIO_OPTIONS ${LANG_CROATIAN} "Mogućnosti"
    LangString STUDIO_BACK ${LANG_ENGLISH} "Back"
    LangString STUDIO_BACK ${LANG_HUNGARIAN} "Vissza"
    LangString STUDIO_BACK ${LANG_GERMAN} "Zurück"
    LangString STUDIO_BACK ${LANG_CZECH} "Zpět"
    LangString STUDIO_BACK ${LANG_SPANISHINTERNATIONAL} "Atrás"
    LangString STUDIO_BACK ${LANG_PORTUGUESEBR} "Voltar"
    LangString STUDIO_BACK ${LANG_CROATIAN} "Natrag"
    LangString STUDIO_LOCATION ${LANG_ENGLISH} "Install location"
    LangString STUDIO_LOCATION ${LANG_HUNGARIAN} "Telepítési hely"
    LangString STUDIO_LOCATION ${LANG_GERMAN} "Installationsort"
    LangString STUDIO_LOCATION ${LANG_CZECH} "Umístění instalace"
    LangString STUDIO_LOCATION ${LANG_SPANISHINTERNATIONAL} "Ubicación de instalación"
    LangString STUDIO_LOCATION ${LANG_PORTUGUESEBR} "Local de instalação"
    LangString STUDIO_LOCATION ${LANG_CROATIAN} "Mjesto instalacije"
    LangString STUDIO_BROWSE ${LANG_ENGLISH} "Browse…"
    LangString STUDIO_BROWSE ${LANG_HUNGARIAN} "Tallózás…"
    LangString STUDIO_BROWSE ${LANG_GERMAN} "Durchsuchen…"
    LangString STUDIO_BROWSE ${LANG_CZECH} "Procházet…"
    LangString STUDIO_BROWSE ${LANG_SPANISHINTERNATIONAL} "Examinar…"
    LangString STUDIO_BROWSE ${LANG_PORTUGUESEBR} "Procurar…"
    LangString STUDIO_BROWSE ${LANG_CROATIAN} "Pregledaj…"
    LangString STUDIO_DESKTOP ${LANG_ENGLISH} "Create a desktop shortcut"
    LangString STUDIO_DESKTOP ${LANG_HUNGARIAN} "Asztali parancsikon létrehozása"
    LangString STUDIO_DESKTOP ${LANG_GERMAN} "Desktop-Verknüpfung erstellen"
    LangString STUDIO_DESKTOP ${LANG_CZECH} "Vytvořit zástupce na ploše"
    LangString STUDIO_DESKTOP ${LANG_SPANISHINTERNATIONAL} "Crear un acceso directo en el escritorio"
    LangString STUDIO_DESKTOP ${LANG_PORTUGUESEBR} "Criar atalho na área de trabalho"
    LangString STUDIO_DESKTOP ${LANG_CROATIAN} "Stvori prečac na radnoj površini"
    LangString STUDIO_STARTMENU ${LANG_ENGLISH} "Add to Start menu"
    LangString STUDIO_STARTMENU ${LANG_HUNGARIAN} "Hozzáadás a Start menühöz"
    LangString STUDIO_STARTMENU ${LANG_GERMAN} "Zum Startmenü hinzufügen"
    LangString STUDIO_STARTMENU ${LANG_CZECH} "Přidat do nabídky Start"
    LangString STUDIO_STARTMENU ${LANG_SPANISHINTERNATIONAL} "Añadir al menú Inicio"
    LangString STUDIO_STARTMENU ${LANG_PORTUGUESEBR} "Adicionar ao menu Iniciar"
    LangString STUDIO_STARTMENU ${LANG_CROATIAN} "Dodaj u izbornik Start"
    LangString STUDIO_INSTALLING ${LANG_ENGLISH} "Installing…"
    LangString STUDIO_INSTALLING ${LANG_HUNGARIAN} "Telepítés…"
    LangString STUDIO_INSTALLING ${LANG_GERMAN} "Wird installiert…"
    LangString STUDIO_INSTALLING ${LANG_CZECH} "Instaluje se…"
    LangString STUDIO_INSTALLING ${LANG_SPANISHINTERNATIONAL} "Instalando…"
    LangString STUDIO_INSTALLING ${LANG_PORTUGUESEBR} "Instalando…"
    LangString STUDIO_INSTALLING ${LANG_CROATIAN} "Instalacija…"
    LangString STUDIO_DONE ${LANG_ENGLISH} "You're all set"
    LangString STUDIO_DONE ${LANG_HUNGARIAN} "Minden kész"
    LangString STUDIO_DONE ${LANG_GERMAN} "Alles bereit"
    LangString STUDIO_DONE ${LANG_CZECH} "Hotovo"
    LangString STUDIO_DONE ${LANG_SPANISHINTERNATIONAL} "Todo listo"
    LangString STUDIO_DONE ${LANG_PORTUGUESEBR} "Tudo pronto"
    LangString STUDIO_DONE ${LANG_CROATIAN} "Sve je spremno"
    LangString STUDIO_OPEN ${LANG_ENGLISH} "Open Studio"
    LangString STUDIO_OPEN ${LANG_HUNGARIAN} "Studio megnyitása"
    LangString STUDIO_OPEN ${LANG_GERMAN} "Studio öffnen"
    LangString STUDIO_OPEN ${LANG_CZECH} "Otevřít Studio"
    LangString STUDIO_OPEN ${LANG_SPANISHINTERNATIONAL} "Abrir Studio"
    LangString STUDIO_OPEN ${LANG_PORTUGUESEBR} "Abrir o Studio"
    LangString STUDIO_OPEN ${LANG_CROATIAN} "Otvori Studio"
    LangString STUDIO_OPENING ${LANG_ENGLISH} "Opening Studio…"
    LangString STUDIO_OPENING ${LANG_HUNGARIAN} "Studio megnyitása…"
    LangString STUDIO_OPENING ${LANG_GERMAN} "Studio wird geöffnet…"
    LangString STUDIO_OPENING ${LANG_CZECH} "Otevírání aplikace Studio…"
    LangString STUDIO_OPENING ${LANG_SPANISHINTERNATIONAL} "Abriendo Studio…"
    LangString STUDIO_OPENING ${LANG_PORTUGUESEBR} "Abrindo o Studio…"
    LangString STUDIO_OPENING ${LANG_CROATIAN} "Otvaranje aplikacije Studio…"
    LangString STUDIO_DONESUB ${LANG_ENGLISH} "Studio is ready to use."
    LangString STUDIO_DONESUB ${LANG_HUNGARIAN} "A Studio használatra kész."
    LangString STUDIO_DONESUB ${LANG_GERMAN} "Studio ist einsatzbereit."
    LangString STUDIO_DONESUB ${LANG_CZECH} "Studio je připraveno k použití."
    LangString STUDIO_DONESUB ${LANG_SPANISHINTERNATIONAL} "Studio está listo para usarse."
    LangString STUDIO_DONESUB ${LANG_PORTUGUESEBR} "O Studio está pronto para uso."
    LangString STUDIO_DONESUB ${LANG_CROATIAN} "Studio je spreman za korištenje."

    # $R9 = a font handle in, its line height in device pixels out.
    Function stLineHeight
      Push $R7
      Push $R6
      Push $R5
      System::Call 'user32::GetDC(p $HWNDPARENT)p .R7'
      System::Call 'gdi32::SelectObject(p $R7, p $R9)p .R6'
      System::Alloc 64
      Pop $R5
      System::Call 'gdi32::GetTextMetricsW(p $R7, p $R5)i .R9'
      ${If} $R9 != 0
        System::Call '*$R5(i .R9)'
      ${Else}
        # No metrics: fall back to the usual Segoe UI line at this scale.
        !insertmacro stPx $R9 16
      ${EndIf}
      System::Free $R5
      System::Call 'gdi32::SelectObject(p $R7, p $R6)'
      System::Call 'user32::ReleaseDC(p $HWNDPARENT, p $R7)'
      Pop $R5
      Pop $R6
      Pop $R7
    FunctionEnd

    # $R1 = a check box frame (0..ST_CHECK_LAST) in, its picture handle out.
    Function stCheckBitmap
      ${Select} $R1
        ${Case} 0
          StrCpy $R1 $stBmpCheck0
        ${Case} 1
          StrCpy $R1 $stBmpCheck1
        ${Case} 2
          StrCpy $R1 $stBmpCheck2
        ${Case} 3
          StrCpy $R1 $stBmpCheck3
        ${Case} 4
          StrCpy $R1 $stBmpCheck4
        ${Case} 5
          StrCpy $R1 $stBmpCheck5
        ${CaseElse}
          StrCpy $R1 $stBmpCheck6
      ${EndSelect}
    FunctionEnd

    # Sizes the stock window, hides its header, buttons and branding, and shows the
    # hero picture. Runs for every page because each page restores the stock controls.
    Function stFrame
      InitPluginsDir
      ${If} $stFramed != "1"
        StrCpy $stFramed "1"
        # The screen's scale (LOGPIXELSY, 96 = 100 %), rounded up to the next art folder.
        System::Call 'user32::GetDC(p 0)p .R0'
        System::Call 'gdi32::GetDeviceCaps(p $R0, i 90)i .R1'
        System::Call 'user32::ReleaseDC(p 0, p $R0)'
        IntOp $R1 $R1 * 100
        IntOp $R1 $R1 / 96
        ${If} $R1 <= 102
          StrCpy $stScale 100
          !insertmacro stArtScale 100
        ${ElseIf} $R1 <= 127
          StrCpy $stScale 125
          !insertmacro stArtScale 125
        ${ElseIf} $R1 <= 152
          StrCpy $stScale 150
          !insertmacro stArtScale 150
        ${ElseIf} $R1 <= 177
          StrCpy $stScale 175
          !insertmacro stArtScale 175
        ${ElseIf} $R1 <= 202
          StrCpy $stScale 200
          !insertmacro stArtScale 200
        ${Else}
          StrCpy $stScale 250
          !insertmacro stArtScale 250
        ${EndIf}
        !insertmacro stLoad $stBmpHero hero.bmp
        !insertmacro stLoad $stBmpInstall btn-accent-170x38.bmp
        !insertmacro stLoad $stBmpOpen btn-accent-190x38.bmp
        !insertmacro stLoad $stBmpOptionsInstall btn-accent-110x34.bmp
        !insertmacro stLoad $stBmpBack btn-pill-100x34.bmp
        !insertmacro stLoad $stBmpBrowse btn-round-100x32.bmp
        !insertmacro stLoad $stBmpField field-330x32.bmp
        !insertmacro stLoad $stBmpCapLeft cap-left.bmp
        !insertmacro stLoad $stBmpCapRight cap-right.bmp
        !insertmacro stLoad $stBmpCheck0 check-0.bmp
        !insertmacro stLoad $stBmpCheck1 check-1.bmp
        !insertmacro stLoad $stBmpCheck2 check-2.bmp
        !insertmacro stLoad $stBmpCheck3 check-3.bmp
        !insertmacro stLoad $stBmpCheck4 check-4.bmp
        !insertmacro stLoad $stBmpCheck5 check-5.bmp
        !insertmacro stLoad $stBmpCheck6 check-6.bmp
        # Point sizes follow the screen's DPI on their own in a DPI-aware installer.
        CreateFont $stFontTitle "Segoe UI" 15 600
        CreateFont $stFontBody "Segoe UI" 9 400
        CreateFont $stFontButton "Segoe UI" 10 600
        StrCpy $R9 $stFontBody
        Call stLineHeight
        StrCpy $stLineBody $R9
        StrCpy $R9 $stFontButton
        Call stLineHeight
        StrCpy $stLineButton $R9
        !insertmacro stPx $R2 500
        !insertmacro stPx $R3 380
        System::Alloc 16
        Pop $R8
        System::Call '*$R8(i 0, i 0, i $R2, i $R3)'
        # WS_CAPTION | WS_SYSMENU, no menu: the outer size that keeps a 500 x 380 client area.
        System::Call 'user32::AdjustWindowRect(p $R8, i 0x00C80000, i 0)'
        System::Call '*$R8(i .R0, i .R1, i .R2, i .R3)'
        System::Free $R8
        IntOp $R2 $R2 - $R0
        IntOp $R3 $R3 - $R1
        System::Call 'user32::GetSystemMetrics(i 0)i .R4'
        System::Call 'user32::GetSystemMetrics(i 1)i .R5'
        IntOp $R4 $R4 - $R2
        IntOp $R4 $R4 / 2
        IntOp $R5 $R5 - $R3
        IntOp $R5 $R5 / 2
        System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i $R4, i $R5, i $R2, i $R3, i 0x0004)'
        SetCtlColors $HWNDPARENT "" "${ST_PAGE}"
        # Dark title bar to match the dark window (DWMWA_USE_IMMERSIVE_DARK_MODE). Windows
        # versions without it keep their standard title bar: cosmetic only, so the result is
        # intentionally not checked.
        System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
        # The picture sits across the top of the window; pages use the area below it.
        !insertmacro stPx $R2 500
        !insertmacro stPx $R3 160
        System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i 0x5000000E, i 0, i 0, i $R2, i $R3, p $HWNDPARENT, p 0, p 0, p 0)p .R6'
        SendMessage $R6 ${STM_SETIMAGE} 0 $stBmpHero
      ${EndIf}
      # Stock Next/Back/Cancel, header and branding controls.
      ${ForEach} $R0 1 3 + 1
        GetDlgItem $R1 $HWNDPARENT $R0
        ShowWindow $R1 ${SW_HIDE}
      ${Next}
      ${ForEach} $R0 1028 1045 + 1
        GetDlgItem $R1 $HWNDPARENT $R0
        ${If} $R0 != 1018
          ShowWindow $R1 ${SW_HIDE}
        ${EndIf}
      ${Next}
      GetDlgItem $R1 $HWNDPARENT 1256
      ShowWindow $R1 ${SW_HIDE}
      GetDlgItem $R1 $HWNDPARENT 1018
      !insertmacro stPx $R2 160
      !insertmacro stPx $R3 500
      !insertmacro stPx $R4 220
      System::Call 'user32::SetWindowPos(p $R1, p 0, i 0, i $R2, i $R3, i $R4, i 0x0014)'
    FunctionEnd

    Function stClickNext
      GetDlgItem $R0 $HWNDPARENT 1
      SendMessage $HWNDPARENT ${WM_COMMAND} 1 $R0
    FunctionEnd

    Function stWelcomeCreate
      ${If} ${isUpdated}
        Abort
      ${EndIf}
      Call stFrame
      nsDialogs::Create 1018
      Pop $stDlg
      ${If} $stDlg == error
        Abort
      ${EndIf}
      SetCtlColors $stDlg "" "${ST_PAGE}"
      !insertmacro stLabel 30 8 440 32 $stTitle $stFontTitle ${ST_TEXT}
      !insertmacro stLabel 50 46 400 36 $stTagline $stFontBody ${ST_MUTED}
      !insertmacro stButton 165 92 170 38 $stInstallText $stBmpInstall ${ST_ACCENT} ${ST_INK} $stFontButton $stLineButton stWelcomeInstall
      !insertmacro stLink 165 142 170 22 $stOptionsText $stFontBody stWelcomeOptions
      nsDialogs::Show
    FunctionEnd

    # Click handlers get the clicked control on the stack.
    Function stWelcomeInstall
      Pop $R9
      StrCpy $stSkipOptions "1"
      Call stClickNext
    FunctionEnd

    Function stWelcomeOptions
      Pop $R9
      StrCpy $stSkipOptions "0"
      Call stClickNext
    FunctionEnd

    # Reads the Options fields back; the install folder always ends in the app folder
    # so uninstalling can never remove a folder the user already had.
    Function stOptionsSave
      GetFunctionAddress $R9 stCheckTick
      nsDialogs::KillTimer $R9
      ${NSD_GetText} $stDirField $INSTDIR
      ${NSD_GetState} $stDesktopBox $stDesktop
      ${NSD_GetState} $stStartBox $stStart
      StrLen $R2 "\${APP_FILENAME}"
      StrCpy $R3 $INSTDIR $R2 -$R2
      ${If} $R3 != "\${APP_FILENAME}"
        StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
      ${EndIf}
    FunctionEnd

    Function stOptionsCreate
      ${If} $stSkipOptions == "1"
        Abort
      ${EndIf}
      Call stFrame
      nsDialogs::Create 1018
      Pop $stDlg
      ${If} $stDlg == error
        Abort
      ${EndIf}
      SetCtlColors $stDlg "" "${ST_PAGE}"
      !insertmacro stLabel 30 0 440 20 $stLocationText $stFontBody ${ST_MUTED}
      # The location field: the rounded picture with a borderless text box on top, one text
      # line tall and centred vertically, 10 px in from the field's ends.
      !insertmacro stImage 30 24 330 32 $stBmpField
      StrCpy $5 $stLineBody
      IntOp $5 $5 + 2
      IntOp $6 $4 - $5
      IntOp $6 $6 / 2
      IntOp $2 $2 + $6
      !insertmacro stPx $6 10
      IntOp $1 $1 + $6
      IntOp $3 $3 - $6
      IntOp $3 $3 - $6
      nsDialogs::CreateControl EDIT ${DEFAULT_STYLES}|${WS_TABSTOP}|${ES_AUTOHSCROLL} 0 $1px $2px $3px $5px "$INSTDIR"
      Pop $stDirField
      SetCtlColors $stDirField "${ST_FIELD_TEXT}" "${ST_FIELD}"
      SendMessage $stDirField ${WM_SETFONT} $stFontBody 1
      SendMessage $stDirField 0xD3 3 0
      !insertmacro stRaise $stDirField
      !insertmacro stButton 370 24 100 32 $stBrowseText $stBmpBrowse ${ST_SECONDARY} ${ST_SECONDARY_TEXT} $stFontBody $stLineBody stOptionsBrowse
      !insertmacro stCheck 72 $stDesktopText $stDesktop $stDesktopFrame stDesktopImageClick
      StrCpy $stDesktopBox $R4
      StrCpy $stDesktopImage $R5
      !insertmacro stCheck 100 $stStartText $stStart $stStartFrame stStartImageClick
      StrCpy $stStartBox $R4
      StrCpy $stStartImage $R5
      !insertmacro stButton 30 160 100 34 $stBackText $stBmpBack ${ST_SECONDARY} ${ST_SECONDARY_TEXT} $stFontButton $stLineButton stOptionsBack
      !insertmacro stButton 360 160 110 34 $stInstallText $stBmpOptionsInstall ${ST_ACCENT} ${ST_INK} $stFontButton $stLineButton stOptionsInstall
      nsDialogs::Show
    FunctionEnd

    # A click on a check box picture clicks its check box (which toggles it and animates).
    Function stDesktopImageClick
      Pop $R9
      SendMessage $stDesktopBox ${BM_CLICK} 0 0
    FunctionEnd

    Function stStartImageClick
      Pop $R9
      SendMessage $stStartBox ${BM_CLICK} 0 0
    FunctionEnd

    Function stCheckChanged
      Pop $R9
      GetFunctionAddress $R9 stCheckTick
      nsDialogs::CreateTimer $R9 25
    FunctionEnd

    # $R0 = target frame, $R1 = current frame in, next frame out; $R2 = the picture control.
    Function stCheckStep
      ${If} $R1 < $R0
        IntOp $R1 $R1 + 1
      ${ElseIf} $R1 > $R0
        IntOp $R1 $R1 - 1
      ${Else}
        Return
      ${EndIf}
      Push $R1
      Call stCheckBitmap
      SendMessage $R2 ${STM_SETIMAGE} 0 $R1
      Pop $R1
    FunctionEnd

    # One animation step for each check box toward its state; stops when both arrived.
    # Runs only on the Options page (nsDialogs timer), never while files install.
    Function stCheckTick
      ${NSD_GetState} $stDesktopBox $R0
      IntOp $R0 $R0 * ${ST_CHECK_LAST}
      StrCpy $R1 $stDesktopFrame
      StrCpy $R2 $stDesktopImage
      Call stCheckStep
      StrCpy $stDesktopFrame $R1
      StrCpy $R3 $R0
      ${NSD_GetState} $stStartBox $R0
      IntOp $R0 $R0 * ${ST_CHECK_LAST}
      StrCpy $R1 $stStartFrame
      StrCpy $R2 $stStartImage
      Call stCheckStep
      StrCpy $stStartFrame $R1
      ${If} $stDesktopFrame == $R3
      ${AndIf} $stStartFrame == $R0
        GetFunctionAddress $R9 stCheckTick
        nsDialogs::KillTimer $R9
      ${EndIf}
    FunctionEnd

    Function stOptionsBrowse
      Pop $R9
      ${NSD_GetText} $stDirField $R0
      nsDialogs::SelectFolderDialog "$stLocationText" "$R0"
      Pop $R0
      ${If} $R0 != error
        ${NSD_SetText} $stDirField "$R0\${APP_FILENAME}"
      ${EndIf}
    FunctionEnd

    Function stOptionsBack
      Pop $R9
      Call stOptionsSave
      StrCpy $stSkipOptions "0"
      GetDlgItem $R0 $HWNDPARENT 3
      SendMessage $HWNDPARENT ${WM_COMMAND} 3 $R0
    FunctionEnd

    Function stOptionsInstall
      Pop $R9
      Call stClickNext
    FunctionEnd

    Function stOptionsLeave
      Call stOptionsSave
    FunctionEnd

    # The installing screen: the stock page with its list and buttons hidden, a title and a
    # 10 px purple progress bar. The bar is the stock control, flat and smooth, running between
    # two rounded end pictures; nothing here animates on a timer, because the install itself
    # runs NSIS code on another thread.
    Function stInstShow
      Push $1
      Push $2
      Push $3
      Push $4
      Push $5
      Push $6
      Push $7
      Call stFrame
      SetDetailsPrint none
      SetAutoClose true
      FindWindow $R0 "#32770" "" $HWNDPARENT
      SetCtlColors $R0 "" "${ST_PAGE}"
      # The page was placed before this callback; match it to the framed layout.
      !insertmacro stBox 0 160 500 220
      System::Call 'user32::SetWindowPos(p $R0, p 0, i $1, i $2, i $3, i $4, i 0x0014)'
      GetDlgItem $R1 $R0 1016
      ShowWindow $R1 ${SW_HIDE}
      GetDlgItem $R1 $R0 1027
      ShowWindow $R1 ${SW_HIDE}
      GetDlgItem $R1 $R0 1006
      !insertmacro stBox 30 40 440 32
      System::Call 'user32::SetWindowPos(p $R1, p 0, i $1, i $2, i $3, i $4, i 0x0014)'
      SendMessage $R1 ${WM_SETTEXT} 0 "STR:$stInstallingText"
      SendMessage $R1 ${WM_SETFONT} $stFontTitle 1
      SetCtlColors $R1 "${ST_TEXT}" "${ST_PAGE}"
      ${NSD_AddStyle} $R1 0x1
      # Bar: 380 x 10 at (60,100); the ends are half its height wide (as rendered).
      !insertmacro stBox 60 100 380 10
      IntOp $5 $4 / 2
      IntOp $6 $1 + $5
      IntOp $7 $3 - $5
      IntOp $7 $7 - $5
      GetDlgItem $R1 $R0 1004
      System::Call 'uxtheme::SetWindowTheme(p $R1, w "", w "")'
      # PBS_SMOOTH, no WS_BORDER, no static or client edge: one flat, continuous fill.
      System::Call 'user32::GetWindowLong(p $R1, i -16)i .R2'
      IntOp $R2 $R2 | 0x1
      IntOp $R2 $R2 & 0xFF7FFFFF
      System::Call 'user32::SetWindowLong(p $R1, i -16, i $R2)'
      System::Call 'user32::GetWindowLong(p $R1, i -20)i .R2'
      IntOp $R2 $R2 & 0xFFFDFDFF
      System::Call 'user32::SetWindowLong(p $R1, i -20, i $R2)'
      # SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED applies the new frame.
      # An unthemed progress bar paints its fill 1 px inside its own edges, which left a dark seam
      # beside the end pictures: size the control 1 px larger all round and clip that margin away.
      IntOp $R3 $6 - 1
      IntOp $R4 $2 - 1
      IntOp $R5 $7 + 2
      IntOp $R6 $4 + 2
      System::Call 'user32::SetWindowPos(p $R1, p 0, i $R3, i $R4, i $R5, i $R6, i 0x0034)'
      IntOp $R5 $7 + 1
      IntOp $R6 $4 + 1
      System::Call 'gdi32::CreateRectRgn(i 1, i 1, i $R5, i $R6)p .R3'
      System::Call 'user32::SetWindowRgn(p $R1, p $R3, i 1)'
      # PBM_SETBARCOLOR / PBM_SETBKCOLOR take a COLORREF (0x00BBGGRR): accent C9A6FF, track 232327.
      SendMessage $R1 0x409 0 0xFFA6C9
      SendMessage $R1 0x2001 0 0x272323
      System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i 0x5000000E, i $1, i $2, i $5, i $4, p $R0, p 0, p 0, p 0)p .R2'
      SendMessage $R2 ${STM_SETIMAGE} 0 $stBmpCapLeft
      IntOp $6 $6 + $7
      System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i 0x5000000E, i $6, i $2, i $5, i $4, p $R0, p 0, p 0, p 0)p .R2'
      SendMessage $R2 ${STM_SETIMAGE} 0 $stBmpCapRight
      Pop $7
      Pop $6
      Pop $5
      Pop $4
      Pop $3
      Pop $2
      Pop $1
    FunctionEnd

    Function stDoneCreate
      Call stFrame
      nsDialogs::Create 1018
      Pop $stDlg
      ${If} $stDlg == error
        Abort
      ${EndIf}
      SetCtlColors $stDlg "" "${ST_PAGE}"
      !insertmacro stLabel 30 8 440 32 $stDoneText $stFontTitle ${ST_TEXT}
      StrCpy $stDoneTitle $R1
      !insertmacro stLabel 50 46 400 36 $stDoneSubText $stFontBody ${ST_MUTED}
      !insertmacro stButton 155 92 190 38 $stOpenText $stBmpOpen ${ST_ACCENT} ${ST_INK} $stFontButton $stLineButton stDoneOpen
      nsDialogs::Show
    FunctionEnd

    # Windows checks a new app the first time it starts, which can take many seconds. Explorer
    # starts it without holding this window, which stays responsive until the app's window shows.
    Function stDoneOpen
      Pop $R9
      EnableWindow $stDlg 0
      SendMessage $stDoneTitle ${WM_SETTEXT} 0 "STR:$stOpeningText"
      ClearErrors
      Exec '"$WINDIR\explorer.exe" "$launchLink"'
      ${If} ${Errors}
        HideWindow
        ${StdUtils.ExecShellAsUser} $R0 "$launchLink" "open" ""
        Call stClickNext
      ${Else}
        StrCpy $stOpenTicks 0
        GetFunctionAddress $R9 stDoneWait
        nsDialogs::CreateTimer $R9 300
      ${EndIf}
    FunctionEnd

    # Closes once the app's window is up, or after 45 seconds so the installer never stays behind.
    Function stDoneWait
      IntOp $stOpenTicks $stOpenTicks + 1
      FindWindow $R0 "Chrome_WidgetWin_1" "SEENALYZE STUDIO"
      System::Call 'user32::IsWindowVisible(p $R0)i .R1'
      ${If} $R1 != 0
      ${OrIf} $stOpenTicks >= 150
        GetFunctionAddress $R9 stDoneWait
        nsDialogs::KillTimer $R9
        Call stClickNext
      ${EndIf}
    FunctionEnd
  !endif
!macroend

!macro customWelcomePage
  Page custom stWelcomeCreate
  Page custom stOptionsCreate stOptionsLeave
!macroend

# Defined before the stock installing page so its show callback applies to it.
!macro customPageAfterChangeDir
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW stInstShow
!macroend

!macro customFinishPage
  Page custom stDoneCreate
!macroend
