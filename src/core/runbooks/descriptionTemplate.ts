import type { RunbookManifest } from "@shared/runbooks";
import { checkPartials, type SectionTemplate } from "@shared/sectionFill";
import { folderFiles, template } from "./cardSections";

/** A runbook's description template, read and checked: what draws a story's pull request description. */
export type DescriptionTemplateDefinition = {
  template: SectionTemplate;
  partials: ReadonlyMap<string, SectionTemplate>;
};

/**
 * The template a runbook declares (`descriptionTemplate`), its tags known and
 * its partials present and free of loops; a problem names the file and makes
 * the runbook invalid. Undefined when the runbook declares none.
 */
export function readDescriptionTemplate(
  root: string,
  manifest: Pick<RunbookManifest, "descriptionTemplate">,
): DescriptionTemplateDefinition | undefined {
  const declared = manifest.descriptionTemplate;
  if (!declared) return undefined;
  const files = folderFiles(root);
  // i18n-exempt: names the file in a runbook author's file problem
  const main = template(files, declared.template, "The description template", true);
  const partials = new Map(
    Object.entries(declared.partials ?? {}).map(([name, file]) => [
      name,
      // i18n-exempt: names the file in a runbook author's file problem
      template(files, file, "The description template's partial", true),
    ]),
  );
  try {
    checkPartials([main], partials);
  } catch (error) {
    // i18n-exempt: a runbook author's file problem
    throw new Error(
      `The description template: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return { template: main, partials };
}
