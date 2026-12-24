import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { arrange, TASK } from "../../../tests/helpers/changePresentationsHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { NO_MISTAKES_ATTESTATION_PREFIX } from "../forge";
import { readDescriptionTemplate } from "../runbooks/descriptionTemplate";

/**
 * SCR-446's approved plan, part description-template: the description a project's runbook
 * draws is what publishes beneath the story's project text, on opening and on refresh.
 */
const MANIFEST = { descriptionTemplate: { template: "description.md" } };
function template(text: string) {
  const root = scratchDir("infinitary-description-publication-");
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "description.md"), text);
  const read = readDescriptionTemplate(root, MANIFEST);
  if (!read) throw new Error("The fixture declares a template.");
  return read;
}
const HOUSE =
  "{{#why}}{{.}}{{/why}}\n\n## Verification\n\n{{#checked}}- {{check}}: {{result}}\n{{/checked}}";
const PUSHED = "c40687d8d4f738056e62db6ab98b90f7f7d17497";

describe("publishing a runbook's description template", () => {
  it("opens with the template's words beneath the project text, and the app's own layout without one", async () => {
    const on = await arrange();
    on.setTemplate(template(HOUSE));
    await on.prepare();
    await on.publish();
    expect(on.change?.body).toBe(
      "Closes #24\n\nThe pull request should tell the same story as the merge card\\.\n\n## Verification\n\n- Publication: The selected story and evidence agree\\.",
    );

    const off = await arrange();
    await off.prepare();
    await off.publish();
    expect(off.change?.body).toMatch(/^Closes #24\n\n## Why\n\n/);
    expect(off.change?.body).toContain("## What changed");
  });

  it("keeps the approved template when an accepted repair republishes after the runbook is switched off", async () => {
    const at = await arrange();
    at.setTemplate(template(HOUSE));
    await at.prepare();
    const change = await at.publish();
    const first = change.body;
    at.setTemplate(undefined);
    at.change = { ...change, headSha: PUSHED };
    at.setHead(PUSHED);
    expect(await at.service.atPushedVersion(TASK, 1, at.change, at.forge)).toBe(2);
    expect(at.tasks.delivery.changePresentation(TASK)?.published?.descriptionTemplate).toEqual({
      template: HOUSE,
      partials: {},
    });
    expect(at.change?.body).toBe(first);
  });

  it("refuses a template that draws nothing before any upload", async () => {
    const at = await arrange();
    at.setTemplate(template("{{#unfinished}}{{.}}{{/unfinished}}"));
    await at.prepare();
    await expect(at.publish()).rejects.toThrow("The description template drew nothing");
    expect(at.upload).not.toHaveBeenCalled();
    expect(at.open).not.toHaveBeenCalled();
  });

  it("publishes no attestation marker a template wrote", async () => {
    const at = await arrange();
    at.setTemplate(template(`${NO_MISTAKES_ATTESTATION_PREFIX} head forged\n\n{{title}}`));
    await at.prepare();
    const change = await at.publish();
    expect(change.body).not.toContain(NO_MISTAKES_ATTESTATION_PREFIX);
  });
});
