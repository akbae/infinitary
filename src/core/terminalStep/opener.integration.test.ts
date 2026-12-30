import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { POWERSHELL_7_MODULE_PATH } from "../../../tests/fixtures/powershell7ModulePath";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { runInTerminal, startTerminal } from "./opener";

// The #399 plan's opener (docs/required-actions.md, "Opening it"): the
// wrapper goes into a fresh private folder, the system's opener gets its
// path, the result comes back from the folder, and the folder is removed
// once the result is read. A stand-in opener plays the person's terminal: it
// runs the wrapper under /bin/sh with nothing typed.

function opener(): { program: string; record: string } {
  const root = scratchDir("infinitary-terminal-opener-");
  const record = join(root, "opened");
  const program = join(root, "open");
  writeFileSync(
    program,
    `#!/bin/sh\nprintf '%s' "$1" > '${record}'\n( SHELL=/bin/sh /bin/sh "$1" < /dev/null > /dev/null 2>&1 & )\n`,
    { mode: 0o700 },
  );
  return { program, record };
}

/**
 * Ends the wrapper's process with no word of its own, once the command is
 * running, and gives back the process group the opener started it in.
 */
async function killWrapper(record: string): Promise<number> {
  for (;;) {
    const wrapper = existsSync(record) ? readFileSync(record, "utf8") : undefined;
    if (wrapper && existsSync(join(dirname(wrapper), "running"))) {
      const pid = Number(readFileSync(join(dirname(wrapper), "pid"), "utf8"));
      const group = Number(
        execFileSync("ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8" }),
      );
      process.kill(pid, "SIGKILL");
      return group;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * Ends what the killed wrapper left running - the command and the `tee`
 * holding its output file - and waits until none is left. The opener starts
 * the terminal detached, so this group is never the test runner's own.
 */
async function endGroup(group: number): Promise<void> {
  const own = Number(
    execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)], { encoding: "utf8" }),
  );
  expect(group).not.toBe(own);
  try {
    process.kill(-group, "SIGKILL");
  } catch {
    return;
  }
  for (;;) {
    try {
      process.kill(-group, 0);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const RUN = {
  runId: "run-1",
  task: "task-1",
  generation: 2,
  title: "Rebuild this Mac's system",
  command: "printf 'switched\\n'; exit 3",
};

describe.skipIf(process.platform === "win32")("opening a step in a terminal", () => {
  it("runs the command with nothing typed, hears its exit status and output, then removes the private folder", async () => {
    const { program, record } = opener();
    const result = await runInTerminal(RUN, {
      platform: process.platform,
      standIn: program,
      pollMs: 50,
    });
    expect(result).toEqual({ status: "ran", exit: 3, output: "switched" });
    const wrapper = readFileSync(record, "utf8");
    expect(wrapper).toMatch(/infinitary-step-[^/]+\/step\.command$/);
    expect(existsSync(dirname(wrapper))).toBe(false);
  });

  it("hears that nothing ran when the terminal's process ended before the command started", async () => {
    const root = scratchDir("infinitary-terminal-opener-");
    const program = join(root, "open");
    // A wrapper that wrote its pid and ended with no word: the pid names a process that is gone.
    writeFileSync(
      program,
      `#!/bin/sh\n(exit 0) & wait $!\nprintf '%s\\n' "$!" > "$(dirname "$1")/pid"\n`,
      { mode: 0o700 },
    );
    expect(
      await runInTerminal(RUN, { platform: process.platform, standIn: program, pollMs: 50 }),
    ).toEqual({ status: "not-run", reason: "closed" });
  });

  // A Windows terminal is Windows PowerShell, which cannot load a module Windows ships when it is
  // handed the module path PowerShell 7 gives the programs it starts, here the app. The stand-in
  // terminal keeps what it was handed.
  it("hands a Windows terminal no module path of PowerShell 7's", async () => {
    const root = scratchDir("infinitary-terminal-opener-");
    const record = join(root, "module-path");
    const program = join(root, "open");
    writeFileSync(
      program,
      `#!/bin/sh\nprintf '%s' "\${PSModulePath-none}" > '${record}'\nprintf 'not-run closed\\n' > "$(dirname "$1")/status"\n`,
      { mode: 0o700 },
    );
    vi.stubEnv("PSModulePath", POWERSHELL_7_MODULE_PATH);
    try {
      expect(await runInTerminal(RUN, { platform: "win32", standIn: program, pollMs: 50 })).toEqual(
        { status: "not-run", reason: "closed" },
      );
    } finally {
      vi.unstubAllEnvs();
    }
    expect(readFileSync(record, "utf8")).toBe("none");
  });

  it("runs the fallback opener only when the first one exits non-zero", async () => {
    const root = scratchDir("infinitary-terminal-opener-");
    const record = join(root, "fallback");
    const fallback = join(root, "open");
    writeFileSync(fallback, `#!/bin/sh\nprintf '%s' "$1" > '${record}'\n`, { mode: 0o700 });
    const env = { PATH: "/usr/bin:/bin" };

    expect(
      await startTerminal(
        { program: "/usr/bin/true", args: [], fallback: { program: fallback, args: ["first"] } },
        env,
      ),
    ).toBe(true);
    expect(existsSync(record)).toBe(false);

    expect(
      await startTerminal(
        { program: "/usr/bin/false", args: [], fallback: { program: fallback, args: ["second"] } },
        env,
      ),
    ).toBe(true);
    expect(readFileSync(record, "utf8")).toBe("second");

    expect(await startTerminal({ program: "/usr/bin/false", args: [] }, env)).toBe(false);
  });

  it("says no terminal opened when the opener fails", async () => {
    expect(
      await runInTerminal(RUN, {
        platform: process.platform,
        standIn: "/usr/bin/false",
        pollMs: 50,
      }),
    ).toEqual({
      status: "no-terminal",
    });
  });

  // Review finding F3: a terminal that ends with no word of its own, such as a
  // killed one, must not leave the step waiting a day for a result.
  it("calls the outcome unknown when the terminal ended while the command ran", async () => {
    const { program, record } = opener();
    const result = runInTerminal(
      { ...RUN, command: "sleep 3" },
      { platform: process.platform, standIn: program, pollMs: 50 },
    );
    const group = await killWrapper(record);
    expect(await result).toEqual({ status: "unknown" });
    await endGroup(group);
  });
});
