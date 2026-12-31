import { expect, it } from "vitest";
import { blockedPass, holdUnread, parsePassAnswer } from "./reviewPassAnswer";

const assigned = { head: "3851c9710cf926b09aea44ad4a2f30ce6606678f", revision: 4 };
const clear = {
  code: "clear",
  coverage: "complete",
  coverageReason: "every changed path was read",
  effects: [],
  omitted: [],
  verdict: "go",
  reason: "no defect found",
};

// Requirement 3: the answer is JSON checked against the review schema; the host names the version.
it("takes the version from the host, whatever the answer names", () => {
  const text = `Here it is:\n\`\`\`json\n${JSON.stringify({ ...clear, head: "deadbeef", revision: 99 })}\n\`\`\``;
  expect(parsePassAnswer(text, assigned)).toMatchObject({
    kind: "review",
    head: assigned.head,
    revision: 4,
    code: "clear",
  });
});

it("refuses an answer that is not a review, with the reason the re-ask hands back", () => {
  expect(() => parsePassAnswer("looks fine to me", assigned)).toThrow("no JSON object");
  expect(() => parsePassAnswer('{"code":"clear"}', assigned)).toThrow("coverage");
});

// Requirement 4: no verdict is blocked, naming what was not read, never clear.
it("records a pass with no verdict as blocked and names what it left unread", () => {
  expect(blockedPass(assigned, "it hit its limit", ["a.ts", "b.ts"])).toMatchObject({
    code: "blocked",
    coverage: "missing",
    verdict: "inconclusive",
    omitted: ["a.ts", "b.ts"],
  });
  expect(blockedPass(assigned, "it hit its limit", []).omitted).toEqual(["the whole change"]);
});

it("holds a clear verdict over a path it was told to read and did not", () => {
  const review = parsePassAnswer(JSON.stringify(clear), assigned);
  expect(holdUnread(review, assigned, ["big.ts"], 0)).toMatchObject({
    code: "blocked",
    omitted: ["big.ts"],
  });
  expect(holdUnread(review, assigned, ["big.ts"], 3)).toBe(review);
  const left = parsePassAnswer(JSON.stringify({ ...clear, omitted: ["big.ts"] }), assigned);
  expect(holdUnread(left, assigned, ["big.ts"], 3).code).toBe("blocked");
  expect(holdUnread(review, assigned, [], 0)).toBe(review);
});
