import { expect, test } from "@playwright/test";
import { conversation } from "./lastTurn";
import { launchApp } from "./launch";
import { promptInput } from "./prompt";
import { COMMAND_KEYS_BIND, COMMAND_KEYS_TAKE, commandKeys } from "./scenarios/commandKeys";
import {
  commandSearch,
  keyboardSettings,
  pickKeyPreset,
  pressKey,
  pressWindowKey,
  typeInto,
} from "./windowKeys";

/**
 * The first mate changes a command's keys (INF-29: "can you update
 * infinitary so that it can update its own keybindings?", asked to bind Open
 * the conversation to prefix b, ⌃B B on the tmux preset; docs/keyboard.md,
 * "The first mate changes keys").
 *
 * Promised result: on tmux the first mate binds Open the conversation to
 * ⌃B B; Settings → Keyboard shows it marked Changed, and pressing ⌃B then B
 * opens the conversation with no restart. ⌃B R, which Go to the card's reply
 * holds, is refused naming it.
 * Data: a throwaway data folder and the mock provider, whose scripted first
 * mate calls `command-keys` and hands the test its answer.
 * Completion: the Keyboard row, the conversation on screen and the refusal.
 * Platform: any desktop. Shared resources: none.
 */
test("the first mate binds Open the conversation to ⌃B B, and refuses a key another command holds", async () => {
  test.setTimeout(240_000);
  const answers: string[] = [];
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [commandKeys((result) => answers.push(result))],
  });
  try {
    const { app, page } = launched;
    const keyboard = keyboardSettings(page);
    const ask = async (words: string) => {
      const before = answers.length;
      const input = promptInput(page);
      await typeInto(input, words);
      await pressKey(input, "Enter");
      await expect.poll(() => answers.length, { timeout: 60_000 }).toBeGreaterThan(before);
      return answers[before] ?? "";
    };

    await pickKeyPreset(page, "tmux");

    await test.step("a free key is bound with no restart", async () => {
      expect(await ask(COMMAND_KEYS_BIND)).toContain("keys are now");
      await pressWindowKey(app, "k", ["meta"]);
      const search = commandSearch(page);
      await search.field.fill("keyboard");
      await pressWindowKey(app, "Enter");
      await expect(keyboard.search).toBeFocused();
      await expect(keyboard.row("firstmate.reply")).toHaveAttribute(
        "data-keyboard-changed",
        "true",
      );
      await expect(
        keyboard.row("firstmate.reply").locator("[data-keyboard-key]").last(),
      ).toHaveAttribute("data-keyboard-key", /B B$/);
    });

    await test.step("⌃B then B opens the conversation", async () => {
      await pressWindowKey(app, "Escape");
      await expect(keyboard.section).toBeHidden();
      await pressWindowKey(app, "b", ["control"]);
      await pressWindowKey(app, "b");
      await expect(conversation(page)).toBeVisible();
    });

    await test.step("a key another command holds is refused, naming it", async () => {
      expect(await ask(COMMAND_KEYS_TAKE)).toContain("Go to the card's reply");
    });
  } finally {
    await launched.close();
  }
});
