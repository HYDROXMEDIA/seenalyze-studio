// Which full-window surface the required SEENALYZE sign-in shows. Pure, so the decision can be tested
// without a window: the studio opens only for a confirmed account, and nothing (neither the gate nor
// the studio) is shown before the first account lookup has answered. A running stream or recording is
// never covered: the studio (with its stop buttons) stays, under a banner, until it ends.
import type { SeenalyzeAccount } from "../../shared/overlays";

/**
 * The SEENALYZE account, with "could not be checked" kept apart from "signed out", so a failed lookup offers a
 * retry instead of looking like the user is not signed in.
 */
export type AccountState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; account: SeenalyzeAccount | null };

/**
 * `loading`: spinner only. `failed`: error with Retry. `signed-out`: the sign-in screen.
 * `update`: this version is no longer accepted. `open`: the studio.
 */
type AccountGateView = "loading" | "failed" | "signed-out" | "update" | "open";

export function accountGateView(state: AccountState, session: { live: boolean; updateRequired: boolean } = { live: false, updateRequired: false }): AccountGateView {
  if (session.live) return "open";
  if (session.updateRequired) return "update";
  if (state.status === "loading") return "loading";
  if (state.status === "failed") return "failed";
  return state.account ? "open" : "signed-out";
}
