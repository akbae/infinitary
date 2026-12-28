import type { DescriptionCheck } from "@shared/descriptionCheck";
import { describe, expect, it } from "vitest";
import { checkDescription } from "./descriptionCheck";

/**
 * INFI-43, the captain's choice "Yes, check the final text in Infinitary": the description about
 * to be sent is held to the limits, the project text and the block rules its runbook declares.
 */
const MAP = [
  "Orders that fail payment are retried once before the customer is told.",
  "",
  "```mermaid",
  "flowchart TB",
  "  checkout --> payment",
  "  payment --> retry",
  "```",
  "",
  "**Questions you may have**",
  "",
  "1. **Why one retry?** A second failure is almost always a declined card.",
].join("\n");
const STORY = [
  "A failed payment is retried once before the customer sees an error\\.",
  "",
  "### Verification",
  "",
  "| Concern | How tested | Result |",
  "| --- | --- | --- |",
  "| A declined card | Paid with the bank's declined test card | One retry, then the message |",
  "",
  "Not verified here: a bank outage\\.",
  "",
  "<details>",
  "<summary>Log</summary>",
  "",
  "The retry ran 2 seconds after the first attempt.",
  "",
  "</details>",
  "",
  "```",
  "retry: attempt 2 of 2",
  "```",
  "",
  "- [The retry design](https://example.com/retry)",
].join("\n");
const SENTENCE = "A failed payment is retried once before the customer sees an error\\.";
const BLOCK = [
  "<!-- case-review:start -->",
  "#### Case review",
  "",
  "base origin/main (6f51af6), head 5bb2648: 0 new, 1 changed, 0 removed",
  "",
  "<details>",
  "<summary>payment.retry: 0 new, 1 changed, 0 removed</summary>",
  "",
  "| Case | Input | Expected | Result |",
  "| --- | --- | --- | --- |",
  "| **declined-card** changed | A card the bank declines | One retry, then a message | pass |",
  "",
  "</details>",
  "",
  "<!-- case-review:end -->",
].join("\n");
const CASES = {
  start: "<!-- case-review:start -->",
  end: "<!-- case-review:end -->",
  shapes: ["|", "####", "base ", "<details", "</details", "<summary"],
  refuses: ["not run"],
  counts: "base ",
  excludes: ["Verification"],
};

const refusal = (check: DescriptionCheck, body: string, projectText?: string) => {
  try {
    checkDescription(check, body, projectText, "pull request");
  } catch (error) {
    return String(error);
  }
  return "";
};

describe("a description's prose and body limits", () => {
  // The story's two sentences are 103 characters of prose and the story 445 in all, as the
  // mr-prose-budget hook counts the same text: its table, fold, code, heading and link are free.
  it("counts the description outside the project text, leaving out what is not prose", () => {
    const body = `${MAP}\n\n${STORY}`;
    expect(refusal({ prose: 103, body: 445 }, body, MAP)).toBe("");
    expect(refusal({ prose: 102 }, body, MAP)).toContain(
      "103 characters of prose outside the story's project text, over the limit of 102",
    );
    expect(refusal({ body: 444 }, body, MAP)).toContain(
      "445 characters outside the story's project text, over the limit of 444",
    );
  });

  it("leaves a generated block out of both counts only while every line keeps its shape", () => {
    const { start, end, shapes } = CASES;
    const check = { prose: 103, body: 445, blocks: [{ start, end, shapes }] };
    expect(refusal(check, `${STORY}\n\n${BLOCK}`)).toBe("");
    // A sentence in place of the block's heading makes the hook count the block whole: 254 and 840.
    const edited = BLOCK.replace("#### Case review", "Cases were reviewed by hand.");
    const said = refusal(check, `${STORY}\n\n${edited}`);
    expect(said).toContain("254 characters of prose");
    expect(said).toContain("840 characters outside");
  });

  // INFI-61, the ask that a description is refused only for its own words: the before and
  // after table the app draws from a story's views is a table, and the sentence after it counts.
  it("reads the picture table between <table> and </table> as no prose", () => {
    const picture = (file: string, alt: string) =>
      `<a href="/uploads/${file}"><img src="/uploads/${file}" alt="${alt}" width="320"></a>`;
    const table = [
      '<table><tr><th>Before</th><th>After</th></tr><tr><td width="50%">',
      picture("000000000001aaaaaaaaaaaaaaaaaaaa/picture.png", "The filter cleared by a reload"),
      '</td><td width="50%">',
      picture("000000000002aaaaaaaaaaaaaaaaaaaa/picture.png", "The filter kept by a reload"),
      "</td></tr></table>",
    ].join("\n\n");
    const body = `### Settings\n\n${table}\n\nThe filter stays after a reload.`;
    expect(refusal({ prose: 32 }, body)).toBe("");
    expect(refusal({ prose: 31 }, body)).toContain("32 characters of prose");
  });

  it("reads a line that is one link as no prose, and a sentence holding a link as prose", () => {
    expect(refusal({ prose: 1 }, "![A chart](https://example.com/chart.png)")).toBe("");
    expect(refusal({ prose: 1 }, "* [![Build](https://example.com/b.svg)")).toBe("");
    expect(refusal({ prose: 1 }, "See [the design](https://example.com/retry) first.")).toContain(
      "50 characters of prose",
    );
  });
});

describe("a description's project text", () => {
  const once = { projectText: { marks: ["**Questions you may have**"] } };
  const older = MAP.replace("retried once", "retried twice");

  it("stands exactly once", () => {
    expect(refusal(once, `${MAP}\n\n${SENTENCE}`, MAP)).toBe("");
    expect(refusal(once, `${older}\n\n${SENTENCE}`, MAP)).toContain(
      "The story's project text would not stand in it.",
    );
    expect(refusal(once, `${MAP}\n\n${SENTENCE}\n\n${MAP}`, MAP)).toContain(
      "would stand in it 2 times",
    );
  });

  it("finds an earlier project text left beside the current one by its mark", () => {
    expect(refusal(once, `${MAP}\n\n${older}\n\n${SENTENCE}`, MAP)).toContain(
      '"**Questions you may have**" would stand in it 2 times, and the story\'s project text holds it 1 times',
    );
  });

  it("stands once where the host keeps a slash line escaped", () => {
    const text = `${MAP}\n/label reviewed`;
    expect(refusal(once, `${MAP}\n\\/label reviewed\n\n${SENTENCE}`, text)).toBe("");
  });
});

describe("a description's generated block", () => {
  const check = { blocks: [CASES] };
  const body = (block: string, story = SENTENCE) => `${MAP}\n\n${block}\n\n${story}`;

  it("passes as generated, and with no changes counted and no row", () => {
    expect(refusal(check, body(BLOCK))).toBe("");
    const none = BLOCK.split("\n").slice(0, 4).join("\n").replaceAll("1 changed", "0 changed");
    expect(refusal(check, body(`${none}\n\n<!-- case-review:end -->`))).toBe("");
  });

  it("refuses a case that was not run, whatever its case, and not a longer word holding it", () => {
    expect(refusal(check, body(BLOCK.replace("| pass |", "| Not run |")))).toContain(
      'holds "not run"',
    );
    expect(refusal(check, body(BLOCK.replace("| pass |", "| cannot run twice |")))).toBe("");
  });

  it("refuses counted changes with no row beneath the table's header, and a missing count line", () => {
    const rows = BLOCK.split("\n").filter((line) => !line.startsWith("| **declined-card**"));
    expect(refusal(check, body(rows.join("\n")))).toContain(
      "counts changes and holds no table row for them",
    );
    const uncounted = BLOCK.split("\n").filter((line) => !line.startsWith("base "));
    expect(refusal(check, body(uncounted.join("\n")))).toContain(
      'holds no line starting with "base " that counts what changed',
    );
  });

  it("refuses a Verification heading beside the block, in the story or the words around it", () => {
    expect(refusal(check, body(BLOCK, STORY))).toContain(
      "A Verification heading would stand beside the block",
    );
    expect(refusal(check, body(`**Verification**\n\n${BLOCK}`))).toContain(
      "A Verification heading would stand beside the block",
    );
    expect(refusal(check, body(BLOCK, "Verification ran on the seeded account\\."))).toBe("");
  });
});
