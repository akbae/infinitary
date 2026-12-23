import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { messageBox, messageBoxLocator } from "./prompt";
import { openSize, openWindow } from "./window";

/**
 * Intent: INFI-34 skill-commands, the captain's pick of a list for typing
 * help - typing a slash opens the matching commands, the arrow keys move,
 * Tab completes the first word, Esc closes, and a name that is already whole
 * sends with Enter.
 */
const commands = [
  { name: "keep-working", description: "Keep the Mac awake with the lid closed." },
  { name: "review-mr", description: "Review a merge request." },
];

const names = () =>
  [...document.querySelectorAll("[data-voice-input-command]")].map((row) =>
    row.getAttribute("data-voice-input-command"),
  );

test("a typed slash lists matching commands that the keys pick, complete and close", async () => {
  const bridge = fakeBridge(subscribed(freshHome()));
  bridge.answer("inf:converse", { ok: true });
  bridge.answer("inf:composer:commands", commands);
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => messageBox()?.disabled).toBe(false);
  await userEvent.click(messageBoxLocator());

  await userEvent.keyboard("/");
  await expect.poll(names).toEqual(["feedback", "keep-working", "review-mr"]);
  await userEvent.keyboard("ke");
  await expect.poll(names).toEqual(["keep-working"]);

  await userEvent.keyboard("{Tab}");
  await expect.poll(() => messageBox()?.value).toBe("/keep-working ");
  expect(names()).toEqual([]);

  await userEvent.keyboard("{Backspace}");
  await expect.poll(names).toEqual(["keep-working"]);
  await userEvent.keyboard("{Escape}");
  await expect.poll(names).toEqual([]);
  expect(messageBox()?.value).toBe("/keep-working");

  await userEvent.keyboard("{Enter}");
  await expect.poll(() => bridge.requests("inf:converse").length).toBe(1);
});
