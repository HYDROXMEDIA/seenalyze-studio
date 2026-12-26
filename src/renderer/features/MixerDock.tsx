import { AudioLinesIcon, CheckIcon, MicIcon, Settings2Icon, SlidersHorizontalIcon, SpeakerIcon, Volume2Icon, VolumeXIcon } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import type { AudioDeviceChoice } from "../../shared/audio";
import { Dock, DockEmpty } from "@/components/Dock";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/form";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/overlays";
import { Tooltip } from "@/components/ui/tooltip";
import { deflectionToDb, formatDb, MIN_DB, meterChannels, meterDeflection } from "@/lib/audio-meter";
import { listKeys } from "@/lib/roving-keys";
import { studio } from "@/lib/studio";
import { clampVolume } from "@/lib/limits";
import { useAction } from "@/lib/use-action";
import { cn } from "@/lib/utils";
import { useStudio } from "@/store/studio";
import { AudioSettingsDialog } from "./AudioSettingsDialog";
import { MissingSourceRow } from "./MissingSourceRow";
import { SourcePropertiesDialog } from "./SourcePropertiesDialog";
import { Spinner } from "@/components/Spinner";

/** Release speed of the meter after a peak, as in broadcast meters. */
const DECAY_DB_PER_SECOND = 20;

/** Instant attack, steady release per channel, so the bars follow the real level without flicker. */
function useMeterLevels(peak: number[] | undefined): number[] {
  const raw = meterChannels(peak);
  const [shown, setShown] = useState(raw);
  const last = useRef<{ db: number[]; at: number }>({ db: [], at: 0 });
  useEffect(() => {
    const now = performance.now();
    const fall = ((now - last.current.at) / 1000) * DECAY_DB_PER_SECOND;
    const next = meterChannels(peak).map((db, channel) => Math.max(db, (last.current.db[channel] ?? MIN_DB) - fall, MIN_DB));
    last.current = { db: next, at: now };
    // A silent source sends the same values again and again; keeping the array skips the second render.
    setShown((previous) => (previous.length === next.length && previous.every((value, index) => value === next[index]) ? previous : next));
  }, [peak]);
  return shown;
}

export function MixerDock() {
  const t = useTranslations("mixer");
  const audio = useStudio((state) => state.snapshot?.audio ?? []);
  const missing = useStudio((state) => state.snapshot?.missingAudio);
  const [editing, setEditing] = useState<string | null>(null);
  const [tuning, setTuning] = useState<string | null>(null);
  const tuningMicrophone = audio.find((source) => source.name === tuning)?.microphone ?? false;

  return (
    <Dock title={t("title")}>
      {audio.length === 0 && !missing?.length ? (
        <DockEmpty icon={SlidersHorizontalIcon} text={t("empty")} />
      ) : (
        <div className="grid grid-cols-1 gap-4 p-3">
          {audio.map((source) => (
            <MixerChannel
              key={source.name}
              name={source.name}
              deflection={source.deflection}
              muted={source.muted}
              global={source.global}
              microphone={source.microphone}
              onProperties={setEditing}
              onAudioSettings={setTuning}
            />
          ))}
          {missing?.map((name) => <MissingSourceRow key={name} name={name} scene={null} />)}
        </div>
      )}
      <SourcePropertiesDialog source={editing} onClose={() => setEditing(null)} />
      <AudioSettingsDialog source={tuning} microphone={tuningMicrophone} onClose={() => setTuning(null)} />
    </Dock>
  );
}

const MixerChannel = memo(function MixerChannel({
  name,
  deflection,
  muted,
  global,
  microphone,
  onProperties,
  onAudioSettings,
}: {
  name: string;
  deflection: number;
  muted: boolean;
  global: boolean;
  microphone: boolean;
  onProperties: (name: string) => void;
  onAudioSettings: (name: string) => void;
}) {
  const t = useTranslations("mixer");
  const tt = useTranslations("tooltips");
  const run = useAction();

  return (
    <div className="grid min-w-0 grid-cols-1 gap-1.5">
      <div className="flex items-center gap-1 text-sm">
        <span dir="auto" className="min-w-0 flex-1 truncate text-start rtl:text-right" title={name}>{name}</span>
        {global && <DevicePicker source={name} microphone={microphone} />}
        <Tooltip label={tt("audioFilters")}>
          <Button variant="ghost" size="icon-sm" aria-label={t("audioSettings", { name })} onClick={() => onAudioSettings(name)}><AudioLinesIcon /></Button>
        </Tooltip>
        <Tooltip label={tt("sourceSettings")}>
          <Button variant="ghost" size="icon-sm" aria-label={t("properties", { name })} onClick={() => onProperties(name)}><Settings2Icon /></Button>
        </Tooltip>
      </div>
      <LevelMeter name={name} muted={muted} />
      <div className="flex items-center gap-2">
        <Slider
          className="min-w-0"
          min={0}
          max={1}
          step={0.01}
          value={[deflection]}
          aria-label={t("volume", { name })}
          aria-valuetext={formatDb(deflectionToDb(deflection))}
          onValueChange={([value]) => {
            const volume = clampVolume(value);
            if (volume !== null) void run(() => studio.setVolume(name, volume));
          }}
        />
        <span dir={muted ? undefined : "ltr"} className={cn("w-14 shrink-0 truncate text-end text-xs tabular-nums", muted ? "text-red-600 dark:text-red-500" : "text-muted-foreground")}>
          {muted ? t("muted") : formatDb(deflectionToDb(deflection))}
        </span>
        <Tooltip label={muted ? tt("unmute") : tt("mute")}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={muted ? t("unmute", { name }) : t("mute", { name })}
            aria-pressed={muted}
            onClick={() => void run(() => studio.setMuted(name, !muted))}
          >
            {muted ? <VolumeXIcon className="text-red-500" /> : <Volume2Icon />}
          </Button>
        </Tooltip>
      </div>
    </div>
  );
});

/** The only part that follows the audio levels, so 15 updates a second never re-render the channel's controls. */
const LevelMeter = memo(function LevelMeter({ name, muted }: { name: string; muted: boolean }) {
  const levels = useMeterLevels(useStudio((state) => state.levels[name]));

  return (
    <div className="grid gap-0.5" aria-hidden>
      {levels.map((level, channel) => (
        // The bar keeps its full width and is scaled, which needs no layout work on each update.
        <div key={channel} className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className={cn("size-full origin-left transition-transform duration-75 motion-reduce:transition-none rtl:origin-right", level > -9 ? "bg-red-500" : level > -20 ? "bg-yellow-400" : "bg-brand-green")}
            style={{ transform: `scaleX(${muted ? 0 : meterDeflection(level)})` }}
          />
        </div>
      ))}
    </div>
  );
});

/** Switches the device a desktop-audio or microphone channel captures, right from the mixer. */
function DevicePicker({ source, microphone }: { source: string; microphone: boolean }) {
  const t = useTranslations("mixer");
  const tt = useTranslations("tooltips");
  const tc = useTranslations("common");
  const run = useAction();
  const [open, setOpen] = useState(false);
  /** undefined while loading; null when the source has no device to pick; "failed" when the list could not be loaded. */
  const [choice, setChoice] = useState<AudioDeviceChoice | null | "failed" | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  /** Set by Retry, whose button disappears while the list reloads: focus goes to what the reload shows. */
  const refocus = useRef(false);

  useLayoutEffect(() => {
    if (!refocus.current || choice === undefined) return;
    refocus.current = false;
    const root = content.current;
    const active = document.activeElement;
    // Focus the user moved elsewhere stays there.
    if (!root || (active && active !== document.body && active !== root)) return;
    const target = root.querySelector<HTMLElement>("[role='option'][aria-selected='true'], [role='option'], button");
    (target ?? root).focus();
  }, [choice]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void run(() => studio.listAudioDevices(source)).then((result) => {
      if (!cancelled) setChoice(result === undefined ? "failed" : result);
    });
    return () => {
      cancelled = true;
    };
  }, [open, source, run, attempt]);

  const Icon = microphone ? MicIcon : SpeakerIcon;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        refocus.current = false;
        if (next) setChoice(undefined);
        setOpen(next);
      }}
    >
      <Tooltip label={tt("chooseDevice")}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={t("device", { name: source })}><Icon /></Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent ref={content} align="end" className="w-72 p-1">
        {choice === undefined ? (
          <div className="flex h-16 items-center justify-center">
            <Spinner label={t("loadingDevices")} className="size-4" />
          </div>
        ) : choice === "failed" ? (
          <div className="grid justify-items-center gap-2 px-3 py-3 text-center">
            <p role="alert" className="text-sm text-destructive">{t("devicesFailed")}</p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                refocus.current = true;
                content.current?.focus();
                setChoice(undefined);
                setAttempt((value) => value + 1);
              }}
            >
              {tc("retry")}
            </Button>
          </div>
        ) : !choice || choice.options.length === 0 ? (
          <p className="px-3 py-4 text-center text-sm text-muted-foreground">{t("noDevices")}</p>
        ) : (
          <>
          {/* An unplugged device leaves the channel silent with nothing selected in the list. */}
          {choice.current !== "default" && !choice.options.some((option) => option.value === choice.current) && (
            <p role="status" className="px-2 py-2 text-sm text-destructive">{t("deviceMissing")}</p>
          )}
          <div role="listbox" aria-label={t("device", { name: source })} onKeyDown={listKeys} className="grid max-h-72 overflow-y-auto">
            {choice.options.map((option) => {
              const selected = option.value === choice.current;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className="flex min-h-9 items-center gap-2 rounded-md px-2 text-start text-sm outline-none hover:bg-accent focus-visible:bg-accent"
                  onClick={async () => {
                    setOpen(false);
                    if (!selected) await run(() => studio.setAudioDevice(source, option.value));
                  }}
                >
                  <CheckIcon className={cn("size-4 shrink-0", !selected && "invisible")} />
                  <span className="truncate">{option.value === "default" ? t("systemDefault") : option.label || option.value}</span>
                </button>
              );
            })}
          </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
