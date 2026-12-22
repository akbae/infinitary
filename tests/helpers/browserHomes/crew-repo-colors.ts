import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openDatabase } from "../../../src/core/storage/db";
import { SettingsStore } from "../../../src/core/storage/settingsStore";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import { seedProject } from "../../../src/core/workspace/seedProject";

/**
 * Two projects kept on this computer, atlas and harbor, each with two idle
 * crew; one Scratch crewmate with no repository; and one keyed to Scratch
 * that works in harbor. The crew animation is grouped by project.
 */
export default function seed(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  try {
    const settings = new SettingsStore(db);
    settings.setAppearance({ ...settings.getAppearance(), crewGrouping: "project" });
    for (const [name, key] of [
      ["atlas", "ATL"],
      ["harbor", "HAR"],
    ] as const)
      seedProject(db, {
        id: `repo-${name}`,
        name,
        path: join(userDataDir, name),
        setupKind: "init",
        runsOn: null,
        key,
      });
    const tasks = new TaskService({ db, strict: true });
    const idle = (id: string, more: { repoId?: string; projectId?: string }) => {
      // A real idle task has a workspace, or boot starts it again.
      const worktreeDir = join(userDataDir, "crew", id);
      mkdirSync(worktreeDir, { recursive: true });
      seedTask(tasks, { id, title: id, status: "idle", worktreeDir, ...more });
    };
    for (const name of ["atlas", "harbor"])
      for (const n of [1, 2]) idle(`${name}-${n}`, { repoId: `repo-${name}` });
    idle("scratch-plain", {});
    idle("scratch-harbor", { repoId: "repo-harbor", projectId: tasks.projects.scratch().id });
  } finally {
    db.close();
  }
}
