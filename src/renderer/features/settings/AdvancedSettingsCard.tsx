import { useTranslations } from "use-intl";
import { ADVANCED_STREAM_RANGES, DEFAULT_ADVANCED_STREAM, type AdvancedStreamSettings } from "../../../shared/types";
import { Field } from "@/components/ui/form";
import { NumberInput } from "@/components/ui/number-input";
import { studio } from "@/lib/studio";
import { useAction } from "@/lib/use-action";
import { useStudio } from "@/store/studio";
import { isActive } from "../DestinationsDock";
import { SettingsCard, ToggleRow } from "./parts";

type NumberKey = keyof AdvancedStreamSettings;

/** Settings › Advanced: stream delay and reconnect behaviour. */
export function AdvancedSettingsCard() {
  const t = useTranslations("settings.advancedOptions");
  const tRoot = useTranslations("settings");
  const run = useAction();
  const advanced = useStudio((state) => state.snapshot?.advanced ?? DEFAULT_ADVANCED_STREAM);
  const locked = useStudio((state) => state.snapshot?.destinationStatus.some((status) => isActive(status)) ?? false);
  const save = (patch: Partial<AdvancedStreamSettings>) => void run(() => studio.setAdvancedSettings(patch));
  const delayOn = advanced.streamDelaySec > 0;

  return (
    <SettingsCard title={tRoot("advanced")}>
      {locked && <p className="text-sm text-muted-foreground">{tRoot("streamingLockedWhileLive")}</p>}
      <ToggleRow
        id="settings-stream-delay"
        label={t("streamDelay")}
        hint={t("streamDelayHint")}
        checked={delayOn}
        disabled={locked}
        onChange={(value) => save({ streamDelaySec: value ? 20 : 0 })}
      />
      {delayOn && (
        <SettingNumber
          id="settings-stream-delay-seconds"
          label={t("delaySeconds")}
          name="streamDelaySec"
          min={1}
          value={advanced.streamDelaySec}
          disabled={locked}
          onCommit={save}
        />
      )}
      <div className="grid grid-cols-2 gap-4">
        <SettingNumber
          id="settings-reconnect-delay"
          label={t("reconnectDelay")}
          name="reconnectDelaySec"
          value={advanced.reconnectDelaySec}
          disabled={locked}
          onCommit={save}
        />
        <SettingNumber
          id="settings-reconnect-retries"
          label={t("reconnectRetries")}
          name="reconnectMaxRetries"
          value={advanced.reconnectMaxRetries}
          disabled={locked}
          onCommit={save}
        />
      </div>
      <p className="text-xs text-muted-foreground">{t("reconnectHint")}</p>
    </SettingsCard>
  );
}

/** Whole-number input that saves when it loses focus or on Enter, within its allowed range. */
function SettingNumber({
  id,
  label,
  name,
  value,
  min,
  disabled,
  onCommit,
}: {
  id: string;
  label: string;
  name: NumberKey;
  value: number;
  min?: number;
  disabled: boolean;
  onCommit: (patch: Partial<AdvancedStreamSettings>) => void;
}) {
  const range = ADVANCED_STREAM_RANGES[name];
  const lowest = Math.max(range.min, min ?? range.min);
  return (
    <Field label={label} htmlFor={id}>
      <NumberInput
        id={id}
        integer
        min={lowest}
        max={range.max}
        step={1}
        disabled={disabled}
        value={value}
        onCommit={(next) => onCommit({ [name]: next })}
      />
    </Field>
  );
}
