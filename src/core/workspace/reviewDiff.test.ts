import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { git } from "./git";
import { readReviewDiff } from "./reviewDiff";

// Requirement 2: generated files and translations go by name; a patch past a cap is named to read.
it("carries small patches, names generated and translated files, and names a path past its cap", async () => {
  const repo = scratchDir("infinitary-review-diff-");
  await git(repo, ["init", "-b", "main"]);
  await git(repo, ["config", "user.email", "a@example.com"]);
  await git(repo, ["config", "user.name", "a"]);
  mkdirSync(join(repo, "locales"));
  writeFileSync(join(repo, "a.ts"), "export const a = 1;\n");
  await git(repo, ["add", "--all"]);
  await git(repo, ["commit", "-m", "base"]);
  const base = await git(repo, ["rev-parse", "HEAD"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 2;\n");
  writeFileSync(join(repo, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  writeFileSync(join(repo, "locales", "de.json"), '{"hello":"hallo"}\n');
  writeFileSync(join(repo, "big.ts"), `${"export const big = 0;\n".repeat(400)}`);
  await git(repo, ["add", "--all"]);
  await git(repo, ["commit", "-m", "change"]);
  const head = await git(repo, ["rev-parse", "HEAD"]);
  const paths = ["a.ts", "pnpm-lock.yaml", "locales/de.json", "big.ts"];

  const files = await readReviewDiff(repo, [`${base}...${head}`], paths, {
    total: 10_000,
    file: 1_000,
  });

  expect(files.map((file) => [file.path, file.named])).toEqual([
    ["a.ts", undefined],
    ["pnpm-lock.yaml", "generated"],
    ["locales/de.json", "translation"],
    ["big.ts", "size"],
  ]);
  expect(files[0]?.patch).toContain("+export const a = 2;");
  expect(files[1]?.patch).toBeUndefined();

  const since = await readReviewDiff(repo, [base, head], ["a.ts"], { total: 10_000, file: 1_000 });
  expect(since[0]?.patch).toContain("-export const a = 1;");
});
