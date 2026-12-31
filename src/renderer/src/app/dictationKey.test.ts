import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { voiceController } from "../voice/voiceController";
import { followDictationKey } from "./dictationKey";
import { useShellStore } from "./store";
import { resetShell, settle } from "./storeTestKit";

/**
 * A hold of right Option through the real dictation key and store: the
 * captain's "I want to hold to record and release to submit", and the hold
 * whose release the window never hears (docs/composer.md, "Voice").
 */

const state = () => useShellStore.getState();

let handlers: Record<string, Array<(event: unknown) => void>>;
let transcribed: { resolve: (text: string | null) => void };
let send: ReturnType<typeof vi.fn>;
let clock = 0;
let stopKey: () => void;

const fire = (type: "keydown" | "keyup" | "blur", at: number) => {
  clock = at;
  for (const handler of handlers[type] ?? [])
    handler({ code: "AltRight", key: "Alt", repeat: false, preventDefault() {} });
};

beforeEach(() => {
  handlers = {};
  send = vi.fn(async () => ({ ok: true as const }));
  vi.stubGlobal("window", {
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      handlers[type] ??= [];
      handlers[type].push(handler);
    },
    removeEventListener: () => {},
    infinitary: {
      voice: { micAccess: async () => ({ access: "granted" }) },
      keyboard: { onTaken: () => () => {} },
      conversation: { send },
    },
  });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.spyOn(voiceController, "start").mockResolvedValue(undefined);
  vi.spyOn(voiceController, "finish").mockImplementation(
    () =>
      new Promise<string | null>((resolve) => {
        transcribed = { resolve };
      }),
  );
  vi.spyOn(voiceController, "abandon").mockImplementation(() => {});
  useShellStore.setState({
    view: "home",
    dictation: { enabled: true, key: "AltRight" },
    voiceSupported: true,
    voiceModelReady: true,
    firstRun: null,
    firstRunSettled: true,
    inputText: "Plan the release:",
    inputCaret: 17,
  });
  stopKey = followDictationKey();
});

afterEach(() => {
  stopKey();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetShell();
});

describe("a hold of right Option", () => {
  it("sends what it said, after what was typed, when the key comes up", async () => {
    fire("keydown", 0);
    await settle();
    expect(state().recording).toBe(true);

    fire("keyup", 2_000);
    expect(voiceController.finish).toHaveBeenCalledWith(true);
    transcribed.resolve("ship it Friday.");
    await settle();

    expect(send.mock.calls).toEqual([["Plan the release: ship it Friday."]]);
    expect(state()).toMatchObject({ recording: false, inputText: "" });
  });

  // macOS's microphone prompt took the window's focus on the captain's first hold.
  it("drops what it recorded when the window loses focus, and the next hold starts anew", async () => {
    fire("keydown", 0);
    await settle();

    fire("blur", 500);
    expect(voiceController.abandon).toHaveBeenCalledTimes(1);
    expect(state().recording).toBe(false);

    fire("keydown", 20_000);
    await settle();
    expect(state().recording).toBe(true);
    fire("keyup", 22_000);
    transcribed.resolve("ship it Friday.");
    await settle();

    expect(voiceController.finish).toHaveBeenCalledTimes(1);
    expect(send.mock.calls).toEqual([["Plan the release: ship it Friday."]]);
  });
});
