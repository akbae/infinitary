import type { TerminalStepRun } from "@shared/terminalStep";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { runUnattended, stopUnattended } from "./opener";

// Five times the slowest fastest run (3.6 s: a Stop that waits out its 3 s window), rounded up (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 20_000 });

// The captain's "let me run terminal commands from mobile" (docs/required-actions.md, "Run it on a
// computer"): the shipped wrapper runs with no terminal and its standard input closed, with no Return fed.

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
  it("runs the command with no Return fed and reports its exit and output", async () => {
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
    expect(await stopUnattended(step.runId)).toBe(true);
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
    expect(await stopUnattended(step.runId)).toBe(true);
    expect(await result).toEqual({ status: "unknown" });
    const pid = Number(readFileSync(marker, "utf8"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(() => process.kill(pid, 0)).toThrow();
    expect(await stopUnattended(step.runId)).toBe(true);
  });

  it("ends a run found only by its folder, as after a restart, and reports no run left", async () => {
    const { spawn } = await import("node:child_process");
    const { mkdtempSync, writeFileSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "infinitary-step-"));
    const child = spawn("sh", ["-c", "sleep 30; :", join(dir, "step.command")], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    writeFileSync(join(dir, "run"), "run-orphan");
    writeFileSync(join(dir, "pid"), String(child.pid));
    expect(await stopUnattended("run-orphan")).toBe(true);
    expect(() => process.kill(child.pid ?? 0, 0)).toThrow();
    expect(existsSync(dir)).toBe(false);
  });

  it("leaves a number a restart left behind alone when it is not this run's wrapper", async () => {
    const { spawn } = await import("node:child_process");
    const { mkdtempSync, writeFileSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "infinitary-step-"));
    const stranger = spawn("sleep", ["30"], { detached: true, stdio: "ignore" });
    stranger.unref();
    writeFileSync(join(dir, "run"), "run-reused");
    writeFileSync(join(dir, "pid"), String(stranger.pid));
    try {
      expect(await stopUnattended("run-reused")).toBe(true);
      expect(() => process.kill(stranger.pid ?? 0, 0)).not.toThrow();
      expect(existsSync(dir)).toBe(false);
    } finally {
      process.kill(-(stranger.pid ?? 0), "SIGKILL");
    }
  });

  it("keeps the folder and answers false when the lookup of the pid's program cannot run", async () => {
    const { mkdtempSync, writeFileSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "infinitary-step-"));
    writeFileSync(join(dir, "run"), "run-unread");
    writeFileSync(join(dir, "pid"), String(process.pid));
    const path = process.env.PATH;
    process.env.PATH = scratchDir("infinitary-empty-path-");
    try {
      expect(await stopUnattended("run-unread")).toBe(false);
    } finally {
      process.env.PATH = path;
    }
    expect(existsSync(dir)).toBe(true);
    const { rmSync } = await import("node:fs");
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps a live run's folder when the wait runs out, so a later Stop still ends it", async () => {
    const marker = `${scratchDir("infinitary-unattended-")}/pid`;
    const step = run(`sh -c 'echo $$ > ${marker}; sleep 30'`);
    const result = await runUnattended(step, { ...options, waitMs: 300 });
    expect(result).toEqual({ status: "unknown" });
    const { existsSync, readFileSync } = await import("node:fs");
    for (let i = 0; i < 100 && !existsSync(marker); i++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    const pid = Number(readFileSync(marker, "utf8"));
    expect(() => process.kill(pid, 0)).not.toThrow();
    expect(await stopUnattended(step.runId)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it("keeps saying a run is out while a member of its group runs as root, even after the wrapper ended", async () => {
    const { existsSync, readdirSync, readFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const step = run("sleep 30");
    const result = await runUnattended(step, { ...options, waitMs: 300 });
    expect(result).toEqual({ status: "unknown" });
    const folder = () =>
      readdirSync(tmpdir())
        .filter((name) => name.startsWith("infinitary-step-"))
        .map((name) => join(tmpdir(), name))
        .find((dir) => {
          try {
            return readFileSync(join(dir, "run"), "utf8") === step.runId;
          } catch {
            return false;
          }
        });
    const dir = folder() as string;
    expect(dir).toBeDefined();
    const real = process.kill.bind(process);
    // A root member of the group answers EPERM to the existence probe and ignores the signals.
    const spy = vi.spyOn(process, "kill").mockImplementation(((
      target: number,
      signal?: string | number,
    ) => {
      if (target < 0 && signal === 0) {
        const error = new Error("operation not permitted") as NodeJS.ErrnoException;
        error.code = "EPERM";
        throw error;
      }
      return real(target, signal);
    }) as typeof process.kill);
    try {
      expect(await stopUnattended(step.runId)).toBe(false);
      expect(existsSync(dir)).toBe(true);
      expect(await stopUnattended(step.runId)).toBe(false);
      expect(existsSync(dir)).toBe(true);
    } finally {
      spy.mockRestore();
    }
    expect(await stopUnattended(step.runId)).toBe(true);
    expect(existsSync(dir)).toBe(false);
  });
});

describe.skipIf(process.platform !== "win32")("a run with no terminal on Windows", () => {
  it("ends a program the command started when it is stopped", async () => {
    const marker = `${scratchDir("infinitary-unattended-")}\\pid`;
    const step = run(
      `$p = Start-Process -PassThru powershell -ArgumentList '-Command','Start-Sleep 30'; Set-Content '${marker}' $p.Id; Start-Sleep 30`,
    );
    const result = runUnattended(step, options);
    const { existsSync, readFileSync } = await import("node:fs");
    while (!existsSync(marker) || readFileSync(marker, "utf8").trim() === "")
      await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await stopUnattended(step.runId)).toBe(true);
    await result;
    expect(() => process.kill(Number(readFileSync(marker, "utf8")), 0)).toThrow();
  });
});
