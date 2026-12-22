import type { TaskView } from "@shared/tasks";
import { describe, expect, it } from "vitest";
import type { CrewColors } from "./crewmate";
import type { CrewmateFrame, OrbitFrame } from "./orbit";
import { holdColors, type OverarchingColorState, overarchingTasks, tintFrame } from "./overarching";

// The captain's ask: "can we color code them", then "just by the logical group of work of the overarching task" (docs/crew-orbits.md, "Overarching task colors").

type Row = Pick<TaskView, "id" | "parentId" | "kind" | "reviewOf">;
const work = (id: string, parentId: string | null = null): Row => ({ id, parentId, kind: "work" });
const review = (id: string, builder: string): Row => ({ ...work(id, builder), reviewOf: builder });

// One task moving four images, a part in each repository and a review of each part; a plan with one build; two tasks of their own.
const BOARD: Row[] = [
  work("images"),
  work("images-mcp", "images"),
  work("images-tpe", "images"),
  review("images-mcp-review", "images-mcp"),
  work("images-tpe-fix", "images-tpe"),
  work("ticket"),
  work("ticket-connector", "ticket"),
  work("release"),
  review("release-review", "release"),
  { id: "release-question", parentId: "release", kind: "question" },
  work("alone"),
];

describe("the overarching task of each task on the board", () => {
  it("is the task with parts at the top, for that task, its parts, a part's part and a part's review", () => {
    expect(Object.fromEntries(overarchingTasks(BOARD))).toEqual({
      images: "images",
      "images-mcp": "images",
      "images-tpe": "images",
      "images-mcp-review": "images",
      "images-tpe-fix": "images",
      ticket: "ticket",
      "ticket-connector": "ticket",
    });
  });

  it("is none for a task of its own, or one whose only children are its review and a question", () => {
    const overarching = overarchingTasks(BOARD);
    expect(
      ["alone", "release", "release-review", "release-question"].filter((id) =>
        overarching.has(id),
      ),
    ).toEqual([]);
  });
});

describe("holding a color for each overarching task on the stage", () => {
  it("gives arriving tasks the first free places", () => {
    const held = new Map<string, number>();
    holdColors(held, new Set(["ticket", "images"]), 8);
    expect([...held]).toEqual([
      ["images", 0],
      ["ticket", 1],
    ]);
  });

  it("keeps a task's color while it has crew, whoever leaves or arrives around it", () => {
    const held = new Map<string, number>();
    holdColors(held, new Set(["images", "ticket"]), 8);
    holdColors(held, new Set(["ticket", "audit"]), 8);
    expect([...held].sort()).toEqual([
      ["audit", 0],
      ["ticket", 1],
    ]);
  });

  it("shares a color only once all are held", () => {
    const held = new Map<string, number>();
    holdColors(held, new Set(["images", "ticket", "audit"]), 3);
    expect(new Set(held.values()).size).toBe(3);
    holdColors(held, new Set(["images", "ticket", "audit", "rollout"]), 3);
    expect(held.get("rollout")).toBe(0);
  });
});

describe("the frame's crew in their overarching task's color", () => {
  const DARK: CrewColors = {
    accent: [127, 220, 255],
    hot: [255, 162, 87],
    bg: [5, 7, 13],
    boost: 1,
  };
  const overarching = overarchingTasks(BOARD);
  const overarchingOf = (id: string) => overarching.get(id);
  const frame = {
    crew: [
      "images-mcp",
      "images-tpe",
      "images-mcp-review",
      "ticket-connector",
      "release",
      "alone",
    ].map((id) => ({ id })) as CrewmateFrame[],
  } as OrbitFrame;
  const fresh = (): OverarchingColorState => ({ held: new Map() });
  const tones = (tinted: OrbitFrame) =>
    Object.fromEntries(tinted.crew.map((cm) => [cm.id, cm.tone?.join()]));

  it("gives one task's crew one color, another's a different one, and leaves a crewmate on a task of its own as it was", () => {
    const tinted = tones(tintFrame(frame, overarchingOf, DARK, fresh()));
    expect(tinted["images-mcp"]).toBeDefined();
    expect(tinted["images-tpe"]).toBe(tinted["images-mcp"]);
    expect(tinted["images-mcp-review"]).toBe(tinted["images-mcp"]);
    expect(tinted["ticket-connector"]).toBeDefined();
    expect(tinted["ticket-connector"]).not.toBe(tinted["images-mcp"]);
    expect(tinted.release).toBeUndefined();
    expect(tinted.alone).toBeUndefined();
  });

  it("colors nobody without the board's tasks or the theme's ground", () => {
    expect(tintFrame(frame, undefined, DARK, fresh())).toBe(frame);
    expect(tintFrame(frame, overarchingOf, { ...DARK, bg: undefined }, fresh())).toBe(frame);
  });

  it("reads the colors again when the theme changes, each task keeping its place", () => {
    const state = fresh();
    const first = tones(tintFrame(frame, overarchingOf, DARK, state));
    const places = [...state.held];
    const light: CrewColors = {
      accent: [10, 114, 168],
      hot: [232, 118, 10],
      bg: [238, 241, 247],
      boost: 1,
    };
    const relit = tones(tintFrame(frame, overarchingOf, light, state));
    expect(relit["ticket-connector"]).toBeDefined();
    expect(relit["ticket-connector"]).not.toBe(first["ticket-connector"]);
    expect([...state.held]).toEqual(places);
  });
});
