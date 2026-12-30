import { expect, it } from "vitest";
import { reviewPassLevel, reviewPassSessionSpec } from "./reviewPassSession";
import type { SessionBinding } from "./session";

// Acceptance: a pass reads only (fenced, no tools, no shell), reasons at high at most, and stops
// at a model-request limit; the evidence folders it is given are readable.

const spec = (level: "low" | "medium" | "high" | "xhigh" | "max" | "off", readRoots?: string[]) =>
  reviewPassSessionSpec({
    machine: "local",
    owner: "t1",
    cwd: "/copy",
    binding: {} as SessionBinding,
    level,
    instruction: "base",
    recordDir: "/record/pass-1",
    ...(readRoots ? { readRoots } : {}),
  });

it("opens fenced with no tools, no personal or repository skills, and a model-request limit", () => {
  const opened = spec("high");
  expect(opened.fenced).toBe(true);
  expect(opened.tools).toEqual([]);
  expect(opened.personalResources).toBe(false);
  expect(opened.noRepositorySkills).toBe(true);
  expect(opened.bounds?.request?.maxModelTurns).toBeGreaterThan(0);
});

it("never opens above high reasoning and leaves an off level off", () => {
  expect(reviewPassLevel("xhigh")).toBe("high");
  expect(reviewPassLevel("max")).toBe("high");
  expect(reviewPassLevel("medium")).toBe("medium");
  expect(reviewPassLevel("off")).toBe("off");
  expect(spec("max").thinking).toEqual({ level: "high" });
});

it("carries the evidence folders it may read", () => {
  expect(spec("high", ["/evidence", "/cards"]).readRoots).toEqual(["/evidence", "/cards"]);
});
