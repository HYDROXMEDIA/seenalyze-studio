import { afterEach, describe, expect, mock, test } from "bun:test";
import type { ChatEvent, ChatMessage } from "../../shared/types";
import type { ChatAccount, ChatHub as Hub } from "./hub";
import type { ChatSink } from "./types";

// Bun shares module mocks between test files, so this one offers what the others need too.
mock.module("electron", () => ({ app: {}, safeStorage: {}, shell: { openExternal: async () => undefined } }));
mock.module("../config", () => ({ studioConfig: () => ({}) }));
mock.module("../secrets", () => ({
  getSecret: () => null,
  setSecret: () => undefined,
  deleteSecret: () => undefined,
  secretNames: { token: (accountId: string) => `oauth:${accountId}` },
}));

const { ChatHub } = await import("./hub");

const message = (id: string, accountId: string, authorId: string): ChatMessage => ({
  id, platform: "twitch", accountId, authorId, authorName: authorId, badges: [], segments: [{ type: "text", text: id }], timestamp: 1,
});

let hub: Hub | null = null;
afterEach(() => {
  hub?.stopAll();
  hub = null;
});

/** A hub without accounts, so nothing connects; messages go in through the sink its sources use. */
function setup(): { events: ChatEvent[]; sink: ChatSink } {
  const events: ChatEvent[] = [];
  hub = new ChatHub({
    accounts: (): ChatAccount[] => [],
    twitchLogin: async () => "login",
    youtubeChatId: () => undefined,
    youtubeStreaming: () => false,
    emit: (event) => void events.push(event),
  });
  const sink = (hub as unknown as { sinkFor(accountId: string, platform: string): ChatSink }).sinkFor("a", "twitch");
  return { events, sink };
}

describe("chat moderation", () => {
  test("a ban names the messages already shown and drops the ones still waiting", async () => {
    const { events, sink } = setup();
    sink.messages([message("m1", "a", "bad"), message("m2", "a", "good")]);
    await new Promise((resolve) => setTimeout(resolve, 150));
    sink.messages([message("m3", "a", "bad")]);
    sink.removeAuthor("bad");
    expect(events.at(-1)).toEqual({ type: "removeAuthor", platform: "twitch", authorId: "bad", ids: ["m1"] });
    expect(hub?.state().messages.map((entry) => entry.id)).toEqual(["m2"]);
  });

  test("clearing the chat names every message shown", async () => {
    const { events, sink } = setup();
    sink.messages([message("m1", "a", "x"), message("m2", "a", "y")]);
    await new Promise((resolve) => setTimeout(resolve, 150));
    sink.clear();
    expect(events.at(-1)).toEqual({ type: "clear", accountId: "a", ids: ["m1", "m2"] });
  });
});
