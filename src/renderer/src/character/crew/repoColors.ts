import { repositoryColors } from "@shared/colorThemes";
import type { CrewColors, Rgb } from "./crewmate";
import type { OrbitFrame } from "./orbit";

/**
 * Repository colors on the stage (docs/crew-orbits.md, "Repository colors"):
 * every crewmate working in a repository wears that repository's color, so
 * the crew of one repository read as one wherever their tasks are keyed.
 */

export type StageRepos = {
  /** Every repository's name in the board's order: its place there is the color it asks for first. */
  order: readonly string[];
  repoOf: (taskId: string) => string | undefined;
};

/** The color each repository on the stage holds, as a place in the palette, and the palette it was read from. */
export type RepoColorState = {
  held: Map<string, number>;
  palette?: { from: string; colors: Rgb[] };
};

const hex = (color: Rgb) =>
  `#${color.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const rgb = (color: string): Rgb => {
  const n = Number.parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/**
 * Gives each repository in `live` a place among `size` colors and lets go of
 * the rest. A repository keeps its place while it has a crewmate on the
 * stage. A new one asks for its place in `order`, takes the next free place
 * when a repository on the stage holds that one, and shares only once every
 * color is held.
 */
export function holdRepoColors(
  held: Map<string, number>,
  live: ReadonlySet<string>,
  order: readonly string[],
  size: number,
): void {
  for (const repo of held.keys()) if (!live.has(repo)) held.delete(repo);
  const place = (repo: string) => {
    const at = order.indexOf(repo);
    return at < 0 ? order.length : at;
  };
  const arriving = [...live]
    .filter((repo) => !held.has(repo))
    .sort((a, b) => place(a) - place(b) || a.localeCompare(b));
  for (const repo of arriving) {
    const taken = new Set(held.values());
    let at = place(repo) % size;
    for (let tried = 0; tried < size && taken.has(at); tried++) at = (at + 1) % size;
    held.set(repo, at);
  }
}

/** The frame with each crewmate that works in a repository wearing that repository's color. */
export function tintFrame(
  frame: OrbitFrame,
  repos: StageRepos | undefined,
  colors: CrewColors,
  state: RepoColorState,
): OrbitFrame {
  if (!repos || !colors.bg) return frame;
  const from = [colors.accent, colors.hot, colors.bg].map(hex).join();
  if (state.palette?.from !== from)
    state.palette = {
      from,
      colors: repositoryColors(hex(colors.accent), hex(colors.hot), hex(colors.bg)).map(rgb),
    };
  const palette = state.palette.colors;
  const repoOfCrew = new Map<string, string>();
  for (const cm of frame.crew) {
    const repo = repos.repoOf(cm.id);
    if (repo !== undefined) repoOfCrew.set(cm.id, repo);
  }
  holdRepoColors(state.held, new Set(repoOfCrew.values()), repos.order, palette.length);
  if (repoOfCrew.size === 0) return frame;
  const crew = frame.crew.map((cm) => {
    const repo = repoOfCrew.get(cm.id);
    const tone = repo === undefined ? undefined : palette[state.held.get(repo) ?? -1];
    return tone ? { ...cm, tone } : cm;
  });
  return {
    ...frame,
    crew,
    ...(frame.regions
      ? {
          regions: frame.regions.map((region) => {
            const tones = new Set(
              crew.filter((cm) => cm.computerId === region.id).map((cm) => cm.tone),
            );
            const [tone] = tones;
            return tones.size === 1 && tone ? { ...region, tone } : region;
          }),
        }
      : {}),
  };
}
