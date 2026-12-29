import type { CaptainAction, RequiredAction } from "@shared/requiredActions";
import { TERMINAL_RUN_HERE_OP, TERMINAL_STEP_OP, TERMINAL_STOP_OP } from "@shared/terminalStep";
import { describe, expect, it } from "vitest";
import { type TerminalStepReads, terminalStepFor } from "../connection/terminalStepCompatibility";
import {
  REQUIRED_ACTION_RUN_HERE,
  REQUIRED_ACTION_STOP,
  REQUIRED_ACTION_TERMINAL,
  requiredActionCard,
} from "./requiredActionCard";

// The #399 plan (docs/required-actions.md, "A step that runs in your
// terminal"): a step's card draws its command whole in mono with Copy, the
// computers where Run in Terminal opens it, its folder and version, and the
// button carries the step's task, generation and computers. INF-14990, the
// captain's choice "every step with a command also gets 'I ran it myself'":
// one completion button with those words beside Run in Terminal, whichever
// completes the step.

const COMMAND = "cd ~/nix-config\nsudo darwin-rebuild switch --flake '.#my-mac' && echo <done>";
const VERSION = "0123456789abcdef0123456789abcdef01234567";

function step(completion: RequiredAction["completion"]): CaptainAction {
  return {
    requirements: [
      {
        source: "source-1",
        offer: "offer-1",
        action: {
          id: "rebuild",
          target: "this Mac",
          title: "Rebuild this Mac's system",
          consequence: "Until then this Mac keeps its old system.",
          instructions: ["Press Run in Terminal and then Return."],
          criterion: "darwin-rebuild exits with status 0.",
          prerequisites: [],
          completion,
          terminal: {
            command: COMMAND,
            on: ["this-mac", "dev-1"],
            folder: "/Users/sam/nix-config",
            version: VERSION,
          },
        },
      },
    ],
    generation: 3,
    state: "ready",
    cardId: "card-rebuild",
    presentedGeneration: 3,
    activatedAt: 1,
  };
}

const NAMES: Record<string, string> = { "this-mac": "Studio", "dev-1": "Build box" };

function card(completion: RequiredAction["completion"]) {
  return requiredActionCard("task-1", step(completion), 10, {
    filedFrom: () => "INF-1",
    computerName: (id) => NAMES[id] ?? id,
  });
}

describe("a terminal step's card", () => {
  it("draws the command whole in mono, escaped, with Copy, where to press, its folder and version", () => {
    const { body } = card({ kind: "terminal" });
    expect(body).toContain(
      `<pre class="inf-mono">cd ~/nix-config\nsudo darwin-rebuild switch --flake '.#my-mac' &amp;&amp; echo &lt;done&gt;</pre>`,
    );
    expect(body).toMatch(/<button type="button" data-inf-copy [^>]*>Copy<\/button>/);
    expect(body).toContain("Press Run in Terminal in Infinitary's window on Studio, Build box.");
    expect(body).toContain("In the folder /Users/sam/nix-config");
    expect(body).toContain(`At version ${VERSION}, with nothing uncommitted`);
    expect(body).toContain(
      "The step completes when the command exits with status 0, or when you choose I ran it myself.",
    );
    expect(body).not.toContain("Your confirmation runs nothing.");
  });

  it("makes Run in Terminal the default of a step its exit completes, with I ran it myself beside it", () => {
    const { actions } = card({ kind: "terminal" });
    const run = actions.find((action) => action.id === REQUIRED_ACTION_TERMINAL);
    expect(run).toMatchObject({ label: "Run in Terminal", default: true, variant: "primary" });
    expect(run?.effect).toEqual({
      kind: "host",
      op: TERMINAL_STEP_OP,
      arg: JSON.stringify({ task: "task-1", generation: 3, on: ["this-mac", "dev-1"] }),
    });
    const confirm = actions.find((action) => action.id === "confirm");
    expect(confirm).toMatchObject({ label: "I ran it myself", variant: "secondary" });
    expect(confirm?.default).toBeUndefined();
    expect(confirm?.effect).toEqual({
      kind: "host",
      op: "confirm-required-action",
      arg: "task-1:3",
    });
    expect(actions.map((action) => action.id)).toEqual([
      "defer",
      "failed",
      "confirm",
      `${REQUIRED_ACTION_RUN_HERE}3-0-this-mac`,
      `${REQUIRED_ACTION_RUN_HERE}3-0-dev-1`,
      REQUIRED_ACTION_TERMINAL,
    ]);
  });

  it("offers Run it on each named computer, never as the default a swipe presses", () => {
    const { actions, body } = card({ kind: "terminal" });
    const here = actions.filter((action) => action.id.startsWith(REQUIRED_ACTION_RUN_HERE));
    expect(here.map((action) => [action.label, action.default, action.variant])).toEqual([
      ["Run it on Studio", undefined, "secondary"],
      ["Run it on Build box", undefined, "secondary"],
    ]);
    expect(here[1]?.effect).toEqual({
      kind: "host",
      op: TERMINAL_RUN_HERE_OP,
      arg: JSON.stringify({
        task: "task-1",
        generation: 3,
        on: ["this-mac", "dev-1"],
        computer: "dev-1",
        offer: 0,
      }),
    });
    expect(body).toContain("terminal input ends at once");
  });

  it("draws Stop, and no Run it on, while a run with no terminal is out", () => {
    const out = requiredActionCard(
      "task-1",
      {
        ...step({ kind: "terminal" }),
        opened: { runId: "run-1", computer: "this-mac", unattended: true },
      },
      10,
    );
    expect(out.actions.map((entry) => entry.id)).toEqual([
      "defer",
      "failed",
      "confirm",
      `${REQUIRED_ACTION_STOP}run-1`,
      REQUIRED_ACTION_TERMINAL,
    ]);
    expect(out.actions.find((entry) => entry.id === "stop-run-run-1")?.effect).toMatchObject({
      op: TERMINAL_STOP_OP,
      arg: expect.stringContaining('"runId":"run-1"'),
    });
  });

  it("gives a step the captain confirms by hand the same one button, I ran it myself, as its default", () => {
    const { actions, body } = card({ kind: "manual", label: "I rebuilt it" });
    expect(actions.map((action) => [action.label, action.default === true])).toEqual([
      ["Not now", false],
      ["It failed", false],
      ["Run it on Studio", false],
      ["Run it on Build box", false],
      ["Run in Terminal", false],
      ["I ran it myself", true],
    ]);
    expect(body).toContain("Your confirmation runs nothing.");
  });
});

describe("a terminal step's card as each window and phone reads it", () => {
  // docs/required-actions.md, "The card": Run in Terminal only where it would
  // open, I ran it myself everywhere, so a step run by hand finishes from any of them.
  const WHERE: [string, TerminalStepReads, string[]][] = [
    [
      "Infinitary's window on a named computer",
      { reads: true, here: ["this-mac"], runs: true },
      ["confirm", REQUIRED_ACTION_TERMINAL],
    ],
    [
      "a window on another computer",
      { reads: true, here: ["dev-9"], runs: true },
      ["confirm", "run-it-on-3-0-this-mac", "run-it-on-3-0-dev-1"],
    ],
    [
      "a phone",
      { reads: false, here: [], runs: true },
      ["confirm", "run-it-on-3-0-this-mac", "run-it-on-3-0-dev-1"],
    ],
    [
      "a window from before Run it on a computer",
      { reads: true, here: ["dev-9"], runs: false },
      ["confirm"],
    ],
    [
      "a window from before terminal steps",
      { reads: false, here: ["this-mac"], runs: false },
      ["confirm"],
    ],
  ];

  it.each(WHERE)("%s offers I ran it myself", (_where, reads, completing) => {
    const read = terminalStepFor(card({ kind: "terminal" }), reads) as ReturnType<typeof card>;
    expect(
      read.actions
        .filter((action) => action.id !== "defer" && action.id !== "failed")
        .map((action) => action.id),
    ).toEqual(completing);
    expect(read.actions.find((action) => action.id === "confirm")?.label).toBe("I ran it myself");
  });
});
