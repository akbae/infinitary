import { z } from "zod";
import { FEEDBACK_WORD } from "./feedback";

export const SKILL_DESCRIPTION_MAX = 1536;

export const skillCommandSchema = z.object({ name: z.string(), description: z.string() });
/** One of the captain's own skills, runnable by typing `/name` first (docs/composer.md, "Skill commands"). */
export type SkillCommand = z.infer<typeof skillCommandSchema>;

const FIRST_WORD = /^\s*\/([^\s/]+)(?=\s|$)/;

/** The word after the leading slash of a message's first word, as typed; undefined when the first word is no command. */
export function typedCommandWord(text: string): string | undefined {
  return FIRST_WORD.exec(text)?.[1];
}

/** The listed command a message's first word names, in any letter case; `/feedback` keeps its own name. */
export function skillRequestOf(
  text: string | null | undefined,
  commands: readonly SkillCommand[],
): SkillCommand | undefined {
  const word = typeof text === "string" ? typedCommandWord(text)?.toLowerCase() : undefined;
  if (word === undefined || `/${word}` === FEEDBACK_WORD) return undefined;
  return commands.find((command) => command.name.toLowerCase() === word);
}

/** The commands whose names begin with what is typed after the slash, in list order. */
export function matchingCommands(text: string, commands: readonly SkillCommand[]): SkillCommand[] {
  const typed = /^\s*\/(\S*)$/.exec(text.split("\n")[0] ?? "")?.[1]?.toLowerCase();
  if (typed === undefined || text.includes("\n")) return [];
  return commands.filter((command) => command.name.toLowerCase().startsWith(typed));
}
