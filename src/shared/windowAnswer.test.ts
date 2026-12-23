import { WINDOW_ASK_LIVE, WINDOW_ASK_WORDS, type WindowAnswer } from "@shared/windowAsks";
import { describe, expect, it, vi } from "vitest";
import { keymapSnapshot, presetKeymap } from "./keymap";
import type { KeyReminderChange } from "./keyReminders";
import { answerKeyChange, answerKeyReminders, answerWindowAsk } from "./windowAnswer";

/**
 * The captain's pick (add-window-target): a window answers the first mate's
 * ask about its own settings as its own Settings would, and only an ask for it.
 */
describe("a window's answer to the first mate", () => {
  const ask = (deviceId: string, channel: string, args: unknown[] = []) => ({
    id: "ask-1",
    deviceId,
    channel,
    args,
  });
  const answering = async (
    payload: unknown,
    answer: (channel: string, args: readonly unknown[]) => Promise<unknown>,
  ) => {
    const sent: [string, WindowAnswer][] = [];
    await answerWindowAsk(payload, "studio", answer, async (id, said) => {
      sent.push([id, said]);
    });
    return sent;
  };

  it("answers its own ask with the result, or with why it could not, and leaves another window's alone", async () => {
    expect(WINDOW_ASK_LIVE).toBe("inf:view:ask");
    expect(
      await answering(ask("studio", "inf:settings:layout:get"), async () => ({ morePick: null })),
    ).toEqual([["ask-1", { ok: true, result: { morePick: null } }]]);
    expect(
      await answering(ask("studio", "inf:update:check"), async () => {
        throw new Error("Updates are off on this Mac.");
      }),
    ).toEqual([["ask-1", { ok: false, message: "Updates are off on this Mac." }]]);
    let ran = false;
    expect(
      await answering(ask("laptop", "inf:settings:layout:get"), async () => {
        ran = true;
      }),
    ).toEqual([]);
    expect(ran).toBe(false);
  });

  const ownSettings = (start: Record<string, unknown>) => {
    let own = start;
    const applied: unknown[] = [];
    const answer = async (channel: string, args: readonly unknown[]) => {
      if (channel === "inf:settings:appearance:get") return own;
      applied.push(args[0]);
      own = args[0] as Record<string, unknown>;
      return own;
    };
    return { answer, applied };
  };

  it("changes only what the change changes, over its own value now, and answers its value from before", async () => {
    // The first mate read dark; this window's own Settings chose light since.
    const start = { theme: "light", usageUnit: "tokens" };
    const { answer, applied } = ownSettings(start);
    const sent = await answering(
      {
        ...ask("studio", "inf:settings:appearance:set", [{ theme: "dark", usageUnit: "usd" }]),
        changes: [{ field: "usageUnit", was: "tokens" }],
      },
      answer,
    );
    expect(applied).toEqual([{ theme: "light", usageUnit: "usd" }]);
    expect(sent).toEqual([
      ["ask-1", { ok: true, result: { theme: "light", usageUnit: "usd" }, before: start }],
    ]);
  });

  it("changes nothing when a field it changes moved here since the first mate read it", async () => {
    // The first mate read the music at 40 and asks to play it; here it went to 70 since.
    const { answer, applied } = ownSettings({ ambientMusic: false, ambientVolume: 70 });
    const sent = await answering(
      {
        ...ask("studio", "inf:settings:appearance:set", [
          { ambientMusic: true, ambientVolume: 40 },
        ]),
        changes: [
          { field: "ambientMusic", was: false },
          { field: "ambientVolume", was: 40 },
        ],
      },
      answer,
    );
    expect(applied).toEqual([]);
    expect(sent).toEqual([
      ["ask-1", { ok: false, message: WINDOW_ASK_WORDS.changedThere(["ambientVolume"]) }],
    ]);
  });

  it("switches the window's own key reminder", () => {
    let on = true;
    const reminders = {
      current: () => ({ on, pressed: {} }),
      change: (next: KeyReminderChange) => {
        if (typeof next === "boolean") on = next;
        return { on, pressed: {} };
      },
    };
    expect(answerKeyReminders(reminders, "inf:keyboard:reminders:set", [false])).toMatchObject({
      on: false,
    });
    expect(answerKeyReminders(reminders, "inf:keyboard:reminders", [])).toMatchObject({
      on: false,
    });
    expect(() => answerKeyReminders(null, "inf:keyboard:reminders", [])).toThrow("no key reminder");
    expect(() => answerKeyReminders(reminders, "inf:keyboard:reminders:set", ["off"])).toThrow(
      "malformed request",
    );
    expect(on).toBe(false);
  });
});

/** The captain asked the first mate to bind Open the conversation to ⌃B B (INF-29). */
describe("a window's answer to a command's keys", () => {
  const keymap = () => {
    let snapshot = keymapSnapshot({ saved: presetKeymap("tmux"), unreadable: false }, 1);
    return {
      system: "mac" as const,
      current: () => snapshot,
      save: vi.fn((saved: ReturnType<typeof presetKeymap>) => {
        snapshot = keymapSnapshot({ saved, unreadable: false }, snapshot.version + 1);
        return snapshot;
      }),
    };
  };

  it("reads the preset and prefix, saves a change whole and says the command's keys after", () => {
    const own = keymap();
    expect(answerKeyChange(own, "inf:keyboard:keys", [])).toEqual({
      preset: "tmux",
      prefix: { key: "b", ctrl: true },
    });
    const said = answerKeyChange(own, "inf:keyboard:change", [
      {
        command: "firstmate.reply",
        key: { key: "b", ctrl: true, second: { key: "b" } },
        mode: "add",
      },
    ]);
    expect(said.changed?.keys).toContain("⌃B B");
    expect(own.save).toHaveBeenCalledTimes(1);
  });

  it("saves nothing when the change is refused, and says when the window has no keys yet", () => {
    const own = keymap();
    expect(() =>
      answerKeyChange(own, "inf:keyboard:change", [
        { command: "firstmate.reply", key: { key: "q", meta: true }, mode: "add" },
      ]),
    ).toThrow(/Quit/i);
    expect(own.save).not.toHaveBeenCalled();
    expect(() => answerKeyChange(null, "inf:keyboard:change", [])).toThrow(/not installed/);
  });
});
