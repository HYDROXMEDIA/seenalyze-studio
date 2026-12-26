import { MoreHorizontalIcon, PlusIcon, RadioTowerIcon } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { destinationFix } from "../../shared/destination-fix";
import { estimateUploadKbps, planEncoders, recommendedUploadKbps } from "../../shared/planner";
import type { DestinationConfig, DestinationStatus, OutputState, Platform } from "../../shared/types";
import { Dock, DockEmpty } from "@/components/Dock";
import { PlatformIcon } from "@/components/PlatformIcon";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/form";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  DialogFooter,
  DialogHeader,
  ActionMenu,
} from "@/components/ui/overlays";
import { Tooltip } from "@/components/ui/tooltip";
import { studio } from "@/lib/studio";
import { useAction } from "@/lib/use-action";
import { useDecimal } from "@/lib/use-decimal";
import { cn } from "@/lib/utils";
import { useStudio } from "@/store/studio";
import { BroadcastInfoDialog } from "./BroadcastInfoDialog";
import { DestinationDialog, type DestinationDialogState } from "./DestinationDialog";
import { useGoLive } from "./use-go-live";

const ACTIVE_STATES: OutputState[] = ["preparing", "connecting", "live", "reconnecting", "stopping"];

export function isActive(status: DestinationStatus | undefined): boolean {
  return Boolean(status && ACTIVE_STATES.includes(status.state));
}

const STATE_DOT: Record<OutputState, string> = {
  idle: "bg-muted-foreground/40",
  preparing: "bg-yellow-400",
  connecting: "bg-yellow-400 animate-pulse",
  live: "bg-live",
  reconnecting: "bg-orange-500 animate-pulse",
  stopping: "bg-muted-foreground",
  error: "bg-red-600",
};

export function DestinationsDock() {
  const t = useTranslations("destinations");
  const tc = useTranslations("common");
  const tRoot = useTranslations();
  const run = useAction();
  const decimal = useDecimal();
  const destinations = useStudio((state) => state.snapshot?.destinations ?? []);
  const statuses = useStudio((state) => state.snapshot?.destinationStatus ?? []);
  const askBeforeEnd = useStudio((state) => state.snapshot?.preferences.confirmEndStream ?? true);
  const [dialog, setDialog] = useState<DestinationDialogState | null>(null);
  const [infoFor, setInfoFor] = useState<DestinationConfig | null>(null);
  const [removing, setRemoving] = useState<DestinationConfig | null>(null);
  const [ending, setEnding] = useState<DestinationConfig | null>(null);
  const { goLive, fix, pending, connecting, dialog: streamDialog } = useGoLive();

  const enabled = destinations.filter((destination) => destination.enabled);
  const encodes = planEncoders(enabled).groups.length;
  const uploadMbps = decimal(recommendedUploadKbps(estimateUploadKbps(enabled)) / 1000);

  const add = (platform: Platform) => setDialog({ mode: "create", platform });

  return (
    <Dock
      title={t("title")}
      actions={
        <ActionMenu
          items={[
            { label: t("platforms.youtube"), onSelect: () => add("youtube") },
            { label: t("platforms.twitch"), onSelect: () => add("twitch") },
          ]}
        >
          <Tooltip label={t("add")}>
            <Button variant="ghost" size="icon-sm" aria-label={t("add")}>
              <PlusIcon />
            </Button>
          </Tooltip>
        </ActionMenu>
      }
    >
      {destinations.length === 0 ? (
        <DockEmpty
          icon={RadioTowerIcon}
          text={t("empty")}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" variant="outline" onClick={() => add("youtube")}>
                <PlatformIcon platform="youtube" className="size-4" />
                {t("platforms.youtube")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => add("twitch")}>
                <PlatformIcon platform="twitch" className="size-4" />
                {t("platforms.twitch")}
              </Button>
            </div>
          }
        />
      ) : (
        <div className="flex min-h-full flex-col">
          <ul className="flex-1">
            {destinations.map((destination) => {
              const status = statuses.find((entry) => entry.id === destination.id);
              const active = isActive(status);
              const state = status?.state ?? "idle";
              const errorText = state === "error" && status?.errorKey && tRoot.has(status.errorKey) ? tRoot(status.errorKey, { name: destination.name }) : undefined;
              const fixKind = state === "error" ? destinationFix(status?.errorKey, destination.mode) : null;
              const statusId = `destination-status-${destination.id}`;
              return (
                <li key={destination.id} className="group flex items-center gap-2 border-b px-3 py-2 last:border-b-0">
                  <PlatformIcon platform={destination.platform} />
                  <div className="min-w-0 flex-1">
                    <p dir="auto" className="truncate text-start rtl:text-right text-sm" title={destination.name}>{destination.name}</p>
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span className={cn("size-1.5 shrink-0 rounded-full", STATE_DOT[state])} aria-hidden />
                      {/* A failure wraps so its reason can be read without hovering. */}
                      <span id={statusId} className={errorText ? "line-clamp-3 min-w-0 break-words" : "truncate"} title={errorText}>
                        {state === "live"
                          ? t("liveStats", { kbps: status?.kbps ?? 0, dropped: status?.droppedFrames ?? 0 })
                          : errorText ?? t(`states.${state}`)}
                      </span>
                    </p>
                    {fixKind && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-1.5 h-7 text-xs"
                        aria-describedby={statusId}
                        disabled={fixKind === "retry" ? pending : fixKind === "reconnect" && connecting !== null}
                        onClick={() => (fixKind === "streamInfo" ? setInfoFor(destination) : fix(destination, fixKind))}
                      >
                        {fixKind === "reconnect" ? tRoot("settings.reconnect") : fixKind === "edit" ? tc("edit") : fixKind === "streamInfo" ? t("streamInfo") : tc("retry")}
                      </Button>
                    )}
                  </div>
                  <Switch
                    checked={destination.enabled}
                    disabled={active}
                    aria-label={t("include", { name: destination.name })}
                    onCheckedChange={(checked) => void run(() => studio.setDestinationEnabled(destination.id, checked))}
                  />
                  <ActionMenu
                    items={[
                      active
                        ? { label: t("endOne"), onSelect: () => (askBeforeEnd ? setEnding(destination) : void run(() => studio.endStream([destination.id]))) }
                        : { label: t("goLiveOne"), disabled: pending, onSelect: () => void goLive([destination.id]) },
                      { label: t("streamInfo"), disabled: destination.mode !== "account", onSelect: () => setInfoFor(destination) },
                      { label: tc("edit"), disabled: active, onSelect: () => setDialog({ mode: "edit", platform: destination.platform, destination }) },
                      "separator",
                      { label: tc("remove"), disabled: active, onSelect: () => setRemoving(destination) },
                    ]}
                  >
                    <Tooltip label={tc("more")}>
                      <Button variant="ghost" size="icon-sm" aria-label={tc("more")}>
                        <MoreHorizontalIcon />
                      </Button>
                    </Tooltip>
                  </ActionMenu>
                </li>
              );
            })}
          </ul>
          {enabled.length > 0 && (
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">{t("summary", { encodes, upload: uploadMbps })}</p>
          )}
        </div>
      )}

      {/* Read out as connections change; failures are already announced by their message. */}
      <div role="status" aria-atomic="false" className="sr-only">
        {destinations.map((destination) => {
          const state = statuses.find((entry) => entry.id === destination.id)?.state;
          return state === "connecting" || state === "live" || state === "reconnecting" ? <p key={destination.id}>{`${destination.name}: ${t(`states.${state}`)}`}</p> : null;
        })}
      </div>

      <DestinationDialog state={dialog} onClose={() => setDialog(null)} />
      <BroadcastInfoDialog destination={infoFor} onClose={() => setInfoFor(null)} />
      {streamDialog}
      <AlertDialog open={ending !== null} onOpenChange={(open) => { if (!open) setEnding(null); }}>
        {ending && <AlertDialogContent>
          <DialogHeader><AlertDialogTitle>{t("endOneTitle", { name: ending.name })}</AlertDialogTitle><AlertDialogDescription>{t("endOneDescription")}</AlertDialogDescription></DialogHeader>
          <DialogFooter><AlertDialogCancel>{tc("cancel")}</AlertDialogCancel><AlertDialogAction onClick={() => void run(() => studio.endStream([ending.id]))}>{t("endOne")}</AlertDialogAction></DialogFooter>
        </AlertDialogContent>}
      </AlertDialog>
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        {removing !== null && (
          <AlertDialogContent>
            <DialogHeader>
              <AlertDialogTitle>{t("removeTitle", { name: removing.name })}</AlertDialogTitle>
              <AlertDialogDescription>{t("removeDescription")}</AlertDialogDescription>
            </DialogHeader>
            <DialogFooter>
              <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
              <AlertDialogAction onClick={() => void run(() => studio.removeDestination(removing.id))}>{tc("remove")}</AlertDialogAction>
            </DialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </Dock>
  );
}
