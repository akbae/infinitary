import { type ChildProcess, execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { outputTail, type TerminalStepResult, type TerminalStepRun } from "@shared/terminalStep";
import { getWorkDisplay, type WorkDisplay } from "../helper/workDisplay";
import { hostEnv, personEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import { withoutModulePath } from "../storage/ownerOnly";
import { endWindowsTreeAndWait } from "../tasks/windowsTree";
import { type AskpassSession, askpassEnv, serveAskpass } from "./askpass";
import { posixWrapper, powershellWrapper, readStatus, type WrapperWords } from "./wrapper";

/** The words the wrapper prints, from this computer's catalog. */
export function wrapperWords(
  run: Pick<TerminalStepRun, "title" | "folder" | "version">,
): WrapperWords {
  return {
    from: m.terminalStepFrom({ title: run.title }),
    ...(run.folder ? { folder: m.terminalStepFolder({ folder: run.folder }) } : {}),
    ...(run.version
      ? { version: m.terminalStepVersion({ version: run.version.slice(0, 12) }) }
      : {}),
    folderMissing: m.terminalStepFolderMissing(),
    folderVersion: m.terminalStepFolderVersion(),
    folderEdits: m.terminalStepFolderEdits(),
    command: m.terminalStepCommand(),
    exited: m.terminalStepExited(),
    close: m.terminalStepClose(),
  };
}

/** A program and its arguments that open `file` in the person's own terminal. */
export type OpenCommand = {
  program: string;
  args: string[];
  /** Run next when this one exits non-zero: a Mac with no Ghostty. */
  fallback?: OpenCommand;
};

const GHOSTTY = "com.mitchellh.ghostty";

/**
 * How each system opens the wrapper (docs/required-actions.md, "A step that
 * runs in your terminal"), through the system's own file opener or terminal,
 * never Apple Events or typed keys: a Mac opens a new Ghostty instance in
 * front, started in the home folder with no saved window state, which runs the
 * file and quits when it ends (`open` exits 1 when no app has Ghostty's bundle
 * id, and then the file goes to LaunchServices, which opens it in the
 * person's terminal for that kind of file); Linux starts `$TERMINAL` or the first terminal it finds while a
 * display is there; a Windows PC opens PowerShell in Windows Terminal, or in
 * a console window of its own when Windows Terminal is missing. Undefined:
 * no terminal here (`terminalEnv` has already left out the work mode's own
 * display, where a terminal would wait unseen).
 */
export function openCommand(
  file: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  found: (program: string) => string | undefined,
): OpenCommand | undefined {
  if (platform === "darwin") {
    return {
      program: "/usr/bin/open",
      // Never -g: on Ghostty 1.4.0 it opened a second shell window and the instance did not quit. Runtime 0 stops a command that ends within 250 ms, whatever its status, from keeping the window open as a failed launch.
      args: [
        "-n",
        "-b",
        GHOSTTY,
        "--args",
        `--working-directory=${env.HOME ?? homedir()}`,
        "--window-save-state=never",
        "--abnormal-command-exit-runtime=0",
        "-e",
        file,
      ],
      fallback: { program: "/usr/bin/open", args: [file] },
    };
  }
  if (platform === "win32") {
    // i18n-exempt: PowerShell arguments, not words
    const powershell = ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file];
    const terminal = found("wt.exe");
    if (terminal)
      return { program: terminal, args: ["-w", "new", "powershell.exe", ...powershell] };
    // Started detached, a console program gets a console window of its own.
    const shell = found("powershell.exe");
    return shell ? { program: shell, args: powershell } : undefined;
  }
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return undefined;
  const own = env.TERMINAL?.trim();
  const candidates: [string, (program: string) => string[]][] = [
    ...(own ? [[own, () => ["-e", "/bin/sh", file]] as [string, (p: string) => string[]]] : []),
    ["x-terminal-emulator", () => ["-e", "/bin/sh", file]],
    ["gnome-terminal", () => ["--", "/bin/sh", file]],
    ["konsole", () => ["-e", "/bin/sh", file]],
    ["xfce4-terminal", () => ["-x", "/bin/sh", file]],
    ["kitty", () => ["/bin/sh", file]],
    ["alacritty", () => ["-e", "/bin/sh", file]],
    ["xterm", () => ["-e", "/bin/sh", file]],
  ];
  for (const [name, args] of candidates) {
    const program = found(name);
    if (program) return { program, args: args(program) };
  }
  return undefined;
}

/**
 * The environment a person's terminal opens with: the work mode's own
 * display and its key file are the app's, so a terminal never draws there;
 * it gets back the person's display and key file the work mode replaced,
 * and with none it has no X display.
 */
export function terminalEnv(env: NodeJS.ProcessEnv, work?: WorkDisplay): NodeJS.ProcessEnv {
  if (!work || env.DISPLAY !== work.display) return env;
  const { DISPLAY: _display, XAUTHORITY: _xauthority, ...rest } = env;
  return work.session.DISPLAY ? { ...rest, ...work.session } : rest;
}

/** The first `name` on PATH, or `name` itself when it is already a path to a program. */
export function onPath(env: NodeJS.ProcessEnv): (name: string) => string | undefined {
  return (name) => {
    if (name.includes("/") || name.includes("\\")) return existsSync(name) ? name : undefined;
    for (const folder of (env.PATH ?? env.Path ?? "").split(delimiter)) {
      if (!folder) continue;
      const path = join(folder, name);
      if (existsSync(path)) return path;
    }
    return undefined;
  };
}

export type OpenerOptions = {
  platform: NodeJS.Platform;
  /** A program standing in for the system's opener, called with the wrapper's path (journeys). */
  standIn?: string;
  /** How often the private folder is read for the result. */
  pollMs?: number;
  /** How long a run may wait for the person before its outcome is unknown. */
  waitMs?: number;
  signal?: AbortSignal;
  /** Whether the program that runs the wrapper has ended, for one with no terminal. */
  exited?: () => boolean;
};

const DAY_MS = 86_400_000;

/**
 * Opens one step in the person's own terminal and waits for how it ended:
 * a fresh private folder holds the wrapper and, once the person acts, its
 * result; the folder goes once the result is read. Nothing here runs the
 * command: only the wrapper does, in the terminal it opened.
 */
export async function runInTerminal(
  run: TerminalStepRun,
  options: OpenerOptions,
): Promise<TerminalStepResult> {
  // A Windows terminal is Windows PowerShell, which builds its own module path when it is handed
  // none: the person's own module folders, then Windows', as when they open it themselves. A path
  // handed down from PowerShell 7 names PowerShell 7's copies of modules both ship first, and
  // Windows PowerShell cannot load the Security one (`windowsPowerShellEnv`).
  const own = options.platform === "win32" ? withoutModulePath(personEnv()) : personEnv();
  const env = terminalEnv(own, getWorkDisplay());
  const dir = await mkdtemp(join(tmpdir(), "infinitary-step-"));
  try {
    await chmod(dir, 0o700);
    const file = await writeWrapper(dir, run, options.platform);
    const open = options.standIn
      ? { program: options.standIn, args: [file] }
      : openCommand(file, options.platform, env, onPath(env));
    if (!open) return { status: "no-terminal" };
    if (!(await startTerminal(open, env))) return { status: "no-terminal" };
    return await waitForResult(dir, options);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function writeWrapper(
  dir: string,
  run: TerminalStepRun,
  platform: NodeJS.Platform,
): Promise<string> {
  const windows = platform === "win32";
  const file = join(dir, windows ? "step.ps1" : "step.command");
  const input = {
    dir,
    command: run.command,
    ...(run.folder ? { folder: run.folder } : {}),
    ...(run.version ? { version: run.version } : {}),
    words: wrapperWords(run),
  };
  await writeFile(file, windows ? powershellWrapper(input) : posixWrapper(input), { mode: 0o700 });
  return file;
}

/** A run with no terminal this computer holds: its abort, and its end once the group is gone. */
const unattended = new Map<string, { abort: AbortController; done: Promise<boolean> }>();

const RUN_FOLDER = "infinitary-step-";

/**
 * Runs one step with no terminal, at the captain's press from a view that is
 * not in front of this computer (docs/required-actions.md, "Run it on a
 * computer"): the same wrapper, folder and version checks and result files
 * as `runInTerminal`, started as a program of its own in the person's
 * environment. Its input is closed and no terminal is there, so a terminal
 * read gets the end of input and the run cannot answer a prompt, except
 * `sudo`'s through `options.askpass`.
 */
export async function runUnattended(
  run: TerminalStepRun,
  options: Pick<OpenerOptions, "platform" | "pollMs" | "waitMs"> & {
    /** Answers the run's `sudo` prompts, where this system has `sudo` (not Windows). */
    askpass?: AskpassSession;
  },
): Promise<TerminalStepResult> {
  const windows = options.platform === "win32";
  let env = windows ? withoutModulePath(personEnv()) : personEnv();
  const askpass = windows ? undefined : options.askpass;
  let serving: Awaited<ReturnType<typeof serveAskpass>> | undefined;
  const stop = new AbortController();
  let ended = true;
  let finish: (ended: boolean) => void = () => {};
  const done = new Promise<boolean>((resolve) => {
    finish = resolve;
  });
  // Registered before any setup, so a Stop that comes first still ends the run.
  unattended.set(run.runId, { abort: stop, done });
  let child: ChildProcess | undefined;
  let exited = false;
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), RUN_FOLDER));
    await chmod(dir, 0o700);
    // Names the run to a Stop that finds no registry entry, after the app restarted.
    await writeFile(join(dir, "run"), run.runId);
    const file = await writeWrapper(dir, run, options.platform);
    if (stop.signal.aborted) return { status: "unknown" };
    if (askpass) {
      serving = await serveAskpass(dir, askpass, () => child?.pid, options.pollMs);
      env = askpassEnv(dir, env);
    }
    child = windows
      ? spawn(
          onPath(env)("powershell.exe") ?? "powershell.exe",
          ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file], // i18n-exempt: PowerShell arguments, not words
          { env, stdio: "ignore", windowsHide: true },
        )
      : spawn("/bin/sh", [file], {
          env,
          stdio: "ignore",
          // Its own process group, so Stop ends the command with the wrapper.
          detached: true,
        });
    const started = child;
    started.once("error", () => stop.abort());
    // A wrapper that ends before it writes its pid would otherwise look active until the deadline.
    started.once("exit", () => {
      exited = true;
    });
    const result = await waitForResult(dir, {
      ...options,
      signal: stop.signal,
      exited: () => exited,
    });
    // The wait ran out on a wrapper still alive: its folder stays so a later Stop finds and ends it.
    if (result.status === "unknown" && !exited && !stop.signal.aborted) ended = false;
    return result;
  } finally {
    // Only a stop ends the group: a command that left something running on purpose keeps it.
    if (child?.pid && stop.signal.aborted) ended = await endGroup(child.pid, windows);
    askpass?.end();
    await serving?.stop();
    // A folder whose group may still run stays, so a later Stop finds it.
    if (dir && ended) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    unattended.delete(run.runId);
    finish(ended);
  }
}

/**
 * Ends the wrapper's process group and waits until it is gone, so that nothing
 * the command started outlives the run and its folder; a group that ignores
 * the first signal gets the second after a second. False when it still runs.
 */
async function endGroup(pid: number, windows: boolean): Promise<boolean> {
  const target = windows ? pid : -pid;
  const alive = () => {
    try {
      process.kill(target, 0);
      return true;
    } catch (error) {
      // EPERM: a member runs as root, which sudo makes of the command.
      return (error as NodeJS.ErrnoException).code === "EPERM";
    }
  };
  const signal = (name: "SIGTERM" | "SIGKILL") => {
    try {
      process.kill(target, name);
    } catch {}
  };
  // Windows has no group to signal: taskkill ends the tree from the wrapper's pid down and says if it did.
  if (windows) {
    const gone = await endWindowsTreeAndWait(pid);
    return gone && !alive();
  }
  for (let waited = 0; alive() && waited <= 3_000; waited += 20) {
    if (waited === 0) signal("SIGTERM");
    else if (waited === 1_000) signal("SIGKILL");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return !alive();
}

/** A group with no wrapper still answers EPERM while a command sudo made root runs in it. */
function groupOutOfReach(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * What runs at `pid` now: the wrapper that started from `dir`, another program (a number a restart
 * left behind), or unknown when the lookup could not run, so Stop never reads a failed lookup as an ended run.
 */
function wrapperAt(
  pid: number,
  dir: string,
  windows: boolean,
): Promise<"wrapper" | "other" | "unknown"> {
  // i18n-exempt: PowerShell arguments, not words
  const query = `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`;
  const [program, args] = windows
    ? ["powershell.exe", ["-NoProfile", "-Command", query]]
    : ["ps", ["-p", String(pid), "-o", "command="]];
  return new Promise((resolve) => {
    execFile(
      program as string,
      args as string[],
      { env: hostEnv(), timeout: 10_000, windowsHide: true },
      (error, out) => {
        if (out.includes(dir)) return resolve("wrapper");
        // ps exits 1 for no such process; PowerShell exits 0 with no output.
        const ran = error ? (error as { code?: unknown }).code === 1 && !out.trim() : true;
        resolve(ran ? "other" : "unknown");
      },
    );
  });
}

/**
 * Ends a run with no terminal this computer holds, and says whether no live
 * run remains: true once its group is gone, or when no folder of this run is
 * left (it ended, or never started); false when the group could not be ended.
 */
export async function stopUnattended(runId: string): Promise<boolean> {
  const live = unattended.get(runId);
  if (live) {
    live.abort.abort();
    return live.done;
  }
  const root = tmpdir();
  for (const name of await readdir(root).catch(() => [] as string[])) {
    if (!name.startsWith(RUN_FOLDER)) continue;
    const dir = join(root, name);
    if ((await readFile(join(dir, "run"), "utf8").catch(() => undefined)) !== runId) continue;
    const pid = Number((await readFile(join(dir, "pid"), "utf8").catch(() => "")).trim());
    const windows = hostPlatform() === "win32";
    const at = Number.isInteger(pid) && pid > 0 ? await wrapperAt(pid, dir, windows) : "other";
    const rootLeft = at === "other" && !windows && groupOutOfReach(pid);
    const ended =
      (at === "other" && !rootLeft) || (at === "wrapper" && (await endGroup(pid, windows)));
    if (ended) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    return ended;
  }
  return true;
}

/** Whether the terminal started: `open`, or its fallback when `open` did not. */
export async function startTerminal(open: OpenCommand, env: NodeJS.ProcessEnv): Promise<boolean> {
  return (await started(open, env)) || (!!open.fallback && (await started(open.fallback, env)));
}

/**
 * Whether the opener started: a Mac's `open` and Windows' `start` end once
 * the terminal has the file, and say so by their exit; a Linux terminal
 * keeps running, so starting is all it can say.
 */
function started(open: OpenCommand, env: NodeJS.ProcessEnv): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(open.program, open.args, {
      env,
      stdio: "ignore",
      detached: true,
      windowsHide: false,
    });
    let settled = false;
    const settle = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    child.once("error", () => settle(false));
    child.once("exit", (code) => settle(code === 0));
    child.once("spawn", () => {
      child.unref();
      // A terminal that keeps running has opened; one that ends at once says how by its exit.
      setTimeout(() => settle(child.exitCode === null || child.exitCode === 0), 2_000);
    });
  });
}

async function waitForResult(dir: string, options: OpenerOptions): Promise<TerminalStepResult> {
  const deadline = Date.now() + (options.waitMs ?? DAY_MS);
  const poll = options.pollMs ?? 1_000;
  while (Date.now() < deadline && !options.signal?.aborted) {
    const result = await readResult(dir);
    if (result) return result;
    if ((await ended(dir)) || options.exited?.()) {
      // The wrapper may have written its word just before it ended.
      const late = await readResult(dir);
      if (late) return late;
      return existsSync(join(dir, "running"))
        ? { status: "unknown" }
        : { status: "not-run", reason: "closed" };
    }
    await new Promise((resolve) => setTimeout(resolve, poll));
  }
  return { status: "unknown" };
}

/** What the wrapper wrote to `status`, or undefined before it wrote anything. */
async function readResult(dir: string): Promise<TerminalStepResult | undefined> {
  const text = await readFile(join(dir, "status"), "utf8").catch(() => undefined);
  if (text === undefined) return undefined;
  const status = readStatus(text);
  if (!status || status.status === "unknown") return { status: "unknown" };
  if (status.status === "not-run")
    return {
      status: "not-run",
      reason: status.reason as Extract<TerminalStepResult, { status: "not-run" }>["reason"],
      ...(status.head ? { head: status.head } : {}),
    };
  const output = await readFile(join(dir, "output"), "utf8").catch(() => "");
  return { status: "ran", exit: status.exit, output: outputTail(output) };
}

/**
 * Whether the wrapper's own process, named in `pid`, has ended: a terminal
 * killed, or a window closed with no hang-up signal, writes no word of its
 * own. False while the wrapper has not started yet.
 */
async function ended(dir: string): Promise<boolean> {
  const text = await readFile(join(dir, "pid"), "utf8").catch(() => undefined);
  const pid = text === undefined ? Number.NaN : Number(text.trim());
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    // EPERM: the process is there but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}
