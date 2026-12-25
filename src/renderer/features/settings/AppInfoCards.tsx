import { ExternalLinkIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "use-intl";
import type { AppInfo, AppLink } from "../../../shared/types";
import { AppLinkButton } from "@/components/AppLinkButton";
import { Button } from "@/components/ui/button";
import { YouTubeLegalLinks } from "@/components/YouTubeLegalLinks";
import { errorCode, studio } from "@/lib/studio";
import { useAction } from "@/lib/use-action";
import { SettingRow, SettingsCard } from "./parts";
import { Spinner } from "@/components/Spinner";

/** Settings › Privacy & diagnostics: where the app's logs are kept. */
export function DiagnosticsCard() {
  const t = useTranslations("settings");
  const td = useTranslations("settings.diagnosticsCard");
  const run = useAction();
  return (
    <SettingsCard title={t("diagnostics")}>
      <SettingRow title={td("logsTitle")} detail={td("logsDetail")}>
        <Button variant="outline" size="sm" onClick={() => void run(() => studio.openLogsFolder())}>
          {td("openLogs")}
        </Button>
      </SettingRow>
    </SettingsCard>
  );
}

const LINKS = ["help", "apps", "privacy", "terms", "source"] as const satisfies readonly AppLink[];

type Info = { status: "loading" } | { status: "failed" } | { status: "ready"; info: AppInfo };

/** Settings › About: the version and the app's public pages. */
export function AboutCard() {
  const t = useTranslations("settings");
  const ta = useTranslations("settings.aboutCard");
  const tc = useTranslations("common");
  const run = useAction();
  const [load, setLoad] = useState<Info>({ status: "loading" });

  const fetchInfo = useCallback(
    () =>
      studio.getAppInfo().then(
        (info): Info => ({ status: "ready", info }),
        (error: unknown): Info => {
          console.error("[about] app version could not be read", errorCode(error));
          return { status: "failed" };
        },
      ),
    [],
  );
  useEffect(() => {
    let current = true;
    void fetchInfo().then((next) => {
      if (current) setLoad(next);
    });
    return () => {
      current = false;
    };
  }, [fetchInfo]);
  const retry = () => {
    setLoad({ status: "loading" });
    void fetchInfo().then(setLoad);
  };

  return (
    <SettingsCard title={t("about")}>
      <SettingRow title={ta("version")} detail={load.status === "failed" ? ta("loadFailed") : undefined}>
        {load.status === "loading" && <Spinner label={tc("loading")} className="size-4" />}
        {load.status === "ready" && <span className="text-sm text-muted-foreground">{load.info.version}</span>}
        {load.status === "failed" && (
          <Button variant="outline" size="sm" onClick={retry}>
            {tc("retry")}
          </Button>
        )}
      </SettingRow>
      {LINKS.map((link) => (
        <SettingRow key={link} title={ta(`links.${link}`)}>
          <AppLinkButton link={link}>
            <ExternalLinkIcon />
            {ta("open")}
          </AppLinkButton>
        </SettingRow>
      ))}
      <SettingRow title={ta("notices")}>
        <Button variant="outline" size="sm" onClick={() => void run(() => studio.openThirdPartyNotices())}>
          {ta("open")}
        </Button>
      </SettingRow>
      <SettingRow title={ta("reportProblem")} detail={ta("reportProblemDetail")}>
        <Button variant="outline" size="sm" onClick={() => void run(() => studio.reportProblem())}>
          {ta("open")}
        </Button>
      </SettingRow>
      <YouTubeLegalLinks />
    </SettingsCard>
  );
}
