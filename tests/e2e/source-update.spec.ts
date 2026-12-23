import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { writeStarterSession } from "../../src/core/update/devStarter";
import * as m from "../../src/shared/i18n/messages.generated";
import { UPDATE_STEP_WORDS, UPDATE_WORDS } from "../../src/shared/updateWords";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { type Scenario, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { feedLineOf } from "./rails";
import { readSavedData } from "./savedData";
import {
  MOCK_UPDATE_RESUME_REPORT,
  UPDATE_RESUME_MARKER,
  updateResume,
} from "./scenarios/updateResume";
import { commandSearch, pressWindowKey, runFromSearch, typeInto } from "./windowKeys";

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV }).trim();

/**
 * A throwaway project where it lives (a bare repository), a clone of it, and
 * a starter folder written as pnpm dev's starter writes it; `behind` newer
 * commits on main the clone lacks.
 */
function sourceCopy(behind: number) {
  const base = scratchDir("infinitary-source-journey-");
  const seed = join(base, "seed");
  git(base, "init", "--quiet", "--initial-branch=main", seed);
  writeFileSync(join(seed, "README.md"), "one\n");
  git(seed, "add", ".");
  git(seed, "commit", "--quiet", "-m", "first");
  const remote = join(base, "remote.git");
  git(base, "clone", "--quiet", "--bare", seed, remote);
  const copy = join(base, "copy");
  git(base, "clone", "--quiet", remote, copy);
  const from = git(copy, "rev-parse", "HEAD");
  for (let i = 0; i < behind; i++) {
    writeFileSync(join(seed, "README.md"), `newer ${i}\n`);
    git(seed, "commit", "--quiet", "-am", `newer ${i}`);
  }
  if (behind > 0) git(seed, "push", "--quiet", remote, "main");
  const to = git(seed, "rev-parse", "HEAD");
  const starter = scratchDir("infinitary-source-starter-");
  writeStarterSession(starter, { root: copy, commit: from, edited: false, lockDigest: "" });
  return { copy, from, to, starter };
}

// INF-5635's approved plan, piece 2: an app pnpm dev's starter started offers
// Update and restart when main has newer commits, reached by keys, and hands
// the update to the starter: it leaves its request naming both commits and ends.
// Fixture: a throwaway project where it lives (a bare repository) and a clone of
// it one commit behind, a starter folder the test writes as the starter does,
// and an isolated app. The starter itself is tests/dev-starter.test.ts's.
// Completion: the request in the starter folder and the app's own exit.
test("a copy run from source updates from the keyboard, handing the update to its starter", async () => {
  const { copy, from, to, starter } = sourceCopy(1);
  const launched = await launchApp({
    withMockProvider: true,
    env: { INFINITARY_DEV_STARTER: starter },
  });
  const { app, page } = launched;
  try {
    await runFromSearch(app, page, "updates.show");
    const panel = page.locator("[data-update-channel]");
    await expect(panel.locator("[data-update-line]")).toContainText(
      m.updateSourceAvailable({ branch: "main", count: 1, commit: to.slice(0, 7) }),
    );
    await expect(panel.locator("[data-update-line]")).toContainText(UPDATE_STEP_WORDS.restarts);
    await expect(panel).toContainText(m.shellUpdateSource({ branch: "main" }));
    // Check for updates comes first, then the next step.
    await expect(panel.getByRole("button", { name: UPDATE_WORDS.check })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("button", { name: UPDATE_WORDS.restart })).toBeFocused();
    await regionShot(panel, test.info().outputPath("source-update-offer-dark.png"));
    expect(existsSync(join(starter, "update.json"))).toBe(false);

    const child = app.process();
    const exited = once(child, "exit");
    await page.keyboard.press("Enter");
    await exited;
    expect(JSON.parse(readFileSync(join(starter, "update.json"), "utf8"))).toEqual({ from, to });
    // The app leaves moving the copy to its starter.
    expect(git(copy, "rev-parse", "HEAD")).toBe(from);
  } finally {
    await launched.close();
  }
});

// INF-5635's approved plan, piece 2: with nothing newer on main, the update
// command is refused in command search, with the reason beside it.
// Fixture: the same throwaway project with a clone up to date, and an isolated app.
// Completion: the refused row and no request in the starter folder.
test("a copy run from source that is up to date refuses the update command, saying why", async () => {
  const { starter } = sourceCopy(0);
  const launched = await launchApp({
    withMockProvider: true,
    env: { INFINITARY_DEV_STARTER: starter },
  });
  const { app, page } = launched;
  try {
    await expect
      .poll(() => page.evaluate(() => window.infinitary.update.status()))
      .toMatchObject({ updateAvailable: false, source: { branch: "main", behind: 0 } });
    const search = commandSearch(page);
    await pressWindowKey(app, "k", ["meta"]);
    await typeInto(search.field, m.commandUpdatesShow());
    const row = search.row("updates.show");
    await expect(row).toHaveAttribute("aria-disabled", "true");
    await expect(row).toContainText(m.refuseNoUpdateIsAvailable());
    await page.keyboard.press("Escape");
    expect(existsSync(join(starter, "update.json"))).toBe(false);
  } finally {
    await launched.close();
  }
});

// INF-5635's approved plan, piece 2: Update and restart saves the crew's work
// before it asks the starter, as an installed update does.
// Fixture: the same throwaway project one commit behind, and an isolated app
// whose crewmate's turn the stand-in model holds open, still working.
// Completion: the crewmate's turn recorded as paused for the update, the
// starter's request and the app's own exit.
test("a copy run from source saves a crewmate's running work before it asks its starter", async () => {
  const { from, to, starter } = sourceCopy(1);
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [updateResume(1)],
    env: { INFINITARY_DEV_STARTER: starter },
  });
  const { app, page } = launched;
  try {
    const title = `${UPDATE_RESUME_MARKER} on the release checklist`;
    const input = promptInput(page);
    await expect(input).toBeEnabled({ timeout: 30_000 });
    await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
    await input.press("Enter");
    await expect.poll(() => launched.mockProvider?.heldRequests(), { timeout: 60_000 }).toBe(1);
    // The stand-in keeps the ask's start as the task's title.
    const taskId = await page.evaluate(
      async (marker) =>
        (await window.infinitary.tasks.board()).tasks.find((task) => task.title.startsWith(marker))
          ?.id ?? "",
      UPDATE_RESUME_MARKER,
    );
    expect(taskId).not.toBe("");

    await runFromSearch(app, page, "updates.show");
    const panel = page.locator("[data-update-channel]");
    await expect(panel.getByRole("button", { name: UPDATE_WORDS.check })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("button", { name: UPDATE_WORDS.restart })).toBeFocused();
    const child = app.process();
    const exited = once(child, "exit");
    await page.keyboard.press("Enter");
    await exited;

    expect(JSON.parse(readFileSync(join(starter, "update.json"), "utf8"))).toEqual({ from, to });
    // The crewmate's running turn was paused for the update.
    const paused = readSavedData(
      launched.userDataDir,
      (db) =>
        db
          .prepare(
            "SELECT id FROM task_events WHERE task_id = ? AND json_extract(data_json, '$.restartOutcome.outcome') = 'waiting'",
          )
          .all(taskId) as { id: number }[],
    );
    expect(paused).toHaveLength(1);
  } finally {
    await launched.close();
  }
});

// INFI-26's approved plan, part self-update-when-idle: the Version row's switch is off
// until the person's own click; with it on and nothing running, the app hands an offered
// update to its starter with no click.
// Fixture: the same throwaway project one commit behind, a starter folder, and an
// isolated app with no work running and no words left unsent.
// Completion: the checked switch, its status, and the starter's request and the app's own exit.
test("a copy run from source updates itself once the Version row's switch is on and nothing runs", async () => {
  test.setTimeout(240_000);
  const { from, to, starter } = sourceCopy(1);
  const launched = await launchApp({
    withMockProvider: true,
    env: { INFINITARY_DEV_STARTER: starter },
  });
  const { app, page } = launched;
  try {
    await runFromSearch(app, page, "updates.check");
    const version = page.locator('[data-setting="version"]');
    const box = version.getByRole("switch", { name: new RegExp(m.settingsUpdateBySelf()) });
    await expect(box).toHaveAttribute("aria-checked", "false");
    expect(await page.evaluate(() => window.infinitary.update.status())).toMatchObject({
      selfUpdate: false,
    });
    await version.scrollIntoViewIfNeeded();
    await heroShot(app, page, { region: version, name: "update-by-itself-when-idle" });
    // Off until the person's click: nothing was handed to the starter.
    expect(existsSync(join(starter, "update.json"))).toBe(false);

    const child = app.process();
    const exited = once(child, "exit");
    await switchOnByKeys(page);
    await exited;
    expect(JSON.parse(readFileSync(join(starter, "update.json"), "utf8"))).toEqual({ from, to });
  } finally {
    await launched.close();
  }
});

async function switchOnByKeys(page: import("@playwright/test").Page) {
  const box = page
    .locator('[data-setting="version"]')
    .getByRole("switch", { name: new RegExp(m.settingsUpdateBySelf()) });
  for (
    let tabs = 0;
    tabs < 80 && !(await box.evaluate((el) => el === document.activeElement));
    tabs++
  )
    await page.keyboard.press("Tab");
  await expect(box).toBeFocused();
  await page.keyboard.press("Space");
  await expect
    .poll(() => page.evaluate(() => window.infinitary.update.status()))
    .toMatchObject({ selfUpdate: true });
}

// INFI-26's approved plan, part self-update-when-idle: words typed and not yet sent hold the
// update, leaving the offer; once they are cleared the update starts with no click, and the
// copy that starts next says in the feed, once, that Infinitary updated itself.
// Fixture: the same throwaway project one commit behind and an isolated app; the test writes the
// starter's record of the finished update as the starter does, and relaunches over the same data.
// Completion: no request while words stand, the request and exit after, then one feed line.
test("typed words hold an update by itself until cleared, and the next start tells the feed once", async () => {
  test.setTimeout(420_000);
  const { copy, from, to, starter } = sourceCopy(1);
  let launched = await launchApp({
    withMockProvider: true,
    env: { INFINITARY_DEV_STARTER: starter },
  });
  const { userDataDir, homeDir } = launched;
  try {
    const { app, page } = launched;
    const input = promptInput(page);
    await expect(input).toBeEnabled({ timeout: 30_000 });
    await input.fill("half a message I have not sent");
    await runFromSearch(app, page, "updates.check");
    await switchOnByKeys(page);
    await page.waitForTimeout(80_000);
    expect(app.process().exitCode).toBeNull();
    expect(existsSync(join(starter, "update.json"))).toBe(false);
    expect(await page.evaluate(() => window.infinitary.update.status())).toMatchObject({
      updateAvailable: true,
      install: { restarts: true },
    });

    await page.keyboard.press("Escape");
    await promptInput(page).fill("");
    const exited = once(app.process(), "exit");
    await exited;
    expect(JSON.parse(readFileSync(join(starter, "update.json"), "utf8"))).toEqual({ from, to });
  } finally {
    await launched.close();
  }

  git(copy, "pull", "--quiet");
  writeStarterSession(starter, {
    root: copy,
    commit: to,
    edited: false,
    lockDigest: "",
    last: { outcome: "updated", from, to, installed: false },
  });
  launched = await launchApp({
    withMockProvider: true,
    userDataDir,
    homeDir,
    env: { INFINITARY_DEV_STARTER: starter },
  });
  try {
    const note = {
      type: "firstmate_note",
      text: m.feedUpdatedItself({ from: from.slice(0, 7), to: to.slice(0, 7) }),
    } as const;
    await expect(feedLineOf(launched.page, note)).toHaveCount(1);
  } finally {
    await launched.close();
  }
});

// INFI-26's approved plan, part self-update-when-idle: a worker's turn still running holds the
// update by itself, however long, and the app stays up with its offer.
// Fixture: the same throwaway project one commit behind and an isolated app whose worker's turn
// the stand-in model holds open.
// Completion: the held turn counted, no request after the minute and a half and the app still
// running; once the turn ends, the request and the app's own exit with no click.
test("a worker's running turn holds an update by itself", async () => {
  test.setTimeout(300_000);
  const { from, to, starter } = sourceCopy(1);
  const turn = { open: false };
  const heldWorker: Scenario =
    () =>
    ({ body, isFirstmate, wantsStream, hasToolResults }) => {
      if (isFirstmate || !wantsStream || !body.includes(UPDATE_RESUME_MARKER)) return undefined;
      if (hasToolResults) return { text: "Reported." };
      return turn.open
        ? { calls: [{ name: "report", args: { text: MOCK_UPDATE_RESUME_REPORT } }] }
        : { held: true };
    };
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [heldWorker],
    env: { INFINITARY_DEV_STARTER: starter },
  });
  const { app, page } = launched;
  try {
    const input = promptInput(page);
    await expect(input).toBeEnabled({ timeout: 30_000 });
    await input.fill(`${SPAWN_PROMPT_MARKER} ${UPDATE_RESUME_MARKER} on the release checklist`);
    await input.press("Enter");
    await expect.poll(() => launched.mockProvider?.heldRequests(), { timeout: 60_000 }).toBe(1);
    await runFromSearch(app, page, "updates.check");
    await switchOnByKeys(page);
    await page.waitForTimeout(90_000);
    expect(app.process().exitCode).toBeNull();
    expect(existsSync(join(starter, "update.json"))).toBe(false);
    expect(await page.evaluate(() => window.infinitary.update.status())).toMatchObject({
      updateAvailable: true,
      install: { restarts: true },
    });

    const exited = once(app.process(), "exit");
    turn.open = true;
    launched.mockProvider?.releaseHeldCrew();
    await exited;
    expect(JSON.parse(readFileSync(join(starter, "update.json"), "utf8"))).toEqual({ from, to });
  } finally {
    await launched.close();
  }
});
