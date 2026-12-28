import type { TerminalStepRun } from "@shared/terminalStep";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { runUnattended, stopUnattended } from "./opener";

// The captain's "let me run terminal commands from mobile" (docs/required-actions.md, "Run it on a
// computer"): the shipped wrapper runs with no terminal, its Return fed on standard input.

const run = (command: string, extra: Partial<TerminalStepRun> = {}): TerminalStepRun => ({
  runId: `run-${Math.random().toString(36).slice(2)}`,
  task: "task-1",
  generation: 1,
  title: "Rebuild",
  command,
  unattended: true,
  ...extra,
});
const options = { platform: process.platform, pollMs: 20 } as const;

describe.skipIf(process.platform === "win32")("a run with no terminal", () => {
  it("runs the command after the fed Return and reports its exit and output", async () => {
    expect(await runUnattended(run("printf 'switched\\n'; exit 3"), options)).toEqual({
      status: "ran",
      exit: 3,
      output: "switched",
    });
  });

  it("fails a command that asks for input at once, since it reads the end of input", async () => {
    const result = await runUnattended(run("read -r answer || exit 7"), options);
    expect(result).toEqual({ status: "ran", exit: 7, output: "" });
  });

  it("refuses a folder that is missing before running anything", async () => {
    const folder = `${scratchDir("infinitary-unattended-")}/gone`;
    expect(await runUnattended(run("echo ran", { folder }), options)).toEqual({
      status: "not-run",
      reason: "folder-missing",
    });
  });

  it("ends a run stopped during its setup before anything starts", async () => {
    const marker = `${scratchDir("infinitary-unattended-")}/ran`;
    const step = run(`touch ${marker}`);
    const result = runUnattended(step, options);
    expect(stopUnattended(step.runId)).toBe(true);
    expect(await result).toEqual({ status: "unknown" });
    const { existsSync } = await import("node:fs");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(existsSync(marker)).toBe(false);
  });

  it("ends the command, group and all, when it is stopped", async () => {
    const marker = `${scratchDir("infinitary-unattended-")}/pid`;
    const step = run(`sh -c 'echo $$ > ${marker}; sleep 30'`);
    const result = runUnattended(step, options);
    const { existsSync, readFileSync } = await import("node:fs");
    while (!existsSync(marker) || readFileSync(marker, "utf8").trim() === "")
      await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stopUnattended(step.runId)).toBe(true);
    expect(await result).toEqual({ status: "unknown" });
    const pid = Number(readFileSync(marker, "utf8"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(() => process.kill(pid, 0)).toThrow();
    expect(stopUnattended(step.runId)).toBe(false);
  });
});
