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

    const lines = drainHeld(this.core, teamId);
    const held = heldOf(this.core).get(teamId);
    const request = { task, input: { ...input, goal, handoff } };
    // The raising call repeats a request the bound held: it filed above, or waits for room, never twice.
    const repeats = (call: HeldCall) => call.input.goal === goal && call.input.handoff === handoff;
    if (lines.length > 0 && held?.filed.some(repeats)) return lines.join("\n");
    if (held?.calls.some(repeats)) return [...lines, this.heldText(teamId, bound)].join("\n");
    const counts = tasks.teams.counts(teamId);
    if (counts.recruits >= bound || counts.open >= PROGRAM_PARTS_CAP) {
      this.hold(request, teamId, bound);
      return [...lines, this.heldText(teamId, bound)].join("\n");
    }
    return [...lines, createRecruit(this.core, request, teamId, bound)].join("\n");
  }

  /** Keeps a call that finds no room and tells the team's lead once per bound; room, or the captain's raise, files it. */
  private hold(call: HeldCall, teamId: string, bound: number): void {
    const held = heldOf(this.core);
    const entry = held.get(teamId) ?? { told: undefined, calls: [], filed: [] };
    entry.calls.push(call);
    held.set(teamId, entry);
    if (entry.told === bound) return;
    if (this.core.options.tasks.teams.counts(teamId).recruits < bound) return;
    entry.told = bound;
    // i18n-exempt: a timeline line the first mate reads
    this.core.options.tasks.note(teamId, `held at its team bound of ${bound} recruits`, {
      news: true,
      actor: "host",
      feed: true,
    });
  }

  private heldText(teamId: string, bound: number): string {
    const counts = this.core.options.tasks.teams.counts(teamId);
    return counts.recruits >= bound
      ? // i18n-exempt: served to the worker's tool, never shown to a person
        `Held, not filed: the team is at its bound of ${bound} recruits, retired ones counted. Ask the captain on a card. This request is kept and files itself when the captain raises the bound: call ${appTool("team_recruit")} with a larger bound in the turn his answer starts.`
      : // i18n-exempt: served to the worker's tool, never shown to a person
        `Held, not filed: ${counts.open} recruits are open, the most this computer keeps at once. This request is kept and files itself when one retires; retire one with ${appTool("team_retire")}.`;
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
}

/** Requests held for room, by team, in memory: after a restart the worker asks again. */
const HELD = new WeakMap<CrewCore, Map<string, Held>>();

function heldOf(core: CrewCore): Map<string, Held> {
  let held = HELD.get(core);
  if (held) return held;
  held = new Map();
  HELD.set(core, held);
  return held;
}

/** Files held requests in order while the bound and the open limit leave room. */
function drainHeld(core: CrewCore, teamId: string): string[] {
  const entry = heldOf(core).get(teamId);
  const bound = core.options.tasks.teams.bound(teamId);
  const lines: string[] = [];
  while (entry && bound !== undefined) {
    const counts = core.options.tasks.teams.counts(teamId);
    const next = entry.calls[0];
    if (!next || counts.recruits >= bound || counts.open >= PROGRAM_PARTS_CAP) break;
    entry.calls.shift();
    entry.filed.push(next);
    try {
      lines.push(createRecruit(core, next, teamId, bound));
    } catch (caught) {
      if (!(caught instanceof TaskGraphRefusal)) throw caught;
      lines.push(caught.message);
    }
  }
  return lines;
}

function createRecruit(core: CrewCore, call: HeldCall, teamId: string, bound: number): string {
  const tasks = core.options.tasks;
  const origin = tasks.get(call.task.id);
  if (!origin || TaskService.isClosed(origin)) return "Nothing was filed. Its recruiter has ended.";
  const { goal, handoff, context } = call.input;
  const intent = parseSpawnIntent({ goal });
  const ask: WorkShapeAsk = { internal_step: true, delivery_ask: "local-only" };
  const placement = core.intake.resolveGraphPlacement({ parent: origin.id, intent, shape: ask });
  const title = shortTaskTitle(call.input.title?.trim() || goal);
  const shape = withDeliverable(
    {
      ...workShape(tasks, ask),
      team_member: { team: teamId, recruiter: origin.id, handoff, context },
    },
    intent,
  );
  const recruit = tasks.create({
    id: randomUUID().slice(0, 8),
    kind: "work",
    title,
    ...(call.input.shortTitle ? { shortTitle: call.input.shortTitle } : {}),
    prompt: renderIntentBrief(intent, placement.delivery, undefined, undefined),
    intent,
    repoId: placement.repoId,
    difficulty: tierFor(shape).bucket ?? null,
    shape,
    parentId: origin.id,
    startPolicy: "when-ready",
    status: "open",
  });
  core.intake.announcePlanned([recruit]);
  core.intake.graphChanged();
  // i18n-exempt: served to the worker's tool, never shown to a person
  return `Recruited ${keyOf(recruit)} "${title}" (${tasks.teams.counts(teamId).recruits} of ${bound}). ${firstStartTakesGo(recruit) ? "Its first start waits for the first mate's go, or begins by itself when the first mate cannot answer." : "It starts when the sweep next runs."} It reads the board and reports its own results; retire it with ${appTool("team_retire")} when it is done.`;
}

/**
 * Closes a retired member and marks its board claims stale in the close's own transaction, after
 * its session stopped, so a claim is never fresh on a closed member whatever cleanup does next.
 * Then files what its room lets in. Returns how many notes it marked.
 */
export async function retireMember(core: CrewCore, memberId: string): Promise<number> {
  const member = core.options.tasks.get(memberId);
  if (!member || TaskService.isClosed(member)) return 0;
  let stale = 0;
  try {
    await core.settling.closing.closeTask(memberId, {
      status: "done",
      reason: "finished",
      actor: "crewmate",
      alongside: () => {
        stale = core.options.tasks.board.markStale(memberId);
      },
    });
  } finally {
    const team = member.shape?.team_member?.team;
    if (team) drainHeld(core, team);
  }
  return stale;
}

type HeldCall = { task: TaskRuntime; input: TeamRecruitInput };
type Held = { told: number | undefined; calls: HeldCall[]; filed: HeldCall[] };

function keyOf(record: Pick<TaskRecord, "key" | "id">): string {
  return record.key || record.id;
}
