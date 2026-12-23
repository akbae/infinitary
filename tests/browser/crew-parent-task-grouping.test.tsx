import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * The captain's ask on INFI-33: "I told you NOT to group by project and to
 * instead group by parent task. why do I see project labels for orbits??"
 * Grouped by parent task, each worker sits in the orbit of the top task above
 * it, named for that task, and a worker with no parent task sits on the
 * brain's ring with no name; no orbit carries a project's name
 * (docs/crew-orbits.md, "Grouping the crew").
 *
 * Data: the seed's Scratch task with a part in each of two repositories, a
 * task in harbor with two parts, two tasks of their own in atlas and one in
 * Scratch.
 * Completion signal: the two parent groups named on the stage.
 * Platform prerequisites: none.
 * Shared resources: none beyond the page this file draws its one window in.
 */

const groupOf = (id: string) =>
  document.querySelector(`[data-crew-model-name="${id}"]`)?.getAttribute("data-crew-computer");

const IN_LAUNCH = ["launch", "launch-atlas", "launch-harbor"];
const IN_AUDIT = ["audit", "audit-logs", "audit-keys"];
const NO_PARENT = ["atlas-own", "atlas-chore", "scratch-own"];

test("grouped by parent task, each worker sits in its top task's orbit and a worker with no parent sits on the brain's ring", async () => {
  const bridge = fakeBridge(subscribed(await seededHome()));
  await openSize();
  await openWindow(bridge);
  await expect
    .poll(() => document.querySelectorAll('[data-computer-cluster^="project:"]').length, {
      message: "the two parent task groups were never drawn",
      timeout: 30_000,
    })
    .toBe(2);
  await expect
    .poll(() => [...IN_LAUNCH, ...IN_AUDIT, ...NO_PARENT].filter((id) => groupOf(id) == null), {
      timeout: 30_000,
    })
    .toEqual([]);

  expect(IN_LAUNCH.map(groupOf)).toEqual(IN_LAUNCH.map(() => "project:task:launch"));
  expect(IN_AUDIT.map(groupOf)).toEqual(IN_AUDIT.map(() => "project:task:audit"));
  expect(NO_PARENT.map(groupOf)).toEqual(NO_PARENT.map(() => "home"));
  const clusters = [...document.querySelectorAll("[data-computer-cluster]")].map((el) =>
    el.getAttribute("data-computer-cluster"),
  );
  expect(
    clusters.filter((id) => id?.startsWith("project:") && !id.startsWith("project:task:")),
  ).toEqual([]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
