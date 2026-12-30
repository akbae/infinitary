import { z } from "zod";
import type { Rigor } from "./rigor";

/**
 * How deep an independent review reads (docs/review-pass.md): `pass` is one
 * bounded, read-only model pass the host assigns and records; `session` is
 * a full worker session with a shell, as every review was before the pass.
 */
export const reviewDepthSchema = z.enum(["pass", "session"]);
export type ReviewDepth = z.infer<typeof reviewDepthSchema>;

/**
 * The review pass's policy data. `depthByCare` is the captain's answer to
 * the plan card's careful_depth question ("One pass for every change. A full
 * session only when you ask."): a Default-care change always passes, and a
 * Careful one passes unless the ask names `session`.
 */
export const REVIEW_PASS_POLICY = {
  depthByCare: { quick: "pass", standard: "pass", reviewed: "pass" } as const satisfies Record<
    Rigor,
    ReviewDepth
  >,
  /** Model requests one pass may make before it must answer. */
  maxModelTurns: 12,
  /** The highest reasoning level a pass opens at, whatever its level chose. */
  maxReasoning: "high",
  /** Diff text the assignment carries whole; a path's diff past `fileBytes`, or the total past `totalBytes`, is named for the pass to read. */
  diffBytes: { total: 120_000, file: 24_000 },
  /** Paths the assignment names for the pass to read before it may clear. */
  maxNamedPaths: 200,
} as const;

/** The depth a review opens at when its commission names none. */
export function reviewDepthFor(care: Rigor): ReviewDepth {
  return REVIEW_PASS_POLICY.depthByCare[care];
}

/**
 * A review at depth pass keeps no conversation: every turn opens a new pass
 * from the review's own record, so a missing saved conversation is no reason
 * to refuse a steer or a resume.
 */
export function opensWithoutConversation(record: {
  shape?: { kind?: string; review_depth?: ReviewDepth } | null;
}): boolean {
  return record.shape?.kind === "review" && record.shape?.review_depth === "pass";
}

const GENERATED = [
  /(^|\/)[^/]*\.generated\.[^/]+$/,
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|go\.sum|Podfile\.lock)$/,
  /\.(min\.js|min\.css|snap|map)$/,
  /(^|\/)(generated|dist)\//,
];
const TRANSLATION = [
  /(^|\/)(translations|locales?)\//,
  /(^|\/)values-[^/]+\/strings\.xml$/,
  /(^|\/)[^/]+\.lproj\//,
  /\.(po|xlf|xliff)$/,
];

/**
 * Why a path's diff is named in a review pass's assignment instead of
 * carried: a generated file or a translation catalog is read by its name,
 * never as text, because its source is the change.
 */
export function reviewPathKind(path: string): "generated" | "translation" | undefined {
  if (GENERATED.some((pattern) => pattern.test(path))) return "generated";
  if (TRANSLATION.some((pattern) => pattern.test(path))) return "translation";
  return undefined;
}
