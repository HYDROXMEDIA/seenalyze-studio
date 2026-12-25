// Covers the window from "Restart to update" until the updater closes it.
import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";
import { Spinner } from "@/components/Spinner";
import type { UpdateState } from "../../../shared/updates";

export function InstallingUpdate() {
  const t = useTranslations("updates");
  const [state, setState] = useState<UpdateState | null>(null);

  useEffect(() => window.updates.onState(setState), []);

  if (state?.status !== "installing") return null;
  const text = t("installing", { version: state.version ?? "" });
  return (
    <div role="alertdialog" aria-modal="true" aria-label={text} className="fixed inset-0 z-100 grid place-content-center justify-items-center gap-4 bg-background p-6 text-center text-foreground">
      <Spinner label={text} className="size-8" />
      <p className="max-w-sm text-sm">{text}</p>
    </div>
  );
}
