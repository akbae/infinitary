import { rmSync } from "node:fs";
import { encodeConsentSwitch } from "@shared/consentSwitches";
import type { HooksView } from "@shared/hooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeHost, quotaFixture, waitFor } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type Core, startCore } from "./index";
import { createAppTools } from "./pi/appTools";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { consentSwitchCardId } from "./switches/consentSwitchCards";

/**
 * INFI-57's approved plan, part switch-cards (the captain: "can you update
 * it so that settings can be updated from mobile?"): each consent switch has
 * a host card whose button sends the request Settings sends, bound to the
 * state the card drew, and the first mate can only put the card up.
 */

let userDataDir: string;
let core: Core;

beforeAll(async () => {
  userDataDir = scratchDir("infinitary-switch-cards-");
  process.env.PI_OFFLINE = "1";
  quotaFixture("infinitary-switch-cards-quota-", []);
  core = await startCore({
    ...fakeHost(userDataDir).host,
    browser: {
      open: async () => {
        throw new Error("A switch card must not open a task browser.");
      },
    },
  });
}, 60_000);

afterAll(async () => {
  await core?.dispose();
  await core?.services.workspace.poolSettled();
  await core?.services.workspace.deletionsSettled();
  await catalogRefreshesSettled();
  rmSync(userDataDir, { recursive: true, force: true });
  delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
});

/** What the first mate's app_change reaches for a switch line: the host's own proposal. */
const asFirstMate = (action: string, value: unknown) =>
  core.services.supervisor.hostOps.consentSwitches?.propose(action, value) ??
  Promise.reject(new Error("not wired"));

const cardOf = async (id: string) =>
  (await core.dispatch("inf:cards:list", [])).find((card) => card.id === id);

/** What the window's tap on a card's button sends. */
async function press(id: string, action = "set") {
  const card = await cardOf(id);
  const effect = card?.actions?.find((each) => each.id === action)?.effect;
  if (effect?.kind !== "host") throw new Error(`${id} has no host button ${action}`);
  core.services.supervisor.hostOps.runHostOp(effect);
  return effect;
}

const hooksEnabled = async () =>
  ((await core.dispatch("inf:settings:hooks:get", [])) as HooksView).enabled;

describe("a switch's card sets the switch through Settings' own request", () => {
  it("the Hooks switch: Turn on, then Turn off", async () => {
    const start = await hooksEnabled();
    expect(start).toBe(false);
    const asked = await asFirstMate("hooks", { row: true });
    const id = consentSwitchCardId({ kind: "hooks" });
    expect(asked.text).toContain(id);
    expect(await hooksEnabled()).toBe(false);
    const card = await cardOf(id);
    expect(card?.actions?.map((action) => [action.id, action.danger, action.declines])).toEqual([
      ["set", true, undefined],
      ["not-now", undefined, true],
    ]);
    await press(id);
    await waitFor(() => !core.services.supervisor.cards.snapshot().some((c) => c.id === id));
    expect(await hooksEnabled()).toBe(true);

    await asFirstMate("hooks", { row: true });
    await press(id);
    await waitFor(() => !core.services.supervisor.cards.snapshot().some((c) => c.id === id));
    expect(await hooksEnabled()).toBe(false);
  });

  it("a web search source", async () => {
    const view = async () => await core.dispatch("inf:settings:web-search:get", []);
    const before = (await view()).rows.find((row) => row.id === "exa");
    expect(before?.allowed).toBe(true);
    await asFirstMate("web-search-source", { row: "exa" });
    const id = consentSwitchCardId({ kind: "web-search", row: "exa" });
    await press(id);
    await waitFor(() => !core.services.supervisor.cards.snapshot().some((c) => c.id === id));
    expect((await view()).rows.find((row) => row.id === "exa")?.allowed).toBe(false);
    await core.dispatch("inf:settings:web-search:set", ["exa", true]);
  });

  it("Diagnostics", async () => {
    const enabled = async () =>
      (
        (await core.dispatch("inf:settings:sharing:get", [])) as {
          diagnostics: { enabled: boolean };
        }
      ).diagnostics.enabled;
    const start = await enabled();
    await asFirstMate("diagnostics", {});
    const id = consentSwitchCardId({ kind: "diagnostics" });
    expect(await enabled()).toBe(start);
    await press(id);
    await waitFor(() => !core.services.supervisor.cards.snapshot().some((c) => c.id === id));
    expect(await enabled()).toBe(!start);
    await core.dispatch("inf:settings:sharing:set", ["diagnostics", start]);
  });

  it("Your panels", async () => {
    const enabled = async () => (await core.dispatch("inf:shell:preferences", [])).panels.enabled;
    const start = await enabled();
    await asFirstMate("panels-switch", {});
    const id = consentSwitchCardId({ kind: "panels" });
    await press(id);
    await waitFor(() => !core.services.supervisor.cards.snapshot().some((c) => c.id === id));
    expect(await enabled()).toBe(!start);
    await core.dispatch("inf:settings:panels:set", [start]);
  });

  it("Allow a private site, which a tap only adds", async () => {
    const asked = await asFirstMate("private-site-allow", { site: "Wiki.Corp.Example" });
    const id = consentSwitchCardId({ kind: "private-site", site: "wiki.corp.example" });
    expect(asked.text).toContain(id);
    await press(id);
    await waitFor(() => !core.services.supervisor.cards.snapshot().some((c) => c.id === id));
    expect(await core.dispatch("inf:browser:private-sites", [])).toEqual({
      available: true,
      sites: ["wiki.corp.example"],
    });
    const again = await asFirstMate("private-site-allow", { site: "wiki.corp.example" });
    expect(again.text).toBe("That switch is already on.");
    expect(await cardOf(id)).toBeUndefined();
  });
});

describe("a card that no longer matches the switch", () => {
  it("refuses the tap and draws the card again from the state now", async () => {
    await asFirstMate("hooks", { row: true });
    const id = consentSwitchCardId({ kind: "hooks" });
    const drawnOff = await press(id);
    await waitFor(() => !core.services.supervisor.cards.snapshot().some((c) => c.id === id));
    expect(await hooksEnabled()).toBe(true);

    // The card drawn while off is pressed again: the switch is on since.
    core.services.supervisor.hostOps.runHostOp(drawnOff);
    await waitFor(() => core.services.supervisor.cards.snapshot().some((c) => c.id === id));
    expect(await hooksEnabled()).toBe(true);
    const redrawn = await cardOf(id);
    expect(redrawn?.body).toContain("<mark>");
    const turnOff = redrawn?.actions?.find((action) => action.id === "set");
    expect(turnOff?.effect).toMatchObject({
      kind: "host",
      arg: encodeConsentSwitch({ switch: { kind: "hooks" }, from: true }),
    });
    await core.dispatch("inf:settings:hooks:change", [{ kind: "enabled", enabled: false }]);
  });
});

describe("the first mate cannot set a switch", () => {
  it("only puts the card up, and puts up none for a switch already as asked or unlisted", async () => {
    const before = await hooksEnabled();
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((tool) => tool.name === "app_change");
    for (const [action, value] of [
      ["hooks", { row: true }],
      ["diagnostics", {}],
      ["panels-switch", {}],
      ["web-search-source", { row: "exa" }],
      ["private-site-allow", { site: "other.corp.example" }],
    ] as const)
      await change?.run({ action, value, evidence: "the captain asked for it" });
    expect(await hooksEnabled()).toBe(before);
    expect(await core.dispatch("inf:browser:private-sites", [])).toMatchObject({
      sites: ["wiki.corp.example"],
    });
    expect((await core.dispatch("inf:settings:web-search:get", [])).rows[0]?.allowed).toBe(true);
    const asked = await asFirstMate("hooks", { row: true });
    expect(asked.text).toContain("only their tap sets it");
    expect(await hooksEnabled()).toBe(before);

    const gone = await asFirstMate("hooks", { id: "no-such-hook", off: true });
    expect(gone.text).toBe("That switch is not listed now, so there is no card for it.");
    expect(await cardOf(consentSwitchCardId({ kind: "hook", id: "no-such-hook" }))).toBeUndefined();

    const bad = await asFirstMate("private-site-allow", { site: "http://" });
    expect(await core.dispatch("inf:browser:private-sites", [])).toMatchObject({
      sites: ["wiki.corp.example"],
    });
    expect(bad.text).not.toContain("Switch card put up");
  });
});
