import { expect, it } from "vitest";
import { opensWithoutConversation, reviewDepthFor, reviewPathKind } from "./reviewDepth";

// The captain's careful_depth answer: one pass for every change, a full session only when asked.
it("opens a pass at every care by default", () => {
  expect(reviewDepthFor("standard")).toBe("pass");
  expect(reviewDepthFor("reviewed")).toBe("pass");
});

it("names generated files and translation catalogs, and no source file", () => {
  expect(reviewPathKind("pnpm-lock.yaml")).toBe("generated");
  expect(reviewPathKind("docs/api.generated.json")).toBe("generated");
  expect(reviewPathKind("app/src/main/res/values-de/strings.xml")).toBe("translation");
  expect(reviewPathKind("src/renderer/locales/de.json")).toBe("translation");
  expect(reviewPathKind("src/core/orchestrator/reviews.ts")).toBeUndefined();
});

it("opens a review at depth pass with no saved conversation, and no other task", () => {
  expect(opensWithoutConversation({ shape: { kind: "review", review_depth: "pass" } })).toBe(true);
  expect(opensWithoutConversation({ shape: { kind: "review", review_depth: "session" } })).toBe(
    false,
  );
  expect(opensWithoutConversation({ shape: { kind: "work" } })).toBe(false);
  expect(opensWithoutConversation({ shape: null })).toBe(false);
});
