import { randomUUID } from "node:crypto";
import type { WorkShapeAsk } from "@shared/routingPolicy";
import { shortTaskTitle } from "@shared/taskTitle";
import { appTool } from "../axi/appToolWords";
import { PROGRAM_PARTS_CAP } from "../program/programRunner";
import { tierFor } from "../routing/policy";
import type { TeamRecruitInput } from "../session/tools";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskGraphRefusal } from "../tasks/taskGraph";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import { parseSpawnIntent, renderIntentBrief } from "./intentBrief";
import { withDeliverable, workShape } from "./workShape";

/**
 * Peer recruiting (primitives/team.md): a worker files other workers as its team and retires them.
 * A recruit is a child of its recruiter shaped like a program part - an internal step that
 * delivers its branch and report locally, never a pull request - carrying `team_member`. The host
 * enforces only the bound the lead proposed and the open limit; what a recruit is for is the
 * worker's own judgment.
 */
export class TeamRecruits {
  /** The bound each team last told of reaching, so its lead's timeline says it once per bound. */
  private readonly boundTold = new Map<string, number>();

  constructor(private readonly core: CrewCore) {}

  /** Served to any worker that could build in a working copy of its own; a program's part and the personal workspace's tasks are not. */
  servedTo(taskId: string): boolean {
    const record = this.core.options.tasks.get(taskId);
    if (!record || record.shape?.program_part) return false;
    return !record.repoId || this.core.options.repos.get(record.repoId)?.kind !== "personal";
  }

  recruit(task: TaskRuntime, input: TeamRecruitInput): string {
    try {
      return this.file(task, input);
    } catch (caught) {
      if (caught instanceof TaskGraphRefusal) return caught.message;
      throw caught;
    }
  }

  private file(task: TaskRuntime, input: TeamRecruitInput): string {
    const tasks = this.core.options.tasks;
    const origin = tasks.get(task.id);
    if (!origin) throw new Error(`Task ${task.id} no longer exists.`);
    const goal = input.goal.trim();
    const handoff = input.handoff.trim();
    // i18n-exempt: served to the worker's tool, never shown to a person
    if (!goal || !handoff) return "Nothing was filed. Give the recruit a goal and a handoff note.";
    const teamId = tasks.teams.teamOf(origin.id);
    let bound = tasks.teams.bound(teamId);
    if (input.bound !== undefined) {
      if (!Number.isInteger(input.bound) || input.bound < 1)
        // i18n-exempt: served to the worker's tool, never shown to a person
        return "Nothing was filed. bound is a whole number of at least 1.";
      if (bound === undefined) {
        tasks.teams.setBound(teamId, input.bound);
        bound = input.bound;
      } else if (input.bound > bound) {
        if (!this.core.steer.carriesCaptainWords(task))
          // i18n-exempt: served to the worker's tool, never shown to a person
          return `Nothing was changed. The team bound is ${bound}; raise it only on the captain's words: ask the captain on a card first, and raise it in the turn his answer starts.`;
        tasks.teams.setBound(teamId, input.bound);
        bound = input.bound;
      }
    }
    if (bound === undefined)
      // i18n-exempt: served to the worker's tool, never shown to a person
      return "Nothing was filed. Propose bound, the most recruits your team will ever have, retired ones counted; when it is large, ask the captain on a card first.";
    const counts = tasks.teams.counts(teamId);
    if (counts.recruits >= bound) {
      this.told(teamId, bound);
      // i18n-exempt: served to the worker's tool, never shown to a person
      return `Nothing was filed: the team is held at its bound of ${bound} recruits, retired ones counted. Ask the captain on a card; on his answer, call ${appTool("team_recruit")} with a larger bound in the turn it starts.`;
    }
    if (counts.open >= PROGRAM_PARTS_CAP)
      // i18n-exempt: served to the worker's tool, never shown to a person
      return `Nothing was filed: ${counts.open} recruits are open, the most this computer keeps at once. Retire one with ${appTool("team_retire")}, or wait for one to finish.`;

    const inherits = input.context === "inherit";
    const intent = parseSpawnIntent({
      goal,
      ...(inherits && origin.intent?.userWords ? { user_words: origin.intent.userWords } : {}),
      ...(inherits && origin.intent?.constraints ? { constraints: origin.intent.constraints } : {}),
    });
    const ask: WorkShapeAsk = {
      internal_step: true,
      delivery_ask: "local-only",
      ...(origin.shape?.premium_ask ? { premium_ask: true } : {}),
    };
    const placement = this.core.intake.resolveGraphPlacement({
      parent: origin.id,
      intent,
      shape: ask,
    });
    const title = shortTaskTitle(input.title?.trim() || goal);
    const shape = withDeliverable(
      {
        ...workShape(tasks, ask),
        team_member: { team: teamId, recruiter: origin.id, handoff, context: input.context },
      },
      intent,
    );
    const recruit = tasks.create({
      id: randomUUID().slice(0, 8),
      kind: "work",
      title,
      ...(input.shortTitle ? { shortTitle: input.shortTitle } : {}),
      prompt: renderIntentBrief(intent, placement.delivery, undefined, undefined),
      intent,
      repoId: placement.repoId,
      difficulty: tierFor(shape).bucket ?? null,
      shape,
      parentId: origin.id,
      startPolicy: "when-ready",
      status: "open",
    });
    tasks.note(recruit.id, `recruited by "${origin.title}" (${keyOf(origin)})`, {
      news: true,
      actor: "crewmate",
      feed: false,
      about: [origin.id],
    });
    this.core.intake.announcePlanned([recruit]);
    this.core.intake.graphChanged();
    // i18n-exempt: served to the worker's tool, never shown to a person
    return `Recruited ${keyOf(recruit)} "${title}" (${counts.recruits + 1} of ${bound}). It starts when the sweep next runs, reads the board and reports its own results; retire it with ${appTool("team_retire")} when it is done.`;
  }

  retire(task: TaskRuntime, input: { member?: string }): string {
    const tasks = this.core.options.tasks;
    const target = input.member?.trim() ? tasks.resolve(input.member.trim()) : tasks.get(task.id);
    const member = target?.shape?.team_member;
    if (!target || !member)
      // i18n-exempt: served to the worker's tool, never shown to a person
      return `Nothing was retired. ${input.member ? `"${input.member}"` : "Your task"} is no recruit; retire yourself if you are one, or a worker you recruited.`;
    if (target.id !== task.id && member.recruiter !== task.id)
      // i18n-exempt: served to the worker's tool, never shown to a person
      return `Nothing was retired. ${keyOf(target)} was recruited by another worker; you retire only yourself or a worker you recruited.`;
    // i18n-exempt: served to the worker's tool, never shown to a person
    if (TaskService.isClosed(target)) return `${keyOf(target)} has already ended.`;
    const stale = tasks.board.markStale(target.id);
    this.close(target.id, task.id === target.id ? "itself" : keyOf(tasks.get(task.id) ?? target));
    // i18n-exempt: served to the worker's tool, never shown to a person
    return `Retired ${keyOf(target)}: its work is saved and its task closes${task.id === target.id ? " when this turn ends" : ""}; ${stale} of its board notes are marked stale. It still counts against the team's bound.`;
  }

  /** After the turn's own boundary: a retire of oneself stops the very session that asked. */
  private close(memberId: string, by: string): void {
    setTimeout(() => {
      const member = this.core.options.tasks.get(memberId);
      if (!member || TaskService.isClosed(member)) return;
      void this.core.settling.closing
        .closeTask(memberId, {
          status: "done",
          reason: "finished",
          actor: "crewmate",
          text: `retired by ${by}`,
        })
        .catch((caught: unknown) => console.warn("[team] a retired member did not close:", caught));
    }, 0);
  }

  private told(teamId: string, bound: number): void {
    if (this.boundTold.get(teamId) === bound) return;
    this.boundTold.set(teamId, bound);
    this.core.options.tasks.note(teamId, `team held at its bound of ${bound} recruits`, {
      news: false,
      actor: "host",
      feed: false,
    });
  }
}

function keyOf(record: Pick<TaskRecord, "key" | "id">): string {
  return record.key || record.id;
}
