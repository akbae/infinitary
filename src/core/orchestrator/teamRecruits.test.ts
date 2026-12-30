/**
 * Peer recruiting (INFI-93's approved plan, part b1-team-recruit-retire): a worker recruits peers
 * under a bound it proposes, the bound counts every recruit ever made and is raised only on the
 * captain's words, and a retire saves the member's work and marks its board notes stale. Each case
 * drives a real CrewSupervisor through the crew harness.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { forkChildProcess } from "../sql/forkChildProcess";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
// Two recruits open at once, whatever this computer's processors are.
vi.mock("../program/programRunner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../program/programRunner")>()),
  PROGRAM_PARTS_CAP: 2,
}));

fakeCrewTimersEachTest();

const WAIT = { timeout: 20_000, interval: 25 };
const programProcess = forkChildProcess(
  fileURLToPath(new URL("../program/programProcess.ts", import.meta.url)),
);
const RECRUIT = {
  goal: "Cap the result the gauge renders.",
  handoff: "src/meter.ts is capped already; start from its test.",
  context: "fresh",
} as const;

async function lead() {
  const sessions = Array.from({ length: 6 }, () => fakeCrewmate());
  const h = setup(sessions[0] as FakeCrewmate, { crewmates: sessions.slice(1), programProcess });
  const dir = scratchDir("infinitary-team-");
  execFileSync("git", ["-C", dir, "init", "--initial-branch=main"]);
  const { repo } = await h.repos.setup({ kind: "adopt", path: dir, name: "meterlab" });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Cap the meter's results",
    intent: intentOf("cap what the meter renders"),
    repoId: repo.id,
  });
  await vi.waitFor(() => expect(sessions[0]?.promptCalls).toHaveLength(1), WAIT);
  const recruits = () => h.tasks.list().filter((row) => row.shape?.team_member?.team === taskId);
  /** The recruit's own tools, once its crewmate has started. */
  const member = async (index: number) => {
    await vi.waitFor(() => expect(h.specs[index + 1]?.onTeamRetire).toBeDefined(), WAIT);
    return h.specs[index + 1];
  };
  return { ...h, fakes: sessions, taskId, spec: h.specs[0], recruits, member };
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

  it("passes the captain's words to an inheriting recruit and withholds them from a fresh one", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, context: "inherit", bound: 5 });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Cap the gauge again." });
    const [inherits, fresh] = h.recruits();
    expect(inherits?.intent?.userWords).toBe("cap what the meter renders");
    expect(fresh?.intent?.userWords).not.toContain("meter renders");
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

    // Nothing is open, yet both recruits ever made count.
    expect(await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "A third." })).toContain(
      "held at its bound of 2 recruits",
    );
    expect(h.recruits()).toHaveLength(2);
    expect(await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "A third.", bound: 3 })).toContain(
      "raise it only on the captain's words",
    );
    expect(h.tasks.get(h.taskId)?.shape?.team?.bound).toBe(2);

    await h.supervisor.steer.steerCrewmate(h.taskId, "Yes, one more.", "captain");
    expect(await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "A third.", bound: 3 })).toContain(
      "(3 of 3)",
    );
    expect(h.recruits()).toHaveLength(3);
  });

  it("keeps no more recruits open at once than the parts limit", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 5 });
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Two." });
    expect(await h.spec?.onTeamRecruit?.({ ...RECRUIT, goal: "Three." })).toContain(
      "2 recruits are open",
    );
    expect(h.recruits()).toHaveLength(2);
  });
});

describe("team_retire", () => {
  it("retires a recruit the caller recruited, saves its record done and marks its board notes stale", async () => {
    const h = await lead();
    await h.spec?.onTeamRecruit?.({ ...RECRUIT, bound: 3 });
    const [recruit] = h.recruits();
    const mine = await h.member(0);
    await mine?.onBoardPost?.({ body: "Claimed src/gauge.ts" });
    expect(await h.spec?.onBoardSearch?.({})).not.toContain("stale");

    const answer = await h.spec?.onTeamRetire?.({ member: recruit?.key });
    expect(answer).toContain("1 of its board notes are marked stale");
    await vi.waitFor(() => expect(h.tasks.get(recruit?.id ?? "")?.status).toBe("done"), WAIT);
    expect(await h.spec?.onBoardSearch?.({})).toContain("Claimed src/gauge.ts");
    expect(await h.spec?.onBoardSearch?.({})).toContain("(stale: its author is retired)");
    expect(await h.spec?.onTeamRetire?.({ member: recruit?.key })).toContain("has already ended");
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

    expect(await mine?.onTeamRetire?.({})).toContain("when this turn ends");
    await vi.waitFor(() => expect(h.tasks.get(first?.id ?? "")?.status).toBe("done"), WAIT);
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
