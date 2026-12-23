import { copyFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { cardQuestions, WRITE_IN_PROMPT_MARKER, WRITE_IN_TITLE } from "./scenarios/cardQuestions";
import { shownCard } from "./stack";
import { typeInto } from "./windowKeys";

const STATE = process.env.FEEDBACK_STATE ?? "after";
const EVIDENCE = "/Users/abae/Library/Application Support/infinitary/crewmates/75c5cf4f/evidence";

test("feedback pictures", async ({}, testInfo) => {
  const launched = await launchApp({ userDataDir: scratchDir("infinitary-fb-"), withMockProvider: true, scenarios: [cardQuestions] });
  const { app, page } = launched;
  try {
    await resizeWindow(app, page, { width: 1200, height: 900 });
    const prompt = page.getByRole("textbox", { name: "Task prompt" });
    await prompt.fill(`${SPAWN_PROMPT_MARKER} ${WRITE_IN_PROMPT_MARKER}`);
    await prompt.press("Enter");
    const card = shownCard(page, WRITE_IN_TITLE);
    await expect(card).toBeVisible({ timeout: 30_000 });
    const frame = cardBody(page, WRITE_IN_TITLE);
    await frame.locator('input[name="key_app"][data-inf-write-in]').click();
    await typeInto(frame.getByRole("textbox", { name: /^Your own answer to: What should happen/ }), "Try once after a minute, then tell me");
    await page.waitForTimeout(500);
    const out = testInfo.outputPath(`card-${STATE}.png`);
    await regionShot(card, out);
    copyFileSync(out, `${EVIDENCE}/card-${STATE}.png`);
    if (STATE === "after") await heroShot(app, page, { region: card.locator("[data-card-actions]"), anchors: [card], name: "card-submit-feedback" });
  } finally {
    await launched.close();
  }
});
