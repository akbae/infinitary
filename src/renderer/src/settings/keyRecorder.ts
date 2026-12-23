import type { RecordedKey } from "@shared/ipc";
import {
  type AnyCommandId,
  commandEntry,
  type KeyBinding,
  type KeyChord,
  type PanelCommand,
} from "@shared/keyboard";
import { bindingProblem, chordOfPress } from "@shared/keymap";
import {
  isPrefixAlone,
  type RecorderVerdict,
  recorderVerdict,
  savedAfterRecording,
} from "@shared/keyRecording";
import type { KeySystem } from "@shared/platform";

/**
 * Keyboard settings' recorder (docs/keyboard.md, "Recording a key"): what
 * the keys pressed so far make, and what saving them would do. Pure, so
 * every verdict is tested without a window. The main process sends each
 * key while it records; Enter saves, Shift+Enter adds the key beside the
 * command's others, and Escape stops without saving.
 */

/** What the recorder does with a key the window sent it. */
export type RecorderKey =
  | { kind: "save"; mode: "replace" | "add" }
  | { kind: "cancel" }
  | { kind: "press"; key: RecordedKey };

/** Enter and Escape, with nothing but Shift held, run the recorder; every other key is recorded. */
export function recorderKey(key: RecordedKey): RecorderKey {
  const plain = !key.meta && !key.ctrl && !key.alt;
  if (plain && key.key === "Escape" && !key.shift) return { kind: "cancel" };
  if (plain && key.key === "Enter") return { kind: "save", mode: key.shift ? "add" : "replace" };
  return { kind: "press", key };
}

/**
 * The keys after one more press: a window command's chord that holds ⌘ or
 * ⌃ (Ctrl on a Ctrl system), or a plain key that works when not typing,
 * takes a second key and becomes a two-key shortcut; anything else starts
 * over with the new key. A key held with ⌘, ⌃ or ⌥, or an F key, works
 * anywhere; any other works only when not typing. `prefix` is the prefix
 * in use (`prefixOf`), which always takes a second key.
 */
export function keysAfterPress(
  id: AnyCommandId,
  current: KeyBinding | null,
  key: RecordedKey,
  panels: readonly PanelCommand[] = [],
  system: KeySystem = "mac",
  prefix?: KeyChord,
): KeyBinding {
  const chord = chordOfPress({ ...key, composing: false, repeat: false });
  const binding: KeyBinding =
    !chord.meta && !chord.ctrl && !chord.alt && !/^F([1-9]|1[0-9]|2[0-4])$/.test(chord.key)
      ? { ...chord, when: "not-typing" }
      : chord;
  return current && takesSecondKey(id, current, panels, system, prefix)
    ? { ...current, second: chord }
    : binding;
}

export function takesSecondKey(
  id: AnyCommandId,
  keys: KeyBinding | null,
  panels: readonly PanelCommand[] = [],
  system: KeySystem = "mac",
  prefix?: KeyChord,
): boolean {
  return (
    keys !== null &&
    keys.second === undefined &&
    commandEntry(id, panels)?.scope === "window" &&
    (keys.meta === true || keys.ctrl === true || keys.when === "not-typing") &&
    (isPrefixAlone(keys, prefix) || bindingProblem(keys, id, panels, system) === null)
  );
}

export { type RecorderVerdict, recorderVerdict, savedAfterRecording };
