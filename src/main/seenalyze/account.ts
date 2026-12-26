// SEENALYZE account sign-in (PKCE through the web dashboard) and calls to the
// dashboard's Studio API. Tokens live only in secure storage in this process.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { app, shell } from "electron";
import { deviceInfoHeaders } from "./device-info";
import type { DesignRequest, OverlayDefinition, SeenalyzeAccount } from "../../shared/overlays";
import type { SessionStatus } from "../../shared/types";
import { studioConfig } from "../config";
import { deleteSecret, getSecret, hasSecret, setSecret } from "../secrets";

export const STUDIO_SCHEME = "seenalyze-studio";
const CLIENT_ID = "studio-native";
const REDIRECT_URI = `${STUDIO_SCHEME}://oauth/callback`;
const SESSION_SECRET = "seenalyze:session";
/** The last profile the dashboard sent, so the app still opens without a connection. */
const PROFILE_SECRET = "seenalyze:profile";
const PLANS = ["hobby", "pro", "agency"] as const;
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const DESIGN_TIMEOUT_MS = 130_000;
const REFRESH_MARGIN_MS = 60_000;

interface Session {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}

interface TokenReply {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

interface CachedProfile {
  userId: string | null;
  profile: SeenalyzeAccount;
}

/** Who is asking, sent with every dashboard request (the account page lists devices by these). */
function deviceHeaders(): Record<string, string> {
  return {
    "X-Seenalyze-App": `studio/${app.getVersion()}`,
    "X-Seenalyze-Platform": process.platform,
    "X-Seenalyze-Device": encodeURIComponent(Array.from(hostname()).slice(0, 80).join("")),
    ...deviceInfoHeaders(),
  };
}

async function errorBody(response: Response): Promise<{ error?: unknown; minVersion?: unknown }> {
  const body: unknown = await response.json().catch((error: unknown) => {
    console.warn("[seenalyze] error reply unreadable", response.status, error instanceof Error ? error.name : "unknown");
    return null;
  });
  return body && typeof body === "object" ? (body as { error?: unknown; minVersion?: unknown }) : {};
}

/** The dashboard rejected the code or refresh token itself (`invalid_grant`). */
class InvalidGrant extends Error {}

interface PendingSignIn {
  state: string;
  verifier: string;
  resolve: (code: string) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

function base64Url(buffer: Buffer): string {
  return buffer.toString("base64").replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

export function seenalyzeOrigin(): string {
  const origin = studioConfig().seenalyzeOrigin ?? "https://seenalyzeai.com";
  const url = new URL(origin);
  // Plain HTTP is only acceptable for a local development dashboard.
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
    throw new Error("seenalyze-origin-invalid");
  }
  return url.origin;
}

/** The profile picture address, only when it is a plain https address. */
function httpsUrlOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    // Not an address: the account is shown with initials instead.
    return null;
  }
}

export class SeenalyzeAccountService {
  private pending: PendingSignIn | null = null;
  private refreshing: Promise<Session> | null = null;
  private cache: CachedProfile | null = null;
  /** A refreshed session the keychain refused to save: used for this run, so the app is not signed out. */
  private unsaved: Session | null = null;
  private status: Omit<SessionStatus, "signedIn"> = { ended: false, updateRequired: null, offline: false };
  /** Bumped by sign-out, so a token refresh that was already running cannot sign the user back in. */
  private generation = 0;

  constructor(private readonly events: { changed?: () => void; saveFailed?: () => void } = {}) {}

  get signedIn(): boolean {
    return this.session() !== null;
  }

  /** Read on every state push, so it only asks whether a session is saved (no decryption, never throws). */
  sessionStatus(): SessionStatus {
    return { signedIn: this.unsaved !== null || hasSecret(SESSION_SECRET), ...this.status };
  }

  /** The signed-in account's id, once the dashboard has sent it. */
  get userId(): string | null {
    return this.cachedEntry()?.userId ?? null;
  }

  cachedProfile(): SeenalyzeAccount | null {
    return this.signedIn ? (this.cachedEntry()?.profile ?? null) : null;
  }

  /** Stops waiting for the browser; the pending sign-in ends with `sign-in-cancelled`. */
  cancelSignIn(): void {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    clearTimeout(pending.timer);
    pending.reject(new Error("sign-in-cancelled"));
  }

  /** Opens the dashboard consent page and waits for the app link callback. */
  async signIn(): Promise<SeenalyzeAccount> {
    // Cancels the previous attempt and its timer, so that timer cannot end this attempt later.
    this.cancelSignIn();
    const verifier = base64Url(randomBytes(32));
    const challenge = base64Url(createHash("sha256").update(verifier).digest());
    const state = base64Url(randomBytes(16));
    const code = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending?.state === state) this.pending = null;
        reject(new Error("sign-in-expired"));
      }, SIGN_IN_TIMEOUT_MS);
      this.pending = { state, verifier, resolve, reject, timer };
      // The API route checks the request, signs the user in if needed and opens
      // the consent page with its one-time consent token; the page alone cannot.
      const url = new URL(`${seenalyzeOrigin()}/api/oauth/authorize`);
      url.search = new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI,
        response_type: "code",
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
      }).toString();
      shell.openExternal(url.toString()).catch((error: unknown) => {
        clearTimeout(timer);
        if (this.pending?.state === state) this.pending = null;
        console.error("[seenalyze] browser could not be opened for sign-in", error instanceof Error ? error.message : error);
        reject(error instanceof Error ? error : new Error("sign-in-cancelled"));
      });
    });
    let tokens: TokenReply;
    try {
      tokens = await this.tokenRequest({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, code_verifier: verifier });
    } catch (error) {
      if (error instanceof InvalidGrant) throw new Error("seenalyze-sign-in-failed", { cause: error });
      throw error;
    }
    this.forget();
    setSecret(SESSION_SECRET, JSON.stringify(this.sessionFrom(tokens)));
    this.setStatus({ ended: false });
    try {
      return await this.refreshProfile();
    } catch (error) {
      // A profile failure right after sign-in is a sign-in failure, not a designer one.
      if (error instanceof Error && ["seenalyze-signed-out", "app-update-required"].includes(error.message)) throw error;
      throw new Error("seenalyze-sign-in-failed", { cause: error });
    }
  }

  /** Handles `seenalyze-studio://oauth/callback?code=…&state=…`. Returns true if it was ours. */
  handleCallback(link: string): boolean {
    let url: URL;
    try {
      url = new URL(link);
    } catch (error) {
      console.warn("[seenalyze] ignored malformed app link", error);
      return false;
    }
    if (url.protocol !== `${STUDIO_SCHEME}:` || url.host !== "oauth" || url.pathname !== "/callback") return false;
    const pending = this.pending;
    if (!pending) return true;
    // A link for another attempt (or from any web page) must not cancel the sign-in in progress.
    if (url.searchParams.get("state") !== pending.state) {
      console.warn("[seenalyze] ignored app link for another sign-in attempt");
      return true;
    }
    this.pending = null;
    clearTimeout(pending.timer);
    const code = url.searchParams.get("code");
    if (!code) pending.reject(new Error("sign-in-cancelled"));
    else pending.resolve(code);
    return true;
  }

  async signOut(): Promise<void> {
    let session: Session | null = null;
    try {
      session = this.session();
    } catch (error) {
      // Locked secure storage: the session can't be revoked online, but signing out still forgets it here.
      console.warn("[seenalyze] session unreadable while signing out", error instanceof Error ? error.message : "unknown error");
    }
    this.forget();
    this.setStatus({ ended: false, offline: false });
    if (!session) return;
    await this.revoke(session);
  }

  /** Ends the session on the dashboard. The refresh token is sent along, or it would stay usable there. */
  private async revoke(session: Session): Promise<void> {
    try {
      const response = await fetch(`${seenalyzeOrigin()}/api/studio/auth/logout`, {
        method: "POST",
        headers: { ...deviceHeaders(), Authorization: `Bearer ${session.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(session.refreshToken ? { refresh_token: session.refreshToken } : {}),
        signal: AbortSignal.timeout(10_000),
      });
      // The device has already forgotten the session; the log is the trace of a revocation that did not happen.
      if (!response.ok) console.warn("[seenalyze] sign-out was not accepted", response.status);
    } catch (error) {
      console.warn("[seenalyze] sign-out request failed", error instanceof Error ? error.message : error);
    }
  }

  async refreshProfile(): Promise<SeenalyzeAccount> {
    const generation = this.generation;
    const response = await this.authorizedFetch("/api/studio/auth/me", { method: "GET" }, 15_000);
    const body = (await response.json()) as {
      user?: { id?: unknown; email?: string | null; displayName?: string | null; avatarUrl?: string | null; language?: string | null };
      subscription?: { plan?: unknown } | null;
      canUseDesigner?: boolean;
    };
    // Signed out while the answer was on its way: it must not bring the account back.
    if (generation !== this.generation) throw new Error("seenalyze-signed-out");
    const profile: SeenalyzeAccount = {
      email: body.user?.email ?? null,
      displayName: body.user?.displayName ?? null,
      avatarUrl: httpsUrlOrNull(body.user?.avatarUrl),
      canUseDesigner: body.canUseDesigner === true,
      language: body.user?.language ?? null,
      plan: PLANS.find((plan) => plan === body.subscription?.plan) ?? null,
    };
    this.remember({ userId: typeof body.user?.id === "string" ? body.user.id : null, profile });
    return profile;
  }

  /** Saves the account's interface language. The dashboard validates the value. */
  async saveLanguage(language: string): Promise<void> {
    await this.authorizedFetch(
      "/api/studio/auth/language",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ language }) },
      15_000,
    );
    const cached = this.cachedEntry();
    if (cached) this.remember({ ...cached, profile: { ...cached.profile, language } });
  }

  /** Asks the dashboard to design (or redesign) an overlay; charges the account's credits. */
  async design(
    request: DesignRequest,
    current?: Pick<OverlayDefinition, "html" | "fields">,
  ): Promise<{ design: unknown; creditsCharged: number | null }> {
    const kind = request.kind === "scene" ? "custom" : request.kind;
    const response = await this.authorizedFetch(
      "/api/studio/overlays/generate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
        body: JSON.stringify({ prompt: request.prompt, kind, current: current ? { html: current.html, fields: current.fields } : undefined }),
      },
      DESIGN_TIMEOUT_MS,
    );
    const body = (await response.json()) as { overlay?: unknown; creditsCharged?: unknown };
    return { design: body.overlay, creditsCharged: typeof body.creditsCharged === "number" ? body.creditsCharged : null };
  }

  // ----- internals ----------------------------------------------------------

  private async authorizedFetch(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const send = async (session: Session): Promise<Response> => {
      try {
        return await fetch(`${seenalyzeOrigin()}${path}`, {
          ...init,
          headers: { ...init.headers, ...deviceHeaders(), Authorization: `Bearer ${session.accessToken}` },
          signal: AbortSignal.timeout(timeoutMs),
          redirect: "error",
        });
      } catch (error) {
        // No network, a timeout or a refused redirect: say the service is unreachable instead of a generic failure.
        console.warn("[seenalyze] request failed before a reply", error instanceof Error ? error.name : "unknown");
        this.setStatus({ offline: true });
        throw new Error("seenalyze-unreachable", { cause: error });
      }
    };
    const session = await this.validSession();
    let response = await send(session);
    // The token was rejected before its time: refresh once. Only the refresh can say the session is over.
    if (response.status === 401) response = await send(await this.validSession(session.accessToken));
    this.setStatus({ offline: response.status === 503 });
    if (response.ok) {
      this.setStatus({ updateRequired: null });
      return response;
    }
    const body = await errorBody(response);
    this.checkVersion(response.status, body);
    // Still rejected with a fresh token: a dashboard problem, not the end of the session.
    if (response.status === 401) throw new Error("seenalyze-unreachable");
    throw new Error(dashboardErrorCode(response.status, typeof body.error === "string" ? body.error : ""));
  }

  /** Throws when the dashboard no longer accepts this app version. */
  private checkVersion(status: number, body: { error?: unknown; minVersion?: unknown }): void {
    if (status !== 426 || body.error !== "app.update_required") return;
    const minVersion = typeof body.minVersion === "string" && /^\d+(\.\d+){0,2}$/u.test(body.minVersion) ? body.minVersion : "";
    this.setStatus({ updateRequired: { minVersion } });
    throw new Error("app-update-required");
  }

  private setStatus(patch: Partial<Omit<SessionStatus, "signedIn">>): void {
    const next = { ...this.status, ...patch };
    if (JSON.stringify(next) === JSON.stringify(this.status)) return;
    this.status = next;
    this.events.changed?.();
  }

  private cachedEntry(): CachedProfile | null {
    if (this.cache) return this.cache;
    const raw = getSecret(PROFILE_SECRET);
    if (!raw) return null;
    try {
      this.cache = JSON.parse(raw) as CachedProfile;
    } catch (error) {
      console.warn("[seenalyze] saved profile unreadable and was removed", error instanceof Error ? error.name : "unknown");
      deleteSecret(PROFILE_SECRET);
    }
    return this.cache;
  }

  private remember(entry: CachedProfile): void {
    this.cache = entry;
    try {
      setSecret(PROFILE_SECRET, JSON.stringify(entry));
    } catch (error) {
      // Only the offline start depends on this copy; the account works without it.
      console.warn("[seenalyze] profile could not be saved for offline use", error instanceof Error ? error.message : "unknown error");
    }
  }

  /** Drops every trace of the current session and account from this computer. */
  private forget(): void {
    this.generation += 1;
    this.refreshing = null;
    this.unsaved = null;
    this.cache = null;
    deleteSecret(SESSION_SECRET);
    deleteSecret(PROFILE_SECRET);
  }

  /** The dashboard ended this session (signed out elsewhere, or the account changed). */
  private endSession(): Error {
    this.forget();
    this.setStatus({ ended: true });
    this.events.changed?.();
    return new Error("seenalyze-signed-out");
  }

  private session(): Session | null {
    if (this.unsaved) return this.unsaved;
    const raw = getSecret(SESSION_SECRET);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Session;
    } catch (error) {
      console.warn("[seenalyze] stored session unreadable; signing out", error);
      deleteSecret(SESSION_SECRET);
      return null;
    }
  }

  /** A session whose access token is usable; `rejected` is a token the dashboard just refused. */
  private async validSession(rejected?: string): Promise<Session> {
    const session = this.session();
    if (!session) throw new Error("seenalyze-signed-out");
    if (session.accessToken !== rejected && (rejected !== undefined || session.expiresAt - REFRESH_MARGIN_MS > Date.now())) return session;
    if (!session.refreshToken) throw this.endSession();
    if (this.refreshing) return this.refreshing;
    const generation = this.generation;
    const refreshing: Promise<Session> = this.tokenRequest({ grant_type: "refresh_token", refresh_token: session.refreshToken })
      .then(async (tokens) => {
        if (generation === this.generation) return this.keep(tokens, session);
        // Signed out meanwhile: the new tokens are revoked instead of saved.
        await this.revoke({ accessToken: tokens.access_token, refreshToken: tokens.refresh_token, expiresAt: 0 });
        throw new Error("seenalyze-signed-out");
      })
      .catch((error: unknown) => {
        // A sign-out or a newer sign-in owns the stored session now.
        if (generation !== this.generation) throw new Error("seenalyze-signed-out", { cause: error });
        const code = error instanceof Error ? error.message : "unknown";
        console.warn("[seenalyze] session refresh failed", code);
        // Only a rejected refresh token ends the session; anything else is tried again later.
        if (error instanceof InvalidGrant) throw this.endSession();
        throw error;
      })
      .finally(() => {
        if (this.refreshing === refreshing) this.refreshing = null;
      });
    this.refreshing = refreshing;
    return refreshing;
  }

  private async tokenRequest(params: Record<string, string>): Promise<TokenReply> {
    let response: Response;
    try {
      response = await fetch(`${seenalyzeOrigin()}/api/studio/oauth/token`, {
        method: "POST",
        headers: { ...deviceHeaders(), "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: CLIENT_ID, ...params }),
        signal: AbortSignal.timeout(20_000),
        redirect: "error",
      });
    } catch (error) {
      console.warn("[seenalyze] token request could not reach the dashboard", error instanceof Error ? error.message : error);
      this.setStatus({ offline: true });
      throw new Error("seenalyze-unreachable", { cause: error });
    }
    // Rate limits and server errors are temporary.
    if (response.status === 429 || response.status >= 500) throw new Error("seenalyze-unreachable");
    if (!response.ok) {
      const body = await errorBody(response);
      this.checkVersion(response.status, body);
      if ((response.status === 400 || response.status === 401) && body.error === "invalid_grant") throw new InvalidGrant("invalid_grant");
      console.warn("[seenalyze] token request refused", response.status);
      throw new Error("seenalyze-unreachable");
    }
    const body = (await response.json().catch((error: unknown) => {
      // For example a sign-in page of a public network answering instead of the dashboard.
      console.warn("[seenalyze] token response unreadable", error instanceof Error ? error.name : "unknown");
      return null;
    })) as Partial<TokenReply> | null;
    if (!body?.access_token) throw new Error("seenalyze-unreachable");
    return { access_token: body.access_token, refresh_token: body.refresh_token, expires_in: body.expires_in };
  }

  private sessionFrom(tokens: TokenReply, previous?: Session): Session {
    return {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? previous?.refreshToken,
      expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    };
  }

  /** Saves a refreshed session. The old refresh token is already spent, so a failed write must not lose this one. */
  private keep(tokens: TokenReply, previous: Session): Session {
    const session = this.sessionFrom(tokens, previous);
    try {
      setSecret(SESSION_SECRET, JSON.stringify(session));
      this.unsaved = null;
    } catch (error) {
      console.error("[seenalyze] refreshed session could not be saved", error instanceof Error ? error.message : "unknown error");
      this.unsaved = session;
      this.events.saveFailed?.();
    }
    return session;
  }
}

/** Maps dashboard API failures to the app's error codes. */
function dashboardErrorCode(status: number, error: string): string {
  if (status === 402) return "insufficient-credits";
  if (status === 403) return "designer-not-allowed";
  if (status === 409) return "design-duplicate";
  if (status === 429) return "design-rate-limited";
  if (status === 502 || error === "studio.errors.invalidDesign") return "design-invalid";
  if (error === "studio.errors.refundPending") return "design-refund-pending";
  return "design-unavailable";
}
