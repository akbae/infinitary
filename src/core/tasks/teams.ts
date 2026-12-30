import type { WorkShape } from "@shared/routingPolicy";
import type { TaskRecord } from "../storage/taskRecords";
import { type TaskWriter, withShapeKey } from "./taskWriter";

/**
 * Peer teams (primitives/team.md): the workers a lead recruits, and the ones they recruit, under
 * one bound the lead proposed. A team is named by its lead's task id, which every recruit's
 * `team_member.team` carries; the bound lives on the lead's shape (`team`).
 */
export class Teams {
  constructor(
    private readonly writer: TaskWriter,
    private readonly get: (id: string) => TaskRecord | undefined,
  ) {}

  /** The team a task's recruits would join: its own, as a member; else the task leads one. */
  teamOf(taskId: string): string {
    return this.get(taskId)?.shape?.team_member?.team ?? taskId;
  }

  /** The most recruits the team may ever have, or none until its lead proposes one. */
  bound(teamId: string): number | undefined {
    return this.get(teamId)?.shape?.team?.bound;
  }

  /** Every recruit the team ever made, retired ones included, and how many are open or active. */
  counts(teamId: string): { recruits: number; open: number } {
    return this.writer.store.teamMemberCounts(teamId);
  }

  /** The requests that found no room, oldest first; they survive a restart on the lead's shape. */
  held(teamId: string): HeldRequest[] {
    return this.get(teamId)?.shape?.team?.held ?? [];
  }

  /** The bound the lead was last told it was held at. */
  told(teamId: string): number | undefined {
    return this.get(teamId)?.shape?.team?.told;
  }

  /** Runs `change` as one write: a held request leaves the queue only with the child that replaces it. */
  atomic<T>(change: () => T): T {
    return this.writer.write(change)();
  }

  setBound(teamId: string, bound: number): void {
    this.update(teamId, (team) => ({ ...team, bound }));
  }

  setHeld(teamId: string, held: HeldRequest[], told?: number): void {
    this.update(teamId, (team) => {
      const { held: _held, told: _told, ...rest } = team;
      const next = told ?? team.told;
      return { ...rest, ...(held.length ? { held } : {}), ...(next ? { told: next } : {}) };
    });
  }

  private update(teamId: string, change: (team: TeamFact) => TeamFact): void {
    this.writer.write(() => {
      const lead = this.writer.mustGet(teamId);
      const team = lead.shape?.team ?? { bound: 1 };
      this.writer.patch(teamId, {
        shape: withShapeKey(lead.shape, "team", change(team)),
        updatedAt: this.writer.now(),
      });
    })();
  }
}

type TeamFact = NonNullable<WorkShape["team"]>;
export type HeldRequest = NonNullable<TeamFact["held"]>[number];
