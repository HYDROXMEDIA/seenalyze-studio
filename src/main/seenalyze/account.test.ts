import { afterEach, describe, expect, mock, test } from "bun:test";

const secrets = new Map<string, string>();
const opened: string[] = [];
let keychainBroken = false;

mock.module("electron", () => ({
  app: { getVersion: () => "1.2.3" },
  shell: {
    openExternal: async (url: string) => {
      opened.push(url);
    },
  },
}));
mock.module("../config", () => ({ studioConfig: () => ({ seenalyzeOrigin: "https://dashboard.test" }) }));
mock.module("../secrets", () => ({
  getSecret: (name: string) => secrets.get(name) ?? null,
  hasSecret: (name: string) => secrets.has(name),
  setSecret: (name: string, value: string) => {
    if (keychainBroken) throw new Error("secure-storage-unavailable");
    secrets.set(name, value);
  },
  deleteSecret: (name: string) => void secrets.delete(name),
}));

const { SeenalyzeAccountService } = await import("./account");

const realFetch = globalThis.fetch;
const realWarn = console.warn;
const realError = console.error;

function quiet(): void {
  // The code under test logs its failures; the expected ones would only clutter the test output.
  console.warn = () => undefined;
  console.error = () => undefined;
}

function expiredSession(): void {
  secrets.set("seenalyze:session", JSON.stringify({ accessToken: "old", refreshToken: "refresh", expiresAt: Date.now() - 1000 }));
}

function stubFetch(handler: (url: string, init?: RequestInit) => Promise<Response>): void {
  // The app always passes fetch a string address.
  globalThis.fetch = Object.assign((input: unknown, init?: RequestInit) => handler(String(input), init), { preconnect: realFetch.preconnect });
}

afterEach(() => {
  globalThis.fetch = realFetch;
  console.warn = realWarn;
  console.error = realError;
  secrets.clear();
  opened.length = 0;
  keychainBroken = false;
});

describe("session refresh", () => {
  test("an unreachable dashboard keeps the session and reports the connection problem", async () => {
    quiet();
    expiredSession();
    stubFetch(async () => {
      throw new TypeError("fetch failed");
    });
    const account = new SeenalyzeAccountService();
    await expect(account.refreshProfile()).rejects.toThrow("seenalyze-unreachable");
    expect(secrets.has("seenalyze:session")).toBe(true);
    expect(account.signedIn).toBe(true);
  });

  test("a server error keeps the session", async () => {
    quiet();
    expiredSession();
    stubFetch(async () => new Response("{}", { status: 503 }));
    const account = new SeenalyzeAccountService();
    await expect(account.refreshProfile()).rejects.toThrow("seenalyze-unreachable");
    expect(secrets.has("seenalyze:session")).toBe(true);
  });

  test("a rejected refresh token signs out", async () => {
    quiet();
    expiredSession();
    stubFetch(async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }));
    const account = new SeenalyzeAccountService();
    await expect(account.refreshProfile()).rejects.toThrow("seenalyze-signed-out");
    expect(secrets.has("seenalyze:session")).toBe(false);
  });
});

describe("sign-out", () => {
  test("revokes the refresh token on the dashboard", async () => {
    secrets.set("seenalyze:session", JSON.stringify({ accessToken: "access", refreshToken: "refresh", expiresAt: Date.now() + 3_600_000 }));
    const sent: { url: string; init?: RequestInit }[] = [];
    stubFetch(async (url, init) => {
      sent.push({ url, init });
      return new Response("{}", { status: 200 });
    });
    await new SeenalyzeAccountService().signOut();
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("https://dashboard.test/api/studio/auth/logout");
    expect(JSON.parse(String(sent[0].init?.body))).toEqual({ refresh_token: "refresh" });
    expect(new Headers(sent[0].init?.headers).get("content-type")).toBe("application/json");
    expect(secrets.has("seenalyze:session")).toBe(false);
  });

  test("a refresh that was still running does not sign the user back in", async () => {
    quiet();
    expiredSession();
    let answer: (response: Response) => void = () => undefined;
    stubFetch((url) =>
      url.endsWith("/token")
        ? new Promise<Response>((resolve) => {
            answer = resolve;
          })
        : Promise.resolve(new Response("{}", { status: 200 })),
    );
    const account = new SeenalyzeAccountService();
    const profile = account.refreshProfile().catch((error: unknown) => (error instanceof Error ? error.message : "unknown"));
    await account.signOut();
    answer(new Response(JSON.stringify({ access_token: "new", refresh_token: "newer" }), { status: 200 }));
    expect(await profile).toBe("seenalyze-signed-out");
    expect(secrets.has("seenalyze:session")).toBe(false);
  });
});

describe("sign-in attempts", () => {
  test("starting a new sign-in cancels the previous one without ending the new one", async () => {
    const account = new SeenalyzeAccountService();
    const first = account.signIn();
    const firstResult = first.catch((error: unknown) => (error instanceof Error ? error.message : "unknown"));
    await Promise.resolve();
    const second = account.signIn();
    expect(await firstResult).toBe("sign-in-cancelled");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const state = new URL(opened[1]).searchParams.get("state");
    expect(state).not.toBeNull();
    // The second attempt still accepts its own callback after the first was replaced.
    stubFetch(async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }));
    expect(account.handleCallback(`seenalyze-studio://oauth/callback?code=abc&state=${state}`)).toBe(true);
    await expect(second).rejects.toThrow("seenalyze-sign-in-failed");
  });

  test("a callback with another attempt's state is ignored", async () => {
    quiet();
    const account = new SeenalyzeAccountService();
    const attempt = account.signIn().catch((error: unknown) => (error instanceof Error ? error.message : "unknown"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(account.handleCallback("seenalyze-studio://oauth/callback?code=abc&state=forged")).toBe(true);
    account.cancelSignIn();
    expect(await attempt).toBe("sign-in-cancelled");
  });
});

function validSession(): void {
  secrets.set("seenalyze:session", JSON.stringify({ accessToken: "access", refreshToken: "refresh", expiresAt: Date.now() + 3_600_000 }));
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const ME = { user: { id: "user-1", email: "a@example.test" }, canUseDesigner: true, subscription: { plan: "pro" } };

describe("a rejected access token", () => {
  test("is refreshed once and the request repeated with the new one", async () => {
    validSession();
    const seen: string[] = [];
    stubFetch(async (url, init) => {
      if (url.endsWith("/token")) return json({ access_token: "new", refresh_token: "newer" });
      const token = new Headers(init?.headers).get("authorization") ?? "";
      seen.push(token);
      return token === "Bearer new" ? json(ME) : json({}, 401);
    });
    const profile = await new SeenalyzeAccountService().refreshProfile();
    expect(seen).toEqual(["Bearer access", "Bearer new"]);
    expect(profile.plan).toBe("pro");
  });

  test("signs out only when the refresh says invalid_grant, and says the session ended", async () => {
    quiet();
    validSession();
    stubFetch(async (url) => (url.endsWith("/token") ? json({ error: "invalid_grant" }, 400) : json({}, 401)));
    const account = new SeenalyzeAccountService();
    await expect(account.refreshProfile()).rejects.toThrow("seenalyze-signed-out");
    expect(account.sessionStatus()).toMatchObject({ signedIn: false, ended: true });
  });

  test("keeps the session when the refresh fails any other way", async () => {
    quiet();
    for (const reply of [() => json({ error: "invalid_client" }, 401), () => json({}, 429), () => new Response("<html>", { status: 200 }), () => new Response("", { status: 403 })]) {
      validSession();
      stubFetch(async (url) => (url.endsWith("/token") ? reply() : json({}, 401)));
      const account = new SeenalyzeAccountService();
      await expect(account.refreshProfile()).rejects.toThrow("seenalyze-unreachable");
      expect(account.signedIn).toBe(true);
    }
  });

  test("a refreshed session the keychain cannot save keeps the app signed in and says so", async () => {
    quiet();
    validSession();
    let failures = 0;
    stubFetch(async (url, init) => {
      if (url.endsWith("/token")) return json({ access_token: "new", refresh_token: "newer" });
      return new Headers(init?.headers).get("authorization") === "Bearer new" ? json(ME) : json({}, 401);
    });
    const account = new SeenalyzeAccountService({ saveFailed: () => void (failures += 1) });
    keychainBroken = true;
    await account.refreshProfile();
    expect(failures).toBe(1);
    expect(account.signedIn).toBe(true);
  });
});

describe("offline start", () => {
  test("the last profile is there for a new run without a connection, and goes with sign-out", async () => {
    quiet();
    validSession();
    stubFetch(async () => json(ME));
    await new SeenalyzeAccountService().refreshProfile();
    stubFetch(async () => {
      throw new TypeError("offline");
    });
    const later = new SeenalyzeAccountService();
    await expect(later.refreshProfile()).rejects.toThrow("seenalyze-unreachable");
    expect(later.cachedProfile()?.email).toBe("a@example.test");
    expect(later.userId).toBe("user-1");
    expect(later.sessionStatus().offline).toBe(true);
    await later.signOut();
    expect([...secrets.keys()]).toEqual([]);
  });
});

describe("dashboard contract", () => {
  test("sends the app, platform and device headers", async () => {
    validSession();
    let headers = new Headers();
    stubFetch(async (_url, init) => {
      headers = new Headers(init?.headers);
      return json(ME);
    });
    await new SeenalyzeAccountService().refreshProfile();
    expect(headers.get("x-seenalyze-app")).toBe("studio/1.2.3");
    expect(headers.get("x-seenalyze-platform")).toBe(process.platform);
    expect(decodeURIComponent(headers.get("x-seenalyze-device") ?? "").length).toBeGreaterThan(0);
  });

  test("a version that is too old is reported without signing out", async () => {
    quiet();
    validSession();
    stubFetch(async () => json({ error: "app.update_required", minVersion: "2.0.0" }, 426));
    const account = new SeenalyzeAccountService();
    await expect(account.refreshProfile()).rejects.toThrow("app-update-required");
    expect(account.sessionStatus()).toMatchObject({ signedIn: true, updateRequired: { minVersion: "2.0.0" } });
  });
});
