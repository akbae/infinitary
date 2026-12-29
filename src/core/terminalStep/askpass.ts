import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { chmod, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hostEnv } from "../hostEnv";
import { shellQuote } from "./wrapper";

/** The password one run's `sudo` may ask for, released for that run on the person's approval (docs/secrets.md). */
export class AskpassSession {
  private readonly answered = new Set<string>();
  private asked = false;
  private over = false;
  private spent = false;
  private settle: (password: Buffer | undefined) => void = () => {};
  private finish: () => void = () => {};
  private readonly approved = new Promise<Buffer | undefined>((resolve) => {
    this.settle = resolve;
  });
  private readonly ended = new Promise<void>((resolve) => {
    this.finish = resolve;
  });

  constructor(private readonly ask: () => void) {}

  get finished(): boolean {
    return this.over;
  }

  /** A second prompt from one sudo means its password was wrong; nothing more is sent in this run, so a lockout count stays at one. */
  async request(ppid: string): Promise<Buffer | undefined> {
    if (!this.asked) {
      this.asked = true;
      this.ask();
    }
    const password = await this.approved;
    if (!password || this.over || this.spent) return undefined;
    if (this.answered.has(ppid)) {
      this.spent = true;
      return undefined;
    }
    this.answered.add(ppid);
    return Buffer.from(password);
  }

  grant(password: Buffer): Promise<void> {
    this.settle(password);
    return this.ended;
  }

  refuse(): void {
    this.settle(undefined);
  }

  end(): void {
    this.over = true;
    this.settle(undefined);
    this.finish();
  }
}

const ASK = /^ask\.\d+$/;
const HELPER = "askpass";

function askpassScript(dir: string): string {
  const q = shellQuote;
  // i18n-exempt: shell code, no words a person reads.
  return [
    "#!/bin/sh",
    `dir=${q(dir)}`,
    'fifo="$dir/pw.$$"',
    '( umask 077; mkfifo "$fifo" ) || exit 1',
    `trap 'rm -f "$fifo" "$dir/ask.$$.tmp"' EXIT`,
    `: > "$dir/ask.$$.tmp" && mv -f "$dir/ask.$$.tmp" "$dir/ask.$$" || exit 1`,
    'IFS= read -r password < "$fifo" || exit 1',
    '[ -n "$password" ] || exit 1',
    `printf '%s\\n' "$password"`,
    "",
  ].join("\n");
}

// sudo runs SUDO_ASKPASS with no terminal only when DISPLAY is set.
export function askpassEnv(dir: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, SUDO_ASKPASS: join(dir, HELPER), DISPLAY: env.DISPLAY || ":0" };
}

function processOf(pid: string): Promise<{ ppid: string; command: string } | undefined> {
  return new Promise((resolve) => {
    execFile(
      "ps",
      ["-o", "ppid=", "-o", "command=", "-p", pid],
      { env: hostEnv(), timeout: 10_000 },
      (error, out) => {
        const found = /^\s*(\d+)\s+(.*)$/s.exec(out);
        resolve(
          error || !found ? undefined : { ppid: found[1] as string, command: found[2] as string },
        );
      },
    );
  });
}

/**
 * The sudo that asked through the helper process `helper`, from the process
 * table, or undefined unless that process runs this run's helper and descends
 * from this run's wrapper: a file another program of the person drops here is
 * neither asked about nor answered.
 */
async function askingSudo(dir: string, helper: string): Promise<string | undefined> {
  const wrapper = (await readFile(join(dir, "pid"), "utf8").catch(() => "")).trim();
  const own = await processOf(helper);
  if (!wrapper || !own?.command.includes(join(dir, HELPER))) return undefined;
  let at: string | undefined = own.ppid;
  for (let hops = 0; at && at !== "0" && hops < 16; hops++) {
    if (at === wrapper) return own.ppid;
    at = (await processOf(at))?.ppid;
  }
  return undefined;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function serveAskpass(
  dir: string,
  session: AskpassSession,
  pollMs = 50,
): Promise<{ stop: () => Promise<void> }> {
  const file = join(dir, HELPER);
  await writeFile(file, askpassScript(dir), { mode: 0o700 });
  await chmod(file, 0o700);
  const seen = new Set<string>();
  const handling = new Set<Promise<void>>();
  let stopped = false;

  const answer = async (name: string) => {
    const sudo = await askingSudo(dir, name.slice("ask.".length));
    const password = sudo ? await session.request(sudo) : undefined;
    const fifo = join(dir, name.replace("ask.", "pw."));
    // The helper opens its end after it writes its prompt, so until then this open fails with ENXIO.
    for (;;) {
      try {
        const handle = await open(
          fifo,
          constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
        );
        try {
          const made = await handle.stat();
          // Only the helper's own pipe gets the password, never a file or a link put in its place.
          if (password && made.isFIFO() && made.uid === process.getuid?.()) {
            await handle.write(password);
            // `read` ends a line at the newline.
            await handle.write("\n");
          }
        } finally {
          await handle.close();
        }
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ENXIO" || stopped) break;
        await pause(pollMs);
      }
    }
    password?.fill(0);
  };

  const loop = (async () => {
    while (!stopped) {
      for (const name of await readdir(dir).catch(() => [] as string[])) {
        if (!ASK.test(name) || seen.has(name)) continue;
        seen.add(name);
        const one = answer(name).catch(() => undefined);
        handling.add(one);
        void one.finally(() => handling.delete(one));
      }
      await pause(pollMs);
    }
  })();

  return {
    stop: async () => {
      session.refuse();
      stopped = true;
      await loop;
      for (const name of await readdir(dir).catch(() => [] as string[])) {
        if (!ASK.test(name) || seen.has(name)) continue;
        seen.add(name);
        handling.add(answer(name).catch(() => undefined));
      }
      await Promise.all(handling);
      await rm(file, { force: true }).catch(() => undefined);
    },
  };
}
