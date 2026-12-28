import { randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Held only in this process's memory, never written: a local-door client that
 * sends it is the app's own window, which shares this process. Any other
 * program of the account can read the door's key, so the key alone does not
 * say a person pressed in the window (docs/required-actions.md, "Run it on a
 * computer").
 */
const KEY = randomBytes(32);

export function admitsHomeWindow(supplied: string | string[] | undefined): boolean {
  if (typeof supplied !== "string") return false;
  const given = Buffer.from(supplied.trim(), "hex");
  return given.length === KEY.length && timingSafeEqual(given, KEY);
}

export function homeWindowKey(): string {
  return KEY.toString("hex");
}
