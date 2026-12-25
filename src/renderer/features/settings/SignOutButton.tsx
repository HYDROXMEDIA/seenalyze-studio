import { LogOutIcon } from "lucide-react";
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
import { useStudio } from "@/store/studio";

/** Sign out, with what it removes spelled out. Blocked while live, so the stop buttons never disappear. */
export function SignOutButton({ onConfirm, iconOnly = false, label }: { onConfirm: () => void; iconOnly?: boolean; label?: string }) {
  const t = useTranslations("settings");
  const ta = useTranslations("settings.accountCard");
  const tc = useTranslations("common");
  const live = useStudio((state) => state.snapshot?.live ?? false);
  const [confirming, setConfirming] = useState(false);
  const text = label ?? t("signOut");
  const button = iconOnly ? (
    <Button variant="ghost" size="icon-sm" aria-label={text} aria-disabled={live} className={live ? "opacity-50" : undefined} onClick={() => !live && setConfirming(true)}>
      <LogOutIcon />
    </Button>
  ) : (
    <Button variant="outline" size="sm" disabled={live} onClick={() => setConfirming(true)}>
      <LogOutIcon />
      {text}
    </Button>
  );
  return (
    <>
      {iconOnly ? <Tooltip label={live ? ta("signOutLocked") : text}>{button}</Tooltip> : button}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <DialogHeader>
            <AlertDialogTitle>{ta("signOutTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{ta("signOutDescription")}</AlertDialogDescription>
          </DialogHeader>
          <DialogFooter>
            <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirming(false);
                onConfirm();
              }}
            >
              {t("signOut")}
            </AlertDialogAction>
          </DialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
