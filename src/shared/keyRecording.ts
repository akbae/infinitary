import * as m from "./i18n/messages.generated.ts";
import {
  type AnyCommandId,
  type Bindings,
  chordLabel,
  commandEntry,
  type KeyBinding,
  type KeyChord,
  keysOf,
  type PanelCommand,
} from "./keyboard";
import {
  bindingProblem,
  clashesWith,
  clashWords,
  type KeyClash,
  type SavedKeymap,
  sameBinding,
  withKeyMoved,
} from "./keymap";
import { sameChord } from "./keyPresets";
import type { KeySystem } from "./platform";

/**
 * What recording a key would do (docs/keyboard.md, "Recording a key"): one
 * rule for Keyboard settings and for the window the first mate asks to
 * change a command's keys.
 */

export function isPrefixAlone(keys: KeyBinding, prefix: KeyChord | undefined): boolean {
  return (
    prefix !== undefined &&
    keys.second === undefined &&
    keys.when !== "not-typing" &&
    sameChord(keys, prefix)
  );
}

/** What saving the recorded keys would do, in the words Keyboard settings shows. */
export type RecorderVerdict =
  | { kind: "empty" }
  | { kind: "refused"; reason: string }
  | { kind: "own" }
  | { kind: "free" }
  | { kind: "moves"; clashes: KeyClash[]; words: string };

export function recorderVerdict(
  id: AnyCommandId,
  keys: KeyBinding | null,
  bindings: Bindings,
  panels: readonly PanelCommand[] = [],
  system: KeySystem = "mac",
  prefix?: KeyChord,
): RecorderVerdict {
  if (!keys) return { kind: "empty" };
  if (isPrefixAlone(keys, prefix) && commandEntry(id, panels)?.scope === "window")
    return {
      kind: "refused",
      reason: m.settingsKeyboardPrefixAlone({ key: chordLabel(keys, system) }),
    };
  const problem = bindingProblem(keys, id, panels, system, prefix);
  if (problem) return { kind: "refused", reason: problem };
  if (keysOf(bindings, id).some((own) => sameBinding(own, keys))) return { kind: "own" };
  const clashes = clashesWith(bindings, id, keys, panels);
  const starts = clashes.find((clash) => clash.kind === "prefix");
  if (starts) return { kind: "refused", reason: clashWords(id, starts, panels, system) };
  if (clashes.length === 0) return { kind: "free" };
  const words = clashes
    .map((clash) => {
      const left = keysOf(bindings, clash.id).filter((kept) => !sameBinding(kept, clash.binding));
      const label = commandEntry(clash.id, panels)?.label ?? clash.id;
      const words = { clash: clashWords(id, clash, panels, system), command: label };
      return left.length === 0
        ? m.settingsKeyboardClashMovesNoKey(words)
        : m.settingsKeyboardClashMovesKeeps(words);
    })
    .join(" ");
  return { kind: "moves", clashes, words };
}

export function savedAfterRecording(
  saved: SavedKeymap,
  bindings: Bindings,
  id: AnyCommandId,
  keys: KeyBinding | null,
  mode: "replace" | "add",
  panels: readonly PanelCommand[] = [],
  system: KeySystem = "mac",
  prefix?: KeyChord,
): SavedKeymap | null {
  const verdict = recorderVerdict(id, keys, bindings, panels, system, prefix);
  if (!keys || verdict.kind === "empty" || verdict.kind === "refused") return null;
  if (verdict.kind === "own" && mode === "add") return null;
  return withKeyMoved(saved, bindings, id, keys, mode, panels, system);
}
