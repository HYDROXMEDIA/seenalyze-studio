// The application menu. It replaces Electron's default one (developer help links, Reload, DevTools) and
// follows the interface language chosen in the studio.
import { app, Menu, type MenuItemConstructorOptions } from "electron";
import { DEFAULT_MESSAGES, loadMessages } from "../renderer/i18n";
import type { AppLink } from "../shared/types";

export interface MenuActions {
  whatsNew(): void;
  checkForUpdates(): void;
  reportProblem(): void;
  openLink(link: AppLink): void;
  openLogs(): void;
  openNotices(): void;
}

let actions: MenuActions | null = null;
let catalog = menuTexts(DEFAULT_MESSAGES);
let request = 0;

function menuTexts(messages: unknown): Record<string, string> {
  return (messages as { menu: Record<string, string> }).menu;
}

export function menuTemplate(run: MenuActions, t: Record<string, string>, platform: string, development: boolean): MenuItemConstructorOptions[] {
  const separator: MenuItemConstructorOptions = { type: "separator" };
  const item = (key: string, click: () => void): MenuItemConstructorOptions => ({ label: t[key], click });
  const link = (key: string, target: AppLink) => item(key, () => run.openLink(target));
  const appItems = [item("whatsNew", run.whatsNew), item("checkForUpdates", run.checkForUpdates)];
  const view: MenuItemConstructorOptions[] = [{ role: "togglefullscreen", label: t.fullScreen }];
  if (development) view.push(separator, { role: "reload" }, { role: "toggleDevTools" });
  return [
    ...(platform === "darwin"
      ? [
          {
            label: "SEENALYZE STUDIO",
            submenu: [{ role: "about", label: t.about }, ...appItems, separator, { role: "services" }, separator, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, separator, { role: "quit" }],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    { role: "editMenu", label: t.edit },
    { label: t.view, submenu: view },
    { role: "windowMenu", label: t.window },
    {
      role: "help",
      label: t.help,
      submenu: [
        link("helpAndSupport", "help"),
        item("reportProblem", run.reportProblem),
        separator,
        link("manageAccount", "account"),
        link("manageDevices", "devices"),
        link("moreApps", "apps"),
        separator,
        link("privacy", "privacy"),
        link("terms", "terms"),
        item("notices", run.openNotices),
        link("source", "source"),
        separator,
        item("openLogs", run.openLogs),
        // macOS has these in the application menu.
        ...(platform === "darwin" ? [] : [separator, ...appItems]),
      ],
    },
  ];
}

function build(): void {
  if (actions) Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(actions, catalog, process.platform, !app.isPackaged)));
}

export function installAppMenu(next: MenuActions): void {
  actions = next;
  build();
}

export async function setMenuLanguage(language: string): Promise<void> {
  const current = ++request;
  const { messages } = await loadMessages(language);
  // A language chosen while this one was loading wins.
  if (current !== request) return;
  catalog = menuTexts(messages);
  build();
}
