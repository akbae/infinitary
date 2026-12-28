import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DescriptionCheck } from "@shared/descriptionCheck";
import { Runbooks } from "../../src/core/runbooks/runbooks";
import { openInMemoryDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { scratchDir } from "./scratchDirs";

/**
 * A personal runbook a person might write to publish descriptions in a house
 * shape: its one template, and nothing else the app reads.
 */
export function descriptionRunbooks(
  template?: string,
  check?: DescriptionCheck,
): { books: Runbooks; personal: string } {
  const personal = scratchDir("infinitary-description-runbooks-");
  if (template !== undefined) {
    const root = join(personal, "house-description");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "runbook.json"),
      JSON.stringify({
        id: "house-description",
        name: "House description",
        description: "Publish a description in the house shape.",
        author: "You",
        version: "1.0.0",
        descriptionTemplate: { template: "description.md", ...(check ? { check } : {}) },
      }),
    );
    writeFileSync(join(root, "description.md"), template);
  }
  const books = new Runbooks(
    join(process.cwd(), "resources/runbooks"),
    new SettingsStore(openInMemoryDatabase()),
    () => [],
    personal,
  );
  return { books, personal };
}
