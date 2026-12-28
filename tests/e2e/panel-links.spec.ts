import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { appPathsFor } from "../../src/core/paths";
import { scratchDir } from "../helpers/scratchDirs";
import { panelBody } from "./frames";
import { launchApp } from "./launch";

/**
 * A link in a panel opens in the browser on the captain's own press
 * (docs/ui-plugins.md, "A frame's links").
 *
 * Data: a panel of the captain's whose page holds one link, in a fresh data
 * folder, with the system browser replaced by a recorder. Done when a click
 * on the link, and Enter on it, each reach the recorder with its address.
 * Portable: the frame's focus gate reads the same on Linux and the Mac.
 * Shared resources: none.
 */

const PANEL = "links";
const MR = "https://gitlab.com/octo/meterlab/-/merge_requests/58";

test("a press on a link in a panel opens it in the browser", async () => {
  const userDataDir = scratchDir("infinitary-e2e-panel-links-");
  const folder = join(appPathsFor(userDataDir).personalWorkspaceDir, PANEL);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "manifest.json"),
    JSON.stringify({ title: "Links", api: 2, placement: { x: "left", y: "top" } }),
  );
  writeFileSync(
    join(folder, "panel.tsx"),
    [
      'import type { PanelProps } from "@infinitary/contracts";',
      "export default function Panel({ id }: PanelProps) {",
      `  return <a data-fixture={id} href=${JSON.stringify(MR)}>Change 58</a>;`,
      "}",
    ].join("\n"),
  );
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    // The system browser, replaced by a recorder: nothing here opens a page.
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { __fmOpened?: string[] }).__fmOpened = opened;
      shell.openExternal = async (url: string) => {
        opened.push(url);
      };
    });
    const opened = () =>
      app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []);
    const link = panelBody(page, PANEL).locator(`[data-fixture="${PANEL}"]`);
    await expect(link).toBeVisible({ timeout: 30_000 });

    await test.step("a click on it", async () => {
      // e2e-frame-actions: native -- This journey proves a real pointer press on a panel's link opens the browser.
      await link.click();
      await expect.poll(opened).toEqual([MR]);
    });

    await test.step("Enter on it", async () => {
      await link.press("Enter");
      await expect.poll(opened).toEqual([MR, MR]);
    });
  } finally {
    await launched.close();
  }
});
