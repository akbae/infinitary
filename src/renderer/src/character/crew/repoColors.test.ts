import { describe, expect, it } from "vitest";
import type { CrewColors } from "./crewmate";
import type { CrewmateFrame, OrbitFrame } from "./orbit";
import { holdRepoColors, type RepoColorState, tintFrame } from "./repoColors";

// The captain's ask: "can there be more visual distinction between projects /
// can we color code them", by the repository a crewmate works in even when
// its task is keyed to Scratch (docs/crew-orbits.md, "Repository colors").

const DARK: CrewColors = {
  accent: [127, 220, 255],
  hot: [255, 162, 87],
  bg: [5, 7, 13],
  boost: 1,
};
const REPO_OF: Record<string, string> = {
  "atlas-1": "atlas",
  "atlas-2": "atlas",
  "harbor-1": "harbor",
  "scratch-in-harbor": "harbor",
};
const repos = { order: ["atlas", "harbor"], repoOf: (id: string) => REPO_OF[id] };
const frameOf = (crew: Array<{ id: string; computerId?: string }>, regions?: string[]) =>
  ({
    crew: crew as CrewmateFrame[],
    ...(regions ? { regions: regions.map((id) => ({ id, x: 0, y: 0, radius: 100 })) } : {}),
  }) as OrbitFrame;
const fresh = (): RepoColorState => ({ held: new Map() });
const tones = (frame: OrbitFrame) =>
  Object.fromEntries(frame.crew.map((cm) => [cm.id, cm.tone?.join()]));

describe("holding a color for each repository on the stage", () => {
  it("gives each repository its place in the board's order", () => {
    const held = new Map<string, number>();
    holdRepoColors(held, new Set(["harbor", "atlas"]), ["atlas", "harbor", "lantern"], 8);
    expect([...held]).toEqual([
      ["atlas", 0],
      ["harbor", 1],
    ]);
  });

  it("keeps a repository's color while it has crew, whoever leaves or arrives around it", () => {
    const order = ["atlas", "harbor", "lantern", "compass"];
    const held = new Map<string, number>();
    // Three colors: compass asks for atlas's and takes the next one, which harbor would ask for.
    holdRepoColors(held, new Set(["atlas", "compass"]), order, 3);
    holdRepoColors(held, new Set(["compass", "harbor"]), order, 3);
    expect([...held].sort()).toEqual([
      ["compass", 1],
      ["harbor", 2],
    ]);
  });

  it("takes the next free color when the one a repository asks for is held, and shares only once all are", () => {
    const held = new Map<string, number>();
    // Three colors: the fourth repository asks for the first one again.
    const order = ["atlas", "harbor", "lantern", "compass"];
    holdRepoColors(held, new Set(["atlas", "compass"]), order, 3);
    expect(held.get("compass")).toBe(1);
    holdRepoColors(held, new Set(["atlas", "compass", "harbor", "lantern"]), order, 3);
    expect(new Set([held.get("atlas"), held.get("compass"), held.get("harbor")]).size).toBe(3);
    expect(held.get("lantern")).toBe(2);
  });

  it("places a repository the board does not list after the listed ones", () => {
    const held = new Map<string, number>();
    holdRepoColors(held, new Set(["unlisted", "atlas"]), ["atlas", "harbor"], 8);
    expect([...held]).toEqual([
      ["atlas", 0],
      ["unlisted", 2],
    ]);
  });
});

describe("the frame's crew in their repository's color", () => {
  const crew = [
    { id: "atlas-1" },
    { id: "atlas-2" },
    { id: "harbor-1" },
    { id: "scratch-in-harbor" },
    { id: "scratch-plain" },
  ];

  it("gives one repository's crew one color, another's a different one, and leaves a crewmate with no repository as it was", () => {
    const tinted = tones(tintFrame(frameOf(crew), repos, DARK, fresh()));
    expect(tinted["atlas-1"]).toBeDefined();
    expect(tinted["atlas-2"]).toBe(tinted["atlas-1"]);
    expect(tinted["harbor-1"]).toBeDefined();
    expect(tinted["harbor-1"]).not.toBe(tinted["atlas-1"]);
    expect(tinted["scratch-in-harbor"]).toBe(tinted["harbor-1"]);
    expect(tinted["scratch-plain"]).toBeUndefined();
  });

  it("colors nobody without the board's repositories or the theme's ground", () => {
    const frame = frameOf(crew);
    expect(tintFrame(frame, undefined, DARK, fresh())).toBe(frame);
    expect(tintFrame(frame, repos, { ...DARK, bg: undefined }, fresh())).toBe(frame);
  });

  it("reads the colors again when the theme changes, each repository keeping its place", () => {
    const state = fresh();
    const first = tones(tintFrame(frameOf(crew), repos, DARK, state));
    const places = [...state.held];
    const light: CrewColors = {
      accent: [10, 114, 168],
      hot: [232, 118, 10],
      bg: [238, 241, 247],
      boost: 1,
    };
    const relit = tones(tintFrame(frameOf(crew), repos, light, state));
    expect(relit["harbor-1"]).toBeDefined();
    expect(relit["harbor-1"]).not.toBe(first["harbor-1"]);
    expect([...state.held]).toEqual(places);
  });

  // The captain's ask for "some dividing borders" (docs/crew-orbits.md, "Project regions").
  it("gives a region its crew's color when they share one, and none when they do not", () => {
    const grouped = [
      { id: "atlas-1", computerId: "project:atlas" },
      { id: "atlas-2", computerId: "project:atlas" },
      { id: "harbor-1", computerId: "project:mixed" },
      { id: "scratch-plain", computerId: "project:mixed" },
    ];
    const frame = tintFrame(
      frameOf(grouped, ["project:atlas", "project:mixed"]),
      repos,
      DARK,
      fresh(),
    );
    const region = (id: string) => frame.regions?.find((r) => r.id === id)?.tone?.join();
    expect(region("project:atlas")).toBe(tones(frame)["atlas-1"]);
    expect(region("project:mixed")).toBeUndefined();
  });
});
