import { REVIEW_PASS_POLICY } from "@shared/reviewDepth";
import type { SessionBinding, SessionSpec, ThinkingLevel } from "./session";

const LEVELS: readonly ThinkingLevel[] = ["low", "medium", "high", "xhigh", "max"];

/** The level a pass opens at: the level's own choice, never above `REVIEW_PASS_POLICY.maxReasoning`. */
export function reviewPassLevel(chosen: ThinkingLevel | "off"): ThinkingLevel | "off" {
  if (chosen === "off") return chosen;
  const cap = LEVELS.indexOf(REVIEW_PASS_POLICY.maxReasoning);
  return LEVELS.indexOf(chosen) > cap ? REVIEW_PASS_POLICY.maxReasoning : chosen;
}

/**
 * The review-pass role (docs/review-pass.md): one bounded read of a change by
 * a session that can only read. Its reach is the fenced reader's - read,
 * grep and ls inside the review's working copy at the reviewed commit, plus
 * `readRoots` for the builder's evidence on a proof read - with no shell, no
 * app tool and no skill listing. The base prompt is the pass's own few
 * lines followed by the person's own instruction file (`ReviewPasses.open`
 * serves it as text, since a fenced session reads no skill outside its
 * working copy); the project's comes from the working copy itself. Every pass opens
 * a new conversation (`fresh`): a fix round, a proof read or an answer is
 * another pass, never a resumed one.
 */
export function reviewPassSessionSpec(input: {
  machine: string;
  owner: string;
  /** The review's working copy, checked out at the reviewed commit. */
  cwd: string;
  binding: SessionBinding;
  model?: { provider: string; id: string };
  level: ThinkingLevel | "off";
  instruction: string;
  /** A folder of its own for this pass's record. */
  recordDir: string;
  readRoots?: readonly string[];
}): SessionSpec {
  return {
    machine: input.machine,
    owner: input.owner,
    cwd: input.cwd,
    binding: input.binding,
    ...(input.model ? { model: input.model } : {}),
    thinking: { level: reviewPassLevel(input.level) },
    instructions: { base: input.instruction },
    builtins: "coding",
    fenced: true,
    ...(input.readRoots?.length ? { readRoots: input.readRoots } : {}),
    noRepositorySkills: true,
    noClaudePluginSkills: true,
    personalResources: false,
    tools: [],
    shape: { turns: "rolling", record: { dir: input.recordDir, fresh: true } },
    bounds: {
      request: { maxModelTurns: REVIEW_PASS_POLICY.maxModelTurns, retries: 1 },
    },
  };
}
