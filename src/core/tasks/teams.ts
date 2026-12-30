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

  setBound(teamId: string, bound: number): void {
    this.writer.write(() => {
      const lead = this.writer.mustGet(teamId);
      this.writer.patch(teamId, {
        shape: withShapeKey(lead.shape, "team", { bound }),
        updatedAt: this.writer.now(),
      });
    })();
  }
}
