import { TriangleAlertIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  DialogFooter,
  DialogHeader,
} from "@/components/ui/overlays";
import { Tooltip } from "@/components/ui/tooltip";
import { studio } from "@/lib/studio";
import { useAction } from "@/lib/use-action";

/** A saved source that could not be opened, shown so it can be seen and removed. `scene` null: the audio mixer. */
export function MissingSourceRow({ name, scene }: { name: string; scene: string | null }) {
  const t = useTranslations("sources");
  const tc = useTranslations("common");
  const run = useAction();
  const [removing, setRemoving] = useState(false);

  return (
    <div className="flex min-h-9 min-w-0 items-center gap-2 px-3 text-sm">
      <TriangleAlertIcon className="size-4 shrink-0 text-destructive" aria-hidden />
      <span dir="auto" className="min-w-0 flex-1 truncate text-start text-muted-foreground rtl:text-right" title={name}>{name}</span>
      <span className="shrink-0 text-xs text-destructive">{t("unavailable")}</span>
      <Tooltip label={tc("remove")}>
        <Button variant="ghost" size="icon-sm" aria-label={t("removeMissing", { name })} onClick={() => setRemoving(true)}><XIcon /></Button>
      </Tooltip>
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <DialogHeader>
            <AlertDialogTitle>{t("removeTitle", { name })}</AlertDialogTitle>
            <AlertDialogDescription>{t("removeMissingDescription")}</AlertDialogDescription>
          </DialogHeader>
          <DialogFooter>
            <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void run(() => studio.removeMissingSource(scene, name))}>{tc("remove")}</AlertDialogAction>
          </DialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
