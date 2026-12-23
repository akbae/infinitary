import { expect, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  INTEGRATION_APPROVAL_WORDS,
  INTEGRATIONS_MCP_WORDS,
  integrationApprovalTitle,
  mcpOwnAppReturn,
} from "../../src/shared/integrations";
import { SLACK_NAME } from "../../src/shared/slack";
import { scratchDir } from "../helpers/scratchDirs";
import { serveSlack } from "../helpers/slackStandIn";
import { cardBody } from "./frames";
import type { LaunchedApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import {
  SLACK_SEND_CHANNEL,
  SLACK_SEND_MARKER,
  SLACK_SEND_REASON,
  slackSend,
} from "./scenarios/slackSend";
import { launchSecrets } from "./secretsHarness";
import { settingsSection } from "./settings";
import { showCard, shownCard } from "./stack";
import {
  focusOn,
  pressKey,
  pressWindowKey,
  runFromSearch,
  typeInto,
  untilFocused,
} from "./windowKeys";

/**
 * A Slack send's message is editable on its approval card (INFI-8, part
 * editable-send-words; docs/integrations.md, "Slack").
 *
 * - Promised result: a crewmate asks to send one message in a direct
 *   message; the app's approval card draws it in a Message field; the words
 *   the person types there are what the stand-in Slack receives, once, to
 *   the conversation the crewmate named; and nothing is sent before the click.
 * - Data: the stand-in Slack (`tests/helpers/slackStandIn.ts`), reached
 *   through `INFINITARY_SLACK_URL` and connected from Settings by keys with
 *   a made-up app; no real Slack sign-in.
 * - Completion signal: the stand-in's recorded sends, and the card gone.
 * - Platform prerequisites: the fixed return port free on this computer.
 * - Shared resources: the fixed return port, for the sign-in's few seconds.
 */

const APP_ID = "30783181203.12823211213939";
const APP_SECRET = "slack-app-secret-7d41c0";
const EDITED = "Can you review common !3002 when you have a minute?";

let launched: LaunchedApp | undefined;
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

const titles = (page: Page) =>
  page.evaluate(async () => (await window.infinitary.cards.list()).map((card) => card.title));

test("a crewmate's Slack message is reworded on the approval card, and the stand-in Slack receives the edited words once", async () => {
  test.setTimeout(240_000);
  const slack = await serveSlack({ id: APP_ID, redirect: mcpOwnAppReturn(), secret: APP_SECRET });
  try {
    launched = await launchSecrets({
      userDataDir: scratchDir("infinitary-slack-words-"),
      scenarios: [slackSend],
      env: { INFINITARY_SLACK_URL: slack.notes.url },
    });
    const { app, page } = launched;
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { __fmOpened?: string[] }).__fmOpened = opened;
      shell.openExternal = async (url: string) => {
        opened.push(url);
      };
    });
    const opened = () =>
      app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []);

    await test.step("Slack connects from its setup by keys", async () => {
      const tab = settingsSection(page, "integrations");
      const setup = tab.locator("[data-integration-slack-setup]");
      await runFromSearch(app, page, "settings.integrations");
      await pressKey(tab.locator("[data-integration-slack]"), "Enter");
      await untilFocused(setup);
      const idField = setup.getByLabel(m.integrationsSlackSetupClientId(), { exact: true });
      await focusOn(idField);
      await typeInto(idField, APP_ID);
      const secretField = setup.getByLabel(m.integrationsSlackSetupClientSecret(), { exact: true });
      await focusOn(secretField);
      await typeInto(secretField, APP_SECRET);
      await pressKey(secretField, "Enter");
      await expect.poll(async () => (await opened()).length, { timeout: 30_000 }).toBe(1);
      await slack.browse((await opened())[0] ?? "");
      await expect(tab.locator('[data-integration-row="mcp-slack"]')).toContainText(
        INTEGRATIONS_MCP_WORDS.connected,
        { timeout: 30_000 },
      );
      await pressWindowKey(app, "Escape", []);
    });

    const title = integrationApprovalTitle("slack_send_message", SLACK_NAME);
    await test.step("the crewmate's send waits on the app's card with its message open for editing", async () => {
      const input = promptInput(page);
      await input.click();
      await input.fill(`${SPAWN_PROMPT_MARKER} ${SLACK_SEND_MARKER}`);
      await input.press("Enter");
      await expect.poll(() => titles(page), { timeout: 90_000 }).toContain(title);
      await showCard(page, title);
      const body = cardBody(page, title);
      await expect(body.locator("[data-inf-ask-facts]")).toContainText(SLACK_SEND_REASON);
      await expect(body.locator("[data-inf-ask-words] textarea")).toHaveValue(/common !3002/);
      expect(slack.notes.sent).toEqual([]);
    });

    await test.step("the words typed in the field are what the click sends, once", async () => {
      const card = await shownCard(page, title);
      const field = cardBody(page, title).locator("[data-inf-ask-words] textarea");
      await field.fill(EDITED);
      await pressKey(
        card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.once, exact: true }),
        "Enter",
      );
      await expect.poll(() => slack.notes.sent.length, { timeout: 30_000 }).toBe(1);
      expect(slack.notes.sent).toEqual([
        { tool: "slack_send_message", channel: SLACK_SEND_CHANNEL, text: EDITED },
      ]);
      await expect.poll(() => titles(page), { timeout: 30_000 }).not.toContain(title);
    });
  } finally {
    await launched?.close();
    launched = undefined;
    await slack.close();
  }
});
