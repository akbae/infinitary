import { z } from "zod";
import { inLanguage } from "./i18n/current.ts";
import { SOURCE_LANGUAGE } from "./i18n/languages.ts";
import {
  type AnyCommandId,
  allCommandIds,
  bindingLabel,
  commandEntry,
  keysOf,
  type PanelCommand,
} from "./keyboard";
import {
  bindingSchema,
  chordSchema,
  clashWords,
  type KeymapSnapshot,
  prefixOf,
  type SavedKeymap,
  withCatalogKeys,
  withKeyMoved,
  withKeys,
} from "./keymap";
import { recorderVerdict } from "./keyRecording";
import type { KeySystem } from "./platform";

/**
 * One keyboard command's keys the first mate sets, adds, removes or resets
 * when the captain asks (docs/keyboard.md, "The first mate changes keys"),
 * as that command's row in Keyboard settings does. `key` is the saved
 * binding's shape; nothing here reads key text.
 */
const command = z.string().min(1).max(64);
export const keyChangeSchema = z.union([
  z.strictObject({
    command,
    key: bindingSchema,
    mode: z.enum(["add", "replace"]),
    move: z.boolean().optional(),
  }),
  z.strictObject({ command, remove: z.literal(true) }),
  z.strictObject({ command, reset: z.literal(true) }),
]);
export type KeyChange = z.infer<typeof keyChangeSchema>;

/** What a window answers: the preset and prefix in use, and the command it just changed. */
export const keysNowSchema = z.strictObject({
  preset: z.string().min(1).max(32),
  prefix: chordSchema.optional(),
  changed: z
    .strictObject({
      command,
      label: z.string().min(1).max(120),
      keys: z.array(z.string().max(64)).max(16),
    })
    .optional(),
});
export type KeysNow = z.infer<typeof keysNowSchema>;

/** The keymap a window installed, which only that window saves (`InstalledKeymap`). */
export type WindowKeymap = {
  readonly system: KeySystem;
  current(): KeymapSnapshot;
  save(keymap: SavedKeymap): KeymapSnapshot;
};

/** What `current` says of the keys in use. */
export function keysNowOf(snapshot: KeymapSnapshot): KeysNow {
  const prefix = prefixOf(snapshot.saved);
  return { preset: snapshot.saved.preset, ...(prefix ? { prefix } : {}) };
}

/**
 * The keymap the change saves, or why it is refused: every refusal Keyboard
 * settings makes (a key another command holds, one the command may not take),
 * in English, since the first mate reads it. A key another command holds
 * moves only when `move` is true.
 */
export function keymapAfterChange(
  snapshot: KeymapSnapshot,
  change: KeyChange,
  system: KeySystem,
): SavedKeymap {
  return inLanguage(SOURCE_LANGUAGE, () => {
    const { saved, bindings, panels } = snapshot;
    const id = change.command as AnyCommandId;
    if (!allCommandIds(panels).includes(id))
      throw new Error(
        `No keyboard command "${change.command}". Read keyboard.keys for each command's id.`,
      );
    const label = commandEntry(id, panels)?.label ?? change.command;
    if ("remove" in change || "reset" in change) {
      const next =
        "remove" in change ? withKeys(saved, id, [], panels, system) : withCatalogKeys(saved, id);
      if (JSON.stringify(next) === JSON.stringify(saved))
        throw new Error(
          `“${label}” already ${"remove" in change ? "has no key" : "has its preset's keys"}, so nothing changed.`,
        );
      return next;
    }
    const prefix = prefixOf(saved);
    const verdict = recorderVerdict(id, change.key, bindings, panels, system, prefix);
    if (verdict.kind === "refused") throw new Error(`“${label}”: ${verdict.reason}`);
    if (verdict.kind === "own" && change.mode === "add")
      throw new Error(
        `“${label}” already has ${bindingLabel(change.key, system)}, so nothing changed.`,
      );
    if (verdict.kind === "moves" && change.move !== true)
      throw new Error(
        `${verdict.clashes.map((clash) => clashWords(id, clash, panels, system)).join("; ")}. Nothing changed; pass move: true only when the captain says to take it from there.`,
      );
    return withKeyMoved(saved, bindings, id, change.key, change.mode, panels, system);
  });
}

/** The command's keys as Keyboard settings shows them, once a change is installed. */
export function changedKeys(
  snapshot: KeymapSnapshot,
  command: string,
  system: KeySystem,
): NonNullable<KeysNow["changed"]> {
  const id = command as AnyCommandId;
  const panels: readonly PanelCommand[] = snapshot.panels;
  return {
    command,
    label: commandEntry(id, panels)?.label ?? command,
    keys: keysOf(snapshot.bindings, id).map((binding) => bindingLabel(binding, system)),
  };
}
