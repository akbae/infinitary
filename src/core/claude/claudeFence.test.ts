import { describe, expect, it } from "vitest";
import { claudeFenceRefusal } from "./claudeFence";

// The captain's words: "a full worker session probably isn't necessary". A review pass reads its
// read roots, and nothing else outside its working copy (docs/review-pass.md).
describe("a review pass's fenced Claude read with a read root", () => {
  const cwd = "/work/copy";
  const root = "/work/evidence";

  it.each(["Read", "Grep", "Glob"])("lets %s open a path in a read root", (tool) => {
    const input = tool === "Read" ? { file_path: `${root}/proof.txt` } : { path: root };
    expect(claudeFenceRefusal(cwd, tool, input, [root])).toBeUndefined();
  });

  it.each(["Read", "Grep", "Glob"])("refuses %s a path outside the copy and the root", (tool) => {
    const input = tool === "Read" ? { file_path: "/etc/passwd" } : { path: "/etc" };
    expect(claudeFenceRefusal(cwd, tool, input, [root])).toBeTruthy();
  });

  it("refuses the root's path when no root is given", () => {
    expect(claudeFenceRefusal(cwd, "Read", { file_path: `${root}/proof.txt` })).toBeTruthy();
  });
});
