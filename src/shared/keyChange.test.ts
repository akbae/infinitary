import { describe, expect, it } from "vitest";
import { type KeyChange, keymapAfterChange } from "./keyChange";
import { keymapSnapshot, presetKeymap, resolveBindings } from "./keymap";

/**
 * The captain asked the first mate to bind "Open the conversation" to prefix b
 * (⌃B B on the tmux preset): the change follows Keyboard settings' rules for
 * a free key, a held key, a key a command may not take, remove and reset.
 */
const tmux = () => keymapSnapshot({ saved: presetKeymap("tmux"), unreadable: false }, 1);
const bound = (snapshot = tmux()) => ({
  snapshot,
  change: (change: KeyChange) => keymapAfterChange(snapshot, change, "mac"),
});
const prefixB = { key: "b", ctrl: true, second: { key: "b" } };
const keysOf = (saved: ReturnType<typeof presetKeymap>, id: string) =>
  resolveBindings(saved, [], "mac")[id as "firstmate.reply"];

describe("a command's keys the first mate changes", () => {
  it("binds Open the conversation to ⌃B B beside the keys it has, which nothing else holds", () => {
    const before = keysOf(tmux().saved, "firstmate.reply");
    const next = bound().change({
      command: "firstmate.reply",
      key: prefixB,
      mode: "add",
    });
    expect(keysOf(next, "firstmate.reply")).toEqual([...(before ?? []), prefixB]);
  });

  it("refuses ⌃B R naming Go to the card's reply, and moves it only with move", () => {
    const change = (move?: boolean): KeyChange => ({
      command: "firstmate.reply",
      key: { key: "b", ctrl: true, second: { key: "r" } },
      mode: "add",
      ...(move ? { move } : {}),
    });
    const holder = Object.entries(tmux().bindings).find(([, keys]) =>
      keys?.some((k) => k.ctrl && k.key === "b" && k.second?.key === "r"),
    )?.[0];
    expect(holder).toBeDefined();
    expect(() => bound().change(change())).toThrow(/Go to the card's reply/);
    expect(() => bound().change(change())).toThrow(/move: true/);
    const moved = bound().change(change(true));
    expect(keysOf(moved, holder as string)).not.toContainEqual(
      expect.objectContaining({ second: { key: "r" } }),
    );
  });

  it("refuses ⌘Q, a key no command may take", () => {
    expect(() =>
      bound().change({
        command: "firstmate.reply",
        key: { key: "q", meta: true },
        mode: "add",
      }),
    ).toThrow(/Quit/i);
  });

  it("removes every key, and reset returns the preset's keys", () => {
    const removed = bound().change({ command: "focus.card-reply", remove: true });
    expect(keysOf(removed, "focus.card-reply")).toEqual([]);
    const after = bound(keymapSnapshot({ saved: removed, unreadable: false }, 2));
    expect(
      keysOf(after.change({ command: "focus.card-reply", reset: true }), "focus.card-reply"),
    ).toEqual(keysOf(tmux().saved, "focus.card-reply"));
    expect(() => bound().change({ command: "focus.card-reply", reset: true })).toThrow(
      /nothing changed/,
    );
  });

  it("refuses a command that is not in the catalog, pointing at the keyboard.keys read", () => {
    expect(() => bound().change({ command: "no.such", remove: true })).toThrow(/keyboard\.keys/);
  });
});
