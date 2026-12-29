import { describe, expect, it } from "vitest";
import { refuseNoCheckedFacts } from "./descriptionTemplate";

const START = "<!-- eval-case-review:start -->";
const END = "<!-- eval-case-review:end -->";
const check = {
  blocks: [
    {
      start: "<!-- eval-case-review:start -->",
      end: "<!-- eval-case-review:end -->",
      excludes: ["Verification"],
    },
  ],
};
const story = {
  version: 2,
  checked: [],
  projectText: "<!-- eval-case-review:start -->\n| a |\n<!-- eval-case-review:end -->",
};

// SCR-648: a Cases only story has no checked rows; every other story keeps the floor.
describe("refuseNoCheckedFacts", () => {
  it("lets a story with no rows hold a block its check declares with excludes", () => {
    expect(() => refuseNoCheckedFacts(check, story)).not.toThrow();
  });
  it("keeps the floor with no check, no block in the project text, or a block without excludes", () => {
    expect(() => refuseNoCheckedFacts(undefined, story)).toThrow("needs checked facts");
    expect(() => refuseNoCheckedFacts(check, { ...story, projectText: "text" })).toThrow(
      "needs checked facts",
    );
    const bare = { blocks: [{ start: START, end: END }] };
    expect(() => refuseNoCheckedFacts(bare, story)).toThrow("needs checked facts");
  });
  it("asks nothing of a story that has rows", () => {
    expect(() => refuseNoCheckedFacts(undefined, { ...story, checked: [{}] })).not.toThrow();
  });
});
