import { overarchingColors } from "@shared/colorThemes";
import type { TaskView } from "@shared/tasks";
import { taskShortTitle } from "@shared/taskTitle";
import type { CrewGroupingInput } from "./crewGroups";
import type { CrewColors, Rgb } from "./crewmate";
import type { OrbitFrame } from "./orbit";

export type OverarchingOf = (taskId: string) => string | undefined;

export type OverarchingColorState = {
  held: Map<string, number>;
  palette?: { from: string; colors: Rgb[] };
};

const hex = (color: Rgb) =>
  `#${color.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const rgb = (color: string): Rgb => {
  const n = Number.parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Each task under a task with parts, and that task, to its id; a review is no part, as in `programsOf` (./constellation.ts). */
export function overarchingTasks(
  tasks: readonly Pick<TaskView, "id" | "parentId" | "kind" | "reviewOf">[],
): Map<string, string> {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const topOf = (id: string) => {
    let top = id;
    const seen = new Set([id]);
    for (let up = byId.get(id)?.parentId; up && !seen.has(up); up = byId.get(up)?.parentId) {
      seen.add(up);
      top = up;
    }
    return top;
  };
  const tops = new Map(tasks.map((task) => [task.id, topOf(task.id)]));
  const withParts = new Set(
    tasks
      .filter((task) => task.parentId && task.kind === "work" && !task.reviewOf)
      .map((task) => tops.get(task.id)),
  );
  return new Map([...tops].filter(([, top]) => withParts.has(top)));
}

/** By project, and by parent task with no project at all, an overarching task and the crew under it sit in a group of their own, named for that task. */
export function groupingByOverarching(
  input: CrewGroupingInput,
  tasks: readonly Pick<TaskView, "id" | "title" | "shortTitle">[],
  overarching: ReadonlyMap<string, string>,
): CrewGroupingInput {
  const tops = new Set(overarching.values());
  const groups = tasks
    .filter((task) => tops.has(task.id))
    .map((task) => ({ id: `task:${task.id}`, name: taskShortTitle(task), builtIn: false }));
  const named = new Set(groups.map((group) => group.id));
  if (input.grouping === "task")
    return {
      ...input,
      projects: groups,
      projectOf: (taskId) => {
        const group = `task:${overarching.get(taskId)}`;
        return named.has(group) ? group : undefined;
      },
    };
  return {
    ...input,
    projects: [...input.projects, ...groups],
    projectOf: (taskId) => {
      const group = `task:${overarching.get(taskId)}`;
      return named.has(group) ? group : input.projectOf(taskId);
    },
  };
}

/** An overarching task keeps its place while it has a crewmate on stage; a new one takes the first free place and shares only once all are held. */
export function holdColors(
  held: Map<string, number>,
  live: ReadonlySet<string>,
  size: number,
): void {
  for (const task of held.keys()) if (!live.has(task)) held.delete(task);
  for (const task of [...live].filter((id) => !held.has(id)).sort()) {
    const taken = new Set(held.values());
    let at = 0;
    while (at < size && taken.has(at)) at++;
    held.set(task, at < size ? at : held.size % size);
  }
}

export function tintFrame(
  frame: OrbitFrame,
  overarchingOf: OverarchingOf | undefined,
  colors: CrewColors,
  state: OverarchingColorState,
): OrbitFrame {
  if (!overarchingOf || !colors.bg) return frame;
  const from = [colors.accent, colors.hot, colors.bg].map(hex).join();
  if (state.palette?.from !== from)
    state.palette = {
      from,
      colors: overarchingColors(hex(colors.accent), hex(colors.hot), hex(colors.bg)).map(rgb),
    };
  const palette = state.palette.colors;
  const ofCrew = new Map<string, string>();
  for (const cm of frame.crew) {
    const task = overarchingOf(cm.id);
    if (task !== undefined) ofCrew.set(cm.id, task);
  }
  holdColors(state.held, new Set(ofCrew.values()), palette.length);
  if (ofCrew.size === 0) return frame;
  const crew = frame.crew.map((cm) => {
    const task = ofCrew.get(cm.id);
    const tone = task === undefined ? undefined : palette[state.held.get(task) ?? -1];
    return tone ? { ...cm, tone } : cm;
  });
  return {
    ...frame,
    crew,
    ...(frame.groupOrbits
      ? {
          groupOrbits: frame.groupOrbits.map((group) => {
            const tones = new Set(
              crew.filter((cm) => cm.computerId === group.id).map((cm) => cm.tone),
            );
            const [tone] = tones;
            return tones.size === 1 && tone ? { ...group, tone } : group;
          }),
        }
      : {}),
  };
}
