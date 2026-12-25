import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { studio } from "@/lib/studio";
import { useAction } from "@/lib/use-action";
import type { AppLink } from "../../shared/types";

/** A button that opens one of the app's web pages in the browser; a failure is shown. */
export function AppLinkButton({ link, variant = "outline", size = "sm", ...props }: { link: AppLink } & Omit<ComponentProps<typeof Button>, "onClick">) {
  const run = useAction();
  return <Button type="button" variant={variant} size={size} {...props} onClick={() => void run(() => studio.openAppLink(link))} />;
}
