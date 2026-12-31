import { describe, expect, it } from "vitest";
import type { ReviewDiffFile } from "../workspace/reviewDiff";
import { type ReviewBriefFacts, reviewBriefParts } from "./reviewBrief";
import { renderPassAssignment, reviewPassInstruction } from "./reviewPassAssignment";

// Requirement 2: the assignment is the brief's parts plus the diff; generated files and
// translations go by name, and a path past the size cap is named for the pass to read.

const HEAD = "3851c9710cf926b09aea44ad4a2f30ce6606678f";
const intent = {
  goal: "ignored: the host names the goal",
  userWords: "add a switch that stops every remote connection while it is on",
};
const changedFiles = [
  "src/core/remote.ts",
  "pnpm-lock.yaml",
  "locales/de.json",
  "src/core/huge.ts",
];
const facts: ReviewBriefFacts = {
  builderTitle: "Add a remote switch",
  branch: "inf/remote-switch",
  headSha: HEAD,
  changedFiles,
  builderReport: "Intent: the switch. Verified: the focused test passes.",
  history: [],
};
const built = reviewBriefParts(intent, "queue-pr", facts);
const diff: ReviewDiffFile[] = [
  { path: "src/core/remote.ts", patch: "@@ -1 +1 @@\n-off\n+on\n" },
  { path: "pnpm-lock.yaml", named: "generated" },
  { path: "locales/de.json", named: "translation" },
  { path: "src/core/huge.ts", named: "size" },
];

describe("renderPassAssignment", () => {
  it("carries the words and the patch, names generated and translated paths, and lists the oversize path to read", () => {
    const { text, mustRead } = renderPassAssignment({ built, facts, diff });
    expect(text).toContain("add a switch that stops every remote connection");
    expect(text).toContain("+on");
    expect(text).not.toContain("lockfileVersion");
    expect(text).toContain("pnpm-lock.yaml");
    expect(mustRead).toEqual(["src/core/huge.ts"]);
    expect(text).toContain("JSON");
  });

  it("names every changed path to read when the host holds no diff", () => {
    const { mustRead } = renderPassAssignment({ built, facts, diff: null });
    expect(mustRead).toEqual(changedFiles);
  });

  it("gives a later pass the diff since its earlier read and that read's findings, with every rule served whole", () => {
    const { text } = renderPassAssignment({
      built,
      facts,
      diff,
      since: {
        head: "aaaaaaa",
        findings: [
          {
            id: "late-fix",
            severity: "error",
            text: "the switch is read after use",
            action: "auto-fix",
          },
        ],
      },
    });
    expect(text).toContain("aaaaaaa");
    expect(text).toContain("late-fix");
    expect(text).toContain("Changed-file checklist");
    expect(text).toContain("Analyze for bugs, risks, and code simplification");
  });

  it("serves the host's directions and rows to every pass, and counts each named proof file as one to read", () => {
    const withProof: ReviewBriefFacts = {
      ...facts,
      proofFiles: [{ run: 1, id: "run-1", file: "/proof/shot.png" }],
      captainCard: { title: "Switch", file: "/cards/merge.html" },
    };
    const { text, mustRead } = renderPassAssignment({
      built: reviewBriefParts(intent, "queue-pr", withProof),
      facts: withProof,
      diff,
      notes: "Standing direction: say worker, not crewmate.",
    });
    expect(text).toContain("Standing direction: say worker, not crewmate.");
    expect(mustRead).toEqual(["src/core/huge.ts", "/proof/shot.png", "/cards/merge.html"]);
  });
});

it("tells the pass its limit and that it has no shell", () => {
  const text = reviewPassInstruction("/copy", 12);
  expect(text).toContain("/copy");
  expect(text).toContain("12 model requests");
  expect(text).toContain("no shell");
});
