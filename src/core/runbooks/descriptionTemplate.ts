import type { DescriptionTemplateSource } from "@shared/changePresentation";
import type { DescriptionCheck } from "@shared/descriptionCheck";
import type { RunbookManifest } from "@shared/runbooks";
import { checkPartials, parseSectionTemplate, type SectionTemplate } from "@shared/sectionFill";
import { folderFiles } from "./cardSections";

/** A runbook's description template, read and checked: what draws a story's pull request description. */
export type DescriptionTemplateDefinition = {
  template: SectionTemplate;
  partials: ReadonlyMap<string, SectionTemplate>;
  /** The files' text as read, kept with each publication so an accepted repair republishes the words it approved. */
  source: DescriptionTemplateSource;
  /** What the runbook says the description sent must hold; none from a publication's kept text. */
  check?: DescriptionCheck;
};

/** Raw tags draw only what the host has already escaped: the story's pictures. */
const RAW_NAMES = ["pictures"];

function parse(text: string, where: string): SectionTemplate {
  try {
    return parseSectionTemplate(text, { raw: RAW_NAMES });
  } catch (error) {
    // i18n-exempt: a runbook author's file problem
    throw new Error(`${where}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** A template from its kept text, as a publication retained it. */
export function descriptionTemplateFromSource(
  source: DescriptionTemplateSource,
): DescriptionTemplateDefinition {
  return {
    // i18n-exempt: names the file in a runbook author's file problem
    template: parse(source.template, "The description template"),
    partials: new Map(
      Object.entries(source.partials).map(([name, text]) => [
        name,
        // i18n-exempt: names the file in a runbook author's file problem
        parse(text, "The description template's partial"),
      ]),
    ),
    source,
  };
}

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
  // An editor's final newline is not part of the template: a partial draws inside a line.
  const text = (file: string, what: string) => files.text(file, what).replace(/\r?\n$/, "");
  // i18n-exempt: names the file in a runbook author's file problem
  const main = text(declared.template, "The description template");
  const partials = Object.fromEntries(
    Object.entries(declared.partials ?? {}).map(([name, file]) => [
      name,
      // i18n-exempt: names the file in a runbook author's file problem
      text(file, "The description template's partial"),
    ]),
  );
  // i18n-exempt: names the file in a runbook author's file problem
  const definition = {
    template: parse(main, `The description template ${declared.template}`),
    partials: new Map(
      Object.entries(partials).map(([name, body]) => [
        name,
        // i18n-exempt: names the file in a runbook author's file problem
        parse(body, `The description template's partial ${name}`),
      ]),
    ),
    source: { template: main, partials },
    ...(declared.check ? { check: declared.check } : {}),
  };
  try {
    checkPartials([definition.template], definition.partials);
  } catch (error) {
    // i18n-exempt: a runbook author's file problem
    throw new Error(
      `The description template: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return definition;
}

/** A story may hold no checked rows only under a block its description check declares with excludes. */
export function refuseNoCheckedFacts(
  check: DescriptionCheck | undefined,
  story: { version: number; checked?: unknown[]; projectText: string },
): void {
  if (story.version !== 2 || story.checked?.length) return;
  if (
    check?.blocks?.some(
      (block) => block.excludes?.length && story.projectText.includes(block.start),
    )
  )
    return;
  // i18n-exempt: served to the crewmate as a tool refusal
  throw new Error(
    "A new story needs checked facts, unless its projectText holds a block its project's description check declares with excludes.",
  );
}
