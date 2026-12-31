import * as m from "@shared/i18n/messages.generated";

type Named = { ref: string; label: string; environment?: string };

/** The kept secret with this name and place: the one lookup a crew ask to keep and the administrator password's checks share. */
export function keptEntry<T extends Named>(
  entries: readonly T[] | undefined,
  name: string,
  place: string,
): T | undefined {
  return entries?.find((one) => one.label === name && (one.environment ?? "") === place);
}

/**
 * The administrator password's entry (docs/secrets.md, "Administrator
 * password"): found as `SudoPasswords` asks for it, by name and no place. It
 * never takes the Always allowed setting.
 */
export function administratorPassword<T extends Named>(
  entries: readonly T[] | undefined,
): T | undefined {
  return keptEntry(entries, m.secretsSudoName(), "");
}
