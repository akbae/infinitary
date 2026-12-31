import { type ValidationReview, validationReviewSchema } from "@shared/liveValidation";

/** What the host knows of the version a pass judges, which the pass's answer never names. */
export type PassAssignment = { head: string; revision: number };

/** The JSON object an answer holds, with a fence or words around it ignored. */
function jsonOf(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("the answer holds no JSON object");
  return JSON.parse(text.slice(start, end + 1));
}

/**
 * A pass's answer as the typed review record: its JSON checked against
 * `validationReviewSchema`, with the version and evidence revision the host
 * assigned set by the host. A throw says why it is not a review, in words
 * the one re-ask hands back to the pass.
 */
export function parsePassAnswer(text: string, assigned: PassAssignment): ValidationReview {
  let object: unknown;
  try {
    object = jsonOf(text);
  } catch (caught) {
    throw new Error(
      caught instanceof SyntaxError ? "the answer is not valid JSON" : (caught as Error).message,
    );
  }
  if (typeof object !== "object" || object === null || Array.isArray(object))
    throw new Error("the answer is not a JSON object");
  const parsed = validationReviewSchema.safeParse({
    ...object,
    kind: "review",
    head: assigned.head,
    revision: assigned.revision,
  });
  if (parsed.success) return parsed.data;
  throw new Error(
    parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "answer"}: ${issue.message}`)
      .join("; "),
  );
}

/**
 * The record of a pass that reached no verdict: code blocked, coverage
 * missing and what was not read named, never clear. `unread` is each path
 * the pass left unread, or empty when it read none of the change.
 */
export function blockedPass(
  assigned: PassAssignment,
  why: string,
  unread: readonly string[],
): ValidationReview {
  // i18n-exempt: host record text served to the review, stays English
  const omitted = unread.length > 0 ? unread.slice(0, 100) : ["the whole change"];
  return {
    kind: "review",
    head: assigned.head,
    revision: assigned.revision,
    code: "blocked",
    coverage: "missing",
    coverageReason: why,
    effects: [],
    omitted,
    verdict: "inconclusive",
    // i18n-exempt: host record text served to the review, stays English
    reason: `The review pass could not judge this version: ${why}.`,
  };
}

/**
 * A clear verdict never stands over a path the pass was told to read and did
 * not: the pass listed it in `omitted`, or read nothing at all. The answer
 * then becomes blocked, naming what was not read.
 */
export function holdUnread(
  review: ValidationReview,
  assigned: PassAssignment,
  mustRead: readonly string[],
  reads: number,
): ValidationReview {
  if (review.code !== "clear" || mustRead.length === 0) return review;
  const left = mustRead.filter((path) => review.omitted.some((entry) => entry.includes(path)));
  const unread = reads === 0 ? mustRead : left;
  if (unread.length === 0) return review;
  return blockedPass(
    assigned,
    // i18n-exempt: host record text served to the review, stays English
    `${unread.length} path${unread.length === 1 ? "" : "s"} named for the pass to read ${unread.length === 1 ? "was" : "were"} not read`,
    unread,
  );
}
