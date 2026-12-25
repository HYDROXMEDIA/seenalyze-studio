// The required SEENALYZE sign-in. The studio (and everything inside it: Settings, Overlays, the first-run
// setup) opens only for a confirmed account. Until the first lookup answers only a spinner shows, so
// neither the sign-in screen nor the studio flashes up and disappears again.
import { CircleAlertIcon, DownloadIcon, Loader2Icon, MessagesSquareIcon, RadioTowerIcon, SparklesIcon, XIcon, type LucideIcon } from "lucide-react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import appIcon from "@/assets/icons/seenalyze-app-icon.svg";
import { AppLinkButton } from "@/components/AppLinkButton";
import { SwapLabel } from "@/components/SwapLabel";
import { Button } from "@/components/ui/button";
import { SignOutButton } from "@/features/settings/SignOutButton";
import { LanguageSelect } from "@/features/SettingsPage";
import { UpdatesCard } from "@/features/updates/UpdatesCard";
import { accountGateView } from "@/lib/account-gate";
import { errorCode, studio } from "@/lib/studio";
import { useAction } from "@/lib/use-action";
import { useMediaQuery } from "@/lib/use-media-query";
import {
  cancelSeenalyzeSignIn,
  ensureSeenalyzeAccountLoaded,
  forgetSeenalyzeAccount,
  loadSeenalyzeAccount,
  signInSeenalyze,
  useSeenalyzeAccountState,
} from "@/lib/use-seenalyze-account";
import { useStudio } from "@/store/studio";
import { DotGridBackdrop } from "./DotGridBackdrop";
import { Spinner } from "@/components/Spinner";

export function SignInGate({ children }: { children: ReactNode }) {
  const t = useTranslations("signIn");
  const tc = useTranslations("common");
  const { state } = useSeenalyzeAccountState();
  const live = useStudio((store) => store.snapshot?.live ?? false);
  const ended = useStudio((store) => store.snapshot?.session.ended ?? false);
  const updateRequired = useStudio((store) => store.snapshot?.session.updateRequired != null);
  const signedIn = state.status === "ready" && state.account !== null;
  useEffect(() => ensureSeenalyzeAccountLoaded(), []);
  // Only when the session ends: a new sign-in may answer before the state push that clears the flag.
  useEffect(() => {
    if (ended) forgetSeenalyzeAccount();
  }, [ended]);

  const view = accountGateView(state, { live, updateRequired });
  if (view === "open") {
    return (
      <>
        {(updateRequired || (state.status === "ready" && !signedIn)) && <SessionBanner updateRequired={updateRequired} />}
        {children}
      </>
    );
  }
  if (view === "signed-out") return <SignInScreen />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Keeps the window draggable (and clear of the macOS window buttons) before the account is known. */}
      <div className="app-drag app-titlebar shrink-0" aria-hidden />
      {view === "loading" ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner label={tc("loading")} className="size-6" />
        </div>
      ) : view === "update" ? (
        <UpdateRequired />
      ) : (
        <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 overflow-y-auto p-8 text-center">
          <CircleAlertIcon aria-hidden className="size-12 text-muted-foreground" strokeWidth={1.5} />
          <p className="max-w-md text-sm text-muted-foreground">{t("checkFailed")}</p>
          <Button onClick={loadSeenalyzeAccount}>{tc("retry")}</Button>
          <UseAnotherAccount />
          <div className="w-full max-w-xl">
            <UpdatesCard />
          </div>
          <AppLinkButton link="help" variant="ghost">
            {t("help")}
          </AppLinkButton>
        </div>
      )}
    </div>
  );
}

/** A way out of an account that cannot be checked. */
function UseAnotherAccount() {
  const t = useTranslations("signIn");
  const run = useAction();
  const signOut = async () => {
    const done = await run(async () => {
      await studio.signOutSeenalyze();
      return true;
    });
    if (done) forgetSeenalyzeAccount();
  };
  return <SignOutButton label={t("anotherAccount")} onConfirm={() => void signOut()} />;
}

/** The dashboard no longer accepts this version: update here, or download the new one. Local data stays. */
function UpdateRequired() {
  const t = useTranslations("session");
  return (
    <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 overflow-y-auto p-8 text-center">
      <DownloadIcon aria-hidden className="size-12 text-muted-foreground" strokeWidth={1.5} />
      <h1 className="text-xl font-bold">{t("updateTitle")}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{t("updateDescription")}</p>
      <div className="w-full max-w-xl">
        <UpdatesCard autoCheck />
      </div>
      <AppLinkButton link="apps">{t("download")}</AppLinkButton>
    </div>
  );
}

/** Shown above the studio while a stream or recording keeps it open after the session or version ran out. */
function SessionBanner({ updateRequired }: { updateRequired: boolean }) {
  const t = useTranslations("session");
  const ts = useTranslations("settings");
  const te = useTranslations("errors.codes");
  const { signingIn } = useSeenalyzeAccountState();
  const [failure, setFailure] = useState<string | null>(null);
  const signIn = async () => {
    setFailure(null);
    try {
      await signInSeenalyze();
    } catch (error) {
      const code = errorCode(error);
      console.error("[session] sign-in failed", code);
      if (code !== "sign-in-cancelled") setFailure(code);
    }
  };
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 border-b bg-accent px-4 py-2 text-sm">
      <CircleAlertIcon aria-hidden className="size-4 shrink-0 text-destructive" />
      <p className="min-w-0 flex-1">
        {updateRequired ? t("updateWhileLive") : t("endedWhileLive")}
        {failure !== null && <span className="block text-destructive">{te.has(failure) ? te(failure) : te("generic")}</span>}
      </p>
      {!updateRequired && (
        <Button size="sm" variant="outline" onClick={() => void signIn()}>
          {signingIn && <Loader2Icon aria-hidden className="animate-spin" />}
          {ts("signIn")}
        </Button>
      )}
    </div>
  );
}

const FEATURES: readonly (readonly [LucideIcon, "multistream" | "chat" | "overlays"])[] = [
  [RadioTowerIcon, "multistream"],
  [MessagesSquareIcon, "chat"],
  [SparklesIcon, "overlays"],
];

function SignInScreen() {
  const t = useTranslations("signIn");
  const tc = useTranslations("common");
  const tu = useTranslations("updates");
  const te = useTranslations("errors.codes");
  const th = useTranslations("header");
  const { signingIn } = useSeenalyzeAccountState();
  const ended = useStudio((store) => store.snapshot?.session.ended ?? false);
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  /** Error code of the last attempt, translated when shown so a language change applies to it. */
  const [failure, setFailure] = useState<string | null>(null);

  const [showUpdates, setShowUpdates] = useState(false);
  useEffect(() => {
    if (!showUpdates) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowUpdates(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [showUpdates]);

  const start = async () => {
    setFailure(null);
    try {
      await signInSeenalyze();
    } catch (error) {
      const code = errorCode(error);
      console.error("[sign-in] SEENALYZE sign-in failed", code);
      // The user's own cancel needs no message.
      if (code !== "sign-in-cancelled") setFailure(code);
    }
  };

  const cancel = () => {
    cancelSeenalyzeSignIn().catch((error: unknown) => {
      console.error("[sign-in] SEENALYZE sign-in could not be cancelled", error);
      setFailure("generic");
    });
  };

  const label = signingIn ? t("openBrowserAgain") : t("continue");

  return (
    <div className="signin-gate">
      <DotGridBackdrop animate={!reduceMotion} />
      <div className="signin-scroll">
        <header className="signin-bar app-drag">
          <div className="signin-brand">
            <img src={appIcon} alt="" className="size-8 shrink-0 rounded-lg" draggable={false} />
            <span>{th("appName")}</span>
          </div>
          <div className="app-no-drag flex items-center gap-2">
            <LanguageSelect className="w-auto min-w-36" />
            <Button type="button" variant="ghost" size="icon" aria-label={showUpdates ? tc("close") : tu("title")} aria-pressed={showUpdates} onClick={() => setShowUpdates(!showUpdates)}>
              {showUpdates ? <XIcon /> : <DownloadIcon />}
            </Button>
          </div>
        </header>
        {showUpdates && (
          <main className="signin-main">
            <div className="w-full max-w-xl">
              <UpdatesCard autoCheck />
            </div>
          </main>
        )}
        <main className="signin-main" hidden={showUpdates}>
          <h1 className="signin-headline">
            <span className="signin-line">
              <span style={{ "--line-index": 0 } as CSSProperties}>{t("headline.first")}</span>
            </span>
            <span className="signin-line">
              <span className="signin-accent" style={{ "--line-index": 1 } as CSSProperties}>
                {t("headline.second")}
              </span>
            </span>
          </h1>
          <ul className="signin-features">
            {FEATURES.map(([Icon, key]) => (
              <li key={key} className="signin-feature">
                <Icon aria-hidden className="size-4" />
                <span>{t(`features.${key}`)}</span>
              </li>
            ))}
          </ul>
          <form
            className="signin-actions"
            onSubmit={(event) => {
              event.preventDefault();
              void start();
            }}
          >
            {ended && failure === null && !signingIn && (
              <p role="alert" className="signin-error select-text">
                <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>{t("ended")}</span>
              </p>
            )}
            {failure !== null && (
              <p role="alert" className="signin-error select-text">
                <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>{te.has(failure) ? te(failure) : te("generic")}</span>
              </p>
            )}
            <button type="submit" className="signin-cta">
              <SwapLabel key={label} text={label} />
            </button>
            {signingIn && (
              <>
                <p role="status" className="signin-waiting">
                  <Loader2Icon aria-hidden className="size-4 animate-spin" />
                  <span>{t("waiting")}</span>
                </p>
                <Button type="button" variant="ghost" size="sm" className="self-center" onClick={cancel}>
                  {tc("cancel")}
                </Button>
              </>
            )}
          </form>
        </main>
        <footer className="signin-footer">
          <span>{t("footer.studio")}</span>
          <nav className="flex flex-wrap items-center gap-x-4">
            {(["terms", "privacy", "help"] as const).map((link) => (
              <AppLinkButton key={link} link={link} variant="ghost" className="h-auto p-0 text-inherit underline hover:bg-transparent dark:hover:bg-transparent">
                {t(link)}
              </AppLinkButton>
            ))}
          </nav>
        </footer>
      </div>
    </div>
  );
}
