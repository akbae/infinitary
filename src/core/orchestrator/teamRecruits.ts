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
import { firstStartTakesGo } from "./readyGo";
import { withDeliverable, workShape } from "./workShape";

/**
 * Peer recruiting (primitives/team.md): a worker files other workers as its team and retires them.
 * A recruit is a child of its recruiter shaped like a program part - an internal step that
 * delivers its branch and report locally, never a pull request - carrying `team_member`. The host
 * enforces only the bound the lead proposed and the open limit; what a recruit is for is the
 * worker's own judgment.
 */
export class TeamRecruits {
  /** Requests held past a team's bound, kept until the captain raises it; a restart loses them and the worker asks again. */
  private readonly held = new Map<string, { bound: number; calls: HeldCall[] }>();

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
        const released = this.release(teamId);
        return [...released, this.file(task, withoutBound(input))].join("\n");
      }
    }
    if (bound === undefined)
      // i18n-exempt: served to the worker's tool, never shown to a person
      return "Nothing was filed. Propose bound, the most recruits your team will ever have, retired ones counted; when it is large, ask the captain on a card first.";
    const counts = tasks.teams.counts(teamId);
    if (counts.recruits >= bound) return this.hold(task, input, teamId, bound);
    if (counts.open >= PROGRAM_PARTS_CAP)
      // i18n-exempt: served to the worker's tool, never shown to a person
      return `Nothing was filed: ${counts.open} recruits are open, the most this computer keeps at once. Retire one with ${appTool("team_retire")}, or wait for one to finish.`;

    const intent = parseSpawnIntent({ goal });
    const ask: WorkShapeAsk = { internal_step: true, delivery_ask: "local-only" };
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
    this.core.intake.announcePlanned([recruit]);
    this.core.intake.graphChanged();
    // i18n-exempt: served to the worker's tool, never shown to a person
    return `Recruited ${keyOf(recruit)} "${title}" (${counts.recruits + 1} of ${bound}). ${firstStartTakesGo(recruit) ? "Its first start waits for the first mate's go, or begins by itself when the first mate cannot answer." : "It starts when the sweep next runs."} It reads the board and reports its own results; retire it with ${appTool("team_retire")} when it is done.`;
  }

  async retire(task: TaskRuntime, input: { member?: string }): Promise<string> {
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
    if (target.id === task.id) {
      task.retireAfterTurn = true;
      // i18n-exempt: served to the worker's tool, never shown to a person
      return `Retiring ${keyOf(target)}: its work is saved and its task closes when this turn ends, and its board notes then go stale. It still counts against the team's bound.`;
    }
    const stale = await retireMember(this.core, target.id);
    // i18n-exempt: served to the worker's tool, never shown to a person
    return `Retired ${keyOf(target)}: its work is saved and its task is closed; ${stale} of its board notes are marked stale. It still counts against the team's bound.`;
  }

  /** Keeps a call past the bound and tells the team's lead once per bound; the captain's raise files it. */
  private hold(task: TaskRuntime, input: TeamRecruitInput, teamId: string, bound: number): string {
    const earlier = this.held.get(teamId);
    const entry = earlier?.bound === bound ? earlier : { bound, calls: [] };
    entry.calls.push({ task, input });
    this.held.set(teamId, entry);
    if (entry !== earlier)
      // i18n-exempt: a timeline line the first mate reads
      this.core.options.tasks.note(teamId, `held at its team bound of ${bound} recruits`, {
        news: true,
        actor: "host",
        feed: true,
      });
    // i18n-exempt: served to the worker's tool, never shown to a person
    return `Held, not filed: the team is at its bound of ${bound} recruits, retired ones counted. Ask the captain on a card. This request is kept and files itself when the captain raises the bound: call ${appTool("team_recruit")} with a larger bound in the turn his answer starts.`;
  }

  /** Files what the bound held, now that the captain raised it. */
  private release(teamId: string): string[] {
    const held = this.held.get(teamId);
    this.held.delete(teamId);
    return (held?.calls ?? []).map((call) =>
      this.recruit(call.task, { ...call.input, bound: undefined }),
    );
  }
}

/**
 * Closes a retired member and then marks its board claims stale, so a note is stale only once the
 * close is recorded and the member's work is saved on its kept ref. Returns how many notes it marked.
 */
export async function retireMember(core: CrewCore, memberId: string): Promise<number> {
  const member = core.options.tasks.get(memberId);
  if (!member || TaskService.isClosed(member)) return 0;
  await core.settling.closing.closeTask(memberId, {
    status: "done",
    reason: "finished",
    actor: "crewmate",
  });
  const closed = core.options.tasks.get(memberId);
  return closed && TaskService.isClosed(closed) ? core.options.tasks.board.markStale(memberId) : 0;
}

function withoutBound({ bound: _bound, ...rest }: TeamRecruitInput): TeamRecruitInput {
  return rest;
}

type HeldCall = { task: TaskRuntime; input: TeamRecruitInput };

function keyOf(record: Pick<TaskRecord, "key" | "id">): string {
  return record.key || record.id;
}
