import { reviewPathKind } from "@shared/reviewDepth";
import { git } from "./git";

/** One changed path of a review's diff: its patch, or why only its name is carried. */
export type ReviewDiffFile = {
  path: string;
  patch?: string;
  /** Named, not carried: a generated file, a translation, or a patch past a size cap. */
  named?: "generated" | "translation" | "size";
};

/**
 * The diff a review pass is handed, file by file, in the checklist's order:
 * each path's patch while it fits `file` bytes and the running total fits
 * `total`; a generated file or translation is named without its text, and a
 * path past a cap is named for the pass to read in the working copy.
 * `range` is `base...head` (the change against its base) or `base head` (what
 * changed since a version already read).
 */
export async function readReviewDiff(
  repoDir: string,
  range: string[],
  paths: readonly string[],
  limits: { total: number; file: number },
): Promise<ReviewDiffFile[]> {
  const files: ReviewDiffFile[] = [];
  let used = 0;
  for (const path of paths) {
    const kind = reviewPathKind(path);
    if (kind) {
      files.push({ path, named: kind });
      continue;
    }
    if (used >= limits.total) {
      files.push({ path, named: "size" });
      continue;
    }
    const patch = await git(
      repoDir,
      ["diff", "--ignore-submodules=none", "--no-color", "--no-ext-diff", ...range, "--", path],
      { trim: false },
    ).catch(() => undefined);
    if (patch === undefined || patch.length > limits.file || used + patch.length > limits.total) {
      files.push({ path, named: "size" });
      continue;
    }
    used += patch.length;
    files.push({ path, patch });
  }
  return files;
}
