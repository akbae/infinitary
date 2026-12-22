import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openDatabase } from "../../../src/core/storage/db";
import { SettingsStore } from "../../../src/core/storage/settingsStore";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import { seedProject } from "../../../src/core/workspace/seedProject";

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
    const idle = (id: string, more: { repoId?: string; parentId?: string }) => {
      // A real idle task has a workspace, or boot starts it again.
      const worktreeDir = join(userDataDir, "crew", id);
      mkdirSync(worktreeDir, { recursive: true });
      seedTask(tasks, { id, title: id, status: "idle", worktreeDir, ...more });
    };
    // A part is keyed in its parent's project, whichever repository it works in.
    idle("launch", {});
    for (const name of ["atlas", "harbor"])
      idle(`launch-${name}`, { repoId: `repo-${name}`, parentId: "launch" });
    idle("audit", { repoId: "repo-harbor" });
    for (const part of ["audit-logs", "audit-keys"])
      idle(part, { repoId: "repo-harbor", parentId: "audit" });
    for (const own of ["atlas-own", "atlas-chore"]) idle(own, { repoId: "repo-atlas" });
    idle("scratch-own", {});
  } finally {
    db.close();
  }
}
