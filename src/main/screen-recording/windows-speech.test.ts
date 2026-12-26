import { describe, expect, mock, test } from "bun:test";
import path from "node:path";

const userData = path.join("/Users", "Donát", "AppData");
mock.module("electron", () => ({ app: { getPath: () => userData } }));

const { windowsModelFolder, windowsSpeechArgs } = await import("./windows-speech");

describe("Windows caption recognizer", () => {
  test("is given the model by file name from its folder, so an accented user folder stays out of the arguments", () => {
    const args = windowsSpeechArgs(5000, "server");
    const model = args[args.indexOf("--model") + 1] ?? "";
    expect(model).toBe("ggml-large-v3-turbo-q5_0.bin");
    expect(path.join(windowsModelFolder(), model)).toBe(path.join(userData, "models", model));
    expect(args.join(" ")).not.toContain("Donát");
  });
});
