import { dirname, join } from "node:path";
import type { ValidationReview } from "@shared/liveValidation";
import type { Reasoning } from "@shared/reasoning";
import { REVIEW_PASS_POLICY } from "@shared/reviewDepth";
import { renderFinding } from "@shared/rigor";
import { briefAfterPrompt } from "../axi/appToolWords";
import { crewmateSessionsDir, crewmateSourceCardsDir } from "../paths";
import { personalInstructionsText } from "../session/personalResources";
import type { ProjectInstructions } from "../session/projectResources";
import { reviewPassLevel, reviewPassSessionSpec } from "../session/reviewPassSession";
import type {
  ControlProfile,
  ModelSession,
  SessionBinding,
  SessionEvent,
  SessionFactory,
  SessionSpec,
  ThinkingLevel,
} from "../session/session";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewmateSpec } from "./crewSession";
import { reviewBriefParts } from "./reviewBrief";
import { blockedPass, holdUnread, parsePassAnswer } from "./reviewPassAnswer";
import { renderPassAssignment, reviewPassInstruction } from "./reviewPassAssignment";

/** What one pass is given: its assignment text, the version it judges and the paths it must read. */
export type PassPlan = {
  text: string;
  head: string;
  revision: number;
  mustRead: string[];
  readRoots: string[];
  cwd: string;
};

/** What the wrapper reads from the host, so its walk is testable with a scripted factory. */
export type ReviewPassDeps = {
  factory: SessionFactory;
  sessionId: string;
  model?: { provider: string; id: string };
  level: ThinkingLevel | "off";
  /** The pass's assignment, given the turn's composed prompt. */
  plan: (composed: string) => Promise<PassPlan>;
  spec: (plan: PassPlan, pass: number) => SessionSpec;
  /** The one host function that records a typed review. A refusal throws its words. */
  record: (review: ValidationReview) => Promise<void>;
};

const PASS_ASKS = 2;

/**
 * A review as one bounded pass (docs/review-pass.md). The review task keeps
 * its row, routing, working copy and settle; this session answers each of its
 * turns with a new read-only inner session, so nothing resumes, and turns the
 * inner answer into the typed record the host keeps.
 */
export class ReviewPassSession implements ModelSession {
  readonly controlProfile: ControlProfile;
  private readonly listeners = new Set<(event: SessionEvent) => void>();
  private inner: ModelSession | undefined;
  private streaming = false;
  private passes = 0;
  private stopped = false;

  constructor(private readonly deps: ReviewPassDeps) {
    this.controlProfile = deps.factory.controlProfile;
  }

  /**
   * A new id after every pass: each pass is a new conversation, so the host
   * must read the next turn as one that holds none of the directions, rows or
   * assignment it served before (`servesDirections`), and serve them whole.
   */
  get sessionId(): string {
    return `${this.deps.sessionId}-${this.passes}`;
  }

  resume() {
    return undefined;
  }
  recordPath(): undefined {
    return undefined;
  }
  modelRef() {
    return this.deps.model;
  }
  modelLabel() {
    return this.deps.model?.id;
  }
  isStreaming() {
    return this.streaming;
  }
  subscribe(listener: (event: SessionEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  steer(): Promise<void> {
    return Promise.reject(new Error("A review pass takes no steer; the next turn is a new pass."));
  }
  takeUndeliveredSteers() {
    return [];
  }
  setThinkingLevel() {}
  reasoning(): Reasoning | undefined {
    return { level: reviewPassLevel(this.deps.level) } as Reasoning;
  }
  serveInstructions() {}
  takeRenewal() {
    return undefined;
  }
  servedState() {
    return undefined;
  }
  async abort(failure?: string) {
    this.stopped = true;
    await this.inner?.abort(failure);
  }
  async detach() {
    this.inner?.dispose();
  }
  dispose() {
    this.inner?.dispose();
  }
  closed() {
    return Promise.resolve();
  }

  private emit(event: SessionEvent) {
    for (const listener of this.listeners) listener(event);
  }

  async prompt(composed: string): Promise<void> {
    this.streaming = true;
    this.stopped = false;
    try {
      await this.pass(composed);
    } finally {
      this.streaming = false;
      this.passes += 1;
    }
  }

  private async pass(composed: string) {
    const plan = await this.deps.plan(composed);
    const assigned = { head: plan.head, revision: plan.revision };
    const inner = await this.deps.factory.open(this.deps.spec(plan, this.passes + 1));
    this.inner = inner;
    let answer = "";
    let failed: SessionEvent | undefined;
    let reads = 0;
    let requests = 0;
    // The re-ask answers from what the pass already read, so its first read ends it and the
    // pass makes at most one request past the limit (docs/review-pass.md).
    let reasking = false;
    let reread = false;
    const off = inner.subscribe((event) => {
      if (event.type === "turn_closed") {
        answer = event.text?.trim() ?? "";
        return;
      }
      if (event.type === "turn_failed") {
        failed = event;
        return;
      }
      if (reread) return;
      if (event.type === "tool_start") {
        if (reasking) {
          reread = true;
          void inner.abort("the re-ask reads nothing");
          return;
        }
        reads += 1;
      }
      if (event.type === "request_started") requests += 1;
      this.emit(event);
    });
    // After a prompt: a stop the host asked for, or a failure the pass did not cause (a
    // sign-in, a context limit, a provider error), ends the turn with nothing recorded and the
    // failure handed to the host whole. Only the pass's own request limit is a verdict.
    const ended = (): "ended" | "bound" | undefined => {
      if (this.stopped) return "ended";
      if (!failed) return undefined;
      if (requests >= REVIEW_PASS_POLICY.maxModelTurns && !("cutOff" in failed && failed.cutOff))
        return "bound";
      this.emit(failed);
      return "ended";
    };
    try {
      if (this.stopped) return;
      await inner.prompt(plan.text);
      let why: string | undefined;
      const first = ended();
      if (first === "ended") return;
      // i18n-exempt: host record text served to the review, stays English
      if (first === "bound") why = "the pass ended at its model-request limit before it answered";
      let review: ValidationReview | undefined;
      // i18n-exempt: host record text served to the review, stays English
      why ??= "the pass ended with no answer";
      for (let ask = 0; answer && !first && ask < PASS_ASKS; ask += 1) {
        try {
          const parsed = holdUnread(
            parsePassAnswer(answer, assigned),
            assigned,
            plan.mustRead,
            reads,
          );
          await this.deps.record(parsed);
          review = parsed;
          break;
        } catch (caught) {
          // i18n-exempt: host record text served to the review, stays English
          why = `the answer was refused: ${(caught as Error).message}`;
          if (ask === PASS_ASKS - 1) break;
          answer = "";
          failed = undefined;
          reasking = true;
          // i18n-exempt: served to the review pass, stays English
          await inner.prompt(
            `Your answer was refused: ${(caught as Error).message}. Answer again with only the JSON object the assignment describes.`,
          );
          if (reread) {
            // i18n-exempt: host record text served to the review, stays English
            why = "the re-ask tried to read instead of answering";
            break;
          }
          const again = ended();
          if (again === "ended") return;
          if (again === "bound") {
            // i18n-exempt: host record text served to the review, stays English
            why = "the pass ended at its model-request limit before it answered again";
            break;
          }
        }
      }
      if (!review) {
        review = blockedPass(assigned, why, plan.mustRead);
        await this.deps.record(review);
      }
      this.emit({ type: "turn_closed", text: summaryOf(review) });
    } finally {
      off();
      inner.dispose();
      this.inner = undefined;
    }
  }
}

function summaryOf(review: ValidationReview, full = false): string {
  const findings = review.findings ?? [];
  // i18n-exempt: host record text, read by the review's own turn settle and the first mate
  const head = `Review pass recorded: code ${review.code}${findings.length ? `, ${findings.length} finding${findings.length === 1 ? "" : "s"}` : ""}. ${review.reason}`;
  if (!full) return head;
  return [head, ...findings.map((finding) => `- ${renderFinding(finding)}`)].join("\n");
}

/** Opens review tasks at depth pass: the host side of `ReviewPassSession`. */
export class ReviewPasses {
  constructor(private readonly core: CrewCore) {}

  open(
    task: TaskRuntime,
    crewmate: CrewmateSpec,
    binding: SessionBinding,
    factory: SessionFactory,
    /** The person's own instruction file, served on every pass; their skills and plugins are not. */
    personal?: ProjectInstructions,
  ): ModelSession {
    const level = crewmate.thinkingLevel ?? "high";
    return new ReviewPassSession({
      factory,
      sessionId: `review-pass-${task.id}-${Date.now().toString(36)}`,
      ...(crewmate.model ? { model: crewmate.model } : {}),
      level,
      plan: (composed) => this.plan(task, crewmate.cwd, crewmate.machineId, composed),
      spec: (plan, pass) =>
        reviewPassSessionSpec({
          machine: crewmate.machineId,
          owner: task.id,
          cwd: plan.cwd,
          binding,
          ...(crewmate.model ? { model: crewmate.model } : {}),
          level,
          instruction: [
            reviewPassInstruction(plan.cwd, REVIEW_PASS_POLICY.maxModelTurns),
            ...(personal ? [personalInstructionsText(personal)] : []),
          ].join("\n\n"),
          recordDir: join(crewmateSessionsDir(this.core.options.paths, task.id), `pass-${pass}`),
          readRoots: plan.readRoots,
        }),
      record: async (review) => {
        const prose = summaryOf(review, true);
        await this.core.reportIntake.recordValidationReport(
          task,
          prose,
          undefined,
          {
            validation: review,
          },
          prose,
        );
      },
    });
  }

  private async plan(
    task: TaskRuntime,
    cwd: string,
    machine: string | undefined,
    composed: string,
  ): Promise<PassPlan> {
    const review = this.core.options.tasks.get(task.id);
    const builder = this.core.reviewBuilderOf(review);
    if (!review?.intent || !builder) throw new Error("The review has no builder or brief to read.");
    const assigned = review.delivery?.validationAssignment;
    // What an earlier pass read is what the review record holds: a pass that was cut off, refused
    // or stopped recorded nothing readable, so its retry reads the whole change again.
    const read = builder.delivery?.liveValidation?.reviews.findLast(
      (entry) => entry.code !== "blocked",
    );
    const since = read?.head;
    const rawFacts = await this.core.reviews.reviewFacts(builder, since);
    const passedHead = review.delivery?.passedHead;
    const facts = passedHead ? { ...rawFacts, passedHead } : rawFacts;
    const head = assigned?.head ?? facts.headSha;
    const built = reviewBriefParts(
      review.intent,
      this.core.facts.taskDelivery(builder.id) ?? "local-only",
      { ...facts, forPass: true },
    );
    const basis = facts.diffBasis;
    const diff = basis
      ? await this.core.options.workspace.reviewDiff(
          builder.repoDir,
          head,
          facts.changedFiles ?? [],
          REVIEW_PASS_POLICY.diffBytes,
          basis.builtOn,
          basis.defaultBranch,
          since,
        )
      : null;
    // The turn's prompt carries the host's directions and rows beside the worker's own copy of
    // the assignment, which the pass is given in its own form.
    const served = this.core.tasks.get(task.id)?.servedAssignment;
    // A first turn's prompt already holds the minted brief's sections (the approved plan the
    // review reads); a later turn's does not, so each pass is given them again.
    const briefed = this.core.options.tasks
      .timeline(task.id)
      .findLast((event) => event.kind === "briefed");
    const minted = briefed ? this.core.options.tasks.servedBrief(briefed) : undefined;
    const sections = (served && minted ? briefAfterPrompt(review.prompt, minted) : undefined) ?? "";
    const notes = [served ? composed.replace(served, "") : composed, sections]
      .filter((text) => text.trim())
      .join("\n\n");
    const rendered = renderPassAssignment({
      built,
      facts,
      diff,
      notes,
      ...(since && read ? { since: { head: since, findings: read.findings } } : {}),
    });
    const folders = [
      facts.evidenceDir,
      ...(facts.proofFiles ?? []).map((entry) => dirname(entry.file)),
      ...(facts.captainCard?.file ? [dirname(facts.captainCard.file)] : []),
      ...(facts.captainCard?.pictures ?? []).map((file) => dirname(file)),
      // The plan card is copied to the folder of the computer the review runs on.
      (machine ? this.core.options.machines?.folders(machine, task.id)?.sourceCards : undefined) ??
        crewmateSourceCardsDir(this.core.options.paths, task.id),
    ].filter((folder): folder is string => Boolean(folder));
    return {
      ...rendered,
      head,
      revision: assigned?.revision ?? 0,
      readRoots: [...new Set(folders)],
      cwd,
    };
  }
}
