// YouTube: browser sign-in with PKCE and a loopback redirect, then
// liveStreams/liveBroadcasts management through the YouTube Data API.

import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { shell } from "electron";
import { BROADCAST_TITLE_MAX } from "../../shared/platforms";
import type { BroadcastInfo, YouTubeBroadcastOption } from "../../shared/types";
import { studioConfig } from "../config";
import { fetchPlatform, platformJson, postForm, storeToken, validAccessToken, type StoredToken, type TokenResponse } from "./tokens";

const SCOPE = "https://www.googleapis.com/auth/youtube";
const API = "https://www.googleapis.com/youtube/v3";
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
/** The chat and the overlay statistics ask for the live broadcast; one answer serves both. */
const ACTIVE_BROADCAST_CACHE_MS = 25_000;
/** Until then the daily quota is spent: background polling asks YouTube nothing. */
let quotaBlockedUntil = 0;

/** Cancels the sign-in still waiting for its browser callback, so a new attempt never leaves the old listener open. */
let cancelPendingSignIn: (() => void) | null = null;

export interface YouTubeAccount {
  id: string;
  displayName: string;
  channelId: string;
  /** Reusable liveStream id, created once per account. */
  streamId?: string;
}

interface YouTubeIngest {
  server: string;
  streamKey: string;
  streamId: string;
}

function clientId(): string {
  const id = studioConfig().youtubeClientId;
  if (!id) throw new Error("youtube-not-configured");
  return id;
}

export function youtubeConfigured(): boolean {
  return Boolean(studioConfig().youtubeClientId);
}

function base64Url(buffer: Buffer): string {
  return buffer.toString("base64").replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

function tokenParams(extra: Record<string, string>): Record<string, string> {
  const params: Record<string, string> = { client_id: clientId(), ...extra };
  const secret = studioConfig().youtubeClientSecret;
  if (secret) params.client_secret = secret;
  return params;
}

/** Opens the system browser and resolves once the user has approved access. */
export async function signInYouTube(callbackHtml: (ok: boolean) => string): Promise<YouTubeAccount> {
  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  const state = base64Url(randomBytes(16));

  cancelPendingSignIn?.();
  const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
    const settle = () => {
      clearTimeout(timer);
      server.close();
      if (cancelPendingSignIn === cancel) cancelPendingSignIn = null;
    };
    const cancel = () => {
      console.warn("[youtube] previous sign-in replaced by a new attempt");
      settle();
      reject(new Error("sign-in-cancelled"));
    };
    cancelPendingSignIn = cancel;
    const server = createServer((request, response) => {
      let url: URL;
      try {
        url = new URL(request.url ?? "/", "http://127.0.0.1");
      } catch (error) {
        // A malformed request must not throw inside the handler (that would crash the app); the sign-in keeps waiting.
        console.warn("[youtube] sign-in callback ignored a malformed request", error instanceof Error ? error.message : error);
        response.writeHead(400).end();
        return;
      }
      if (url.pathname !== "/callback") {
        response.writeHead(404).end();
        return;
      }
      if (url.searchParams.get("state") !== state) {
        console.warn("[youtube] sign-in callback with another state ignored");
        response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" }).end(callbackHtml(false));
        return;
      }
      const returnedCode = url.searchParams.get("code");
      const ok = Boolean(returnedCode);
      response.writeHead(ok ? 200 : 400, { "Content-Type": "text/html; charset=utf-8" }).end(callbackHtml(ok));
      settle();
      if (ok && returnedCode) resolve({ code: returnedCode, redirectUri });
      else reject(new Error("sign-in-cancelled"));
    });
    const timer = setTimeout(() => {
      settle();
      reject(new Error("sign-in-expired"));
    }, SIGN_IN_TIMEOUT_MS);
    let redirectUri = "";
    const fail = (error: unknown) => {
      console.error("[youtube] sign-in could not start", error instanceof Error ? error.message : error);
      settle();
      reject(new Error("platform-request-failed"));
    };
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      redirectUri = `http://127.0.0.1:${port}/callback`;
      const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      auth.search = new URLSearchParams({
        client_id: clientId(),
        redirect_uri: redirectUri,
        response_type: "code",
        scope: SCOPE,
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
        access_type: "offline",
        prompt: "consent",
      }).toString();
      shell.openExternal(auth.toString()).catch(fail);
    });
  });

  const token = await postForm<TokenResponse>(
    "https://oauth2.googleapis.com/token",
    tokenParams({ code, code_verifier: verifier, redirect_uri: redirectUri, grant_type: "authorization_code" }),
  );
  const channel = await youtubeRequest<{ items?: { id: string; snippet: { title: string } }[] }>(
    token.access_token,
    "/channels?part=snippet&mine=true",
  );
  const item = channel.items?.[0];
  if (!item) throw new Error("youtube-no-channel");
  const accountId = `youtube:${item.id}`;
  storeToken(accountId, token);
  return { id: accountId, displayName: item.snippet.title, channelId: item.id };
}

function refreshToken(token: StoredToken): Promise<TokenResponse> {
  return postForm<TokenResponse>(
    "https://oauth2.googleapis.com/token",
    tokenParams({ grant_type: "refresh_token", refresh_token: token.refreshToken ?? "" }),
  );
}

async function youtubeRequest<T>(accessToken: string, pathAndQuery: string, init: RequestInit = {}): Promise<T> {
  const response = await fetchPlatform(`${API}${pathAndQuery}`, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
  });
  if (response.status === 401) throw new Error("account-signed-out");
  if (response.status === 403 || response.status === 404) {
    const body = await platformJson<{ error?: { errors?: { reason?: string }[] } }>(response);
    const reason = body.error?.errors?.[0]?.reason;
    if (reason === "quotaExceeded") quotaBlockedUntil = nextQuotaReset(Date.now());
    throw new Error(youtubeErrorCode(reason));
  }
  if (!response.ok) throw new Error("platform-request-failed");
  if (response.status === 204) return undefined as T;
  return platformJson<T>(response);
}

function youtubeErrorCode(reason: string | undefined): string {
  switch (reason) {
    case "liveStreamingNotEnabled":
      return "youtube-live-not-enabled";
    case "quotaExceeded":
    case "rateLimitExceeded":
      return "youtube-quota-exceeded";
    case "liveChatEnded":
    case "liveChatNotFound":
      return "youtube-chat-ended";
    case "liveChatDisabled":
      return "youtube-chat-disabled";
    default:
      return "platform-request-failed";
  }
}

/** YouTube resets the daily quota at midnight Pacific time. */
function nextQuotaReset(now: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return now + (86_400 - (value("hour") * 3600 + value("minute") * 60 + value("second"))) * 1000;
}

/** How long background polling should stay quiet because the daily quota is used up (0 when it is not). */
export function youtubeQuotaRetryMs(): number {
  return Math.max(0, quotaBlockedUntil - Date.now());
}

function requireQuota(): void {
  if (youtubeQuotaRetryMs() > 0) throw new Error("youtube-quota-exceeded");
}

async function api<T>(accountId: string, pathAndQuery: string, init: RequestInit = {}): Promise<T> {
  const accessToken = await validAccessToken(accountId, refreshToken);
  return youtubeRequest<T>(accessToken, pathAndQuery, init);
}

interface LiveStreamResource {
  id: string;
  cdn: { ingestionInfo: { ingestionAddress: string; rtmpsIngestionAddress?: string; streamName: string } };
}

/** Returns the account's reusable ingest point, creating it on first use. */
export async function youtubeIngest(account: YouTubeAccount): Promise<YouTubeIngest> {
  let stream: LiveStreamResource | undefined;
  if (account.streamId) {
    const existing = await api<{ items?: LiveStreamResource[] }>(
      account.id,
      `/liveStreams?part=cdn&id=${encodeURIComponent(account.streamId)}`,
    );
    stream = existing.items?.[0];
  }
  if (!stream) {
    stream = await api<LiveStreamResource>(account.id, "/liveStreams?part=snippet,cdn,contentDetails", {
      method: "POST",
      body: JSON.stringify({
        snippet: { title: "SEENALYZE STUDIO" },
        cdn: { ingestionType: "rtmp", resolution: "variable", frameRate: "variable" },
        contentDetails: { isReusable: true },
      }),
    });
  }
  const info = stream.cdn.ingestionInfo;
  return { server: info.rtmpsIngestionAddress ?? info.ingestionAddress, streamKey: info.streamName, streamId: stream.id };
}

interface PreparedBroadcast {
  id: string;
  /** Chat of the broadcast; exists before it goes live, so chat can connect right away. */
  liveChatId?: string;
}

interface BroadcastResource {
  id: string;
  snippet?: { title?: string; scheduledStartTime?: string; liveChatId?: string };
  status?: { privacyStatus?: YouTubeBroadcastOption["privacy"] };
  contentDetails?: Record<string, unknown> & { enableAutoStart?: boolean; enableAutoStop?: boolean };
}

/** Broadcasts scheduled in YouTube Studio that haven't started yet. */
export async function listUpcomingYouTubeBroadcasts(account: YouTubeAccount): Promise<(YouTubeBroadcastOption & { liveChatId?: string })[]> {
  const result = await api<{ items?: BroadcastResource[] }>(
    account.id,
    "/liveBroadcasts?part=snippet,status&broadcastStatus=upcoming&broadcastType=all&maxResults=50",
  );
  return (result.items ?? [])
    .map((item) => ({
      id: item.id,
      title: item.snippet?.title ?? "",
      scheduledStartTime: item.snippet?.scheduledStartTime,
      privacy: item.status?.privacyStatus,
      liveChatId: item.snippet?.liveChatId,
    }))
    .sort((a, b) => (a.scheduledStartTime ?? "").localeCompare(b.scheduledStartTime ?? ""));
}

/**
 * Binds a broadcast made in YouTube Studio to the ingest stream and makes it
 * start and stop with the video, like broadcasts the app creates itself.
 */
export async function useExistingYouTubeBroadcast(account: YouTubeAccount, broadcastId: string, streamId: string): Promise<PreparedBroadcast> {
  const found = await api<{ items?: BroadcastResource[] }>(
    account.id,
    `/liveBroadcasts?part=snippet,contentDetails&id=${encodeURIComponent(broadcastId)}`,
  );
  const broadcast = found.items?.[0];
  if (!broadcast) throw new Error("youtube-broadcast-missing");
  const details = broadcast.contentDetails ?? {};
  if (!details.enableAutoStart || !details.enableAutoStop) {
    // Only the fields YouTube accepts back on update; the rest are read-only.
    const writable = { ...details };
    delete writable.boundStreamId;
    delete writable.boundStreamLastUpdateTimeMs;
    await api(account.id, "/liveBroadcasts?part=contentDetails", {
      method: "PUT",
      body: JSON.stringify({ id: broadcastId, contentDetails: { ...writable, enableAutoStart: true, enableAutoStop: true } }),
    });
  }
  await api(
    account.id,
    `/liveBroadcasts/bind?part=id&id=${encodeURIComponent(broadcastId)}&streamId=${encodeURIComponent(streamId)}`,
    { method: "POST" },
  );
  return { id: broadcastId, liveChatId: broadcast.snippet?.liveChatId };
}

/** YouTube refuses titles that are too long or contain angle brackets. */
function youtubeTitle(title: string): string {
  return title.replace(/[<>]/gu, "").trim().slice(0, BROADCAST_TITLE_MAX.youtube).trim();
}

/** Creates a broadcast bound to the ingest stream; it goes live when video arrives. */
export async function createYouTubeBroadcast(account: YouTubeAccount, streamId: string, info: BroadcastInfo): Promise<PreparedBroadcast> {
  const broadcast = await api<BroadcastResource>(account.id, "/liveBroadcasts?part=snippet,status,contentDetails", {
    method: "POST",
    body: JSON.stringify({
      snippet: { title: youtubeTitle(info.title) || "Live", scheduledStartTime: new Date().toISOString() },
      status: { privacyStatus: info.privacy ?? "public", selfDeclaredMadeForKids: false },
      contentDetails: { enableAutoStart: true, enableAutoStop: true, latencyPreference: "normal" },
    }),
  });
  try {
    await api(
      account.id,
      `/liveBroadcasts/bind?part=id&id=${encodeURIComponent(broadcast.id)}&streamId=${encodeURIComponent(streamId)}`,
      { method: "POST" },
    );
  } catch (error) {
    try {
      await deleteYouTubeBroadcast(account, broadcast.id);
    } catch (cleanupError) {
      console.error("[youtube] could not remove an unbound broadcast", cleanupError instanceof Error ? cleanupError.message : "unknown error");
    }
    throw error;
  }
  return { id: broadcast.id, liveChatId: broadcast.snippet?.liveChatId };
}

export async function completeYouTubeBroadcast(account: YouTubeAccount, broadcastId: string): Promise<void> {
  await api(
    account.id,
    `/liveBroadcasts/transition?part=status&broadcastStatus=complete&id=${encodeURIComponent(broadcastId)}`,
    { method: "POST" },
  );
}

/** Removes a broadcast that never went live, so it doesn't linger as "upcoming". */
export async function deleteYouTubeBroadcast(account: YouTubeAccount, broadcastId: string): Promise<void> {
  await api(account.id, `/liveBroadcasts?id=${encodeURIComponent(broadcastId)}`, { method: "DELETE" });
}

export async function revokeYouTube(accessToken: string): Promise<void> {
  await postForm("https://oauth2.googleapis.com/revoke", { token: accessToken }, false);
}

// ----- live chat -------------------------------------------------------------

interface ActiveBroadcast {
  id: string;
  liveChatId?: string;
}

const activeBroadcasts = new Map<string, { at: number; result: Promise<ActiveBroadcast | null> }>();

/** The channel's broadcast that is live right now, if any. */
function activeBroadcast(account: YouTubeAccount): Promise<ActiveBroadcast | null> {
  const cached = activeBroadcasts.get(account.id);
  if (cached && Date.now() - cached.at < ACTIVE_BROADCAST_CACHE_MS) return cached.result;
  const result = api<{ items?: { id: string; snippet?: { liveChatId?: string } }[] }>(
    account.id,
    "/liveBroadcasts?part=id,snippet&broadcastStatus=active&broadcastType=all&maxResults=5",
  ).then(({ items }) => {
    const item = items?.find((entry) => entry.snippet?.liveChatId) ?? items?.[0];
    return item ? { id: item.id, liveChatId: item.snippet?.liveChatId } : null;
  });
  const entry = { at: Date.now(), result };
  activeBroadcasts.set(account.id, entry);
  // A failed lookup is not remembered; the caller receives and reports the error through `result`.
  result.catch(() => {
    if (activeBroadcasts.get(account.id) === entry) activeBroadcasts.delete(account.id);
  });
  return result;
}

export async function activeLiveChatId(account: YouTubeAccount): Promise<string | null> {
  requireQuota();
  return (await activeBroadcast(account))?.liveChatId ?? null;
}

export interface YouTubeChatItem {
  id: string;
  snippet: {
    type: string;
    publishedAt: string;
    displayMessage?: string;
    authorChannelId?: string;
    superChatDetails?: { amountMicros?: string; amountDisplayString?: string; userComment?: string };
    superStickerDetails?: { amountMicros?: string; amountDisplayString?: string };
    membershipGiftingDetails?: { giftMembershipsCount?: number };
    newSponsorDetails?: { memberLevelName?: string; isUpgrade?: boolean };
    memberMilestoneChatDetails?: { memberMonth?: number; userComment?: string };
    messageDeletedDetails?: { deletedMessageId?: string };
    userBannedDetails?: { bannedUserDetails?: { channelId?: string } };
  };
  authorDetails?: {
    channelId: string;
    displayName: string;
    profileImageUrl?: string;
    isVerified?: boolean;
    isChatOwner?: boolean;
    isChatSponsor?: boolean;
    isChatModerator?: boolean;
  };
}

interface YouTubeChatPage {
  items: YouTubeChatItem[];
  nextPageToken?: string;
  pollingIntervalMillis?: number;
  offlineAt?: string;
}

export async function listChatMessages(account: YouTubeAccount, liveChatId: string, pageToken?: string): Promise<YouTubeChatPage> {
  requireQuota();
  const query = new URLSearchParams({ liveChatId, part: "snippet,authorDetails", maxResults: "200" });
  if (pageToken) query.set("pageToken", pageToken);
  const page = await api<Partial<YouTubeChatPage>>(account.id, `/liveChat/messages?${query.toString()}`);
  return { items: page.items ?? [], nextPageToken: page.nextPageToken, pollingIntervalMillis: page.pollingIntervalMillis, offlineAt: page.offlineAt };
}

// ----- live stats --------------------------------------------------------------

export interface YouTubeLiveStats {
  live: boolean;
  viewers: number;
  startedAt?: string;
}

/** Concurrent viewers of the channel's active broadcast (1–2 quota units per call). */
export async function youtubeLiveStats(account: YouTubeAccount): Promise<YouTubeLiveStats> {
  requireQuota();
  const id = (await activeBroadcast(account))?.id;
  if (!id) return { live: false, viewers: 0 };
  const videos = await api<{ items?: { liveStreamingDetails?: { concurrentViewers?: string; actualStartTime?: string } }[] }>(
    account.id,
    `/videos?part=liveStreamingDetails&id=${encodeURIComponent(id)}`,
  );
  const details = videos.items?.[0]?.liveStreamingDetails;
  return { live: true, viewers: Number(details?.concurrentViewers ?? 0) || 0, startedAt: details?.actualStartTime };
}

/** Public subscriber count of the signed-in channel (hidden counts return undefined). */
export async function youtubeSubscriberCount(account: YouTubeAccount): Promise<number | undefined> {
  requireQuota();
  const result = await api<{ items?: { statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean } }[] }>(
    account.id,
    "/channels?part=statistics&mine=true",
  );
  const statistics = result.items?.[0]?.statistics;
  if (!statistics || statistics.hiddenSubscriberCount) return undefined;
  return Number(statistics.subscriberCount) || 0;
}
