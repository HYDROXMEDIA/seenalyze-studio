// The version, its update status and the one next step. Used on the sign-in screen and in Settings.
import { CircleAlertIcon, CircleCheckIcon, Loader2Icon, RefreshCwIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "use-intl";
import { Button } from "@/components/ui/button";
import { ToggleRow } from "@/features/settings/parts";
import { ReleaseNotesButton } from "@/features/releases/ReleaseNotes";
import type { UpdateState } from "../../../shared/updates";

export function UpdatesCard({ autoCheck = false }: { autoCheck?: boolean }) {
  const t = useTranslations("updates");
  const tc = useTranslations("common");
  const [state, setState] = useState<UpdateState | null>(null);
  const [failed, setFailed] = useState(false);

  const run = useCallback((action: Promise<unknown>) => {
    action.catch((error: unknown) => {
      console.error("[updates] request failed", error);
      setFailed(true);
    });
  }, []);
  /** A button press clears the last failure before trying again. */
  const press = (action: Promise<unknown>) => {
    setFailed(false);
    run(action);
  };

  useEffect(() => {
    // A newer status from the updater replaces an earlier failed request.
    const unsubscribe = window.updates.onState((next) => {
      setFailed(false);
      setState(next);
    });
    run(window.updates.getState().then(setState));
    if (autoCheck) run(window.updates.check());
    return unsubscribe;
  }, [autoCheck, run]);

  const status = failed ? "error" : state?.status;
  const text =
    status === "checking" ? t("checking")
    : status === "upToDate" ? t("upToDate")
    : status === "available" ? t("available", { version: state?.version ?? "" })
    : status === "downloading" ? t("downloading", { percent: state?.percent ?? 0 })
    : status === "ready" ? t("ready", { version: state?.version ?? "" })
    : status === "installing" ? t("installing", { version: state?.version ?? "" })
    : status === "error" ? t("failed")
    : status === "unsupported" ? t("unsupported")
    : null;

  return (
    <section className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-4 text-start text-card-foreground" aria-labelledby="updates-title">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <h2 id="updates-title" className="text-base font-semibold">
          {state ? t("version", { version: state.currentVersion }) : t("title")}
        </h2>
        <p role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground">
          {(status === "checking" || status === "downloading" || (!status && !failed)) && <Loader2Icon aria-hidden className="size-4 animate-spin" />}
          {status === "upToDate" && <CircleCheckIcon aria-hidden className="size-4" />}
          {status === "error" && <CircleAlertIcon aria-hidden className="size-4 text-destructive" />}
          {text}
        </p>
      </div>
      <ReleaseNotesButton />
      {status === "available" ? (
        <Button onClick={() => press(window.updates.download())}>{t("download")}</Button>
      ) : status === "ready" ? (
        <Button onClick={() => press(window.updates.install())}>{t("restart")}</Button>
      ) : status === "idle" || status === "upToDate" || status === "error" ? (
        <Button variant="outline" onClick={() => press(window.updates.check())}>
          <RefreshCwIcon />
          {status === "error" ? tc("retry") : t("check")}
        </Button>
      ) : null}
      {state && state.status !== "unsupported" && (
        <div className="w-full border-t pt-3">
          <ToggleRow id="updates-automatic" label={t("automatic")} hint={t("automaticHint")} checked={state.automatic} onChange={(value) => press(window.updates.setAutomatic(value))} />
        </div>
      )}
    </section>
  );
}
