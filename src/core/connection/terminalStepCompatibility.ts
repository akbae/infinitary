import * as m from "@shared/i18n/messages.generated";
import {
  TERMINAL_RUN_HERE_OP,
  TERMINAL_STEP_OP,
  TERMINAL_STOP_OP,
  terminalStepPressSchema,
} from "@shared/terminalStep";
import { contractChange } from "./contractChanges";

/** A step that runs in the captain's terminal (`terminal-step.md`). */
export const TERMINAL_STEP = contractChange("terminal-step");

/** Run it on a computer and Stop (`terminal-step-here.md`). */
export const TERMINAL_STEP_HERE = contractChange("terminal-step-here");

/**
 * What a window reads of a terminal step: whether it lists the change, and
 * the computers it stands in front of (the home's own window and a view on
 * the same Mac stand in front of the home; a paired window, of its own
 * computer). Run in Terminal shows only where it would open. `runs` is
 * whether the window draws Run it on a computer and Stop: the home's own
 * window, a phone, which draws any ordinary host action, and a paired window
 * that lists the second change.
 */
export type TerminalStepReads = { reads: boolean; here: readonly string[]; runs: boolean };

// A step's `terminal` and a captain action's `ran` and `opened` are objects, and JSON.stringify writes no spaces.
const MARKS = [
  TERMINAL_STEP_OP,
  TERMINAL_RUN_HERE_OP,
  TERMINAL_STOP_OP,
  '"terminal":{',
  '"ran":{',
  '"opened":{',
];

/** Whether a serialized frame may hold anything this window reads differently. */
export function carriesTerminalStep(text: string): boolean {
  return MARKS.some((mark) => text.includes(mark));
}

function pressOf(action: { effect?: { arg?: unknown } }) {
  try {
    return terminalStepPressSchema.safeParse(JSON.parse(String(action.effect?.arg ?? "")));
  } catch {
    return undefined;
  }
}

/** Whether Run in Terminal is drawn here: the window reads it and stands in front of a computer it names. */
function terminalDrawn(action: { effect?: { arg?: unknown } }, reads: TerminalStepReads): boolean {
  const parsed = reads.reads ? pressOf(action) : undefined;
  return !!parsed?.success && parsed.data.on.some((id) => reads.here.includes(id));
}

/** Whether this window draws a step's host action: each kind by its own rule. */
function drawn(action: { effect?: { op?: unknown; arg?: unknown } }, reads: TerminalStepReads) {
  switch (action.effect?.op) {
    case TERMINAL_STEP_OP:
      return terminalDrawn(action, reads);
    case TERMINAL_RUN_HERE_OP:
      return reads.runs && !terminalDrawn(action, reads);
    case TERMINAL_STOP_OP:
      return reads.runs;
    default:
      return true;
  }
}

function withoutUnattended(value: unknown): unknown {
  if (!value || typeof value !== "object" || !("unattended" in value)) return value;
  const { unattended: _unattended, ...rest } = value as Record<string, unknown>;
  return rest;
}

/**
 * `value` as this window reads it: Run in Terminal only where it would open,
 * and for a window from before the change, each terminal step as a step the
 * captain confirms by hand, its command the last instruction. A part with
 * nothing to change comes back as the same object, so a reply without a
 * terminal step costs one walk and no copy.
 */
export function terminalStepFor(value: unknown, reads: TerminalStepReads): unknown {
  if (Array.isArray(value)) {
    let changed = false;
    const kept: unknown[] = [];
    for (const item of value) {
      if (item && typeof item === "object" && !drawn(item, reads)) {
        changed = true;
        continue;
      }
      const next = terminalStepFor(item, reads);
      if (next !== item) changed = true;
      kept.push(next);
    }
    return changed ? kept : value;
  }
  if (!value || typeof value !== "object") return value;
  let object = value as Record<string, unknown>;
  for (const [key, inner] of Object.entries(object)) {
    const next = terminalStepFor(inner, reads);
    if (next !== inner) object = { ...object, [key]: next };
  }
  if (reads.reads) {
    if (reads.runs || !Array.isArray(object.requirements)) return object;
    // An older window reads a run's mark strictly, so it gets the run without the new one.
    const kept = { ...object };
    if (kept.ran) kept.ran = withoutUnattended(kept.ran);
    if (kept.opened) kept.opened = withoutUnattended(kept.opened);
    return kept.ran !== object.ran || kept.opened !== object.opened ? kept : object;
  }
  const completion = object.completion as { kind?: unknown } | undefined;
  if (
    object.terminal &&
    typeof object.terminal === "object" &&
    Array.isArray(object.instructions)
  ) {
    const { terminal, ...rest } = object;
    const command = (terminal as { command?: unknown }).command;
    return {
      ...rest,
      instructions:
        typeof command === "string"
          ? [...(rest.instructions as unknown[]), command]
          : rest.instructions,
      ...(completion?.kind === "terminal"
        ? { completion: { kind: "manual", label: m.cardRequiredActionTerminalIRanIt() } }
        : {}),
    };
  }
  if (Array.isArray(object.requirements) && ("ran" in object || "opened" in object)) {
    const { ran: _ran, opened: _opened, ...rest } = object;
    return rest;
  }
  return object;
}
