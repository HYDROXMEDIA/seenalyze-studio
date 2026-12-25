import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Direction } from "radix-ui";
import { IntlProvider } from "use-intl";
import { TooltipProvider } from "./components/ui/tooltip";
import { App } from "./App";
import { CrashScreen } from "./components/CrashScreen";
import { PreviewEditorRoot } from "./features/PreviewEditorRoot";
import { ProjectorRoot } from "./features/projector/ProjectorRoot";
import { applyTheme, readTheme } from "./lib/theme";
import { currentLanguage, initLanguage, useLanguage } from "./lib/language";
import { directionFor, formattingLocale, loadMessages } from "./i18n";
import { studio } from "./lib/studio";
import "./styles.css";

applyTheme(readTheme());
initLanguage();

// The macOS preview editor window loads this bundle with `#preview-editor`.
const editorOnly = window.location.hash === "#preview-editor";
// Projector windows load it with `#projector`.
const projectorOnly = window.location.hash === "#projector";
if (editorOnly) {
  for (const element of [document.documentElement, document.body]) element.style.background = "transparent";
}

type Catalog = Awaited<ReturnType<typeof loadMessages>>;

function LocalizedRoot({ initial }: { initial: Catalog }) {
  const language = useLanguage();
  const [{ locale, messages }, setCatalog] = useState(initial);
  useEffect(() => {
    let cancelled = false;
    void loadMessages(language).then((catalog) => {
      if (!cancelled) setCatalog(catalog);
    });
    return () => {
      cancelled = true;
    };
  }, [language]);
  // Native dialogs follow the chosen language too; only the studio window may tell the app.
  useEffect(() => {
    if (editorOnly || projectorOnly) return;
    studio.setInterfaceLanguage(locale).catch((error: unknown) => console.warn("[language] could not share the interface language", error));
  }, [locale]);
  return (
    <IntlProvider locale={formattingLocale(locale)} messages={messages} onError={(error) => console.error(error)}>
      {/* Sliders, menus and selects take the reading direction from here, not from the page's `dir`. */}
      <Direction.Provider dir={directionFor(locale)}>
        <CrashScreen>
          <TooltipProvider>{editorOnly ? <PreviewEditorRoot /> : projectorOnly ? <ProjectorRoot /> : <App />}</TooltipProvider>
        </CrashScreen>
      </Direction.Provider>
    </IntlProvider>
  );
}

// loadMessages never rejects (it falls back to English), so the window is always rendered.
void loadMessages(currentLanguage()).then((initial) => {
  createRoot(document.getElementById("root") as HTMLElement).render(
    <StrictMode>
      <LocalizedRoot initial={initial} />
    </StrictMode>,
  );
});
