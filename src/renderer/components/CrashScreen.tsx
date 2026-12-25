import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { LoadFailed } from "@/components/LoadFailed";

function CrashMessage() {
  const t = useTranslations("errors.codes");
  return (
    <div className="flex h-full flex-col">
      {/* Keeps the window draggable while nothing else is shown. */}
      <div className="app-titlebar app-drag shrink-0" />
      <div className="grid flex-1 place-content-center p-6">
        <LoadFailed message={t("generic")} onRetry={() => window.location.reload()} />
      </div>
    </div>
  );
}

/**
 * A rendering error would otherwise leave an empty window. Streams and recordings
 * run outside it, so loading the page again is safe while live.
 */
export class CrashScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[ui] the window could not be drawn", error, info.componentStack);
  }

  render(): ReactNode {
    return this.state.failed ? <CrashMessage /> : this.props.children;
  }
}
