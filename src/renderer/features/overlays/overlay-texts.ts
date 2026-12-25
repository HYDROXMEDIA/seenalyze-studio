// The built-in overlays are described in English by the main process. The interface shows them in its own
// language, looked up by preset ID and by the English label; anything it does not know (an AI-designed
// overlay's own settings) is shown as written.

import { useCallback, useMemo } from "react";
import { useTranslations } from "use-intl";

export function textKey(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "");
}

export function useOverlayTexts() {
  const t = useTranslations("overlays");
  const translate = useCallback(
    (key: string, fallback: string) => {
      const full = key as Parameters<typeof t>[0];
      return t.has(full) ? t(full) : fallback;
    },
    [t],
  );
  return useMemo(
    () => ({
      presetName: (preset: { id: string; name: string }) => translate(`presetTexts.${preset.id}.name`, preset.name),
      presetDescription: (preset: { id: string; description: string }) => translate(`presetTexts.${preset.id}.description`, preset.description),
      fieldLabel: (label: string) => translate(`fieldLabels.${textKey(label)}`, label),
      optionLabel: (label: string) => translate(`optionLabels.${textKey(label)}`, label),
    }),
    [translate],
  );
}
