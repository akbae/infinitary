import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { outsideWorkingCopy } from "./fencedReads";

// The review pass's fence (docs/review-pass.md): the working copy plus the builder's evidence folder, nothing else.
function folders() {
  const base = scratchDir("infinitary-fence-roots-");
  const copy = join(base, "copy");
  const evidence = join(base, "nested", "evidence");
  const other = join(base, "other");
  for (const dir of [copy, evidence, other]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(evidence, "run.txt"), "ok");
  writeFileSync(join(other, "secret.txt"), "no");
  return { copy, evidence, other };
}

it("reads an evidence folder named as a root and nothing beside it", () => {
  const { copy, evidence, other } = folders();
  expect(outsideWorkingCopy(copy, join(evidence, "run.txt"), [evidence])).toBeUndefined();
  expect(outsideWorkingCopy(copy, join(evidence, "run.txt"))).toBeDefined();
  expect(outsideWorkingCopy(copy, join(other, "secret.txt"), [evidence])).toBeDefined();
});

it("resolves a relative path from the working copy, so a root cannot be reached by a sibling's name", () => {
  const { copy, evidence } = folders();
  expect(outsideWorkingCopy(copy, "../nested/evidence/run.txt", [evidence])).toBeUndefined();
  expect(outsideWorkingCopy(copy, "../evidence/run.txt", [evidence])).toBeDefined();
  expect(outsideWorkingCopy(copy, "../other/secret.txt", [evidence])).toBeDefined();
});
