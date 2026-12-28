import { z } from "zod";

/** A generated block a description holds between two marker lines (docs/runbooks.md, "Description check"). */
const descriptionBlockSchema = z.strictObject({
  start: z.string().min(1).max(200),
  end: z.string().min(1).max(200),
  /** What each of its lines starts with; a block whose lines all do is left out of the measures. */
  shapes: z.array(z.string().min(1).max(40)).min(1).max(16).optional(),
  /** Phrases it may not hold, as whole words in any case. */
  refuses: z.array(z.string().min(1).max(80)).max(8).optional(),
  /** What its line of counts starts with: a count above zero needs a table row under a header. */
  counts: z.string().min(1).max(40).optional(),
  /** Headings the description may not hold beside it. */
  excludes: z.array(z.string().min(1).max(80)).max(8).optional(),
});

/**
 * What a runbook says the description sent to the project's host must hold
 * (docs/runbooks.md, "Description check"), read against the exact text
 * before any write.
 */
export const descriptionCheckSchema = z.strictObject({
  /** The most characters of prose outside the story's project text. */
  prose: z.number().int().positive().optional(),
  /** The most characters in all outside the story's project text. */
  body: z.number().int().positive().optional(),
  /**
   * The story's project text stands exactly once, and each mark as often as
   * that text holds it, so an earlier project text left behind is found.
   */
  projectText: z
    .strictObject({ marks: z.array(z.string().min(1).max(200)).max(8).optional() })
    .optional(),
  blocks: z.array(descriptionBlockSchema).max(4).optional(),
});
export type DescriptionCheck = z.infer<typeof descriptionCheckSchema>;
