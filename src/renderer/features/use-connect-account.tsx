import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "use-intl";
import type { DeviceCodePrompt, Platform } from "../../shared/types";
import { studio } from "@/lib/studio";
import { useAction } from "@/lib/use-action";
import { TwitchCodeDialog } from "./TwitchCodeDialog";

/** Signs a platform account in (or in again); `connecting` is the one being signed in, `dialog` shows the Twitch code and must be rendered. */
export function useConnectAccount() {
  const t = useTranslations("destinations");
  const run = useAction();
  const [connecting, setConnecting] = useState<Platform | null>(null);
  const [prompt, setPrompt] = useState<DeviceCodePrompt | null>(null);
  const connect = async (platform: Platform) => {
    if (connecting) return;
    setConnecting(platform);
    try {
      if (platform === "twitch") {
        const next = await run(() => studio.connectTwitch());
        if (next) setPrompt(next);
        return;
      }
      toast.info(t("browserSignIn"));
      await run(() => studio.connectYouTube());
    } finally {
      setConnecting(null);
    }
  };
  const dialog = <TwitchCodeDialog prompt={prompt} onClose={() => setPrompt(null)} />;
  return { connect, connecting, dialog };
}
