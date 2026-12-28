import { TERMINAL_RUN_HERE_OP, TERMINAL_STEP_OP, TERMINAL_STOP_OP } from "@shared/terminalStep";
import { describe, expect, it } from "vitest";
import { carriesTerminalStep, terminalStepFor } from "./terminalStepCompatibility";

// The #399 plan (docs/required-actions.md, "A step that runs in your
// terminal"; src/shared/contract-changes/terminal-step.md): Run in Terminal
// shows only in a window in front of a computer the step names, and a
// window from before the change reads the step as one it confirms by hand,
// its command the last instruction.

const COMMAND = "sudo darwin-rebuild switch --flake .#my-mac";
const run = {
  id: "run-in-terminal",
  label: "Run in Terminal",
  effect: {
    kind: "host",
    op: TERMINAL_STEP_OP,
    arg: JSON.stringify({ task: "task-1", generation: 2, on: ["dev-1"] }),
  },
};
const cards = [
  {
    id: "card-rebuild",
    actions: [{ id: "defer", label: "Not now" }, run],
    requiredActions: [
      {
        id: "rebuild",
        instructions: ["Press Run in Terminal."],
        completion: { kind: "terminal" },
        terminal: { command: COMMAND, on: ["dev-1"] },
      },
    ],
  },
];

describe("a terminal step as each window reads it", () => {
  it("keeps Run in Terminal in a window in front of a computer the step names", () => {
    expect(terminalStepFor(cards, { reads: true, runs: true, here: ["dev-1"] })).toEqual(cards);
  });

  it("drops Run in Terminal in a window in front of another computer, keeping the step", () => {
    const [card] = terminalStepFor(cards, {
      reads: true,
      runs: true,
      here: ["this-mac"],
    }) as typeof cards;
    expect(card?.actions.map((action) => action.id)).toEqual(["defer"]);
    expect(card?.requiredActions).toEqual(cards[0]?.requiredActions);
  });

  it("gives a window from before the change a step it confirms by hand, with the command last", () => {
    const [card] = terminalStepFor(cards, {
      reads: false,
      runs: false,
      here: ["dev-1"],
    }) as typeof cards;
    expect(card?.actions.map((action) => action.id)).toEqual(["defer"]);
    expect(card?.requiredActions).toEqual([
      {
        id: "rebuild",
        instructions: ["Press Run in Terminal.", COMMAND],
        completion: { kind: "manual", label: "I ran it myself" },
      },
    ]);
  });

  it("drops a completed step's run from a captain action for a window from before the change", () => {
    const captainAction = {
      requirements: [],
      state: "confirmed",
      ran: { runId: "r", computer: "dev-1" },
    };
    expect(terminalStepFor({ captainAction }, { reads: false, runs: false, here: [] })).toEqual({
      captainAction: { requirements: [], state: "confirmed" },
    });
  });

  it("drops a run still out from a captain action for a window from before the change", () => {
    const captainAction = {
      requirements: [],
      state: "deferred",
      opened: { runId: "r", computer: "dev-1" },
    };
    const frame = JSON.stringify({ captainAction });
    expect(carriesTerminalStep(frame)).toBe(true);
    expect(terminalStepFor(JSON.parse(frame), { reads: false, runs: false, here: [] })).toEqual({
      captainAction: { requirements: [], state: "deferred" },
    });
  });

  // Review finding F8: a reply with no terminal step is neither copied nor serialized.
  it("hands back a reply with no terminal step as the same object", () => {
    const board = { tasks: [{ key: "INF-1", title: "Open a terminal window", status: "open" }] };
    expect(terminalStepFor(board, { reads: false, runs: false, here: [] })).toBe(board);
    expect(terminalStepFor(cards, { reads: true, runs: true, here: ["dev-1"] })).toBe(cards);
  });

  it("reads a frame as carrying a step only by its fields, never by the word terminal in prose", () => {
    expect(carriesTerminalStep(JSON.stringify({ text: 'Open "terminal" and run it' }))).toBe(false);
    expect(carriesTerminalStep(JSON.stringify(cards))).toBe(true);
  });

  // docs/required-actions.md, "Run it on a computer": the captain's "let me run terminal commands
  // from mobile" - drawn only where Run in Terminal is not, on a phone that reads no change too.
  describe("Run it on a computer and Stop", () => {
    const press = { task: "task-1", generation: 2, on: ["dev-1"] };
    const runHere = {
      id: "run-it-on-0",
      label: "Run it on Build box",
      effect: {
        kind: "host",
        op: TERMINAL_RUN_HERE_OP,
        arg: JSON.stringify({ ...press, computer: "dev-1" }),
      },
    };
    const stop = {
      id: "stop-run",
      label: "Stop",
      effect: { kind: "host", op: TERMINAL_STOP_OP, arg: JSON.stringify(press) },
    };
    const withBoth = [{ id: "card", actions: [{ id: "defer" }, run, runHere, stop] }];
    const ids = (value: unknown) =>
      (value as typeof withBoth)[0]?.actions.map((action) => action.id);

    it("draws it on a phone that lists no change, which gets the step by hand", () => {
      const read = terminalStepFor(withBoth, { reads: false, runs: true, here: [] });
      expect(ids(read)).toEqual(["defer", "run-it-on-0", "stop-run"]);
    });

    it("draws it in a window on another computer, in place of Run in Terminal", () => {
      const read = terminalStepFor(withBoth, { reads: true, runs: true, here: ["this-mac"] });
      expect(ids(read)).toEqual(["defer", "run-it-on-0", "stop-run"]);
    });

    it("leaves it out where Run in Terminal is drawn", () => {
      const read = terminalStepFor(withBoth, { reads: true, runs: true, here: ["dev-1"] });
      expect(ids(read)).toEqual(["defer", "run-in-terminal", "stop-run"]);
    });

    it("leaves both out of a window that lists terminal steps but not the second change", () => {
      const read = terminalStepFor(withBoth, { reads: true, runs: false, here: ["this-mac"] });
      expect(ids(read)).toEqual(["defer"]);
    });

    it("hands such a window a run without the mark it cannot read", () => {
      const captainAction = {
        requirements: [],
        state: "deferred",
        opened: { runId: "r", computer: "dev-1", unattended: true },
      };
      expect(terminalStepFor({ captainAction }, { reads: true, runs: false, here: [] })).toEqual({
        captainAction: {
          requirements: [],
          state: "deferred",
          opened: { runId: "r", computer: "dev-1" },
        },
      });
      expect(terminalStepFor({ captainAction }, { reads: true, runs: true, here: [] })).toEqual({
        captainAction,
      });
    });
  });
});
