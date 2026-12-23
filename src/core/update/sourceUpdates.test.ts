import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { UPDATE_LATER, UPDATE_PROBLEMS } from "@shared/updateWords";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { StarterSession } from "./devStarter";
import {
  compareUrlOf,
  createSourceUpdateChecker,
  noWorkRuns,
  type SelfUpdate,
} from "./sourceUpdates";
import { type CrewWorkForUpdate, createUpdateSaving } from "./updateWork";

// The product's git runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// INF-5635's approved plan, piece 2: a copy run by pnpm dev's starter offers
// Update and restart when main has newer commits and the copy is clean and
// can move forward, and says why otherwise; the update saves the crew's work
// before it asks the starter, as an installed update does.

const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
    },
  }).trim();

/** A project where it lives (a bare repository) and the person's own clone of main. */
function project() {
  const base = scratchDir("infinitary-source-update-");
  const seed = join(base, "seed");
  run(base, "init", "--quiet", "--initial-branch=main", seed);
  writeFileSync(join(seed, "README.md"), "one\n");
  run(seed, "add", ".");
  run(seed, "commit", "--quiet", "-m", "first");
  const remote = join(base, "remote.git");
  run(base, "clone", "--quiet", "--bare", seed, remote);
  const copy = join(base, "copy");
  run(base, "clone", "--quiet", remote, copy);
  /** A newer commit on main where the project lives. */
  const advance = (text: string) => {
    writeFileSync(join(seed, "README.md"), text);
    run(seed, "commit", "--quiet", "-am", text.trim());
    run(seed, "push", "--quiet", remote, "main");
    return run(seed, "rev-parse", "HEAD");
  };
  return { base, copy, remote, advance };
}

function checker(
  copy: string,
  options: {
    work?: CrewWorkForUpdate;
    last?: StarterSession["last"];
    self?: SelfUpdate;
    now?: () => number;
    fetches?: { count: number };
  } = {},
) {
  const starterDir = scratchDir("infinitary-starter-");
  const session: StarterSession = {
    root: copy,
    commit: run(copy, "rev-parse", "HEAD"),
    edited: false,
    lockDigest: "",
    ...(options.last ? { last: options.last } : {}),
  };
  const end = vi.fn();
  const fetches = options.fetches;
  const updates = createSourceUpdateChecker({
    starterDir,
    session,
    channel: () => "alpha",
    saving: createUpdateSaving(options.work),
    end,
    openExternal: () => undefined,
    ...(options.self ? { self: options.self } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(fetches
      ? {
          git: (args: string[]) => {
            if (args[0] === "fetch") fetches.count++;
            return Promise.resolve(run(copy, ...args));
          },
        }
      : {}),
  });
  const request = () => {
    const path = join(starterDir, "update.json");
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  };
  return { updates, end, request };
}

describe("a copy run from source", () => {
  it("is up to date when main has nothing newer", async () => {
    const { copy } = project();
    const status = await checker(copy).updates.checkNow();
    expect(status).toMatchObject({
      currentVersion: run(copy, "rev-parse", "--short=7", "HEAD"),
      updateAvailable: false,
      notice: m.updateSourceUpToDate({ branch: "main" }),
      source: { branch: "main", behind: 0 },
    });
    expect(status.install).toBeUndefined();
  });

  it("offers Update and restart for main's newer commits, naming how many", async () => {
    const { copy, advance } = project();
    advance("two\n");
    const target = advance("three\n");
    const status = await checker(copy).updates.checkNow();
    expect(status).toMatchObject({
      updateAvailable: true,
      latestVersion: target.slice(0, 7),
      install: { asksPassword: false, restarts: true },
      source: { branch: "main", behind: 2 },
    });
    expect(status.source?.held).toBeUndefined();
  });

  it("offers no update over edits that are not committed, and says so", async () => {
    const { copy, advance } = project();
    advance("two\n");
    writeFileSync(join(copy, "README.md"), "my own edit\n");
    const status = await checker(copy).updates.checkNow();
    expect(status).toMatchObject({ updateAvailable: true, source: { behind: 1, held: "edited" } });
    expect(status.install).toBeUndefined();
  });

  it("offers no update over a commit main does not have, and says so", async () => {
    const { copy, advance } = project();
    advance("two\n");
    writeFileSync(join(copy, "notes.md"), "mine\n");
    run(copy, "add", ".");
    run(
      copy,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--quiet",
      "-m",
      "mine",
    );
    const status = await checker(copy).updates.checkNow();
    expect(status).toMatchObject({ updateAvailable: true, source: { behind: 1, held: "ahead" } });
    expect(status.install).toBeUndefined();
  });

  it("says why a copy on no branch, or on a branch that follows none, cannot update", async () => {
    const { copy } = project();
    run(copy, "checkout", "--quiet", "--detach");
    expect((await checker(copy).updates.checkNow()).problem).toBe(m.updateSourceDetached());
    run(copy, "checkout", "--quiet", "-b", "local");
    expect((await checker(copy).updates.checkNow()).problem).toBe(
      m.updateSourceNoUpstream({ branch: "local" }),
    );
  });

  it("says a check that cannot reach where the project lives failed", async () => {
    const { copy, remote } = project();
    const { updates } = checker(copy);
    run(copy, "remote", "set-url", "origin", `${remote}-gone`);
    const status = await updates.checkNow();
    expect(status).toMatchObject({ phase: "error", problem: UPDATE_PROBLEMS.checkFailed });
  });

  it("fetches on Check for updates even while a quiet read that does not fetch is under way", async () => {
    const { copy, advance } = project();
    let hold: Promise<void> | undefined;
    let held = false;
    const updates = createSourceUpdateChecker({
      starterDir: scratchDir("infinitary-starter-"),
      session: {
        root: copy,
        commit: run(copy, "rev-parse", "HEAD"),
        edited: false,
        lockDigest: "",
      },
      channel: () => "alpha",
      saving: createUpdateSaving(undefined),
      end: () => undefined,
      openExternal: () => undefined,
      git: async (args) => {
        if (hold && args[0] === "rev-parse" && args[1] === "HEAD") {
          held = true;
          await hold;
        }
        return run(copy, ...args);
      },
    });
    expect((await updates.checkNow()).source?.behind).toBe(0);
    let letGo = () => undefined as void;
    hold = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    // Fetched just now, so the quiet read reads the copy alone.
    const quiet = updates.getStatus();
    await vi.waitFor(() => expect(held).toBe(true));
    hold = undefined;
    const to = advance("two\n");
    const pressed = updates.checkNow();
    letGo();
    expect((await quiet).source?.behind).toBe(0);
    expect(await pressed).toMatchObject({ latestVersion: to.slice(0, 7), source: { behind: 1 } });
  });

  it("saves the crew's work, then asks the starter for the newest commit and ends", async () => {
    const { copy, advance } = project();
    const from = run(copy, "rev-parse", "HEAD");
    const to = advance("two\n");
    const order: string[] = [];
    const work: CrewWorkForUpdate = {
      save: async () => {
        order.push("saved");
        return "saved";
      },
      release: () => order.push("released"),
      resuming: () => [],
    };
    const { updates, end, request } = checker(copy, { work });
    end.mockImplementation(() => order.push(request() ? "ended after the request" : "ended"));
    expect(await updates.install()).toEqual({ ok: true });
    expect(order).toEqual(["saved", "ended after the request"]);
    expect(request()).toEqual({ from, to });
  });

  it("asks the starter nothing when Update later lets the update go", async () => {
    const { copy, advance } = project();
    advance("two\n");
    let asked = false;
    const work: CrewWorkForUpdate = {
      save: ({ signal, waiting }) =>
        new Promise((resolve) => {
          waiting(["Release notes"]);
          asked = true;
          signal.addEventListener("abort", () => resolve("withdrawn"));
        }),
      release: () => undefined,
      resuming: () => [],
    };
    const { updates, end, request } = checker(copy, { work });
    const pressed = updates.install();
    await vi.waitFor(() => expect(asked).toBe(true));
    expect((await updates.getStatus()).work).toEqual({
      state: "saving",
      tasks: ["Release notes"],
      until: expect.any(Number),
    });
    await updates.later?.();
    expect(await pressed).toEqual({ ok: false, later: true, problem: UPDATE_LATER });
    expect(request()).toBeNull();
    expect(end).not.toHaveBeenCalled();
  });

  it("says an update that went back, beside main's commits it still lacks", async () => {
    const { copy, advance } = project();
    const from = run(copy, "rev-parse", "HEAD");
    const to = advance("two\n");
    const { updates } = checker(copy, { last: { outcome: "went-back", from, to, step: "build" } });
    const status = await updates.checkNow();
    expect(status.problem).toBe(
      m.updateSourceBuildFailed({ from: from.slice(0, 7), to: to.slice(0, 7) }),
    );
    expect(status.install).toEqual({ asksPassword: false, restarts: true });
  });
});

describe("the page comparing two commits", () => {
  it("is GitHub's for a project that lives there, by either address, and none elsewhere", () => {
    for (const remote of [
      "https://github.com/owner/project.git",
      "git@github.com:owner/project.git",
      "ssh://git@github.com/owner/project",
    ])
      expect(compareUrlOf(remote, "aaa", "bbb")).toBe(
        "https://github.com/owner/project/compare/aaa...bbb",
      );
    expect(compareUrlOf("https://gitlab.com/owner/project.git", "aaa", "bbb")).toBeNull();
  });
});

// INFI-26's approved plan, part self-update-when-idle: with the switch on, an
// offered install starts by itself once no work has run for 60 seconds.
describe("Update by itself when no work is running", () => {
  const real = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  function selfUpdate(initial: {
    on: boolean;
    idle?: boolean;
    pending?: { from: string; to: string };
  }) {
    const state = { ...initial, idle: initial.idle ?? true, pending: initial.pending ?? null };
    const told: string[] = [];
    const self: SelfUpdate = {
      on: () => state.on,
      setOn: (on) => {
        state.on = on;
      },
      idle: () => state.idle,
      pending: {
        get: () => state.pending,
        set: (update) => {
          state.pending = update;
        },
      },
      tell: (from, to) => void told.push(`${from} ${to}`),
    };
    return { state, self, told };
  }

  /** Moves the clock and lets the check that fires and its git reads finish. */
  async function pass(clock: { at: number }, to: number) {
    clock.at = to;
    await vi.advanceTimersByTimeAsync(2000);
    await real(250);
  }

  async function setUp(options: {
    on: boolean;
    idle?: boolean;
    last?: StarterSession["last"];
    pending?: { from: string; to: string };
  }) {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const made = project();
    const clock = { at: 0 };
    const fakes = selfUpdate(options);
    const built = checker(made.copy, {
      self: fakes.self,
      now: () => clock.at,
      ...(options.last ? { last: options.last } : {}),
    });
    return { ...made, ...built, ...fakes, clock };
  }

  it("starts the update with no click once idle for 60 seconds, switch on and an install offered", async () => {
    const f = await setUp({ on: true });
    const from = run(f.copy, "rev-parse", "HEAD");
    const to = f.advance("two\n");
    try {
      await pass(f.clock, 0);
      await pass(f.clock, 59_000);
      expect(f.request(), "59 seconds is not yet 60").toBeNull();
      await pass(f.clock, 60_000);
      await vi.waitFor(() => expect(f.end).toHaveBeenCalledTimes(1));
      expect(f.request()).toEqual({ from, to });
      expect(f.state.pending).toEqual({ from, to });
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts the 60 seconds again after work ran in between", async () => {
    const f = await setUp({ on: true });
    f.advance("two\n");
    try {
      await pass(f.clock, 0);
      f.state.idle = false;
      await pass(f.clock, 50_000);
      f.state.idle = true;
      await pass(f.clock, 55_000);
      await pass(f.clock, 114_000);
      expect(f.request()).toBeNull();
      await pass(f.clock, 115_000);
      await vi.waitFor(() => expect(f.end).toHaveBeenCalledTimes(1));
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves the offer and the click while work runs, however long", async () => {
    const f = await setUp({ on: true, idle: false });
    f.advance("two\n");
    try {
      await pass(f.clock, 0);
      await pass(f.clock, 600_000);
      expect(f.request()).toBeNull();
      expect(f.end).not.toHaveBeenCalled();
      expect((await f.updates.getStatus()).install).toEqual({
        asksPassword: false,
        restarts: true,
      });
      expect(await f.updates.install()).toEqual({ ok: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves the offer and the click with the switch off, and starts once it is turned on", async () => {
    const f = await setUp({ on: false });
    f.advance("two\n");
    try {
      await pass(f.clock, 0);
      await pass(f.clock, 600_000);
      expect(f.request()).toBeNull();
      expect((await f.updates.getStatus()).selfUpdate).toBe(false);
      expect((await f.updates.getStatus()).install).toBeDefined();
      expect((await f.updates.setBySelf?.(true))?.selfUpdate).toBe(true);
      await pass(f.clock, 601_000);
      await pass(f.clock, 661_000);
      await vi.waitFor(() => expect(f.end).toHaveBeenCalledTimes(1));
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not try a commit that went back again by itself, but tries a newer one", async () => {
    const made = project();
    const from = run(made.copy, "rev-parse", "HEAD");
    const to = made.advance("two\n");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const clock = { at: 0 };
      const fakes = selfUpdate({ on: true });
      const built = checker(made.copy, {
        self: fakes.self,
        now: () => clock.at,
        last: { outcome: "went-back", from, to, step: "build" },
      });
      await pass(clock, 0);
      await pass(clock, 600_000);
      expect(built.request()).toBeNull();
      expect((await built.updates.getStatus()).install).toBeDefined();
      const newer = made.advance("three\n");
      await pass(clock, 700_000);
      await pass(clock, 1_000_000);
      await vi.waitFor(() => expect(built.request()).toEqual({ from, to: newer }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the branch every 5 minutes while on, and every 4 hours while off", async () => {
    for (const [on, expected] of [
      [true, 3],
      [false, 1],
    ] as const) {
      const made = project();
      const clock = { at: 0 };
      const fetches = { count: 0 };
      const fakes = selfUpdate({ on });
      const { updates } = checker(made.copy, { self: fakes.self, now: () => clock.at, fetches });
      await updates.getStatus();
      for (const at of [4 * 60_000, 5 * 60_000, 10 * 60_000]) {
        clock.at = at;
        await updates.getStatus();
      }
      expect(fetches.count, `switch ${on}`).toBe(expected);
    }
  });

  it("says once in the feed that it updated itself, with both commits, and only after its own update", () => {
    const from = "a".repeat(40);
    const to = "b".repeat(40);
    const { copy } = project();
    const updated = { outcome: "updated", from, to, installed: false } as const;
    const own = selfUpdate({ on: true, pending: { from, to } });
    checker(copy, { self: own.self, last: updated });
    expect(own.told).toEqual([`${from} ${to}`]);
    expect(own.state.pending).toBeNull();
    // A click's update, or one that went back, leaves the feed alone.
    const clicked = selfUpdate({ on: true });
    checker(copy, { self: clicked.self, last: updated });
    const back = selfUpdate({ on: true, pending: { from, to } });
    checker(copy, {
      self: back.self,
      last: { outcome: "went-back", from, to, step: "install" },
    });
    expect([...clicked.told, ...back.told]).toEqual([]);
    expect(back.state.pending).toBeNull();
  });
});

describe("the work an update by itself waits on", () => {
  const quiet = {
    turns: () => [] as string[],
    jobs: () => 0,
    firstmateBusy: () => false,
    unsentWords: () => false,
  };

  it("is idle only with no worker turn, background job, first mate turn or unsent words", () => {
    expect(noWorkRuns(quiet)()).toBe(true);
    expect(noWorkRuns({ ...quiet, turns: () => ["Fix login"] })()).toBe(false);
    expect(noWorkRuns({ ...quiet, jobs: () => 1 })()).toBe(false);
    expect(noWorkRuns({ ...quiet, firstmateBusy: () => true })()).toBe(false);
    expect(noWorkRuns({ ...quiet, unsentWords: () => true })()).toBe(false);
  });
});
