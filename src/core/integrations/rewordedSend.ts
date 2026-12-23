import type { IntegrationAsk } from "@shared/writeAsk";
import { z } from "zod";
import { scopeOf } from "../yeses/integrationYeses";
import type { IntegrationActionSpec } from "./binding";

/**
 * Why a reworded ask may not send, or undefined when it may: the captain's words
 * go only into the field the action declares now, and the send still names the
 * conversation the kept words named, so an edit never moves a send.
 */
export function rewordRefusal(
  ask: IntegrationAsk,
  spec: IntegrationActionSpec,
  input: Record<string, unknown>,
  viewName: string,
): string | undefined {
  if (!ask.reworded) return undefined;
  const field = spec.editable;
  const words = field ? input[field] : undefined;
  const kept = { ...input, [field ?? ""]: ask.reworded.was };
  const key = scopeOf(spec, input).key;
  const outOfBounds = !fitsSchema(spec.schema, field, input, words);
  const moved =
    outOfBounds ||
    !field ||
    field !== ask.editable ||
    typeof words !== "string" ||
    words.trim() === "" ||
    scopeOf(spec, kept).key !== key ||
    (ask.scope !== undefined && ask.scope.key !== key);
  // i18n-exempt: words served to the crew, which stay English
  return moved
    ? `The reworded message no longer fits ${viewName}'s ${spec.name}, or would reach another conversation. Nothing was sent.`
    : undefined;
}

/**
 * Whether the reworded input still satisfies the schema the place advertises
 * now. The words' own length bounds count characters, not UTF-16 units, as JSON
 * Schema does, so they are checked here and the rest is left to the compiled
 * schema; a schema that cannot be compiled fits nothing.
 */
function fitsSchema(
  schema: Record<string, unknown> | undefined,
  field: string | undefined,
  input: Record<string, unknown>,
  words: unknown,
): boolean {
  if (!schema) return true;
  const properties = {
    ...(schema.properties as Record<string, Record<string, unknown>> | undefined),
  };
  const own = field ? properties[field] : undefined;
  if (own && typeof words === "string") {
    const { minLength, maxLength, ...rest } = own;
    const length = [...words].length;
    if (typeof minLength === "number" && length < minLength) return false;
    if (typeof maxLength === "number" && length > maxLength) return false;
    properties[field as string] = rest;
  }
  try {
    return z
      .fromJSONSchema({ ...schema, properties } as Parameters<typeof z.fromJSONSchema>[0])
      .safeParse(input).success;
  } catch {
    return false;
  }
}
