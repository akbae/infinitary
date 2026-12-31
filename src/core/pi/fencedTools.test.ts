import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { fencedPiReadTools } from "./fencedTools";

const VIEWABLE = join(__dirname, "../../../tests/fixtures/viewable");

describe("an unsafe data reader's fenced read", () => {
  // INF-7203: the fenced read gave Pi no image detection, so a picture in the
  // working copy reached the reader as its raw bytes in text.
  it.each([
    { file: "moving-box.png", mimeType: "image/png" },
    { file: "moving-box.jpg", mimeType: "image/jpeg" },
  ])("reads $file in its working copy as an image", async ({ file, mimeType }) => {
    const cwd = scratchDir("fm-fenced-image-");
    copyFileSync(join(VIEWABLE, file), join(cwd, file));
    const read = fencedPiReadTools(cwd).find((tool) => tool.name === "read") as ToolDefinition;

    const result = await read.execute(
      "call-1",
      { path: file },
      undefined,
      undefined,
      undefined as never,
    );

    expect(result.content).toEqual([
      { type: "text", text: `Read image file [${mimeType}]` },
      { type: "image", mimeType, data: readFileSync(join(VIEWABLE, file)).toString("base64") },
    ]);
  });
});

// The captain's words: "a full worker session probably isn't necessary". A review pass reads the
// builder's evidence folder through the same fence (docs/review-pass.md).
describe("a review pass's fenced read with a read root", () => {
  it("reads a file in the root and refuses one outside the working copy and the root", async () => {
    const cwd = scratchDir("fm-fenced-cwd-");
    const root = scratchDir("fm-fenced-root-");
    const outside = scratchDir("fm-fenced-outside-");
    writeFileSync(join(root, "evidence.txt"), "kept proof");
    writeFileSync(join(outside, "secret.txt"), "not for the pass");
    const read = fencedPiReadTools(cwd, [root]).find(
      (tool) => tool.name === "read",
    ) as ToolDefinition;
    const run = (path: string) =>
      read.execute("call-1", { path }, undefined, undefined, undefined as never);

    const inside = await run(join(root, "evidence.txt"));
    expect(inside.content).toEqual([{ type: "text", text: "kept proof" }]);
    await expect(run(join(outside, "secret.txt"))).rejects.toThrow();
    const bare = fencedPiReadTools(cwd).find((tool) => tool.name === "read") as ToolDefinition;
    await expect(
      bare.execute(
        "call-2",
        { path: join(root, "evidence.txt") },
        undefined,
        undefined,
        undefined as never,
      ),
    ).rejects.toThrow();
  });
});
