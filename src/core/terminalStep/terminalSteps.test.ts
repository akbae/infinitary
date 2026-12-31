import type { CaptainAction } from "@shared/requiredActions";
import type { TerminalStepResult, TerminalStepRun } from "@shared/terminalStep";
import { describe, expect, it } from "vitest";
import type { TypedWake } from "../orchestrator/wakes";
import { type TerminalStepComputer, TerminalSteps, type TerminalStepsHost } from "./terminalSteps";

// The #399 plan (docs/required-actions.md, "A step that runs in your
// terminal"): Run in Terminal opens only from a window in front of a
// computer the step names, a computer that runs work gets an order carrying
// the step's generation and a run id, exit 0 completes a terminal step, and
// any other outcome offers it again as It failed does.

const COMMAND = "sudo darwin-rebuild switch --flake .#my-mac";

function action(on: string[], completion: "terminal" | "manual" = "terminal"): CaptainAction {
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
          instructions: ["Press Run in Terminal."],
          criterion: "It exits with status 0.",
          prerequisites: [],
          completion:
            completion === "terminal"
              ? { kind: "terminal" }
              : { kind: "manual", label: "I ran it" },
          terminal: { command: COMMAND, on },
        },
      },
    ],
    generation: 2,
    state: "deferred",
    cardId: "card-rebuild",
    presentedGeneration: 2,
    activatedAt: 1,
  };
}

function setup(options: {
  on: string[];
  front: string[];
  /** "out": the run's result never arrives. */
  result?: TerminalStepResult | Error | "out";
  computers?: TerminalStepComputer[];
  completion?: "terminal" | "manual";
  /** False for the command line, or a view the home does not know. */
  mayPress?: boolean;
  /** What the computer says to Stop: "refuses" cannot confirm the run ended, "fails" sends no reply. */
  stopHeld?: "refuses" | "fails";
}) {
  const step = action(options.on, options.completion);
  const said: string[] = [];
  const offered: string[] = [];
  const told: TypedWake[] = [];
  const completed: unknown[] = [];
  const opened: { computer: string; run: TerminalStepRun }[] = [];
  const stops: { computer: string; runId: string }[] = [];
  const host: TerminalStepsHost = {
    task: (id) => (id === "task-1" ? { key: "INF-7", status: "open", action: step } : undefined),
    ready: () => true,
    complete: (id, generation, ran) => {
      completed.push({ id, generation, ran });
      return true;
    },
    // As the task record keeps it across a restart.
    opened: (_id, run) => {
      if (run) step.opened = run;
      else {
        delete step.opened;
        step.ended = (step.ended ?? 0) + 1;
      }
    },
    offerAgain: (id) => offered.push(id),
    say: (_card, text) => said.push(text),
    computers: () =>
      options.computers ?? [
        { id: "this-mac", name: "Studio", opens: true, opensHere: true },
        { id: "dev-1", name: "Build box", opens: true, opensHere: true },
      ],
    inFrontOf: (id) => options.front.includes(id),
    mayPress: () => options.mayPress ?? true,
    stop: async (computer, runId) => {
      stops.push({ computer, runId });
      if (options.stopHeld === "fails") throw new Error("no reply");
      return options.stopHeld !== "refuses";
    },
    open: async (computer, run) => {
      opened.push({ computer, run });
      if (options.result instanceof Error) throw options.result;
      if (options.result === "out") return new Promise<TerminalStepResult>(() => {});
      return options.result ?? { status: "ran", exit: 0, output: "done" };
    },
    tell: (wake) => told.push(wake),
  };
  const steps = new TerminalSteps(host);
  const press = JSON.stringify({ task: "task-1", generation: 2, on: options.on });
  const here = JSON.stringify({
    task: "task-1",
    generation: 2,
    on: options.on,
    computer: options.on[options.on.length - 1],
    offer: 0,
  });
  const stopOf = (runId: string | undefined) =>
    JSON.stringify({ task: "task-1", generation: 2, on: options.on, runId });
  return { steps, host, step, press, here, stopOf, said, offered, told, completed, opened, stops };
}

describe("Run in Terminal", () => {
  it("names where to press it in a window in front of none of the step's computers", () => {
    const f = setup({ on: ["dev-1"], front: ["this-mac"] });
    expect(f.steps.check(f.press, "task-1")).toEqual({
      refused: "words",
      words:
        "Press Run in Terminal in Infinitary's window on Build box. Your terminal shows this command and runs it at once.",
    });
  });

  it("refuses a press for another generation or another task as a changed step", () => {
    const f = setup({ on: ["this-mac"], front: ["this-mac"] });
    expect(
      f.steps.check(JSON.stringify({ task: "task-1", generation: 1, on: ["this-mac"] }), "task-1"),
    ).toEqual({
      refused: "changed",
    });
    expect(f.steps.check(f.press, "task-2")).toEqual({ refused: "changed" });
    expect(f.steps.check("not json", "task-1")).toEqual({ refused: "changed" });
  });

  it("asks a computer from before the change to update instead of sending it the order", () => {
    const f = setup({
      on: ["dev-1"],
      front: ["dev-1"],
      computers: [{ id: "dev-1", name: "Build box", opens: false, opensHere: false }],
    });
    expect(f.steps.check(f.press, "task-1")).toEqual({
      refused: "words",
      words:
        "Build box runs an older Infinitary that cannot open this step. Update it, or copy the command and run it there.",
    });
  });

  it("sends a computer that runs work the step with its generation and a run id, and completes it on exit 0", async () => {
    const f = setup({
      on: ["dev-1"],
      front: ["dev-1"],
      result: { status: "ran", exit: 0, output: "switched" },
    });
    expect(f.steps.check(f.press, "task-1")).toBeUndefined();
    await f.steps.start(f.press);
    expect(f.opened).toHaveLength(1);
    expect(f.opened[0]?.computer).toBe("dev-1");
    expect(f.opened[0]?.run).toMatchObject({
      task: "task-1",
      generation: 2,
      command: COMMAND,
      title: "Rebuild this Mac's system",
    });
    expect(f.opened[0]?.run.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(f.said).toEqual([
      "Opened in your terminal on Build box. The command runs there at once.",
      "It ran in your terminal on Build box and exited with status 0.\n\nswitched",
    ]);
    expect(f.completed).toEqual([
      { id: "task-1", generation: 2, ran: { runId: f.opened[0]?.run.runId, computer: "dev-1" } },
    ]);
    expect(f.offered).toEqual([]);
    expect(f.told).toEqual([]);
  });

  it("offers a step that exited 3 again and tells the first mate with its output", async () => {
    const f = setup({
      on: ["this-mac"],
      front: ["this-mac"],
      result: { status: "ran", exit: 3, output: "error: flake" },
    });
    f.steps.check(f.press, "task-1");
    await f.steps.start(f.press);
    expect(f.completed).toEqual([]);
    expect(f.offered).toEqual(["task-1"]);
    expect(f.told).toEqual([
      {
        facts: {
          kind: "terminal-step",
          task: { id: "task-1", key: "INF-7" },
          card: { id: "card-rebuild", title: "Rebuild this Mac's system" },
          computer: "Studio",
          exit: 3,
          output: "error: flake",
        },
      },
    ]);
  });

  it("offers a step again without waking anyone when the captain closed the terminal", async () => {
    const f = setup({
      on: ["this-mac"],
      front: ["this-mac"],
      result: { status: "not-run", reason: "closed" },
    });
    f.steps.check(f.press, "task-1");
    await f.steps.start(f.press);
    expect(f.said.at(-1)).toBe("Nothing ran: the terminal closed before the command started.");
    expect(f.offered).toEqual(["task-1"]);
    expect(f.told).toEqual([]);
  });

  it("leaves the step waiting when the result never comes back", async () => {
    const f = setup({ on: ["dev-1"], front: ["dev-1"], result: new Error("out of reach") });
    f.steps.check(f.press, "task-1");
    await f.steps.start(f.press);
    expect(f.said.at(-1)).toBe(
      "The result did not come back from Build box, so the step still waits.",
    );
    expect(f.completed).toEqual([]);
    expect(f.offered).toEqual(["task-1"]);
  });

  it("never completes a step the captain confirms by hand, even on exit 0", async () => {
    const f = setup({ on: ["this-mac"], front: ["this-mac"], completion: "manual" });
    f.steps.check(f.press, "task-1");
    await f.steps.start(f.press);
    expect(f.completed).toEqual([]);
    expect(f.offered).toEqual(["task-1"]);
  });

  it("refuses a second press while the step is open in a terminal", async () => {
    let finish: (result: TerminalStepResult) => void = () => {};
    const f = setup({ on: ["this-mac"], front: ["this-mac"] });
    const steps = new TerminalSteps({
      task: () => ({ key: "INF-7", status: "open", action: action(["this-mac"]) }),
      ready: () => true,
      complete: () => true,
      opened: () => {},
      offerAgain: () => {},
      say: () => {},
      computers: () => [{ id: "this-mac", name: "Studio", opens: true, opensHere: true }],
      inFrontOf: () => true,
      mayPress: () => true,
      open: () => new Promise((resolve) => (finish = resolve)),
      stop: async () => true,
      tell: () => {},
    });
    steps.check(f.press, "task-1");
    const running = steps.start(f.press);
    expect(steps.check(f.press, "task-1")).toEqual({
      refused: "words",
      words: "This step is already open in your terminal on Studio.",
    });
    finish({ status: "not-run", reason: "declined" });
    await running;
    expect(steps.check(f.press, "task-1")).toBeUndefined();
  });

  // Review finding F4: the press takes the step's card down, so a run whose
  // result can no longer arrive must bring the card back.
  it("offers a step again at the next start when the app stopped while its run was out", async () => {
    const f = setup({ on: ["dev-1"], front: ["dev-1"], result: "out" });
    f.steps.check(f.press, "task-1");
    void f.steps.start(f.press);
    await Promise.resolve();
    expect(f.step.opened).toEqual({ runId: f.opened[0]?.run.runId, computer: "dev-1" });
    expect(f.offered).toEqual([]);

    new TerminalSteps(f.host).lost("task-1");
    expect(f.said.at(-1)).toBe(
      "The result did not come back from Build box, so the step still waits.",
    );
    expect(f.offered).toEqual(["task-1"]);
    expect(f.step.opened).toBeUndefined();
    expect(f.completed).toEqual([]);
  });

  it("clears the run once its result is heard, so a later start offers nothing twice", async () => {
    const f = setup({
      on: ["this-mac"],
      front: ["this-mac"],
      result: { status: "ran", exit: 3, output: "" },
    });
    f.steps.check(f.press, "task-1");
    await f.steps.start(f.press);
    expect(f.step.opened).toBeUndefined();
    new TerminalSteps(f.host).lost("task-1");
    expect(f.offered).toEqual(["task-1"]);
  });
});

// The captain's "let me run terminal commands from mobile" (INFI-41, part run-step-from-phone):
// Run it on a computer, from a view in front of none of the step's computers.
describe("Run it on a computer", () => {
  it("runs the step with no terminal on the computer pressed, from a view in front of none", async () => {
    const f = setup({
      on: ["this-mac", "dev-1"],
      front: [],
      result: { status: "ran", exit: 0, output: "switched" },
    });
    expect(f.steps.checkHere(f.here, "task-1")).toBeUndefined();
    await f.steps.startHere(f.here);
    expect(f.opened[0]?.computer).toBe("dev-1");
    expect(f.opened[0]?.run).toMatchObject({ unattended: true, command: COMMAND, generation: 2 });
    expect(f.said[0]).toBe("Running on Build box at your press, with no terminal. Stop ends it.");
    expect(f.said[1]).toBe(
      "It ran on Build box at your press, with no terminal, and exited with status 0.\n\nswitched",
    );
    expect(f.completed).toEqual([
      {
        id: "task-1",
        generation: 2,
        ran: { runId: f.opened[0]?.run.runId, computer: "dev-1", unattended: true },
      },
    ]);
    expect(f.step.opened).toBeUndefined();
  });

  it("offers the card again while the run is out, so Stop can be drawn on it", async () => {
    const f = setup({ on: ["dev-1"], front: [], result: "out" });
    expect(f.steps.checkHere(f.here, "task-1")).toBeUndefined();
    void f.steps.startHere(f.here);
    expect(f.step.opened).toMatchObject({ computer: "dev-1", unattended: true });
    expect(f.offered).toEqual(["task-1"]);
  });

  it("refuses a second press while a run of the step is out", async () => {
    const f = setup({ on: ["dev-1"], front: [], result: "out" });
    expect(f.steps.checkHere(f.here, "task-1")).toBeUndefined();
    void f.steps.startHere(f.here);
    expect(f.steps.checkHere(f.here, "task-1")).toEqual({
      refused: "words",
      words: "This step is already open in your terminal on Build box.",
    });
  });

  // The captain's "auto-run, rather than requiring me to press Return": a press now runs the worker-written command at once.
  it("refuses Run in Terminal from a caller that is not the app's window or a paired view", () => {
    const f = setup({ on: ["dev-1"], front: ["dev-1"], mayPress: false });
    expect(f.steps.check(f.press, "task-1")).toEqual({
      refused: "words",
      words: "Only Infinitary's own window or one of your paired windows can do this.",
    });
  });

  it("refuses a press from the command line or a view the home does not know", () => {
    const f = setup({ on: ["dev-1"], front: [], mayPress: false });
    expect(f.steps.checkHere(f.here, "task-1")).toEqual({
      refused: "words",
      words: "Only Infinitary's own window or one of your paired windows can do this.",
    });
  });

  it("refuses a computer the step does not name, and another generation", () => {
    const f = setup({ on: ["dev-1"], front: [] });
    const press = (extra: object) =>
      JSON.stringify({
        task: "task-1",
        generation: 2,
        on: ["dev-1"],
        computer: "dev-1",
        offer: 0,
        ...extra,
      });
    expect(f.steps.checkHere(press({ computer: "this-mac" }), "task-1")).toEqual({
      refused: "changed",
    });
    expect(f.steps.checkHere(press({ generation: 1 }), "task-1")).toEqual({ refused: "changed" });
    expect(f.steps.checkHere(f.press, "task-1")).toEqual({ refused: "changed" });
  });

  it("asks a computer from before this change to update", () => {
    const f = setup({
      on: ["dev-1"],
      front: [],
      computers: [{ id: "dev-1", name: "Build box", opens: true, opensHere: false }],
    });
    expect(f.steps.checkHere(f.here, "task-1")?.refused).toBe("words");
  });

  it("stops the run on its computer and says so, offering the step again and waking no one", async () => {
    let finish: (result: TerminalStepResult) => void = () => {};
    const f = setup({ on: ["dev-1"], front: [] });
    f.host.open = (computer, run) => {
      f.opened.push({ computer, run });
      return new Promise((resolve) => {
        finish = resolve;
      });
    };
    expect(f.steps.checkHere(f.here, "task-1")).toBeUndefined();
    const started = f.steps.startHere(f.here);
    const stop = f.stopOf(f.opened[0]?.run.runId);
    expect(f.steps.checkStop(stop, "task-1")).toBeUndefined();
    await f.steps.stop(stop);
    expect(f.stops).toEqual([{ computer: "dev-1", runId: f.opened[0]?.run.runId }]);
    finish({ status: "ran", exit: 143, output: "" });
    await started;
    expect(f.said.at(-1)).toBe("You stopped the run on Build box. The step still waits.");
    expect(f.offered).toHaveLength(2);
    expect(f.told).toEqual([]);
    expect(f.completed).toEqual([]);
  });

  it("refuses Stop when no run with no terminal is out", () => {
    const f = setup({ on: ["dev-1"], front: [] });
    expect(f.steps.checkStop(f.stopOf("run-1"), "task-1")).toEqual({ refused: "changed" });
  });

  it("refuses a Stop meant for another run than the one out", () => {
    const f = setup({ on: ["dev-1"], front: [], result: "out" });
    f.steps.checkHere(f.here, "task-1");
    void f.steps.startHere(f.here);
    expect(f.steps.checkStop(f.stopOf("older-run"), "task-1")).toEqual({ refused: "changed" });
  });

  it.each(["fails", "refuses"] as const)(
    "keeps a run whose Stop the computer did not confirm (%s), draws Stop again and says so",
    async (stopHeld) => {
      let finish: (result: TerminalStepResult) => void = () => {};
      const f = setup({ on: ["dev-1"], front: [], stopHeld });
      f.host.open = () => new Promise((resolve) => (finish = resolve));
      f.steps.checkHere(f.here, "task-1");
      void f.steps.startHere(f.here);
      await f.steps.stop(f.stopOf(f.step.opened?.runId));
      expect(f.said.at(-1)).toBe(
        "The result did not come back from Build box, so the step still waits.",
      );
      expect(f.step.opened).toBeDefined();
      expect(f.offered).toHaveLength(2);
      expect(f.steps.checkStop(f.stopOf(f.step.opened?.runId), "task-1")).toBeUndefined();
      expect(f.steps.checkHere(f.here, "task-1")?.refused).toBe("words");
      finish({ status: "ran", exit: 0, output: "" });
    },
  );

  it("says it stopped on a confirmed Stop, and a late result of that run changes nothing", async () => {
    let finish: (result: TerminalStepResult) => void = () => {};
    const f = setup({ on: ["dev-1"], front: [] });
    f.host.open = () => new Promise((resolve) => (finish = resolve));
    f.steps.checkHere(f.here, "task-1");
    const started = f.steps.startHere(f.here);
    await f.steps.stop(f.stopOf(f.step.opened?.runId));
    expect(f.said.at(-1)).toBe("You stopped the run on Build box. The step still waits.");
    expect(f.step.opened).toBeUndefined();
    finish({ status: "ran", exit: 0, output: "" });
    await started;
    expect(f.completed).toEqual([]);
    expect(f.said.filter((line) => line.startsWith("You stopped"))).toHaveLength(1);
  });

  it("stays silent about the run's own unknown result while Stop is out, then says only that it stopped", async () => {
    let reply: (confirmed: boolean) => void = () => {};
    const f = setup({ on: ["dev-1"], front: [] });
    f.host.open = async () => ({ status: "unknown" });
    f.host.stop = () => new Promise((resolve) => (reply = resolve));
    f.steps.checkHere(f.here, "task-1");
    const started = f.steps.startHere(f.here);
    const stopped = f.steps.stop(f.stopOf(f.step.opened?.runId));
    await started;
    reply(true);
    await stopped;
    expect(f.said.filter((line) => line.startsWith("The result did not come back"))).toEqual([]);
    expect(f.said.filter((line) => line.startsWith("You stopped"))).toHaveLength(1);
  });

  it("refuses a Run it on press from before the last run ended, and takes the new offer's", async () => {
    const f = setup({ on: ["dev-1"], front: [], result: { status: "ran", exit: 1, output: "" } });
    f.steps.checkHere(f.here, "task-1");
    await f.steps.startHere(f.here);
    expect(f.steps.checkHere(f.here, "task-1")).toEqual({ refused: "changed" });
    const fresh = JSON.stringify({ ...JSON.parse(f.here), offer: 1 });
    expect(f.steps.checkHere(fresh, "task-1")).toBeUndefined();
  });

  it("keeps Run in Terminal out while a run with no terminal is kept on the step", () => {
    const f = setup({ on: ["dev-1"], front: ["dev-1"] });
    f.step.opened = { runId: "run-9", computer: "dev-1", unattended: true };
    expect(f.steps.check(f.press, "task-1")?.refused).toBe("words");
  });

  it("keeps a run whose result never came back, so no second run starts beside it", async () => {
    const f = setup({ on: ["dev-1"], front: [], result: { status: "unknown" } });
    f.steps.checkHere(f.here, "task-1");
    await f.steps.startHere(f.here);
    expect(f.step.opened).toMatchObject({ unattended: true });
    expect(f.steps.checkHere(f.here, "task-1")?.refused).toBe("words");
    expect(f.offered).toHaveLength(2);
  });

  it("lets Stop end a kept run after a restart, and offers the step again", async () => {
    const f = setup({ on: ["dev-1"], front: [] });
    f.step.opened = { runId: "run-9", computer: "dev-1", unattended: true };
    f.steps.lost("task-1");
    expect(f.step.opened).toBeDefined();
    expect(f.steps.checkStop(f.stopOf("run-9"), "task-1")).toBeUndefined();
    await f.steps.stop(f.stopOf("run-9"));
    expect(f.stops).toEqual([{ computer: "dev-1", runId: "run-9" }]);
    expect(f.said.at(-1)).toBe("You stopped the run on Build box. The step still waits.");
    expect(f.step.opened).toBeUndefined();
  });
});
