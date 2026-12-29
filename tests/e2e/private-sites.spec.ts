import { expect, test } from "@playwright/test";
import { ACTIONS } from "../../src/shared/actions";
import * as m from "../../src/shared/i18n/messages.generated";
import { normalizePrivateSite, PRIVATE_SITES_WORDS } from "../../src/shared/privateSites";
import { askFirstmate } from "./lastTurn";
import { launchApp } from "./launch";
import { APP_CATALOG_PROMPT_MARKER } from "./mockProvider";
import { settingsSection } from "./settings";
import { shownCard } from "./stack";
import { pressKey, runFromSearch, typeInto } from "./windowKeys";

/**
 * The private sites list (docs/task-browser.md, "Private sites"; the
 * keyboard rule, docs/keyboard.md "A new feature"): the first mate offers
 * the app's own switch card for a site a crewmate named, the captain's Turn on
 * - pressed by key - adds the site, and the captain opens the field with + Site,
 * adds a suffix, is refused an address, closes the field with Escape and
 * removes the first site, all from the keyboard (INF-4150's plan), with each
 * change saved where task browsers read it and the add on the record as one
 * operation naming the site.
 * What a listed or unlisted site reaches is the connection guard's and the
 * task browser's own tests (connectionGuard.test.ts, taskBrowsers.reading.test.ts):
 * a run never dials a private network.
 */

const SITE = "wiki.corp.example";
const SUFFIX = ".corp.example.com";
const ADDRESS = "10.20.30.40";

test("a switch card adds a private site, and Settings adds, refuses and removes one by keys", async () => {
  const launched = await launchApp({ withMockProvider: true });
  try {
    const { page } = launched;
    const saved = () => page.evaluate(() => window.infinitary.browser.privateSites());

    await test.step("the switch card's Turn on key adds the site", async () => {
      await askFirstmate(
        page,
        APP_CATALOG_PROMPT_MARKER +
          JSON.stringify({ action: "private-site-allow", value: { site: SITE } }),
      );
      const card = shownCard(page, m.cardSwitchPrivateSiteTitle({ site: SITE }));
      await expect(card).toBeVisible();
      expect((await saved()).sites).toEqual([]);
      await pressKey(
        card.getByRole("button", { name: m.settingsHooksTurnOn(), exact: true }),
        "Enter",
      );
      await expect.poll(async () => (await saved()).sites).toEqual([SITE]);
      await runFromSearch(launched.app, page, "settings.integrations");
      const section = settingsSection(page, "integrations").locator("[data-private-sites]");
      await expect(section.locator(`[data-private-site="${SITE}"]`)).toBeVisible();
      // The captain's add is one operation on the record, naming the site it saved.
      const done = ACTIONS["private-site-allow"].done({ site: SITE });
      await expect
        .poll(() =>
          page.evaluate(async () =>
            (await window.infinitary.tasks.board()).tasks.map((task) => task.title),
          ),
        )
        .toContain(done);
    });

    const section = settingsSection(page, "integrations").locator("[data-private-sites]");
    const chip = section.getByRole("button", { name: PRIVATE_SITES_WORDS.openLabel, exact: true });
    const field = section.getByRole("textbox", { name: PRIVATE_SITES_WORDS.field, exact: true });

    await test.step("+ Site opens the field, and a typed suffix is added with Enter", async () => {
      await expect(field).toHaveCount(0);
      await pressKey(chip, "Enter");
      await expect(field).toBeFocused();
      await typeInto(field, `*${SUFFIX}`);
      await pressKey(field, "Enter");
      const row = section.locator(`[data-private-site="${SUFFIX}"]`);
      await expect(row).toContainText(PRIVATE_SITES_WORDS.suffix);
      await expect(field).toHaveCount(0);
      await expect(chip).toBeFocused();
      await expect.poll(async () => (await saved()).sites).toEqual([SITE, SUFFIX]);
    });

    await test.step("an address is refused with the reason, and Escape closes the field", async () => {
      const refused = normalizePrivateSite(ADDRESS);
      if (refused.ok) throw new Error("An address must be refused");
      await pressKey(chip, "Enter");
      await expect(field).toBeFocused();
      await typeInto(field, ADDRESS);
      await pressKey(field, "Enter");
      await expect(section.getByText(refused.text, { exact: true })).toBeVisible();
      await expect(field).toHaveValue(ADDRESS);
      const add = section.getByRole("button", { name: PRIVATE_SITES_WORDS.add, exact: true });
      await pressKey(field, "Tab");
      await expect(add).toBeFocused();
      await pressKey(add, "Tab");
      await expect(
        section.getByRole("button", { name: PRIVATE_SITES_WORDS.cancel, exact: true }),
      ).toBeFocused();
      await pressKey(field, "Escape");
      await expect(field).toHaveCount(0);
      await expect(chip).toBeFocused();
      expect((await saved()).sites).toEqual([SITE, SUFFIX]);
    });

    await test.step("Remove, pressed by key, takes the first site off", async () => {
      const row = section.locator(`[data-private-site="${SITE}"]`);
      await pressKey(row.getByRole("button", { name: PRIVATE_SITES_WORDS.remove }), "Enter");
      await expect(row).toHaveCount(0);
      await expect.poll(async () => (await saved()).sites).toEqual([SUFFIX]);
    });
  } finally {
    await launched.close();
  }
});
