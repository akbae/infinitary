import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openDatabase } from "../storage/db";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";
import type { HeldRequest } from "./teams";

// INFI-96: the captain chose to save a held recruit request and resume it after approval, so a
// request, its bound and what the lead was told survive the home closing and reopening.

const request = (goal: string): HeldRequest => ({
  recruiter: "lead",
  goal,
  handoff: "start from the test",
  context: "fresh",
});

describe("Teams across a home restart", () => {
  it("keeps the saved requests, the raised bound and the once-told bound, and files the saved request once", () => {
    const dir = scratchDir("teams-");
    const db = openDatabase(dir);
    const first = new TaskService({ db });
    seedTask(first, { id: "lead", title: "Lead", status: "idle" });
    first.teams.setBound("lead", 1);
    first.teams.setHeld("lead", [request("Two."), request("Three.")], 1);
    first.teams.setBound("lead", 3);
    db.close();

    const again = openDatabase(dir);
    const tasks = new TaskService({ db: again });
    expect(tasks.teams.bound("lead")).toBe(3);
    expect(tasks.teams.told("lead")).toBe(1);
    expect(tasks.teams.held("lead")).toEqual([request("Two."), request("Three.")]);

    // The first request leaves the queue only with the child that replaces it.
    tasks.teams.atomic(() => {
      tasks.teams.setHeld("lead", [request("Three.")]);
      seedTask(tasks, {
        id: "m1",
        title: "Two.",
        status: "idle",
        parentId: "lead",
        shape: {
          kind: "implement",
          team_member: { team: "lead", recruiter: "lead", handoff: "h", context: "fresh" },
        },
      });
    });
    expect(tasks.teams.held("lead")).toEqual([request("Three.")]);
    expect(tasks.teams.counts("lead").recruits).toBe(1);
    expect(() =>
      tasks.teams.atomic(() => {
        tasks.teams.setHeld("lead", []);
        throw new Error("the home quit");
      }),
    ).toThrow("the home quit");
    expect(tasks.teams.held("lead")).toEqual([request("Three.")]);
    again.close();
  });
});
