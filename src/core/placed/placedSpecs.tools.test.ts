import type { PlacedSpec } from "@shared/work";
import { expect, it } from "vitest";
import { withToolsNow } from "./placedSpecs";

/**
 * Real crewmate tool names: three the supervisor binds itself and the two
 * served beside them only where the instructions name them, the routed
 * search (docs/web-search.md) and pictures (docs/image-generation.md).
 */
const NAMES = ["report", "note_progress", "file_followup", "web_search", "generate_image"];
const BESIDE = new Set(["web_search", "generate_image"]);

const SUBSETS = Array.from({ length: 2 ** NAMES.length }, (_, mask) =>
  NAMES.filter((_, bit) => mask & (1 << bit)),
);

// INF-14677's goal: a reopen of the app never drops the picture tool and
// brings it back, so no Claude crewmate starts over for that alone. Bounded
// check over every pair of tool sets drawn from five names, and no reading
// now: a conversation reopened there keeps exactly the served-beside tools it
// opened with and takes every other tool from what its crewmate binds now.
it("keeps the served-beside tools a conversation opened with and takes the rest from now", () => {
  let cases = 0;
  for (const opened of SUBSETS) {
    const spec = { tools: opened, instructions: "Draw the app icon." } as unknown as PlacedSpec;
    expect(withToolsNow(spec, undefined)).toBe(spec);
    cases += 1;
    for (const now of SUBSETS) {
      const { tools } = withToolsNow(spec, now);
      for (const name of NAMES) {
        const want = BESIDE.has(name) ? opened.includes(name) : now.includes(name);
        expect(
          tools.filter((tool) => tool === name),
          `${name} opened ${opened} now ${now}`,
        ).toHaveLength(want ? 1 : 0);
      }
      expect(tools.every((tool) => NAMES.includes(tool))).toBe(true);
      cases += 1;
    }
  }
  expect(cases).toBe(32 + 32 * 32);
});

// The team tools follow the computer's advertised capability on a reopen as on the first open.
it("leaves a tool out of a reopen when its computer is not asked to serve it", () => {
  const spec = { tools: ["report"], instructions: "Fix it." } as unknown as PlacedSpec;
  const now = ["report", "team_recruit", "team_retire"];
  expect(withToolsNow(spec, now, (name) => !name.startsWith("team_")).tools).toEqual(["report"]);
  expect(withToolsNow(spec, now).tools).toEqual(now);
});
