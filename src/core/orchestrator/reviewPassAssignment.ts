import { REVIEW_PASS_POLICY } from "@shared/reviewDepth";
import { type ReviewFinding, renderFinding } from "@shared/rigor";
import type { ReviewDiffFile } from "../workspace/reviewDiff";
import {
  REVIEW_VERDICT_RULES,
  type ReviewBriefFacts,
  type ReviewBriefPartKey,
  type reviewBriefParts,
} from "./reviewBrief";

type BuiltBrief = ReturnType<typeof reviewBriefParts>;

// i18n-exempt: served to the review pass, stays English
const REVIEW_PASS_OPENING = "You are one review pass, not a worker";

/**
 * The pass's base prompt: a few lines on what it can reach and how it ends.
 * The rules of judgment ride its assignment (`renderPassAssignment`), so the
 * prompt names none of them.
 */
export function reviewPassInstruction(cwd: string, maxModelTurns: number): string {
  // i18n-exempt: served to the review pass, stays English
  return [
    `${REVIEW_PASS_OPENING}: you read one change and answer once. Your working copy is ${cwd}, checked out at the commit under review. You have read, grep and ls inside it and nothing else: no shell, no tools, no web. Change nothing and run nothing.`,
    `The assignment below carries the user's words, the diff the host read and the rules of the verdict. Read more of the working copy only where a finding turns on it: callers, tests and invariants the diff does not show. You have at most ${maxModelTurns} model requests, so read what matters first and answer before you run out. An answer cut off by that limit counts as no verdict.`,
    "End with one JSON object and nothing after it, as the assignment's last section says.",
  ].join("\n");
}

const AFTER_DIFF_KEYS: readonly ReviewBriefPartKey[] = [
  "honor",
  "history",
  "allowed",
  "validationRules",
  "pushCondition",
  "validation",
  "proofFiles",
  "report",
  "evidence",
  "captainCard",
  "steps",
  "delivery",
  "repair",
];

function diffLines(
  diff: ReviewDiffFile[] | null,
  facts: ReviewBriefFacts,
): { lines: string[]; mustRead: string[] } {
  const checklist = facts.changedFiles ?? [];
  if (diff === null) {
    const shown = checklist.slice(0, REVIEW_PASS_POLICY.maxNamedPaths);
    return {
      // i18n-exempt: served to the review pass, stays English
      lines: [
        "The host could not read this change's diff, so no patch is carried. Read each path below in the working copy, which holds the version under review; you cannot see what it changed there, so judge what it does now against the user's words.",
        ...shown.map((path) => `- ${JSON.stringify(path)}`),
        ...(checklist.length > shown.length
          ? [`- and ${checklist.length - shown.length} more in the changed-file checklist`]
          : []),
      ],
      mustRead: shown,
    };
  }
  const patches = diff.filter((file) => file.patch !== undefined);
  const generated = diff.filter(
    (file) => file.named === "generated" || file.named === "translation",
  );
  const sized = diff
    .filter((file) => file.named === "size")
    .slice(0, REVIEW_PASS_POLICY.maxNamedPaths);
  // i18n-exempt: served to the review pass, stays English
  return {
    lines: [
      `The diff the host read at ${facts.headSha}, ${patches.length} of ${diff.length} paths with their patches:`,
      ...patches.map((file) => file.patch as string),
      ...(generated.length
        ? [
            "Named without their text, since a generated file or a translation follows from its source: read one only where a finding turns on it.",
            ...generated.map((file) => `- ${JSON.stringify(file.path)} (${file.named})`),
          ]
        : []),
      ...(sized.length
        ? [
            "Named for you to read: their patches are past the size the host carries. Read each in the working copy before you clear the change, and list in omitted any you did not.",
            ...sized.map((file) => `- ${JSON.stringify(file.path)}`),
          ]
        : []),
    ],
    mustRead: sized.map((file) => file.path),
  };
}

function answerRules(facts: ReviewBriefFacts): string[] {
  // i18n-exempt: served to the review pass, stays English
  return [
    `Your answer is one JSON object, with no fence and no text around it, of this shape: {"code": "clear" | "findings" | "blocked", "findings": [{"id", "severity", "file", "line", "text", "action"}], "risk": {"level": "low" | "medium" | "high", "why"}, "coverage": "complete" | "missing", "coverageReason", "effects": [], "omitted": [], "verdict": "go" | "no-go" | "inconclusive" | "no-surface", "reason"}. The host sets kind, head ${facts.headSha} and the evidence revision itself, so leave them out. omitted lists each path or scenario you did not read or judge, in a few words; a path named above for you to read that you did not read goes there, and code is then never clear.`,
    REVIEW_VERDICT_RULES,
    "",
  ];
}

/**
 * The assignment one review pass is given, built by the host from the same
 * parts a worker reviewer's brief is (`reviewBriefParts`) with the diff in
 * place of the instruction to fetch it. Every pass is a new conversation, so
 * each carries the whole of it: the user's words and goal, the reviewer's
 * rules, the checklist, the answer's rules, what was honored and decided and
 * the live-proof rules and record. A pass after an earlier read is given the
 * diff since that read and the findings the read recorded, and the host's
 * standing notes (`notes`: directions and lane rows) ride every pass.
 * `mustRead` is each path or file the assignment names for the pass to read.
 */
export function renderPassAssignment(input: {
  built: BuiltBrief;
  facts: ReviewBriefFacts;
  diff: ReviewDiffFile[] | null;
  /** The version an earlier recorded read judged and the findings it recorded; the diff is against it. */
  since?: { head: string; findings?: readonly ReviewFinding[] };
  /** The host's standing directions and rows for this turn, as the turn composed them. */
  notes?: string;
}): { text: string; mustRead: string[] } {
  const { built, facts } = input;
  const part = (key: ReviewBriefPartKey) =>
    built.parts.find((entry) => entry.key === key)?.lines ?? [];
  const diff = diffLines(input.diff, facts);
  const lines: string[] = [...part("words"), ...part("goal")];
  if (input.notes?.trim()) lines.push(input.notes.trim(), "");
  lines.push(...part("instruction"), "");
  if (input.since) {
    lines.push(
      // i18n-exempt: served to the review pass, stays English
      `An earlier pass read this change at ${input.since.head}, and nothing of its conversation carries over. The diff below is only what changed since that version; the checklist and rules cover the whole change.`,
    );
    if (input.since.findings?.length)
      lines.push(
        // i18n-exempt: served to the review pass, stays English
        "The findings that pass recorded. Check whether each is fixed at this version, and report one that is not again. A finding for the captain stays open under its id until the history shows the captain's answer, which then governs it:",
        ...input.since.findings.map((finding) => `- ${renderFinding(finding)}`),
      );
    lines.push("");
  }
  lines.push(...part("scope"), ...part("outgrown"), ...part("coverage"), ...part("checklist"));
  lines.push(...diff.lines, "");
  for (const key of AFTER_DIFF_KEYS) lines.push(...part(key));
  const named = [
    ...(facts.proofFiles ?? []).map((entry) => entry.file),
    ...(facts.captainCard?.file ? [facts.captainCard.file] : []),
  ];
  lines.push(...answerRules(facts));
  return { text: lines.join("\n"), mustRead: [...diff.mustRead, ...named] };
}
