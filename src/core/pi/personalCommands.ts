import { loadSkillsFromDir } from "@earendil-works/pi-coding-agent";
import { FEEDBACK_WORD } from "@shared/feedback";
import { SKILL_DESCRIPTION_MAX, type SkillCommand } from "@shared/skillCommand";
import { readEnabledClaudePlugins } from "../claude/claudePlugins";
import { personalResources } from "../session/personalResources";

/**
 * The skills a captain can run by typing `/name` (docs/personal-resources.md,
 * "Skill commands"): the personal and plugin skills a new worker reads, each
 * with its SKILL.md description, and none while Global instructions and
 * skills is off or a policy turns it off.
 */
export async function personalCommands(options: {
  enabled: () => boolean;
  noPlugins: () => boolean;
  home?: string;
}): Promise<SkillCommand[]> {
  if (!options.enabled()) return [];
  const read = personalResources(
    options.home,
    new Set(),
    options.noPlugins() ? { none: true } : { enabled: await readEnabledClaudePlugins() },
  );
  const folders = [...read.skills, ...read.plugins.flatMap((plugin) => plugin.skills)];
  return folders.flatMap((folder) => {
    if (`/${folder.name.toLowerCase()}` === FEEDBACK_WORD) return [];
    const skill = loadSkillsFromDir({ dir: folder.dir, source: "user" }).skills[0];
    return [
      {
        name: folder.name,
        description: (skill?.description ?? "").slice(0, SKILL_DESCRIPTION_MAX),
      },
    ];
  });
}
