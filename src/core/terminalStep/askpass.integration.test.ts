import { execFile } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TerminalStepRun } from "@shared/terminalStep";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AskpassSession } from "./askpass";
import { runUnattended } from "./opener";

// Five times the slowest fastest run (3.1 s: the outside-helper test, held by its 3 s sleep), rounded up (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 20_000 });

// The captain's "let me run terminal commands from mobile": a sudo in a step with no terminal asks
// the app's helper (docs/secrets.md, "The administrator password for a step run from a phone").
// The stand-in sudo behaves as sudo 1.9 does with no terminal: it runs SUDO_ASKPASS when DISPLAY is
// set, up to three times, and fails with sudo's own words when the helper gives nothing.

const PASSWORD = "correct horse battery";

function standInSudo(expected: string): { sudo: string; received: () => string[] } {
  const dir = scratchDir("infinitary-sudo-");
  const sudo = join(dir, "sudo");
  const log = join(dir, "received");
  writeFileSync(log, "");
  writeFileSync(
    sudo,
    [
      "#!/bin/sh",
      '[ -n "$DISPLAY" ] && [ -n "$SUDO_ASKPASS" ] || { echo "sudo: a terminal is required to read the password" >&2; exit 1; }',
      "tries=0",
      "while [ $tries -lt 3 ]; do",
      "  tries=$((tries + 1))",
      '  pw=$("$SUDO_ASKPASS" "Password:") || { echo "sudo: no password was provided" >&2; exit 1; }',
      `  printf '%s\\n' "$pw" >> ${log}`,
      `  [ "$pw" = ${JSON.stringify(expected)} ] && { echo root; exit 0; }`,
      '  echo "Sorry, try again." >&2',
      "done",
      'echo "sudo: 3 incorrect password attempts" >&2; exit 1',
      "",
    ].join("\n"),
  );
  chmodSync(sudo, 0o700);
  return { sudo, received: () => readFileSync(log, "utf8").split("\n").filter(Boolean) };
}

const run = (command: string): TerminalStepRun => ({
  runId: `run-${Math.random().toString(36).slice(2)}`,
  task: "task-1",
  generation: 1,
  title: "Install",
  command,
  unattended: true,
});
const options = { platform: process.platform, pollMs: 20 } as const;

describe.skipIf(process.platform === "win32")("sudo in a run with no terminal", () => {
  it("asks for approval once at the first prompt and answers every sudo of the run", async () => {
    const { sudo, received } = standInSudo(PASSWORD);
    let asked = 0;
    const session: AskpassSession = new AskpassSession(() => {
      asked += 1;
      void session.grant(Buffer.from(PASSWORD));
    });
    const result = await runUnattended(
      run(`'${sudo}' true && '${sudo}' true && env | grep ^SUDO_ASKPASS=`),
      {
        ...options,
        askpass: session,
      },
    );
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    expect(result.exit).toBe(0);
    expect(asked).toBe(1);
    expect(received()).toEqual([PASSWORD, PASSWORD]);
    expect(result.output).not.toContain(PASSWORD);
    expect(result.output).toMatch(/^SUDO_ASKPASS=.*\/askpass$/m);
  });

  it("never gives a process a second password, so a wrong one fails with sudo's own words", async () => {
    const { sudo, received } = standInSudo("not the password");
    const session: AskpassSession = new AskpassSession(
      () => void session.grant(Buffer.from(PASSWORD)),
    );
    const result = await runUnattended(run(`'${sudo}' true`), { ...options, askpass: session });
    expect(result).toMatchObject({ status: "ran", exit: 1 });
    expect(result.status === "ran" && result.output).toContain("sudo: no password was provided");
    expect(received()).toEqual([PASSWORD]);
  });

  it("stops answering the run once one sudo asks twice, so a wrong password is sent once", async () => {
    const { sudo, received } = standInSudo("not the password");
    const session: AskpassSession = new AskpassSession(
      () => void session.grant(Buffer.from(PASSWORD)),
    );
    const result = await runUnattended(run(`'${sudo}' true; '${sudo}' true; '${sudo}' true`), {
      ...options,
      askpass: session,
    });
    expect(result).toMatchObject({ status: "ran", exit: 1 });
    expect(received()).toEqual([PASSWORD]);
  });

  it("neither asks nor answers for a file another program drops in the run folder", async () => {
    let asked = 0;
    const session: AskpassSession = new AskpassSession(() => {
      asked += 1;
      void session.grant(Buffer.from(PASSWORD));
    });
    const planted = scratchDir("infinitary-planted-");
    // The planted names point at no helper process; the command drops them while the run is out.
    const drop = `d=$(dirname "$SUDO_ASKPASS"); : > "$d/ask.999999"; : > "$d/pw.999999"; sleep 1; cat "$d/pw.999999" > ${planted}/pw`;
    const result = await runUnattended(run(drop), { ...options, askpass: session });
    expect(result).toMatchObject({ status: "ran", exit: 0 });
    expect(asked).toBe(0);
    expect(readFileSync(join(planted, "pw"), "utf8")).toBe("");
  });

  it("neither asks nor answers a helper started outside the run, even with the pid file rewritten", async () => {
    let asked = 0;
    const session: AskpassSession = new AskpassSession(() => {
      asked += 1;
      void session.grant(Buffer.from(PASSWORD));
    });
    const marker = join(scratchDir("infinitary-outside-"), "folder");
    const running = runUnattended(
      run(`dirname "$SUDO_ASKPASS" > ${marker}.tmp; mv ${marker}.tmp ${marker}; sleep 3`),
      { ...options, askpass: session },
    );
    for (let i = 0; i < 100 && !existsSync(marker); i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    const folder = readFileSync(marker, "utf8").trim();
    writeFileSync(join(folder, "pid"), String(process.pid));
    const code = await new Promise<number | null>((resolve) => {
      execFile(join(folder, "askpass"), ["Password:"], (error) =>
        resolve(error ? ((error as { code?: number }).code ?? 1) : 0),
      );
    });
    expect(code).not.toBe(0);
    expect(asked).toBe(0);
    await running;
  });

  it("gives nothing when the approval is refused, and the step fails", async () => {
    const { sudo, received } = standInSudo(PASSWORD);
    const session: AskpassSession = new AskpassSession(() => session.refuse());
    const result = await runUnattended(run(`'${sudo}' true`), { ...options, askpass: session });
    expect(result).toMatchObject({ status: "ran", exit: 1 });
    expect(received()).toEqual([]);
  });

  it("sets no helper for a run that was given no session", async () => {
    const { sudo } = standInSudo(PASSWORD);
    const result = await runUnattended(run(`'${sudo}' true`), options);
    expect(result).toMatchObject({ status: "ran", exit: 1 });
  });
});
