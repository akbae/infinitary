import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TerminalStepRun } from "@shared/terminalStep";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AskpassSession } from "./askpass";
import { runUnattended } from "./opener";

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
    const result = await runUnattended(run(`'${sudo}' true && '${sudo}' true && env`), {
      ...options,
      askpass: session,
    });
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
