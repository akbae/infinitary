import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * The captain's ask for telling groups of work apart on the stage: "can we
 * color code them", "just by the logical group of work of the overarching
 * task", then "some dividing borders" (docs/crew-orbits.md, "Overarching
 * task colors" and "Project regions"). Grouped by project, a task with parts
 * and each of its parts wear one color, whichever repository a part works
 * in, another such task's crew wear a different one, a crewmate on a task
 * of its own keeps the accent, and each region's border is the quiet color.
 *
 * Data: the seed's Scratch task with a part in each of two repositories, a
 * task in harbor with two parts, two tasks of their own in atlas and one in
 * Scratch.
 * Completion signal: both project groups named on the stage, and every
 * crewmate's anchor painted.
 * Platform prerequisites: none.
 * Shared resources: none beyond the page this file draws its one window in.
 */

type Rgb = [number, number, number];

const CREW = [
  "launch",
  "launch-atlas",
  "launch-harbor",
  "audit",
  "audit-logs",
  "audit-keys",
  "atlas-own",
  "atlas-chore",
  "scratch-own",
];

function ink(x: number, y: number, reach: { x: number; y: number }): Rgb | null {
  const sum = [0, 0, 0];
  let count = 0;
  for (const canvas of document.querySelectorAll<HTMLCanvasElement>("canvas[data-crew-layer]")) {
    const box = canvas.getBoundingClientRect();
    const k = canvas.width / box.width;
    const data = canvas
      .getContext("2d")
      ?.getImageData(
        Math.round((x - reach.x - box.left) * k),
        Math.round((y - reach.y - box.top) * k),
        Math.ceil(2 * reach.x * k),
        Math.ceil(2 * reach.y * k),
      ).data;
    if (!data) continue;
    for (let i = 0; i < data.length; i += 4) {
      // Lines and solids only: a region's wash is fainter than this.
      if ((data[i + 3] as number) < 60) continue;
      for (const c of [0, 1, 2]) sum[c] = (sum[c] as number) + (data[i + c] as number);
      count += 1;
    }
  }
  return count === 0 ? null : (sum.map((v) => v / count) as Rgb);
}

const anchor = (id: string) =>
  document.querySelector<HTMLElement>(`[data-crew-model-anchor="${id}"][data-painted]`);

function crewInk(id: string): Rgb | null {
  const box = anchor(id)?.getBoundingClientRect();
  return box ? ink(box.x, box.y, { x: 12, y: 12 }) : null;
}

const groupOf = (id: string) =>
  document.querySelector(`[data-crew-model-name="${id}"]`)?.getAttribute("data-crew-computer");

function borderInk(group: string): Rgb | null {
  const box = document.querySelector(`[data-computer-cluster="${group}"]`)?.getBoundingClientRect();
  return box ? ink(box.x + box.width / 2, box.y - 5, { x: 2, y: 5 }) : null;
}

function token(name: string): Rgb {
  const probe = document.createElement("span");
  probe.style.color = `var(${name})`;
  document.body.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number) as Rgb;
}

const apart = (a: Rgb | null, b: Rgb | null) =>
  a && b ? Math.max(...a.map((v, i) => Math.abs(v - (b[i] as number)))) : Number.NaN;
const SAME = 14;
const DIFFERENT = 40;

test("grouped by project, a task with parts and its parts wear one color inside the bordered regions, and a task of its own keeps the accent", async () => {
  const bridge = fakeBridge(subscribed(await seededHome()));
  await openSize();
  await openWindow(bridge);
  await expect
    .poll(() => document.querySelectorAll('[data-computer-cluster^="project:"]').length, {
      message: "the two project groups were never drawn",
      timeout: 30_000,
    })
    .toBe(2);
  await expect
    .poll(() => CREW.filter((id) => crewInk(id) === null), { timeout: 30_000 })
    .toEqual([]);

  const [atlas, harbor] = [groupOf("atlas-own"), groupOf("audit")];
  expect(atlas).toMatch(/^project:/);
  expect(harbor).toMatch(/^project:/);
  expect(harbor).not.toBe(atlas);
  expect(groupOf("atlas-chore")).toBe(atlas);
  expect(groupOf("audit-logs")).toBe(harbor);
  expect(groupOf("audit-keys")).toBe(harbor);
  for (const id of ["launch", "launch-atlas", "launch-harbor", "scratch-own"])
    expect(groupOf(id), `${id} is keyed in Scratch and stays home`).toBe("home");

  const [accent, quiet] = [token("--wire-accent"), token("--fg-3")];
  await expect
    .poll(
      () => ({
        launchAcrossRepositories: apart(crewInk("launch-atlas"), crewInk("launch-harbor")) < SAME,
        launchItself: apart(crewInk("launch"), crewInk("launch-atlas")) < SAME,
        auditParts: apart(crewInk("audit-logs"), crewInk("audit-keys")) < SAME,
        auditItself: apart(crewInk("audit"), crewInk("audit-logs")) < SAME,
        tasksApart: apart(crewInk("launch"), crewInk("audit")) > DIFFERENT,
        launchNotAccent: apart(crewInk("launch"), accent) > DIFFERENT,
        auditNotAccent: apart(crewInk("audit"), accent) > DIFFERENT,
        ownInProjectKeepsAccent: apart(crewInk("atlas-own"), accent) < SAME,
        ownInScratchKeepsAccent: apart(crewInk("scratch-own"), accent) < SAME,
        atlasBorder: apart(borderInk(atlas ?? ""), quiet) < SAME,
        harborBorder: apart(borderInk(harbor ?? ""), quiet) < SAME,
      }),
      { timeout: 30_000 },
    )
    .toEqual({
      launchAcrossRepositories: true,
      launchItself: true,
      auditParts: true,
      auditItself: true,
      tasksApart: true,
      launchNotAccent: true,
      auditNotAccent: true,
      ownInProjectKeepsAccent: true,
      ownInScratchKeepsAccent: true,
      atlasBorder: true,
      harborBorder: true,
    });
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
