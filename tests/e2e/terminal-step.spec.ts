import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { claimLink } from "@core/devices/dial";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import type { RequiredAction } from "../../src/shared/requiredActions";
import { connectClient } from "../helpers/connectionClient";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { readInMain } from "./mainProcess";
import { expandDock, nowRow, openGroup, pressRow } from "./rails";
import { clickInBody, shownCard } from "./stack";

/**
 * A step only the captain can do that runs in their own terminal (the #399
 * plan; docs/required-actions.md, "A step that runs in your terminal"). The
 * card shows the command whole with Copy, Run in Terminal opens it through
 * the system's opener - here a stand-in that plays the person's terminal,
 * running the shipped wrapper under /bin/sh and pressing Return - and how it
 * ended comes back to the step's thread. Exit 0 completes the step; exit 3
 * offers it again. A window in front of none of its computers gets no button,
 * and the card names where to press it. Every window offers I ran it myself,
 * which finishes the step on the captain's word (INF-14990).
 */

const TITLE = "Rebuild this Mac's system";

function standInOpener(root: string): string {
  const program = join(root, "open-terminal");
  const typed = join(root, "typed");
  writeFileSync(typed, "\n");
  writeFileSync(
    program,
    `#!/bin/sh\n( SHELL=/bin/sh /bin/sh "$1" < '${typed}' > /dev/null 2>&1 & )\n`,
    { mode: 0o700 },
  );
  return program;
}

function seed(userDataDir: string, command: string, on: string[]): { key: string; id: string } {
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true });
    const source = seedTask(tasks, {
      id: "nix-source",
      title: "Add a flake input",
      status: "completed",
    });
    const action: RequiredAction = {
      id: "rebuild",
      target: "this Mac",
      title: TITLE,
      consequence: "Until then this Mac keeps its old system.",
      whyOnlyYou: "It needs your administrator password",
      instructions: ["Read the command in your terminal, then press Return."],
      criterion: "darwin-rebuild exits with status 0.",
      prerequisites: [],
      completion: { kind: "terminal" },
      terminal: { command, on },
    };
    tasks.delivery.declareRequiredActions(
      source.id,
      { cardId: "card-nix-1", offerId: "offer-1", actions: [action] },
      true,
    );
    const row = tasks.listOpen().find((record) => record.delivery?.captainAction);
    if (!row) throw new Error("The step filed no row");
    tasks.delivery.presentCaptainAction(row.id);
    tasks.delivery.deferCaptainAction(row.id);
    return { key: row.key, id: row.id };
  } finally {
    db.close();
  }
}

async function open(command: string, on: string[]) {
  const userDataDir = scratchDir("infinitary-terminal-step-");
  const row = seed(userDataDir, command, on);
  const launched = await launchApp({
    userDataDir,
    env: { INFINITARY_TERMINAL_OPENER: standInOpener(scratchDir("infinitary-terminal-opener-")) },
  });
  const { app, page } = launched;
  await resizeWindow(app, page, { width: 1280, height: 900 });
  await expandDock(page, "now");
  await openGroup(page, "waiting");
  await expect(nowRow(page, row.key)).toBeVisible();
  await pressRow(page, row.key);
  const card = shownCard(page, TITLE);
  await expect(card).toBeVisible();
  return { launched, page, card, row };
}

/** The step's own card, which the host draws for the task the step filed. */
const stepCard = (taskId: string) => `card-fm-required-action-${taskId}`;

const idOf = (actions: string[] | undefined, prefix: string) =>
  actions?.find((id) => id.startsWith(prefix)) ?? "";

const thread = (page: import("@playwright/test").Page, taskId: string) =>
  page.evaluate(
    async (id) => (await window.infinitary.cards.thread(id)).messages.map((line) => line.text),
    stepCard(taskId),
  );

test("Run in Terminal runs the step's command after Return and completes it on exit 0", async () => {
  const { launched, page, card, row } = await open("printf 'switched\\n'", ["this-mac"]);
  try {
    const body = cardBody(page, TITLE);
    await expect(body.locator("pre")).toHaveText("printf 'switched\\n'");
    await expect(body.getByRole("button", { name: "Copy" })).toBeVisible();
    // Native Copy is exercised only on the disposable Linux CI desktop, never this computer's clipboard.
    if (process.platform === "linux" && process.env.CI === "true") {
      const clipboard = () =>
        readInMain(() => launched.app.evaluate(({ clipboard }) => clipboard.readText()));
      await readInMain(() =>
        launched.app.evaluate(({ clipboard }) => clipboard.writeText("before Copy")),
      );
      await clickInBody(body.getByRole("button", { name: "Copy" }));
      await expect.poll(clipboard).toBe("printf 'switched\\n'");
    }
    await card.getByRole("button", { name: /^Run in Terminal/ }).click();
    await expect
      .poll(() => thread(page, row.id))
      .toEqual(
        expect.arrayContaining([
          expect.stringMatching(
            /^Opened in your terminal on .+\. Nothing runs until you press Return there\.$/,
          ),
          expect.stringMatching(
            /^It ran in your terminal on .+ and exited with status 0\.\n\nswitched$/,
          ),
        ]),
      );
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
            (task) => task.key === row.key,
          )?.status,
      )
      .toBe("done");
  } finally {
    await launched.close();
  }
});

test("a step whose command exits 3 comes back with its output", async () => {
  const { launched, page, card, row } = await open("printf 'error: no flake\\n'; exit 3", [
    "this-mac",
  ]);
  try {
    await card.getByRole("button", { name: /^Run in Terminal/ }).click();
    await expect
      .poll(() => thread(page, row.id))
      .toEqual(
        expect.arrayContaining([
          expect.stringMatching(/exited with status 3\.\n\nerror: no flake$/),
        ]),
      );
    // Offered again: the step's open card carries Run in Terminal once more.
    await expect
      .poll(async () =>
        (await page.evaluate(() => window.infinitary.cards.list()))
          .find((open) => open.id === stepCard(row.id))
          ?.actions.map((action) => action.id),
      )
      .toContain("run-in-terminal");
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    expect(board.tasks.find((task) => task.key === row.key)?.status).toBe("open");
  } finally {
    await launched.close();
  }
});

test("a window in front of none of the step's computers names where to press Run in Terminal", async () => {
  const { launched, page, card, row } = await open("printf 'switched\\n'", ["build-box"]);
  try {
    await expect(card.getByRole("button", { name: /^Run in Terminal/ })).toHaveCount(0);
    const body = cardBody(page, TITLE);
    await expect(body.locator("pre")).toHaveText("printf 'switched\\n'");
    await expect(
      body.getByText(
        "Press Run in Terminal in Infinitary's window on build-box. Your terminal shows this command again and runs it only when you press Return.",
      ),
    ).toBeVisible();
    // A press this window cannot see is refused before the card closes, naming where to press.
    const refused = await page.evaluate(async (id) => {
      try {
        await window.infinitary.cards.act(id, "run-in-terminal", "chrome");
        return "";
      } catch (error) {
        return (error as Error).message;
      }
    }, stepCard(row.id));
    expect(refused).toContain("Press Run in Terminal in Infinitary's window on build-box.");
    await expect(shownCard(page, "Rebuild this Mac's system")).toBeVisible();
  } finally {
    await launched.close();
  }
});

test("I ran it myself finishes the step from a window in front of none of its computers", async () => {
  const { launched, page, card, row } = await open("printf 'switched\\n'", ["build-box"]);
  try {
    await expect(card.getByRole("button", { name: /^Run in Terminal/ })).toHaveCount(0);
    await card.getByRole("button", { name: /^I ran it myself/ }).click();
    // Finished on the captain's word, which the step's record says, not on a run.
    await expect
      .poll(async () => {
        const task = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
          (entry) => entry.key === row.key,
        );
        return [task?.status, task?.requiredAction?.result];
      })
      .toEqual(["done", "Confirmed by you"]);
    await expect
      .poll(async () =>
        (await page.evaluate(() => window.infinitary.cards.list())).some(
          (open) => open.id === stepCard(row.id),
        ),
      )
      .toBe(false);
  } finally {
    await launched.close();
  }
});

/**
 * The captain's "let me run terminal commands from mobile" (docs/required-actions.md, "Run it on a
 * computer"): a stand-in iPhone, a paired view that reads no contract change and is in front of no
 * computer, gets Run it on the home's computer in place of Run in Terminal, presses it through
 * inf:cards:act, and the home runs the command with no terminal. The window on the home keeps Run in
 * Terminal and draws no Run it.
 */
async function withPhone(command: string) {
  const opened = await open(command, ["this-mac"]);
  const { link } = await opened.page.evaluate(() =>
    window.infinitary.devices.invite({ kind: "mac" }),
  );
  const phone = await connectClient(
    await claimLink(link, { kind: "mac", name: "A phone", system: "ios" }),
  );
  const phoneCard = async () =>
    (await phone.invoke("inf:cards:list", [])).find((card) => card.id === stepCard(opened.row.id));
  const phoneActions = async () => (await phoneCard())?.actions.map((action) => action.id);
  return { ...opened, phone, phoneCard, phoneActions };
}

test("a phone's Run it on the home's computer runs the step with no terminal and completes it on exit 0", async () => {
  const { launched, page, card, row, phone, phoneCard, phoneActions } =
    await withPhone("printf 'switched\\n'");
  try {
    await expect.poll(async () => idOf(await phoneActions(), "run-it-on-")).not.toBe("");
    const runId = idOf(await phoneActions(), "run-it-on-");
    expect(await phoneActions()).not.toContain("run-in-terminal");
    const here = (await phoneCard())?.actions.find((action) => action.id === runId);
    expect(here?.label).toMatch(/^Run it on .+/);
    expect(here?.default).not.toBe(true);
    // The window in front of the home keeps Run in Terminal and never draws Run it on.
    await expect(card.getByRole("button", { name: /^Run in Terminal/ })).toBeVisible();
    await expect(card.getByRole("button", { name: /^Run it on/ })).toHaveCount(0);
    await phone.invoke("inf:cards:act", [stepCard(row.id), runId, "chrome"]);
    await expect
      .poll(() => thread(page, row.id))
      .toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^Running on .+ at your press, with no terminal\. Stop ends it\.$/),
          expect.stringMatching(
            /^It ran on .+ at your press, with no terminal, and exited with status 0\.\n\nswitched$/,
          ),
        ]),
      );
    await expect
      .poll(async () => {
        const task = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
          (entry) => entry.key === row.key,
        );
        return [task?.status, task?.requiredAction?.result];
      })
      .toEqual(["done", "Ran at your press, with no terminal"]);
  } finally {
    await phone.close();
    await launched.close();
  }
});

test("a command that prompts fails at once with no terminal, and the step is offered again", async () => {
  const { launched, page, row, phone, phoneActions } = await withPhone("read -r answer");
  try {
    await expect.poll(async () => idOf(await phoneActions(), "run-it-on-")).not.toBe("");
    await phone.invoke("inf:cards:act", [
      stepCard(row.id),
      idOf(await phoneActions(), "run-it-on-"),
      "chrome",
    ]);
    await expect
      .poll(() => thread(page, row.id))
      .toEqual(expect.arrayContaining([expect.stringMatching(/exited with status 1\.$/)]));
    await expect.poll(async () => idOf(await phoneActions(), "run-it-on-")).not.toBe("");
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    expect(board.tasks.find((task) => task.key === row.key)?.status).toBe("open");
  } finally {
    await phone.close();
    await launched.close();
  }
});

test("Stop ends a run that is out, and a second run of the step is refused meanwhile", async () => {
  const { launched, page, row, phone, phoneActions } = await withPhone("sleep 60");
  try {
    await expect.poll(async () => idOf(await phoneActions(), "run-it-on-")).not.toBe("");
    const runId = idOf(await phoneActions(), "run-it-on-");
    await phone.invoke("inf:cards:act", [stepCard(row.id), runId, "chrome"]);
    // The card comes back with Stop on it and no second Run it on.
    await expect.poll(async () => idOf(await phoneActions(), "stop-run-")).not.toBe("");
    const stopId = idOf(await phoneActions(), "stop-run-");
    expect(await phoneActions()).not.toContain(runId);
    expect(await phone.invoke("inf:cards:act", [stepCard(row.id), runId, "chrome"])).toMatchObject({
      refusal: expect.stringContaining("not offered"),
    });
    await phone.invoke("inf:cards:act", [stepCard(row.id), stopId, "chrome"]);
    await expect
      .poll(() => thread(page, row.id))
      .toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^You stopped the run on .+\. The step still waits\.$/),
        ]),
      );
    await expect.poll(async () => idOf(await phoneActions(), "run-it-on-")).toBe(runId);
    expect(await phoneActions()).not.toContain(stopId);
    // A tap on the old Stop reaches no later run.
    expect(await phone.invoke("inf:cards:act", [stepCard(row.id), stopId, "chrome"])).toMatchObject(
      { refusal: expect.stringContaining("not offered") },
    );
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    expect(board.tasks.find((task) => task.key === row.key)?.status).toBe("open");
  } finally {
    await phone.close();
    await launched.close();
  }
});
