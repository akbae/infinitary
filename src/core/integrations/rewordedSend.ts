import type { IntegrationAsk } from "@shared/writeAsk";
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
  const bounds = (spec.schema?.properties as Record<string, Record<string, unknown>> | undefined)?.[
    field ?? ""
  ];
  const [min, max] = [bounds?.minLength, bounds?.maxLength];
  const outOfBounds =
    typeof words === "string" &&
    ((typeof min === "number" && words.length < min) ||
      (typeof max === "number" && words.length > max));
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
