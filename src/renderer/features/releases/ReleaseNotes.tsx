// "What's new": opens by itself once after an update, and from the updates card at any time.
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/overlays";
import { studio } from "@/lib/studio";
import { useStudio } from "@/store/studio";
import { RELEASES, unseenReleases, type Release } from "../../../shared/releases";
import text from "./text.json";

const IMAGES = import.meta.glob<string>("./*.{png,jpg,webp}", { eager: true, query: "?url", import: "default" });
const SEEN_KEY = "studio.releaseNotes.seen";

export function ReleaseNotesDialog({ releases, onClose }: { releases: readonly Release[] | null; onClose: () => void }) {
  const t = useTranslations();
  const locale = useLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" });
  const copy = (text as Record<string, Record<string, { title: string; items: string[] }>>)[locale] ?? text.en;

  return (
    <Dialog open={releases !== null} onOpenChange={(open) => !open && onClose()}>
      {releases && (
        <DialogContent aria-describedby={undefined} className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("releaseNotes.title")}</DialogTitle>
          </DialogHeader>
          <div tabIndex={0} className="grid max-h-[60vh] gap-6 overflow-y-auto text-start">
            {releases.map((release) => {
              const entry = copy[release.version];
              if (!entry) return null;
              return (
                <article key={release.version}>
                  <img src={IMAGES[`./${release.image ?? `${release.version}.png`}`]} alt="" width={1600} height={900} className="h-auto w-full rounded-lg border" />
                  <h3 className="mt-3 text-base font-semibold">{entry.title}</h3>
                  <p className="text-sm text-muted-foreground">
                    {t("updates.version", { version: release.version })} · <time dateTime={release.date}>{date.format(new Date(release.date))}</time>
                  </p>
                  <ul className="mt-2 list-disc space-y-1 ps-5 text-sm">
                    {entry.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
          <DialogFooter>
            <Button onClick={onClose}>{t("releaseNotes.done")}</Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

/** The button that shows every release note. */
export function ReleaseNotesButton() {
  const t = useTranslations("releaseNotes");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        {t("title")}
      </Button>
      <ReleaseNotesDialog releases={open ? RELEASES : null} onClose={() => setOpen(false)} />
    </>
  );
}

function readSeen(current: string): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch (error) {
    console.error("[releases] could not read what was seen", error);
    // Unknown means seen: better than showing the notes on every launch.
    return current;
  }
}

function saveSeen(version: string) {
  try {
    localStorage.setItem(SEEN_KEY, version);
  } catch (error) {
    console.error("[releases] could not save what was seen", error);
  }
}

/** Shows what changed once after an update, after first-run setup is out of the way. */
export function ReleaseNotesAfterUpdate() {
  const ready = useStudio((state) => state.snapshot?.ready ?? false);
  const setupPending = useStudio((state) => state.snapshot?.setupPending ?? false);
  /** Set if setup was ever pending this launch: a new user has no update to hear about. */
  const newUser = useRef(false);
  const [shown, setShown] = useState<readonly Release[] | null>(null);
  const version = useRef<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    if (setupPending) {
      newUser.current = true;
      return;
    }
    let cancelled = false;
    studio
      .getAppInfo()
      .then((info) => {
        if (cancelled) return;
        version.current = info.version;
        const seen = readSeen(info.version);
        const unseen = unseenReleases(info.version, seen, !newUser.current);
        if (unseen.length > 0) setShown(unseen);
        else if (seen !== info.version) saveSeen(info.version);
      })
      .catch((error: unknown) => console.error("[releases] could not check for new release notes", error));
    return () => {
      cancelled = true;
    };
  }, [ready, setupPending]);

  return (
    <ReleaseNotesDialog
      releases={shown}
      onClose={() => {
        setShown(null);
        if (version.current) saveSeen(version.current);
      }}
    />
  );
}
