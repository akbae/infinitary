import { z } from "zod";
import { imageGenerationRowSchema } from "./imageGeneration.ts";
import { privateSiteSchema } from "./privateSites.ts";
import { webSearchRowSchema } from "./webSearch.ts";

/**
 * The consent switches that only a click at Settings changed before: each
 * can now be set from a card the host draws (docs/consent-switch-cards.md).
 * A switch names what it is; the table in
 * `src/core/switches/consentSwitchCards.ts` holds how to read it and the
 * request Settings sends for it.
 */
export const consentSwitchSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("hooks") }),
  z.strictObject({ kind: z.literal("hook"), id: z.string().min(1).max(128) }),
  z.strictObject({ kind: z.literal("web-search"), row: webSearchRowSchema }),
  z.strictObject({ kind: z.literal("image-generation"), row: imageGenerationRowSchema }),
  z.strictObject({ kind: z.literal("diagnostics") }),
  z.strictObject({ kind: z.literal("panels") }),
  z.strictObject({ kind: z.literal("private-site"), site: privateSiteSchema }),
]);
export type ConsentSwitch = z.infer<typeof consentSwitchSchema>;
export type ConsentSwitchKind = ConsentSwitch["kind"];

/**
 * The host op on a switch card's button: the switch and the state the card
 * showed (`from`), as JSON. The tap goes the other way, and only while the
 * switch still reads `from`.
 */
export const CONSENT_SWITCH_OP = "set-switch" as const;
export const consentSwitchArgSchema = z.strictObject({
  switch: consentSwitchSchema,
  from: z.boolean(),
});
export type ConsentSwitchArg = z.infer<typeof consentSwitchArgSchema>;
export function encodeConsentSwitch(arg: ConsentSwitchArg): string {
  return JSON.stringify(arg);
}

/**
 * What the first mate names to ask for a card, per catalog line
 * (`app_change`): one value shape for the line, checked into a switch.
 */
export const CONSENT_SWITCH_LINES = [
  "hooks",
  "web-search-source",
  "image-generation-source",
  "diagnostics",
  "panels-switch",
  "private-site-allow",
] as const;
export type ConsentSwitchLine = (typeof CONSENT_SWITCH_LINES)[number];
export function isConsentSwitchLine(action: string): action is ConsentSwitchLine {
  return (CONSENT_SWITCH_LINES as readonly string[]).includes(action);
}

/** The state the captain asked for, so a switch already there puts up no card. */
export const wantedSchema = z.strictObject({ on: z.boolean() });
export const hooksLineValueSchema = z.strictObject({
  on: z.boolean().optional(),
  id: z.string().min(1).max(128).optional(),
  off: z.literal(true).optional(),
  row: z.literal(true).optional(),
});
export const webSearchSourceValueSchema = z.strictObject({
  row: webSearchRowSchema,
  on: z.boolean(),
});
export const imageGenerationSourceValueSchema = z.strictObject({
  row: imageGenerationRowSchema,
  on: z.boolean(),
});
export const privateSiteAllowValueSchema = z.strictObject({ site: z.string().min(1).max(2_048) });

/** Whether a `hooks` line value asks for a switch card, not the hook Turn on card. */
export function hooksValueAsksSwitch(value: unknown): boolean {
  const parsed = hooksLineValueSchema.safeParse(value);
  return parsed.success && (parsed.data.off === true || parsed.data.row === true);
}
