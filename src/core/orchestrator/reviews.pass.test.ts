import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cardNavigationParts } from "@shared/cardParts";
import type { Card } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  reportTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { crewmateCardPicturesDir, crewmateSourceCardsDir } from "../paths";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import { TaskEventStore } from "../storage/taskEventStore";
import type { WorkspaceService } from "../workspace/workspaceService";
import type { CrewmateSpec } from "./crewSession";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// The captain's words: "can you make it similar to the previous? I think medium or high reasoning
// is plenty, plus a full worker session probably isn't necessary?" A review commissioned with no
// depth named is one bounded pass, run and recorded through the real open, record and settle.
const FINDING = {
  id: "F1",
  severity: "warning",
  file: "src/a.ts",
  line: 3,
  text: "Whether the old path stays is the captain's call.",
  action: "ask-user",
};
const answer = (code: "clear" | "findings", findings: unknown[] = []) =>
  JSON.stringify({
    code,
    findings,
    coverage: "complete",
    coverageReason: "read the diff",
    effects: [],
    omitted: [],
    verdict: "no-surface",
    reason: "no running surface",
  });

async function reviewedPass(
  extras: Parameters<typeof setup>[1] = {},
  seed?: (env: ReturnType<typeof setup>, builderId: string) => void,
) {
  const repo = gitRepo();
  const builder = fakeCrewmate();
  const inners: [Fake, Fake, Fake] = [fakeCrewmate(), fakeCrewmate(), fakeCrewmate()];
  const env = setup(builder, { crewmates: inners, reviewDepthDefault: true, ...extras });
  const { supervisor, tasks, repos, workspace, specs } = env;
  const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
  repos.configure(view.id, { delivery: "direct-pr" });
  const { taskId } = await supervisor.intake.commission({
    title: "Keep the old path",
    intent: intentOf("Keep the old path"),
    repoId: view.id,
    shape: { rigor_ask: "reviewed" },
  });
  await tick();
  await reportTurn(builder, taskId, "The change is committed.");
  const head = execFileSync("git", ["-C", repo.dir, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  vi.mocked(workspace.branchHead).mockResolvedValue(head);
  seed?.(env, taskId);
  const { taskId: reviewId } = await supervisor.intake.commission({
    title: "Review",
    intent: intentOf("Keep the old path"),
    shape: { review_of: taskId },
  });
  await tick();
  return { env, builder, inners, taskId, reviewId, supervisor, tasks, specs };
}

/** The pass's model reads once, then answers. */
async function answerPass(inner: Fake, text: string) {
  await vi.waitFor(() => expect(inner.prompts.length).toBeGreaterThan(0));
  inner.emit({ type: "tool_start", taskId: "t", callId: "c", toolName: "read" } as never);
  inner.emit({ type: "turn_closed", text });
  inner.settle();
}

type Fake = ReturnType<typeof fakeCrewmate>;

const heard = (builder: Fake, text: string) =>
  [...builder.promptCalls, ...vi.mocked(builder.steer).mock.calls.map(([line]) => line)].filter(
    (line) => line.includes(text),
  ).length;

describe("a review commissioned with no depth named", () => {
  it("opens one fenced read-only pass, records its answer and settles the review", async () => {
    const { env, inners, taskId, reviewId, tasks } = await reviewedPass();
    const review = tasks.get(reviewId);
    expect(review?.shape?.review_depth).toBe("pass");
    await answerPass(inners[0], answer("clear"));
    await vi.waitFor(() =>
      expect(tasks.get(taskId)?.delivery?.liveValidation?.reviews.at(-1)?.code).toBe("clear"),
    );
    const opened = vi.mocked(env.sessions.open).mock.calls.at(-1)?.[0];
    expect(opened).toMatchObject({
      fenced: true,
      tools: [],
      personalResources: false,
      bounds: { request: { maxModelTurns: 12 } },
    });
    expect(opened?.readRoots?.length).toBeGreaterThan(0);
    expect(opened?.readRoots).toContain(crewmateSourceCardsDir(env.paths, reviewId));
  });

  // The captain's words: "a full worker session probably isn't necessary". A proof read hands the
  // pass the kept proof files, so their folder is a read root and the file is a path to read.
  it("makes the folder of a kept proof file a read root on a proof read", async () => {
    let pictures = "";
    let file = "";
    const kept = "pnpm test src/meter.test.ts: 10 of 10 passed\n";
    const { env, inners } = await reviewedPass({}, (made, builderId) => {
      pictures = crewmateCardPicturesDir(made.paths, builderId);
      file = `${builderId}-meter-run.txt`;
      mkdirSync(pictures, { recursive: true });
      writeFileSync(join(pictures, `${builderId}-meter-run.txt`), kept);
      const scenario = {
        id: "meter-run",
        source: "fix it",
        importance: "required" as const,
        action: "Run the meter test",
        expected: "It passes.",
        adverse: "A failed run is a failure.",
        environment: "The test runner",
        signal: "Ten passes.",
        boundary: "The meter test",
      };
      seedDelivery(made.tasks, builderId, {
        liveValidation: {
          scenarioRevision: 1,
          scenarios: [scenario],
          plans: [{ revision: 1, reason: "fix it", scenarios: [scenario], at: 1 }],
          runs: [
            {
              kind: "run" as const,
              id: "first",
              revision: 1,
              at: 2,
              head: "0123456789abcdef0123456789abcdef01234567",
              scenarioRevision: 1,
              deviceId: null,
              completion: "complete" as const,
              verdict: "go" as const,
              reason: "Passed.",
              observations: [
                {
                  scenario: "meter-run",
                  result: "pass" as const,
                  live: true,
                  actual: "Passed.",
                  evidence: ["meter-run"],
                  standIns: [],
                  unproven: [],
                  attempted: [],
                },
              ],
              evidence: [
                {
                  id: "meter-run",
                  description: "The meter test",
                  digest: createHash("sha256").update(kept).digest("hex"),
                  bytes: Buffer.byteLength(kept),
                  file: `${builderId}-meter-run.txt`,
                  text: kept,
                },
              ],
            },
          ],
          reviews: [],
          permissions: [],
        },
      });
    });
    await vi.waitFor(() => expect(inners[0].prompts.length).toBeGreaterThan(0));
    expect(inners[0].prompts[0]?.text).toContain(join(pictures, file));
    const opened = vi.mocked(env.sessions.open).mock.calls.at(-1)?.[0];
    expect(opened?.readRoots).toContain(pictures);
  });

  // The captain pressed Review carefully on the builder's merge card: the pass is told of the
  // saved card file and of each picture in it, so both folders are read roots.
  it("makes the folders of the merge card file and its pictures read roots", async () => {
    let pictures = "";
    const { env, inners, taskId } = await reviewedPass({}, (made, builderId) => {
      const named = `builder${builderId}-${"0123456789abcdef".repeat(2)}.png`;
      pictures = join(made.paths.crewmatesDir, `builder${builderId}`, "cards", named);
      made.cardStore.upsert({
        id: "card-merge-care",
        taskId: builderId,
        author: "crewmate",
        priority: 1,
        title: "Switch the meter",
        meta: "",
        body: `<p>Story</p><img src="app-frame://images/${named}">`,
        actions: [{ id: "review", label: "Review carefully", care: "reviewed" }],
        status: "ready",
        createdAt: Date.now(),
      } as never);
      made.cardStore.resolve("card-merge-care", "review");
    });
    await vi.waitFor(() => expect(inners[0].prompts.length).toBeGreaterThan(0));
    const text = inners[0].prompts[0]?.text ?? "";
    const cardFolder = crewmateSourceCardsDir(env.paths, taskId);
    expect(text).toContain(join(cardFolder, "merge-card-card-merge-care.html"));
    expect(text).toContain(pictures);
    const roots = vi.mocked(env.sessions.open).mock.calls.at(-1)?.[0]?.readRoots;
    expect(roots).toContain(dirname(pictures));
    expect(roots).toContain(cardFolder);
  });

  it("routes a finding for the captain to the builder, who has the card tool, and none to the review", async () => {
    const { builder, inners, taskId, reviewId, tasks } = await reviewedPass();
    await answerPass(inners[0], answer("findings", [FINDING]));
    await vi.waitFor(() =>
      expect(tasks.get(taskId)?.delivery?.liveValidation?.reviews.at(-1)?.code).toBe("findings"),
    );
    const heard = () =>
      [...builder.promptCalls, ...vi.mocked(builder.steer).mock.calls.map(([text]) => text)].join(
        "\n",
      );
    await vi.waitFor(() => expect(heard()).toContain("Whether the old path stays"));
    expect(heard()).toContain("no card tool");
    expect(tasks.get(reviewId)?.status).not.toBe("dropped");
  });

  async function laterPass(first: string, ask = false) {
    const opened = await reviewedPass();
    const { env, inners, supervisor, taskId, reviewId, tasks } = opened;
    await answerPass(inners[0], first);
    if (ask) {
      await vi.waitFor(() => expect(inners[0].prompts.length).toBe(2));
      await answerPass(inners[0], "still no JSON");
    }
    await vi.waitFor(() =>
      expect(tasks.get(taskId)?.delivery?.liveValidation?.reviews).toHaveLength(1),
    );
    expect(tasks.get(reviewId)?.sessionFile ?? null).toBeNull();
    void supervisor.disposeAll();
    const next = reboot(
      { paths: env.paths, db: env.db, workspace: env.workspace as unknown as WorkspaceService },
      vi.fn(async () => inners[1]),
      { reviewDepth: undefined },
    );
    await tick();
    await next.steer.steerCrewmate(reviewId, "The builder fixed it; review again.");
    await vi.waitFor(() => expect(inners[1]?.prompts.length).toBeGreaterThan(0));
    return inners[1]?.prompts[0]?.text ?? "";
  }

  it("opens a new pass for a later turn after the app restarts, with no saved conversation", async () => {
    const text = await laterPass(answer("clear"));
    expect(text).toContain("An earlier pass read this change at");
  });

  it("reads the whole change again when the pass before recorded no verdict", async () => {
    const text = await laterPass("not json", true);
    expect(text).not.toContain("An earlier pass read this change at");
    expect(text).toContain("Changed-file checklist");
  });

  it("serves the person's instruction file to the pass, and no skill or plugin of theirs", async () => {
    const home = scratchDir("infinitary-pass-home-");
    writeFileSync(join(home, "AGENTS.md"), "Never use the em dash in anything you write.");
    vi.stubEnv("HOME", home);
    try {
      const { env, inners } = await reviewedPass({
        personal: { enabled: () => true, version: () => ({}) as never },
      });
      await answerPass(inners[0], answer("clear"));
      const opened = vi.mocked(env.sessions.open).mock.calls.at(-1)?.[0];
      expect(opened?.instructions.base).toContain("Never use the em dash");
      expect(opened?.personalResources).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  const ANSWER_CARD = "card-ask-7";
  const ANSWER_TITLE = "Drop the legacy meter path";
  const captainAnswers = (
    env: Awaited<ReturnType<typeof reviewedPass>>["env"],
    taskId: string,
    at: number,
  ) =>
    new TaskEventStore(env.db).insert({
      taskId,
      at,
      actor: "captain",
      kind: "card_resolved",
      ref: ANSWER_CARD,
      text: `card "${ANSWER_TITLE}": answered`,
      data: { action: "drop-it", cardId: ANSWER_CARD },
    });
  const recorded = (opened: Awaited<ReturnType<typeof reviewedPass>>, count: number) =>
    vi.waitFor(() =>
      expect(opened.tasks.get(opened.taskId)?.delivery?.liveValidation?.reviews).toHaveLength(
        count,
      ),
    );

  // The plan card's round trip: a pass cannot ask, so the builder asks the captain, and the
  // captain's answer on the builder's card is what returns the builder's report to the review.
  it("returns the builder's report to the review once the captain answers on the builder's card", async () => {
    const opened = await reviewedPass();
    const { env, builder, inners, taskId, tasks } = opened;
    await answerPass(inners[0], answer("findings", [FINDING]));
    await recorded(opened, 1);
    await reportTurn(builder, taskId, "I asked the captain.");
    await tick();
    expect(inners[1].prompts).toHaveLength(0);
    captainAnswers(env, taskId, (tasks.get(taskId)?.delivery?.reviewedAt ?? 0) + 1);
    await reportTurn(builder, taskId, "The captain chose to drop it.");
    await vi.waitFor(() => expect(inners[1].prompts.length).toBeGreaterThan(0));
    expect(inners[1].prompts[0]?.text).toContain(ANSWER_TITLE);
    expect(inners[2].prompts).toHaveLength(0);
  });

  it("keeps a question open at a new version and hands it to the builder once", async () => {
    const opened = await reviewedPass();
    const { builder, inners, taskId, env } = opened;
    await answerPass(inners[0], answer("findings", [FINDING]));
    await recorded(opened, 1);
    await vi.waitFor(() => expect(heard(builder, FINDING.text)).toBe(1));
    vi.mocked(env.workspace.branchHead).mockResolvedValue("f".repeat(40));
    await reportTurn(builder, taskId, "I committed a fix before the captain answered.");
    await vi.waitFor(() => expect(inners[1].prompts.length).toBeGreaterThan(0));
    expect(inners[1].prompts[0]?.text).toContain(FINDING.text);
    expect(inners[1].prompts[0]?.text).toContain("stays open under its id");
    // A brief that holds no section beyond its prompt adds no note, not the prompt cut short.
    const laterText = inners[1].prompts[0]?.text ?? "";
    const prompt = opened.tasks.get(opened.reviewId)?.prompt ?? "";
    expect(prompt.length).toBeGreaterThan(0);
    expect(laterText.split(prompt.slice(1)).length).toBe(laterText.split(prompt).length);
    await answerPass(inners[1], answer("findings", [FINDING]));
    await recorded(opened, 2);
    await tick();
    expect(heard(builder, FINDING.text)).toBe(1);
  });

  it("hands the builder a different question that reuses an id after the captain answered", async () => {
    const opened = await reviewedPass();
    const { builder, inners, taskId, env, tasks } = opened;
    await answerPass(inners[0], answer("findings", [FINDING]));
    await recorded(opened, 1);
    await reportTurn(builder, taskId, "I asked the captain.");
    await tick();
    captainAnswers(env, taskId, (tasks.get(taskId)?.delivery?.reviewedAt ?? 0) + 1);
    await reportTurn(builder, taskId, "The captain chose to drop it.");
    const next = { ...FINDING, text: "Should the meter round up or down?" };
    await answerPass(inners[1], answer("findings", [next]));
    await recorded(opened, 2);
    await vi.waitFor(() => expect(heard(builder, next.text)).toBe(1));
  });

  it("gives the first pass the assignment once, with no worker brief or tasks-tool sections", async () => {
    const { inners } = await reviewedPass();
    await vi.waitFor(() => expect(inners[0].prompts.length).toBeGreaterThan(0));
    const text = inners[0].prompts[0]?.text ?? "";
    expect(text.split("You are reviewing, not building")).toHaveLength(2);
    expect(text.split("are reviewing, not building")).toHaveLength(2);
    expect(text).not.toContain("git diff");
    expect(text).not.toContain("This work is grounded in");
    expect(text).toContain("one bounded pass");
  });
});

// The approved plan settles a finding it answers (INF-6608), so each pass is pointed at its card
// file, which sits under a read root, and is never told to open it with the tasks tool.
describe("a pass reviewing work built on an approved plan", () => {
  it("names the saved plan card file on the first and the later pass, with no tasks-tool or worker sections", async () => {
    const repo = gitRepo();
    try {
      const planner = fakeCrewmate();
      const builder = fakeCrewmate();
      const inners: [Fake, Fake] = [fakeCrewmate(), fakeCrewmate()];
      const env = setup(planner, {
        crewmates: [builder, ...inners],
        reviewDepthDefault: true,
        classifier: {
          classify: async (input) =>
            input.title.startsWith("Plan")
              ? ({ kind: "research", source: "classifier:test", version: "kc1" } as const)
              : ({ kind: "implement", source: "classifier:test", version: "kc1" } as const),
        },
      });
      const { supervisor, tasks, repos, cardStore, specs, workspace } = env;
      const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
      repos.configure(view.id, { delivery: "direct-pr" });
      const { taskId: planId } = await supervisor.intake.commission({
        title: "Plan the meter",
        intent: { ...intentOf("plan the meter"), constraints: [{ kind: "read-only" }] },
        repoId: view.id,
      });
      await tick();
      await bindTool(EMIT_CARD_TOOL, specs.at(-1) as CrewmateSpec).run({
        title: "Plan: round the meter up",
        body: "<p>The meter rounds up, never down.</p>",
        actions: [
          { id: "build", label: "Approve and build", default: true },
          { id: "defer", label: "Save and defer" },
        ],
      });
      specs.at(-1)?.onReport?.("The plan is on its card.");
      planner.emit({ type: "turn_end", taskId: planId });
      planner.finishPrompt();
      await tick();
      const card = cardStore.listOpen().find((entry) => entry.taskId === planId) as Card;
      const [marked] = cardNavigationParts(card.body ?? "");
      if (!marked) throw new Error("missing plan paragraph");
      supervisor.cardActions.act(card.id, "build", "chrome", { answers: [], notes: [] });
      await tick();
      const plan = tasks.get(planId);
      const { taskId: builderId } = await supervisor.intake.commission({
        title: "Round the meter",
        intent: intentOf("build it"),
        repoId: view.id,
        shape: { basis: plan?.key ?? planId, rigor_ask: "reviewed" },
      });
      await tick();
      await reportTurn(builder, builderId, "The change is committed.");
      const head = execFileSync("git", ["-C", repo.dir, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim();
      vi.mocked(workspace.branchHead).mockResolvedValue(head);
      const { taskId: reviewId } = await supervisor.intake.commission({
        title: "Review",
        intent: intentOf("build it"),
        shape: { review_of: builderId },
      });
      await tick();
      await vi.waitFor(() => expect(inners[0].prompts.length).toBeGreaterThan(0));
      const first = inners[0].prompts[0]?.text ?? "";
      const cards = crewmateSourceCardsDir(env.paths, reviewId);
      const mentions = (text: string) => text.split(`${cards}/`).length - 1;
      expect(mentions(first)).toBeGreaterThan(0);
      expect(first).toContain("Its card, as the captain read it");
      expect(first).not.toContain("with tasks");
      const opened = vi.mocked(env.sessions.open).mock.calls.at(-1)?.[0];
      expect(opened?.readRoots).toContain(cards);

      await answerPass(inners[0], answer("findings", [FINDING]));
      await vi.waitFor(() =>
        expect(tasks.get(builderId)?.delivery?.liveValidation?.reviews).toHaveLength(1),
      );
      await vi.waitFor(() => expect(heard(builder, FINDING.text)).toBe(1));
      vi.mocked(workspace.branchHead).mockResolvedValue("e".repeat(40));
      await reportTurn(builder, builderId, "I committed a fix before the captain answered.");
      await vi.waitFor(() => expect(inners[1].prompts.length).toBeGreaterThan(0));
      const later = inners[1].prompts[0]?.text ?? "";
      expect(mentions(later)).toBe(mentions(first));
      expect(later).not.toContain("with tasks");
    } finally {
      repo.dispose();
    }
  });
});
