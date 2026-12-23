import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * The captain's ask for telling groups of work apart on the stage: "can we
 * color code them", "just by the logical group of work of the overarching
 * task", then "can the orbit be lightly highlighted with the containing
 * color" (docs/crew-orbits.md, "Overarching task colors" and "Group orbits").
 * Grouped by project, a task with parts sits with its parts in a group of
 * its own, whichever repository a part works in, they wear one color and
 * the group's orbit is lit in it; another such task's group wears a
 * different one; a crewmate on a task of its own keeps the accent, and its
 * project's orbit is lit in the quiet color.
 *
 * Data: the seed's Scratch task with a part in each of two repositories, a
 * task in harbor with two parts, two tasks of their own in atlas and one in
 * Scratch.
 * Completion signal: the three groups named on the stage, and every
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

const anchor = (id: string) =>
  document
    .querySelector<HTMLElement>(`[data-crew-model-anchor="${id}"][data-painted]`)
    ?.getBoundingClientRect();

/** The mean color the crew layers hold in a box, of pixels in an alpha band and clear of `around`. */
function ink(
  box: { left: number; top: number; right: number; bottom: number },
  alpha: { from: number; to: number },
  around: { x: number; y: number }[] = [],
  clear = 0,
): Rgb | null {
  const sum = [0, 0, 0];
  let count = 0;
  for (const canvas of document.querySelectorAll<HTMLCanvasElement>("canvas[data-crew-layer]")) {
    const at = canvas.getBoundingClientRect();
    const k = canvas.width / at.width;
    const [left, top] = [Math.round((box.left - at.left) * k), Math.round((box.top - at.top) * k)];
    const [width, height] = [
      Math.ceil((box.right - box.left) * k),
      Math.ceil((box.bottom - box.top) * k),
    ];
    const data = canvas.getContext("2d")?.getImageData(left, top, width, height).data;
    if (!data) continue;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] as number;
      if (a < alpha.from || a > alpha.to) continue;
      const x = at.left + (left + ((i / 4) % width)) / k;
      const y = at.top + (top + Math.floor(i / 4 / width)) / k;
      if (around.some((p) => Math.hypot(p.x - x, p.y - y) < clear)) continue;
      for (const c of [0, 1, 2]) sum[c] = (sum[c] as number) + (data[i + c] as number);
      count += 1;
    }
  }
  return count === 0 ? null : (sum.map((v) => v / count) as Rgb);
}

// A crewmate's wires are solid; a lit orbit is a faint line (GROUP_ORBIT, crew/crewmate.ts).
const WIRES = { from: 130, to: 255 };
const ORBIT_LINE = { from: 40, to: 125 };

function crewInk(id: string): Rgb | null {
  const at = anchor(id);
  return at
    ? ink({ left: at.x - 12, top: at.y - 12, right: at.x + 12, bottom: at.y + 12 }, WIRES)
    : null;
}

const groupOf = (id: string) =>
  document.querySelector(`[data-crew-model-name="${id}"]`)?.getAttribute("data-crew-computer");

/** The ink round a group's crew, clear of every crewmate: its lit orbit. */
function orbitInk(members: string[]): Rgb | null {
  const all = CREW.flatMap((id) => anchor(id) ?? []);
  const own = members.flatMap((id) => anchor(id) ?? []);
  if (own.length < members.length) return null;
  return ink(
    {
      left: Math.min(...own.map((p) => p.x)) - 16,
      top: Math.min(...own.map((p) => p.y)) - 16,
      right: Math.max(...own.map((p) => p.x)) + 16,
      bottom: Math.max(...own.map((p) => p.y)) + 16,
    },
    ORBIT_LINE,
    all,
    34,
  );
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

const LAUNCH = ["launch", "launch-atlas", "launch-harbor"];
const AUDIT = ["audit", "audit-logs", "audit-keys"];
const ATLAS = ["atlas-own", "atlas-chore"];

test("grouped by project, a task with parts sits with its parts in one color on an orbit lit in that color, and a task of its own keeps the accent", async () => {
  const bridge = fakeBridge(subscribed(await seededHome()));
  await openSize();
  await openWindow(bridge);
  await expect
    .poll(() => document.querySelectorAll('[data-computer-cluster^="project:"]').length, {
      message: "the three groups were never drawn",
      timeout: 30_000,
    })
    .toBe(3);
  await expect
    .poll(() => CREW.filter((id) => crewInk(id) === null), { timeout: 30_000 })
    .toEqual([]);

  expect(LAUNCH.map(groupOf)).toEqual(LAUNCH.map(() => "project:task:launch"));
  expect(AUDIT.map(groupOf)).toEqual(AUDIT.map(() => "project:task:audit"));
  const atlas = groupOf("atlas-own");
  expect(atlas).toMatch(/^project:(?!task:)/);
  expect(groupOf("atlas-chore")).toBe(atlas);
  expect(groupOf("scratch-own"), "a Scratch task of its own stays home").toBe("home");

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
        launchOrbit: apart(orbitInk(LAUNCH), crewInk("launch")) < SAME,
        auditOrbit: apart(orbitInk(AUDIT), crewInk("audit")) < SAME,
        atlasOrbit: apart(orbitInk(ATLAS), quiet) < SAME,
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
      launchOrbit: true,
      auditOrbit: true,
      atlasOrbit: true,
    });
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
