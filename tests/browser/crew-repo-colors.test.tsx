import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * The captain's ask for telling projects apart on the stage: "can we color
 * code them", then "some dividing borders" (docs/crew-orbits.md, "Repository
 * colors" and "Project regions"). Grouped by project, each crewmate wears
 * the color of the repository it works in, a crewmate keyed to Scratch that
 * works in a repository wears that repository's color and sits in its
 * project's region, and each region's border is drawn in its color.
 *
 * Data: the seed's two projects of two idle crew each, a Scratch crewmate
 * with no repository and a Scratch crewmate working in harbor.
 * Completion signal: both project groups named on the stage, and every
 * crewmate's anchor painted.
 * Platform prerequisites: none.
 * Shared resources: none beyond the page this file draws its one window in.
 */

type Rgb = [number, number, number];

const CREW = ["atlas-1", "atlas-2", "harbor-1", "harbor-2", "scratch-plain", "scratch-harbor"];

/** The mean color the stage's layers hold within `reach` px of a point, or null where they hold none. */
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

/** The color of the border just above a project group's name. */
function borderInk(group: string): Rgb | null {
  const box = document.querySelector(`[data-computer-cluster="${group}"]`)?.getBoundingClientRect();
  return box ? ink(box.x + box.width / 2, box.y - 5, { x: 2, y: 5 }) : null;
}

/** A token's color as the page resolves it. */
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

test("grouped by project, crew wear their repository's color inside its bordered region, a Scratch task in a repository included", async () => {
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

  const [atlas, harbor] = [groupOf("atlas-1"), groupOf("harbor-1")];
  expect(atlas).toMatch(/^project:/);
  expect(harbor).toMatch(/^project:/);
  expect(harbor).not.toBe(atlas);
  expect(groupOf("atlas-2")).toBe(atlas);
  expect(groupOf("harbor-2")).toBe(harbor);
  expect(groupOf("scratch-harbor"), "a Scratch task in harbor sits in harbor's region").toBe(
    harbor,
  );
  expect(groupOf("scratch-plain"), "a Scratch task with no repository stays home").toBe("home");

  const accent = token("--wire-accent");
  await expect
    .poll(
      () => ({
        atlas: apart(crewInk("atlas-1"), crewInk("atlas-2")) < SAME,
        harbor: apart(crewInk("harbor-1"), crewInk("harbor-2")) < SAME,
        scratchInHarbor: apart(crewInk("scratch-harbor"), crewInk("harbor-1")) < SAME,
        projectsApart: apart(crewInk("atlas-1"), crewInk("harbor-1")) > DIFFERENT,
        atlasNotAccent: apart(crewInk("atlas-1"), accent) > DIFFERENT,
        harborNotAccent: apart(crewInk("harbor-1"), accent) > DIFFERENT,
        noRepositoryKeepsAccent: apart(crewInk("scratch-plain"), accent) < SAME,
        atlasBorder: apart(borderInk(atlas ?? ""), crewInk("atlas-1")) < SAME,
        harborBorder: apart(borderInk(harbor ?? ""), crewInk("harbor-1")) < SAME,
      }),
      { timeout: 30_000 },
    )
    .toEqual({
      atlas: true,
      harbor: true,
      scratchInHarbor: true,
      projectsApart: true,
      atlasNotAccent: true,
      harborNotAccent: true,
      noRepositoryKeepsAccent: true,
      atlasBorder: true,
      harborBorder: true,
    });
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
