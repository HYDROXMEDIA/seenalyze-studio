// What application menu items open in the window, on any screen (the sign-in screen included).
import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/overlays";
import { ReleaseNotesDialog } from "@/features/releases/ReleaseNotes";
import { UpdatesCard } from "@/features/updates/UpdatesCard";
import { studio } from "@/lib/studio";
import { RELEASES } from "../../shared/releases";
import type { MenuCommand } from "../../shared/ipc";

export function MenuCommands() {
  const t = useTranslations("updates");
  const [open, setOpen] = useState<MenuCommand | null>(null);
  useEffect(() => studio.onMenuCommand(setOpen), []);
  return (
    <>
      <ReleaseNotesDialog releases={open === "whatsNew" ? RELEASES : null} onClose={() => setOpen(null)} />
      <Dialog open={open === "updates"} onOpenChange={(next) => !next && setOpen(null)}>
        {open === "updates" && (
          <DialogContent aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>{t("title")}</DialogTitle>
            </DialogHeader>
            <UpdatesCard autoCheck />
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
