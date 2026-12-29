import { constants } from "node:fs";
import { chmod, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { shellQuote } from "./wrapper";

/**
 * What a run with no terminal lets `sudo` ask for (docs/secrets.md, "The
 * administrator password for a step run from a phone"): the password of the
 * person's administrator account, held by Secrets and released for this one
 * run on the person's approval. It never enters an environment variable, an
 * argument, a file or a log: it goes from the broker's closure into a named
 * pipe only the helper of the asking sudo reads.
 */
export class AskpassSession {
  private readonly answered = new Set<string>();
  private asked = false;
  private over = false;

  /** Whether the run has ended. */
  get finished(): boolean {
    return this.over;
  }
  private settle: (password: Buffer | undefined) => void = () => {};
  private finish: () => void = () => {};
  private readonly approved = new Promise<Buffer | undefined>((resolve) => {
    this.settle = resolve;
  });
  private readonly ended = new Promise<void>((resolve) => {
    this.finish = resolve;
  });

  /** `ask` raises the approval once, at the run's first prompt. */
  constructor(private readonly ask: () => void) {}

  /**
   * One prompt from the sudo process `ppid`. A copy of the password the first
   * time that process asks; nothing for a process that asked before, since a
   * second prompt from one sudo means its first password was wrong.
   */
  async request(ppid: string): Promise<Buffer | undefined> {
    if (!this.asked) {
      this.asked = true;
      this.ask();
    }
    const password = await this.approved;
    if (!password || this.over || this.answered.has(ppid)) return undefined;
    this.answered.add(ppid);
    return Buffer.from(password);
  }

  /** The broker's run holds the password until the run ends, so its closure keeps custody. */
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

/** A prompt's file: the helper's process id in its name, the asking sudo's id inside. */
const ASK = /^ask\.\d+$/;
const HELPER = "askpass";

/**
 * The helper sudo runs (`SUDO_ASKPASS`): it makes a pipe in the run's private
 * folder, tells the home which sudo asked, and prints what the pipe gives it.
 * The folder is the person's own and private (`0700`), as the run's wrapper is.
 */
export function askpassScript(dir: string): string {
  const q = shellQuote;
  // i18n-exempt: shell code, no words a person reads.
  return [
    "#!/bin/sh",
    `dir=${q(dir)}`,
    'fifo="$dir/pw.$$"',
    '( umask 077; mkfifo "$fifo" ) || exit 1',
    `trap 'rm -f "$fifo" "$dir/ask.$$.tmp"' EXIT`,
    `printf '%s\\n' "$PPID" > "$dir/ask.$$.tmp" && mv -f "$dir/ask.$$.tmp" "$dir/ask.$$" || exit 1`,
    'IFS= read -r password < "$fifo" || exit 1',
    '[ -n "$password" ] || exit 1',
    `printf '%s\\n' "$password"`,
    "",
  ].join("\n");
}

/** What the run's command gets so that its `sudo` asks the helper: the helper, and a display for sudo to believe in. */
export function askpassEnv(dir: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, SUDO_ASKPASS: join(dir, HELPER), DISPLAY: env.DISPLAY || ":0" };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Writes the helper into the run's folder and answers its prompts through
 * `session` until `stop` is called, which refuses any prompt still waiting.
 */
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
    const ppid = (await readFile(join(dir, name), "utf8").catch(() => "")).trim();
    const password = ppid ? await session.request(ppid) : undefined;
    const fifo = join(dir, name.replace("ask.", "pw."));
    // The helper opens its end after it writes its prompt, so a write end opened
    // before then fails (ENXIO) until it does; gone means its folder or process is.
    for (;;) {
      try {
        const handle = await open(fifo, constants.O_WRONLY | constants.O_NONBLOCK);
        try {
          // `read` in the helper ends a line at the newline, so the password is one line.
          if (password) {
            await handle.write(password);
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
      // A prompt still unanswered gets the end of its pipe, so its sudo fails instead of waiting for ever.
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
