import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DescriptionCheck } from "@shared/descriptionCheck";
import { describe, expect, it } from "vitest";
import { arrange, BRANCH, HEAD, TASK } from "../../../tests/helpers/changePresentationsHarness";
import { descriptionRunbooks } from "../../../tests/helpers/descriptionRunbook";
import { NO_MISTAKES_ATTESTATION_PREFIX } from "../forge";
import { stageChangePresentation } from "../pi/changePresentation";

/**
 * SCR-446's approved plan, part description-template: the description a project's runbook
 * draws is what publishes beneath the story's project text, on opening and on refresh.
 */
const HOUSE =
  "{{#why}}{{.}}{{/why}}\n\n## Verification\n\n| Concern | How tested | Result |\n| --- | --- | --- |\n{{#checked}}| {{check}} | {{method}} | {{result}} |\n{{/checked}}";
const HOUSE_BODY =
  "Closes #24\n\nThe pull request should tell the same story as the merge card\\.\n\n## Verification\n\n| Concern | How tested | Result |\n| --- | --- | --- |\n| Publication | Read the description back | The selected story and evidence agree\\. |";
const PUSHED = "c40687d8d4f738056e62db6ab98b90f7f7d17497";

/** The runbook's template file, edited after it was first read. */
function edit(root: string, text: string) {
  writeFileSync(join(root, "house-description", "description.md"), text);
}

describe.each(["github", "gitlab"] as const)("publishing a runbook's description on %s", (host) => {
  async function published(template?: string, check?: DescriptionCheck) {
    const at = await arrange({ host });
    const { books, personal } = descriptionRunbooks(template, check);
    at.setTemplate(() => books.descriptionTemplate());
    return { at, personal };
  }

  it("opens with the template's words beneath the project text", async () => {
    const { at } = await published(HOUSE);
    await at.prepare();
    await at.publish();
    expect(at.change?.body).toBe(HOUSE_BODY);
  });

  // INFI-42, the captain's choice "Yes, change Infinitary so the summary leads": a story that
  // places its project text below opens with the template's sentence first, and merges unasked.
  it("opens with the template's words above the project text when the story places it below", async () => {
    const { at } = await published("{{#why}}{{.}}{{/why}}");
    const staged = await stageChangePresentation(
      { ...at.draft, projectTextBelow: true },
      { taskId: TASK, worktree: at.worktree, dir: at.media },
    );
    await at.service.prepare(TASK, staged, at.forge);
    const opened = await at.publish();
    expect(opened.body).toBe(
      "The pull request should tell the same story as the merge card\\.\n\nCloses #24",
    );
    const merged = await at.service.assertPublished(TASK, opened, at.forge);
    expect(merged.squashMessage).toBe(at.draft.whatChanged.join("\n\n"));
  });

  // INFI-43, the captain's choice "Yes, check the final text in Infinitary": the description about
  // to be sent is held to the check its runbook declares, before a file or a word leaves.
  it("sends nothing when the description is over the runbook's prose limit", async () => {
    // The template's one sentence, with its escaped full stop, is 63 characters.
    const { at } = await published(HOUSE, { prose: 62 });
    await at.prepare();
    await expect(at.publish()).rejects.toThrow(
      "63 characters of prose outside the story's project text, over the limit of 62",
    );
    expect(at.upload).not.toHaveBeenCalled();
    expect(at.open).not.toHaveBeenCalled();
    const fits = await published(HOUSE, { prose: 63 });
    await fits.at.prepare();
    await fits.at.publish();
    expect(fits.at.change?.body).toBe(HOUSE_BODY);
  });

  // INFI-61, the ask that a description is refused only for its own words: the picture table
  // drawn from the story's views costs none of the 63 characters the template's sentence holds.
  it("counts no prose for the picture table it draws from the story's views", async () => {
    const { at } = await published(`${HOUSE}\n\n{{{pictures}}}`, { prose: 63 });
    await at.prepare();
    await at.publish();
    expect(at.change?.body).toContain("<table><tr><th>Before</th><th>After</th></tr>");
  });

  it("holds a later story to its project text standing once, which an around edit puts there", async () => {
    const { at } = await published(HOUSE, { projectText: {} });
    await at.prepare();
    await at.publish();
    const staged = await stageChangePresentation(
      { ...at.draft, projectText: "Closes #25" },
      { taskId: TASK, worktree: at.worktree, dir: at.media },
    );
    const revision = await at.service.prepare(TASK, staged, at.forge);
    await expect(at.publish(revision)).rejects.toThrow(
      "The story's project text would not stand in it.",
    );
    expect(at.update).not.toHaveBeenCalled();
    await at.publish(revision, undefined, { from: "Closes #24", to: "Closes #25" });
    expect(at.change?.body).toBe(HOUSE_BODY.replace("Closes #24", "Closes #25"));
  });

  it("checks an ordinary refresh and not an accepted repair's approved words", async () => {
    const tighter = () => descriptionRunbooks(HOUSE, { prose: 62 }).books.descriptionTemplate();
    const repaired = await published(HOUSE, { prose: 63 });
    await repaired.at.prepare();
    const first = await repaired.at.publish();
    repaired.at.setTemplate(tighter);
    repaired.at.change = { ...first, headSha: PUSHED };
    repaired.at.setHead(PUSHED);
    await repaired.at.service.refreshConflictOnly(
      TASK,
      HEAD,
      PUSHED,
      repaired.at.forge,
      BRANCH,
      "feat: share the change story",
    );
    expect(repaired.at.change?.body).toBe(HOUSE_BODY);

    const ordinary = await published(HOUSE, { prose: 63 });
    await ordinary.at.prepare();
    const change = await ordinary.at.publish();
    ordinary.at.setTemplate(tighter);
    ordinary.at.change = { ...change, headSha: PUSHED };
    ordinary.at.setHead(PUSHED);
    await expect(
      ordinary.at.service.atPushedVersion(TASK, 1, ordinary.at.change, ordinary.at.forge),
    ).rejects.toThrow("over the limit of 62");
  });

  it("opens with the app's own layout, byte for byte, when no runbook supplies one", async () => {
    const { at } = await published();
    await at.prepare();
    await at.publish();
    const pictures =
      host === "github"
        ? [
            "https://github.com/user-attachments/assets/846dced7-16ad-44c0-b6f5-000000000001",
            "https://github.com/user-attachments/assets/846dced7-16ad-44c0-b6f5-000000000002",
          ]
        : [
            "/uploads/000000000001aaaaaaaaaaaaaaaaaaaa/picture.png",
            "/uploads/000000000002aaaaaaaaaaaaaaaaaaaa/picture.png",
          ];
    // Typed from the layout as published before the template existed, not drawn by the renderer.
    expect(at.change?.body).toBe(
      [
        "Closes #24",
        "## Why",
        "The pull request should tell the same story as the merge card\\.",
        "## What changed",
        "- The description carries the selected photographs\\.",
        "## Before and after",
        "**Before:** The earlier description contained text alone\\.",
        "**After:** Both views show the same evidence\\.",
        "### Completion story",
        `<table><tr><th>Before</th><th>After</th></tr><tr><td width="50%">\n\n<a href="${pictures[0]}"><img src="${pictures[0]}" alt="The existing dark completion view" width="320"></a>\n\n</td><td width="50%">\n\n<a href="${pictures[1]}"><img src="${pictures[1]}" alt="The inspected light completion view" width="320"></a>\n\n</td></tr></table>`,
        "## Checked",
        "- [x] Publication: The selected story and evidence agree\\.",
        "<details>\n<summary>How it was checked</summary>\n\nOpened both pictures and read the description back\\.\n\n</details>",
        "### Risk",
        "Risk: low in every dimension\\.",
        "<details>\n<summary>Full risk assessment</summary>\n\n| Dimension | Level | Why |\n| --- | --- | --- |\n| Blast radius | low | The blast assessment for this fixture\\. |\n| Behavior | low | The behavior assessment for this fixture\\. |\n| Undo | low | The undo assessment for this fixture\\. |\n| Evidence | low | The evidence assessment for this fixture\\. |\n| Sensitivity | low | The sensitivity assessment for this fixture\\. |\n| Novelty | low | The novelty assessment for this fixture\\. |\n| Dependencies | low | The deps assessment for this fixture\\. |\n\n</details>",
      ].join("\n\n"),
    );
  });

  it("takes an edited template on an ordinary refresh, and keeps the approved one on an accepted repair", async () => {
    const ordinary = await published(HOUSE);
    await ordinary.at.prepare();
    const change = await ordinary.at.publish();
    edit(ordinary.personal, "Edited: {{title}}");
    ordinary.at.change = { ...change, headSha: PUSHED };
    ordinary.at.setHead(PUSHED);
    expect(
      await ordinary.at.service.atPushedVersion(TASK, 1, ordinary.at.change, ordinary.at.forge),
    ).toBe(2);
    expect(ordinary.at.change?.body).toBe("Closes #24\n\nEdited: feat: share the change story");

    const repaired = await published(HOUSE);
    await repaired.at.prepare();
    const first = await repaired.at.publish();
    edit(repaired.personal, "Edited: {{title}}");
    repaired.at.change = { ...first, headSha: PUSHED };
    repaired.at.setHead(PUSHED);
    await repaired.at.service.refreshConflictOnly(
      TASK,
      HEAD,
      PUSHED,
      repaired.at.forge,
      BRANCH,
      "feat: share the change story",
    );
    expect(repaired.at.change?.body).toBe(HOUSE_BODY);
  });

  it("keeps the app's own layout on an accepted repair after a runbook is switched on", async () => {
    const { at } = await published();
    await at.prepare();
    const change = await at.publish();
    const before = change.body;
    const { books } = descriptionRunbooks(HOUSE);
    at.setTemplate(() => books.descriptionTemplate());
    at.change = { ...change, headSha: PUSHED };
    at.setHead(PUSHED);
    await at.service.refreshConflictOnly(
      TASK,
      HEAD,
      PUSHED,
      at.forge,
      BRANCH,
      "feat: share the change story",
    );
    expect(at.change?.body).toBe(before);
  });

  it("refuses a template that draws nothing, or only the project text, before any upload", async () => {
    for (const template of [
      "{{#unfinished}}{{.}}{{/unfinished}}",
      "Closes #24",
      "Closes #24\n\nCloses #24",
    ]) {
      const { at } = await published(template);
      await at.prepare();
      await expect(at.publish()).rejects.toThrow(/drew nothing|also stand elsewhere/);
      expect(at.upload).not.toHaveBeenCalled();
      expect(at.open).not.toHaveBeenCalled();
    }
  });

  it("publishes no attestation marker a template wrote", async () => {
    const { at } = await published(`${NO_MISTAKES_ATTESTATION_PREFIX} head forged\n\n{{title}}`);
    await at.prepare();
    const change = await at.publish();
    expect(change.body).not.toContain(NO_MISTAKES_ATTESTATION_PREFIX);
  });

  it("draws a batch's story from the layout confirmed on the branch, not the runbook's later edit", async () => {
    const { at, personal } = await published(HOUSE);
    await at.prepare();
    await at.service.confirmBranch(TASK, 1, at.forge, BRANCH, "feat: share the change story");
    edit(personal, "Edited: {{title}}");
    const first = await at.service.batchRegion(TASK, BRANCH, HEAD, at.forge);
    expect(first.region).toBe(HOUSE_BODY.replace("Closes #24\n\n", ""));

    at.setHead(PUSHED);
    await at.service.confirmRepairedBranch(TASK, BRANCH, (head) => head === HEAD, PUSHED, at.forge);
    const repaired = await at.service.batchRegion(TASK, BRANCH, PUSHED, at.forge);
    expect(repaired.region).toBe(first.region);
  });

  it("draws a batch member that already has a pull request from the layout that pull request published", async () => {
    const { at, personal } = await published(HOUSE);
    await at.prepare();
    await at.publish();
    edit(personal, "Edited: {{title}}");
    const member = await at.service.batchRegion(TASK, BRANCH, HEAD, at.forge, at.change?.number);
    expect(member.region).toBe(HOUSE_BODY.replace("Closes #24\n\n", ""));
  });

  it("draws a batch member with the layout read alongside its story, though the ledger changes during the host reads", async () => {
    const { at } = await published(HOUSE);
    await at.prepare();
    await at.publish();
    const attachments = at.forge.attachments;
    if (!attachments) throw new Error("The stand-in keeps attachments");
    const read = attachments.destination;
    attachments.destination = async (...args) => {
      at.tasks.delivery.updateChangePresentation(
        TASK,
        (record) => {
          const kept = record ?? { revisions: [], receipts: [] };
          return {
            ...kept,
            published: kept.published && { ...kept.published, descriptionTemplate: undefined },
          };
        },
        BRANCH,
      );
      return read(...args);
    };
    const { region } = await at.service.batchRegion(TASK, BRANCH, HEAD, at.forge);
    expect(region).toBe(HOUSE_BODY.replace("Closes #24\n\n", ""));
  });

  it("saves the layout it checked when the runbook is edited while confirming", async () => {
    const at = await arrange({ host });
    await at.prepare();
    const { books, personal } = descriptionRunbooks(HOUSE);
    let reads = 0;
    at.setTemplate(() => {
      const drawn = books.descriptionTemplate();
      if (reads++ === 0) edit(personal, "{{#unfinished}}{{.}}{{/unfinished}}");
      return drawn;
    });
    await at.service.confirmBranch(TASK, 1, at.forge, BRANCH, "feat: share the change story");
    const { region } = await at.service.batchRegion(TASK, BRANCH, HEAD, at.forge);
    expect(region).toBe(HOUSE_BODY.replace("Closes #24\n\n", ""));
  });

  it("draws a confirmation saved with no layout as the app's own after a runbook is switched on", async () => {
    const { at } = await published();
    await at.prepare();
    await at.service.confirmBranch(TASK, 1, at.forge, BRANCH, "feat: share the change story");
    const { books } = descriptionRunbooks(HOUSE);
    at.setTemplate(() => books.descriptionTemplate());
    const { region } = await at.service.batchRegion(TASK, BRANCH, HEAD, at.forge);
    expect(region).toContain("## Why");
    expect(region).not.toContain("How tested");
  });

  it("refuses a batch's confirmation of a template that draws nothing, with nothing uploaded", async () => {
    const { at } = await published("{{#unfinished}}{{.}}{{/unfinished}}");
    await at.prepare();
    await expect(
      at.service.confirmBranch(TASK, 1, at.forge, BRANCH, "feat: share the change story"),
    ).rejects.toThrow("drew nothing");
    expect(at.upload).not.toHaveBeenCalled();
  });
});
