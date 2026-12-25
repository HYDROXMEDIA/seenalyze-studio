import { afterEach, describe, expect, test } from "bun:test";
import { TwitchChat } from "./twitch-chat";
import type { ChatSink } from "./types";

const realWebSocket = globalThis.WebSocket;
const realWarn = console.warn;

class SilentSocket extends EventTarget {
  static readonly OPEN = 1;
  static opened: SilentSocket[] = [];
  readonly readyState = 1;
  readonly sent: string[] = [];
  closed = false;

  constructor() {
    super();
    SilentSocket.opened.push(this);
  }

  send(line: string): void {
    this.sent.push(line);
  }

  // A half-open connection: closing it never produces a close event.
  close(): void {
    this.closed = true;
  }
}

const sink: ChatSink = {
  messages: () => undefined,
  remove: () => undefined,
  removeAuthor: () => undefined,
  clear: () => undefined,
  event: () => undefined,
  status: () => undefined,
};

afterEach(() => {
  globalThis.WebSocket = realWebSocket;
  console.warn = realWarn;
  SilentSocket.opened = [];
});

describe("Twitch chat connection", () => {
  test("a silent socket is pinged, then replaced", async () => {
    console.warn = () => undefined;
    globalThis.WebSocket = SilentSocket as unknown as typeof WebSocket;
    const chat = new TwitchChat("twitch:1", async () => "channel", sink, 10, 10);
    chat.start();
    // The reconnect waits about a second (first backoff step).
    await new Promise((resolve) => setTimeout(resolve, 1400));
    chat.stop();
    expect(SilentSocket.opened.length).toBeGreaterThan(1);
    expect(SilentSocket.opened[0].sent).toContain("PING :tmi.twitch.tv");
    expect(SilentSocket.opened[0].closed).toBe(true);
  });
});
