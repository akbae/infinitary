import type { DescriptionCheck } from "@shared/descriptionCheck";
import { servedNumber } from "@shared/i18n/format";
import { presentationLines } from "./presentation";
import { escapeQuickActionLines } from "./presentationText";

type Block = NonNullable<DescriptionCheck["blocks"]>[number];

const FENCE = "```";
const WORD = /[\p{L}\p{N}_]/u;
const count = (text: string, part: string) => text.split(part).length - 1;
const size = (text: string) => Array.from(text).length;

/** A line that is one Markdown link behind list or picture marks; read by hand so a long line costs its length once. */
function bareLink(line: string): boolean {
  let run = 0;
  while (run < line.length && "-*![".includes(line.charAt(run))) run += 1;
  const open = line.indexOf("[");
  if (open < 0 || (open >= run && line.slice(run, open).trim() !== "")) return false;
  const close = line.indexOf("]", open + 1);
  if (close <= open + 1 || line[close + 1] !== "(") return false;
  const end = line.indexOf(")", close + 2);
  return end > close + 2 && line.slice(end + 1).trim() === "";
}

/** The lines counted as prose: code, folds, tables, headings and bare links are not. */
function proseLines(text: string): string[] {
  const prose: string[] = [];
  let fence = false;
  let fold = false;
  let table = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith(FENCE)) fence = !fence;
    else if (fence) continue;
    else if (/^<details/i.test(line)) fold = true;
    else if (/^<\/details/i.test(line)) fold = false;
    else if (table || /^<table/i.test(line)) table = !/<\/table>/i.test(line);
    else if (!fold && line && !/^[|#]/.test(line) && !bareLink(line)) prose.push(line);
  }
  return prose;
}

/** Each stretch of `text` from a block's first marker line to its last, with what stands between. */
function blocksIn(text: string, block: Block): { at: number; end: number; inner: string }[] {
  const found: { at: number; end: number; inner: string }[] = [];
  for (let from = 0; ; ) {
    const at = text.indexOf(`${block.start}\n`, from);
    const inside = at + block.start.length + 1;
    const close = at < 0 ? -1 : text.indexOf(`\n${block.end}`, inside);
    if (close < 0) return found;
    from = close + 1 + block.end.length;
    found.push({ at, end: from, inner: text.slice(inside, close) });
  }
}

const shaped = (inner: string, shapes: readonly string[]) =>
  inner.split("\n").every((raw) => {
    const line = raw.trim().toLowerCase();
    return !line || shapes.some((shape) => line.startsWith(shape.toLowerCase()));
  });

/** Whether a table holds a row under its header: a table line after its first that is not the rule beneath it. */
function hasTableRow(inner: string): boolean {
  let run = 0;
  for (const raw of inner.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("|")) run = 0;
    else if (run++ > 0 && /[^|\s:-]/.test(line)) return true;
  }
  return false;
}

/** A line's words without the marks around them, so `### Verification` and `**Verification**` read alike. */
function bare(line: string): string {
  let from = 0;
  let to = line.length;
  while (from < to && !WORD.test(line.charAt(from))) from += 1;
  while (to > from && !WORD.test(line.charAt(to - 1))) to -= 1;
  return line.slice(from, to).toLowerCase();
}

const holdsPhrase = (text: string, phrase: string) =>
  new RegExp(
    `(?<![\\p{L}\\p{N}_])${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`,
    "iu",
  ).test(text);

// i18n-exempt: the reasons of a tool refusal served to the crewmate, each saying what passes
const SAYS = {
  prose: (held: number, limit: number) =>
    `It would hold ${servedNumber(held)} characters of prose outside the story's project text, over the limit of ${servedNumber(limit)}. Tables, folds, code, headings and lines that are one link are not counted: shorten the story's sentences or move detail into a table row.`,
  body: (held: number, limit: number) =>
    `It would hold ${servedNumber(held)} characters outside the story's project text, over the limit of ${servedNumber(limit)}. Shorten the story or the words around it.`,
  absent:
    "The story's project text would not stand in it. Pass around with from as the earlier text published there, whole, and to as the story's project text.",
  repeated: (stands: number) =>
    `The story's project text would stand in it ${stands} times, and it stands once. Take the other copy out with around.`,
  mark: (mark: string, stands: number, held: number) =>
    `"${mark}" would stand in it ${stands} times, and the story's project text holds it ${held} times, so an earlier project text is still there. Pass around with from as that earlier text, whole.`,
  block: ({ start, end }: Block) => `block between ${start} and ${end}`,
  phrase: (where: string, phrase: string) =>
    `The ${where} holds "${phrase}". Generate the block again so it does not.`,
  uncounted: (where: string, prefix: string) =>
    `The ${where} holds no line starting with "${prefix}" that counts what changed. Publish the generated block unedited.`,
  rowless: (where: string) =>
    `The ${where} counts changes and holds no table row for them. Generate the block again.`,
  heading: (where: string, heading: string) =>
    `A ${heading} heading would stand beside the ${where}, and the description carries none with that block. Leave out the story fields that draw it, or change the words around the story with around.`,
  refused: (change: string, problems: readonly string[]) =>
    `Nothing was sent: the ${change} description fails this project's description check.\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
};

function blockProblems(body: string, block: Block): string[] {
  const where = SAYS.block(block);
  return blocksIn(body, block).flatMap(({ at, end, inner }) => {
    const problems = (block.refuses ?? [])
      .filter((phrase) => holdsPhrase(body.slice(at, end), phrase))
      .map((phrase) => SAYS.phrase(where, phrase));
    if (block.counts) {
      const prefix = block.counts;
      const line = inner.split("\n").find((each) => each.trim().startsWith(prefix));
      const counts = line?.slice(line.lastIndexOf(":") + 1).match(/\d+/g);
      if (!counts) problems.push(SAYS.uncounted(where, prefix));
      else if (counts.some((each) => Number(each) > 0) && !hasTableRow(inner))
        problems.push(SAYS.rowless(where));
    }
    const outside = `${body.slice(0, at)}${body.slice(end)}`.split("\n").map(bare);
    for (const heading of block.excludes ?? [])
      if (outside.includes(heading.toLowerCase())) problems.push(SAYS.heading(where, heading));
    return problems;
  });
}

/**
 * Refuses a description that fails the check the project's runbook declares
 * (docs/runbooks.md, "Description check"), read against the exact text about
 * to be sent.
 */
export function checkDescription(
  check: DescriptionCheck | undefined,
  description: string,
  storyProjectText: string | undefined,
  change: string,
): void {
  if (!check) return;
  const body = presentationLines(description);
  const projectText = presentationLines(storyProjectText ?? "").trim();
  // A host that runs quick actions holds the words around the story with their slash lines escaped.
  const forms = [...new Set([projectText, escapeQuickActionLines(projectText)])].filter(Boolean);
  const problems: string[] = [];
  let measured = forms.reduce((text, form) => text.replace(form, () => ""), body);
  for (const block of check.blocks ?? [])
    for (const { at, end, inner } of blocksIn(measured, block).reverse())
      if (block.shapes && shaped(inner, block.shapes))
        measured = `${measured.slice(0, at)}${measured.slice(end)}`;
  const prose = size(proseLines(measured).join("\n"));
  const all = size(measured.trim());
  if (check.prose !== undefined && prose > check.prose)
    problems.push(SAYS.prose(prose, check.prose));
  if (check.body !== undefined && all > check.body) problems.push(SAYS.body(all, check.body));
  if (check.projectText) {
    const stands = forms.reduce((sum, form) => sum + count(body, form), 0);
    if (projectText && stands === 0) problems.push(SAYS.absent);
    if (stands > 1) problems.push(SAYS.repeated(stands));
    for (const mark of check.projectText.marks ?? [])
      if (count(body, mark) !== count(projectText, mark))
        problems.push(SAYS.mark(mark, count(body, mark), count(projectText, mark)));
  }
  for (const block of check.blocks ?? []) problems.push(...blockProblems(body, block));
  if (problems.length) throw new Error(SAYS.refused(change, problems));
}
