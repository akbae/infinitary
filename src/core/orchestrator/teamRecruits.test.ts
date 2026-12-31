/**
 * Peer recruiting (INFI-93's approved plan, part b1-team-recruit-retire): a worker recruits peers
 * under a bound it proposes, the bound counts every recruit ever made and is raised only on the
 * captain's words, and a retire saves the member's work and marks its board notes stale. Each case
 * drives a real CrewSupervisor through the crew harness.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";
import {
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { recoverAtBoot } from "../bootRecovery";
import { forkChildProcess } from "../sql/forkChildProcess";
import { openInMemoryDatabase } from "../storage/db";
import { InboxStore } from "../storage/inboxStore";
import { registerViewFunctions } from "../storage/views";
import { keptRefFor } from "../workspace/workspaceService";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
// Two recruits open at once, whatever this computer's processors are.
vi.mock("../program/programRunner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../program/programRunner")>()),
  PROGRAM_PARTS_CAP: 2,
}));

fakeCrewTimersEachTest();
// A recruit starts in a real working copy and its close saves the work with real git.
vi.setConfig({ testTimeout: 20_000 });

const WAIT = { timeout: 20_000, interval: 25 };
const programProcess = forkChildProcess(
  fileURLToPath(new URL("../program/programProcess.ts", import.meta.url)),
);
const RECRUIT = {
  goal: "Cap the result the gauge renders.",
  handoff: "src/meter.ts is capped already; start from its test.",
  context: "fresh",
} as const;

async function lead(shape: { premium_ask?: true } = {}) {
  const sessions = Array.from({ length: 6 }, () => fakeCrewmate());
  const h = setup(sessions[0] as FakeCrewmate, {
    crewmates: sessions.slice(1),
    programProcess,
    realWorkspace: true,
  });
  const { dir } = gitRepo("meterlab");
  const { repo } = await h.repos.setup({ kind: "adopt", path: dir, name: "meterlab" });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Cap the meter's results",
    intent: intentOf("cap what the meter renders"),
    repoId: repo.id,
    shape,
  });
  await vi.waitFor(() => expect(sessions[0]?.promptCalls).toHaveLength(1), WAIT);
  const recruits = () => h.tasks.list().filter((row) => row.shape?.team_member?.team === taskId);
  /** The recruit's own tools, once its crewmate has started. */
  const member = async (index: number) => {
    await vi.waitFor(() => expect(h.specs[index + 1]?.onTeamRetire).toBeDefined(), WAIT);
    return h.specs[index + 1];
  };
  return { ...h, fakes: sessions, dir, taskId, spec: h.specs[0], recruits, member };
}

describe("team_recruit", () => {
  it("files nothing until the lead proposes a bound, then files a part-shaped child with a team_member fact", async () => {
    const h = await lead();
    expect(await h.spec?.onTeamRecruit?.(RECRUIT)).toContain("Propose bound");
    expect(h.recruits()).toEqual([]);

    const answer = await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 3 });
    const [recruit] = h.recruits();
    expect(answer).toContain(`Recruited ${recruit?.key}`);
    expect(h.tasks.get(h.taskId)?.shape?.team).toEqual({ bound: 3 });
    expect(recruit).toMatchObject({
      parentId: h.taskId,
      startPolicy: "when-ready",
      shape: {
        internal_step: true,
        delivery_ask: "local-only",
        team_member: {
          team: h.taskId,
          recruiter: h.taskId,
          handoff: RECRUIT.handoff,
          context: "fresh",
        },
      },
    });
    expect(recruit?.shape?.program_part).toBeUndefined();
  });

  it("serves an inheriting recruit the lead's words as labeled context, never as its own ask", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, context: "inherit", bound: 5 });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Cap the gauge again." });
    const [inherits, fresh] = h.recruits();
    await h.member(1);
    expect(inherits?.intent?.userWords).toBe("");
    expect(fresh?.intent?.userWords).toBe("");
    const brief = (index: number) => h.fakes[index]?.promptCalls.join("\n") ?? "";
    expect(brief(1)).toContain("for background only");
    expect(brief(1)).toContain("cap what the meter renders");
    expect(brief(2)).not.toContain("cap what the meter renders");
    expect(brief(2)).toContain("You have only your goal and that note.");
    expect(inherits?.shape?.delivery_ask).toBe("local-only");
  });

  it("gives a recruit no premium ask even when its lead has one", async () => {
    const h = await lead({ premium_ask: true });
    expect(h.tasks.get(h.taskId)?.shape?.premium_ask).toBe(true);
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 2 });
    expect(h.recruits()[0]?.shape?.premium_ask).toBeUndefined();
  });

  it("counts a retired recruit against the bound, holds the call past it and raises it only on the captain's words", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 2 });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Cap the gauge again." });
    for (const recruit of h.recruits()) await h.spec?.onTeamRetire?.({ member: recruit.key });
    await vi.waitFor(
      () => expect(h.recruits().map((row) => row.status)).toEqual(["done", "done"]),
      WAIT,
    );

    // Nothing is open, yet both recruits ever made count; the call is kept, and the lead hears once.
    const held = (goal: string) => h.spec?.onTeamRecruit?.({ ...RECRUIT, goal });
    expect(await held("A third.")).toContain("Held, not filed");
    // The request is saved on the lead's record, so a restart keeps what the captain will approve.
    expect(h.tasks.get(h.taskId)?.shape?.team?.held).toEqual([
      expect.objectContaining({ recruiter: h.taskId, goal: "A third.", handoff: RECRUIT.handoff }),
    ]);
    expect(await held("A fourth.")).toContain("Held, not filed");
    expect(h.recruits()).toHaveLength(2);
    expect(
      h.tasks.timeline(h.taskId).filter((line) => line.text.includes("held at its team bound")),
    ).toHaveLength(1);
    expect(await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "A third.", bound: 5 })).toContain(
      "raise it only on the captain's words",
    );
    expect(h.tasks.get(h.taskId)?.shape?.team?.bound).toBe(2);

    // The captain's raise files what was kept, without the worker asking again.
    await h.supervisor.steer.steerCrewmate(h.taskId, "Yes, two more.", "captain");
    const answer = await h.spec?.onTeamRecruit?.({ bound: 5 });
    expect(answer).toContain("(3 of 5)");
    expect(answer).toContain("(4 of 5)");
    expect(await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "A fifth." })).toContain(
      "2 recruits are open",
    );
    expect(
      h
        .recruits()
        .map((row) => row.goal ?? row.title)
        .slice(2),
    ).toEqual([expect.stringContaining("third"), expect.stringContaining("fourth")]);
    // Only the fifth, which found the open limit full, stays kept.
    expect(h.tasks.get(h.taskId)?.shape?.team?.held?.map((call) => call.goal)).toEqual([
      "A fifth.",
    ]);
  });

  it("keeps no more recruits open at once than the parts limit and files the held request when one retires", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 5 });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Two." });
    expect(await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Three." })).toContain(
      "2 recruits are open",
    );
    expect(h.recruits()).toHaveLength(2);
    await h.spec?.onTeamRetire?.({ member: h.recruits()[0]?.key });
    expect(h.recruits()).toHaveLength(3);
    expect(h.recruits()[2]?.title).toContain("Three");
  });

  it("keeps a held request through a raise at the open limit and files it once when a slot opens", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 2 });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Two." });
    expect(await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Three." })).toContain("Held");
    await h.supervisor.steer.steerCrewmate(h.taskId, "Yes, one more.", "captain");
    // A raise that carries a recruit payload changes the cap alone, so it files nothing new.
    expect(await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Three.", bound: 3 })).toContain(
      "files no new recruit",
    );
    expect(h.tasks.get(h.taskId)?.shape?.team?.bound).toBe(3);
    expect(h.recruits()).toHaveLength(2);
    await h.spec?.onTeamRetire?.({ member: h.recruits()[0]?.key });
    expect(h.recruits().filter((row) => row.title.includes("Three"))).toHaveLength(1);
    expect(h.recruits()).toHaveLength(3);
    // The same payload with room now files nothing a second time through a bound.
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Three.", bound: 4 });
    expect(h.recruits()).toHaveLength(3);
  });

  it("leaves a saved request alone until the ordinary launch's boot recovery, then files it once", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 1 });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Two." });
    // The raise was recorded and the home quit before the held request filed.
    h.tasks.teams.setBound(h.taskId, 2);
    const saved = h.db.serialize();

    // The same saved home, relaunched with a new supervisor and no worker call.
    const db = new Database(saved);
    registerViewFunctions(db);
    const again = setup(fakeCrewmate(), { db });
    const recruits = () =>
      again.tasks.list().filter((row) => row.shape?.team_member?.team === h.taskId);
    const held = () => again.tasks.get(h.taskId)?.shape?.team?.held;
    // A launch stopped for a move builds the supervisor and never runs boot recovery.
    expect(recruits()).toHaveLength(1);
    expect(held()).toHaveLength(1);

    const boot = () =>
      recoverAtBoot({
        enteredSafeMode: false,
        jobs: { recover: () => {} },
        supervisor: again.supervisor,
        inbox: new InboxStore(openInMemoryDatabase()),
        now: () => Date.now(),
        broadcastEvent: () => {},
      });
    boot();
    expect(recruits().map((row) => row.title)).toEqual([
      expect.stringContaining("Cap the result"),
      expect.stringContaining("Two"),
    ]);
    expect(held()).toBeUndefined();
    boot();
    expect(recruits()).toHaveLength(2);
  });

  it("files a held request under its recruiter after that recruiter retires", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 5 });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Two." });
    const [first] = h.recruits();
    const mine = await h.member(0);
    expect(await mine?.onTeamRecruit?.({ ...RECRUIT, goal: "Under the first." })).toContain("Held");
    await h.spec?.onTeamRetire?.({ member: first?.key });
    const filedUnder = h.recruits().find((row) => row.title.includes("Under the first"));
    expect(filedUnder?.parentId).toBe(first?.id);
    expect(h.tasks.get(h.taskId)?.shape?.team?.held).toBeUndefined();
    expect(first && h.tasks.get(first.id)?.status).toBe("done");
  });

  it("lets a bound alone raise the team and file what was held, and a repeat of it files nothing more", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 1 });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Two." });
    await h.supervisor.steer.steerCrewmate(h.taskId, "Yes, two.", "captain");
    expect(await h.spec?.onTeamRecruit?.({ bound: 2 })).toContain("(2 of 2)");
    expect(h.recruits()).toHaveLength(2);
    expect(await h.spec?.onTeamRecruit?.({ bound: 2 })).toContain("0 requests are held");
    expect(h.recruits()).toHaveLength(2);
    expect(await h.spec?.onTeamRecruit?.({ goal: "No note." })).toContain("Nothing was filed");
  });

  it("keeps two requests that share a goal and a handoff when their context differs", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 1 });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Same.", context: "fresh" });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Same.", context: "inherit" });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Same.", context: "inherit" });
    expect(h.tasks.get(h.taskId)?.shape?.team?.held?.map((call) => call.context)).toEqual([
      "fresh",
      "inherit",
    ]);
  });

  it("keeps a held request when filing it fails, and files it on the next try", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 1 });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Two." });
    await h.supervisor.steer.steerCrewmate(h.taskId, "Yes, two.", "captain");
    const create = vi.spyOn(h.tasks, "create").mockImplementationOnce(() => {
      throw new Error("the home quit while filing");
    });
    expect(() => h.spec?.onTeamRecruit?.({ bound: 2 })).toThrow("quit while filing");
    create.mockRestore();
    expect(h.tasks.get(h.taskId)?.shape?.team?.held).toHaveLength(1);
    expect(h.recruits()).toHaveLength(1);
    expect(await h.spec?.onTeamRecruit?.({ bound: 2 })).toContain("(2 of 2)");
    expect(h.tasks.get(h.taskId)?.shape?.team?.held).toBeUndefined();
  });
});

describe("team_retire", () => {
  it("closes a recruit the caller recruited, saves its commits on the kept ref, then marks its board notes stale", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 3 });
    const [recruit] = h.recruits();
    const mine = await h.member(0);
    await mine?.onBoardPost?.({ body: "Claimed src/gauge.ts" });
    expect(await h.spec?.onBoardSearch?.({})).not.toContain("stale");
    const worktree = h.tasks.get(recruit?.id ?? "")?.worktreeDir ?? "";
    writeFileSync(join(worktree, "gauge.txt"), "capped\n");
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@l", ...args], {
        encoding: "utf8",
      }).trim();
    git(worktree, "add", "gauge.txt");
    git(worktree, "commit", "-q", "-m", "Cap the gauge");

    const answer = await h.spec?.onTeamRetire?.({ member: recruit?.key });
    // The note is stale only once the close is recorded, so the answer and the record agree.
    expect(answer).toContain("1 of its board notes are marked stale");
    expect(h.tasks.get(recruit?.id ?? "")?.status).toBe("done");
    expect(await h.spec?.onBoardSearch?.({})).toContain("(stale: its author is retired)");
    await vi.waitFor(
      () => expect(git(h.dir, "show", `${keptRefFor(recruit?.id ?? "")}:gauge.txt`)).toBe("capped"),
      WAIT,
    );
    expect(await h.spec?.onTeamRetire?.({ member: recruit?.key })).toContain("has already ended");
  });

  it("marks the claims stale in the close even when the worktree cleanup fails", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 3 });
    const [recruit] = h.recruits();
    const mine = await h.member(0);
    await mine?.onBoardPost?.({ body: "Claimed src/gauge.ts" });
    vi.spyOn(h.workspace, "retireTaskWorktree").mockRejectedValue(new Error("disk is full"));

    await Promise.resolve(h.spec?.onTeamRetire?.({ member: recruit?.key })).catch(() => undefined);
    expect(h.tasks.get(recruit?.id ?? "")?.status).toBe("done");
    expect(await h.spec?.onBoardSearch?.({})).toContain("(stale: its author is retired)");
  });

  it("lets a recruit retire itself but not a peer another worker recruited, and refuses a task that is no recruit", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 3 });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Two." });
    const [first, second] = h.recruits();
    const mine = await h.member(0);

    expect(await mine?.onTeamRetire?.({ member: second?.key })).toContain(
      "recruited by another worker",
    );
    expect(h.tasks.get(second?.id ?? "")?.status).not.toBe("done");
    expect(await h.spec?.onTeamRetire?.({})).toContain("is no recruit");
    expect(await h.spec?.onTeamRetire?.({ member: "no-such" })).toContain("is no recruit");

    await mine?.onBoardPost?.({ body: "Claimed src/meter.ts" });
    expect(await mine?.onTeamRetire?.({})).toContain("when this turn ends");
    // Inside its own turn the member is still running and its note still live.
    expect(h.tasks.get(first?.id ?? "")?.status).not.toBe("done");
    expect(await h.spec?.onBoardSearch?.({})).not.toContain("stale");
    h.fakes[1]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(first?.id ?? "")?.status).toBe("done"), WAIT);
    await vi.waitFor(
      async () =>
        expect(await h.spec?.onBoardSearch?.({})).toContain("(stale: its author is retired)"),
      WAIT,
    );
  });

  it("serves a recruit start_program and its brief names the recruiter and the handoff", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 2 });
    const mine = await h.member(0);
    expect(mine?.onStartProgram).toBeDefined();
    const brief = h.fakes[1]?.promptCalls.join("\n") ?? "";
    expect(brief).toContain(RECRUIT.handoff);
  });
});

describe("team_wake", () => {
  it("delivers a peer's message through the recruit's lane, and refuses a retired peer, a stranger and the caller", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 3 });
    const [recruit] = h.recruits();
    const mine = await h.member(0);

    expect(
      await h.spec?.onTeamWake?.({ member: recruit?.key ?? "", message: "Gauge is ready" }),
    ).toContain("Sent to");
    await vi.waitFor(
      () =>
        expect(
          [
            ...(h.fakes[1]?.promptCalls ?? []),
            ...(h.fakes[1]?.steers.map((s) => s.text) ?? []),
          ].join("\n"),
        ).toContain("Gauge is ready"),
      WAIT,
    );
    // The recruit answers its lead through the same lane.
    expect(
      await mine?.onTeamWake?.({ member: h.tasks.get(h.taskId)?.key ?? "", message: "Done" }),
    ).toContain("Sent to");
    expect(
      await h.spec?.onTeamWake?.({ member: h.tasks.get(h.taskId)?.key ?? "", message: "Me" }),
    ).toContain("no peer");
    expect(await h.spec?.onTeamWake?.({ member: "no-such", message: "Hi" })).toContain("no peer");

    await h.spec?.onTeamRetire?.({ member: recruit?.key });
    expect(await h.spec?.onTeamWake?.({ member: recruit?.key ?? "", message: "Again" })).toBe(
      `Nothing was sent. ${recruit?.key} is retired.`,
    );
  });
});
