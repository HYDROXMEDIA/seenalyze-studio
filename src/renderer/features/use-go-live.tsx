import { CircleAlertIcon, RadioIcon } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { destinationFix, type DestinationFix } from "../../shared/destination-fix";
import type { DestinationConfig, StreamCheck } from "../../shared/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/overlays";
import { studio } from "@/lib/studio";
import { useAction } from "@/lib/use-action";
import { useStudio } from "@/store/studio";
import { DestinationDialog } from "./DestinationDialog";
import { useConnectAccount } from "./use-connect-account";

/** One checked start flow, shared by the main control and individual destinations. */
export function useGoLive() {
  const run = useAction();
  const t = useTranslations("streamCheck");
  const tc = useTranslations("common");
  const root = useTranslations();
  const destinations = useStudio((state) => state.snapshot?.destinations ?? []);
  const [pending, setPending] = useState(false);
  const [check, setCheck] = useState<StreamCheck | null>(null);
  const [editing, setEditing] = useState<DestinationConfig | null>(null);
  const { connect, connecting, dialog: connectDialog } = useConnectAccount();
  const start = async (ids: string[]) => {
    if (!ids.length || pending) return;
    setPending(true);
    try {
      const started = await run(async () => { await studio.goLive(ids); return true; });
      if (started) setCheck(null);
    } finally {
      setPending(false);
    }
  };
  const goLive = async (ids: string[]) => {
    if (pending) return;
    setPending(true);
    let report: StreamCheck | undefined;
    try { report = await run(() => studio.checkStream(ids)); }
    finally { setPending(false); }
    if (!report) return;
    if (report.issues.length > 0) setCheck(report);
    else await start(report.readyDestinationIds);
  };
  /** Runs a failed destination's fix (its stream title fix lives in the destinations dock). */
  const fix = (destination: DestinationConfig, kind: Exclude<DestinationFix, "streamInfo">) => {
    if (kind === "reconnect") void connect(destination.platform);
    else if (kind === "edit") setEditing(destination);
    else void goLive([destination.id]);
  };
  const dialog = (
    <>
    <Dialog open={check !== null} onOpenChange={(open) => { if (!open && !pending) setCheck(null); }}>
      {check && <DialogContent>
        <DialogHeader><DialogTitle>{t("title")}</DialogTitle></DialogHeader>
        <ul className="grid gap-3">
          {check.issues.map((issue) => {
            const destination = destinations.find((entry) => entry.id === issue.destinationId);
            const kind = destination ? destinationFix(issue.key, destination.mode) : null;
            const detailId = `stream-check-${issue.destinationId}`;
            return <li key={(issue.destinationId ?? "scene") + ":" + issue.key} className="flex items-start gap-3 text-sm">
              <CircleAlertIcon className={"mt-0.5 size-4 shrink-0 " + (issue.blocking ? "text-destructive" : "text-amber-600 dark:text-amber-400")} aria-hidden />
              <div className="min-w-0 flex-1">{destination && <p className="mb-0.5 font-medium">{destination.name}</p>}<p id={detailId}>{root.has(issue.key) ? root(issue.key, { count: issue.count ?? 0 }) : t("unknown")}</p></div>
              {destination && (kind === "reconnect" || kind === "edit") && (
                <Button size="sm" variant="outline" aria-describedby={detailId} disabled={pending || connecting !== null} onClick={() => { setCheck(null); fix(destination, kind); }}>
                  {kind === "reconnect" ? root("settings.reconnect") : tc("edit")}
                </Button>
              )}
            </li>;
          })}
        </ul>
        {check.issues.some((issue) => issue.blocking) && check.readyDestinationIds.length > 0 && <p className="text-sm text-muted-foreground">{destinations.filter((entry) => check.readyDestinationIds.includes(entry.id)).map((entry) => entry.name).join(", ")}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => setCheck(null)}>{tc("cancel")}</Button>
          <Button variant="live" disabled={pending || check.readyDestinationIds.length === 0} onClick={() => void start(check.readyDestinationIds)}>
            <RadioIcon />{check.issues.some((issue) => issue.blocking) ? t("startReady", { count: check.readyDestinationIds.length }) : check.readyDestinationIds.length > 1 ? t("startMany", { count: check.readyDestinationIds.length }) : t("start")}
          </Button>
        </DialogFooter>
      </DialogContent>}
    </Dialog>
    <DestinationDialog state={editing && { mode: "edit", platform: editing.platform, destination: editing }} onClose={() => setEditing(null)} />
    {connectDialog}
    </>
  );
  return { goLive, fix, pending, connecting, dialog };
}
