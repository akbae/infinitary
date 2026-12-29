import { existsSync, rmSync } from "node:fs";
import { ACTIONS, type ActionName } from "@shared/actions";
import {
  type ConsentSwitch,
  encodeConsentSwitch,
  HOOKS_VALUE_WORDS,
  proposalFor,
} from "@shared/consentSwitches";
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
  await new Promise((resolve) => setImmediate(resolve));
  rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 });
  expect(existsSync(userDataDir)).toBe(false);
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

const gone = (id: string) => () =>
  !core.services.supervisor.cards.snapshot().some((card) => card.id === id);

/** Puts up the card the first mate asks for, presses its Turn button and waits for the card to go. */
async function askAndPress(action: string, value: unknown, sw: ConsentSwitch) {
  const asked = await asFirstMate(action, value);
  const id = consentSwitchCardId(sw);
  expect(asked.text).toContain(id);
  await press(id);
  await waitFor(gone(id));
}

describe("a switch's card sets the switch through Settings' own request", () => {
  it("the Hooks switch: Turn on, then Turn off", async () => {
    expect(await hooksEnabled()).toBe(false);
    const id = consentSwitchCardId({ kind: "hooks" });
    expect((await asFirstMate("hooks", { row: true, on: true })).text).toContain(id);
    expect(await hooksEnabled()).toBe(false);
    const card = await cardOf(id);
    expect(card?.actions?.map((action) => [action.id, action.danger, action.declines])).toEqual([
      ["set", true, undefined],
      ["not-now", undefined, true],
    ]);
    await press(id);
    await waitFor(gone(id));
    expect(await hooksEnabled()).toBe(true);

    await askAndPress("hooks", { row: true, on: false }, { kind: "hooks" });
    expect(await hooksEnabled()).toBe(false);
  });

  it("the Exa web search source", async () => {
    const allowed = async () =>
      (await core.dispatch("inf:settings:web-search:get", [])).rows.find(
        (each) => each.id === "exa",
      )?.allowed;
    const start = await allowed();
    expect(start).toBe(true);
    await askAndPress(
      "web-search-source",
      { row: "exa", on: false },
      { kind: "web-search", row: "exa" },
    );
    expect(await allowed()).toBe(false);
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
    await askAndPress("diagnostics", { on: !start }, { kind: "diagnostics" });
    expect(await enabled()).toBe(!start);
    await core.dispatch("inf:settings:sharing:set", ["diagnostics", start]);
  });

  // Left off: turning panels back on seeds the personal workspace and queues git writes that outlive dispose.
  it("Your panels", async () => {
    const enabled = async () => (await core.dispatch("inf:shell:preferences", [])).panels.enabled;
    const start = await enabled();
    await askAndPress("panels-switch", { on: !start }, { kind: "panels" });
    expect(await enabled()).toBe(!start);
  });

  it("Allow a private site, which a tap only adds", async () => {
    const site = "wiki.corp.example";
    await askAndPress(
      "private-site-allow",
      { site: "Wiki.Corp.Example" },
      { kind: "private-site", site },
    );
    expect(await core.dispatch("inf:browser:private-sites", [])).toEqual({
      available: true,
      sites: [site],
    });
    const again = await asFirstMate("private-site-allow", { site });
    expect(again.text).toBe("That switch is already on.");
    expect(await cardOf(consentSwitchCardId({ kind: "private-site", site }))).toBeUndefined();
  });
});

describe("a card that no longer matches the switch", () => {
  it("refuses the tap and draws the card again from the state now", async () => {
    const id = consentSwitchCardId({ kind: "hooks" });
    await asFirstMate("hooks", { row: true, on: true });
    const drawnOff = await press(id);
    await waitFor(gone(id));
    expect(await hooksEnabled()).toBe(true);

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
  it("is refused every Settings request a switch card sends", async () => {
    const asFirstmate = (action?: ActionName) =>
      ({ kind: "firstmate", wake: "captain", evidence: "turn it on", action }) as const;
    for (const [action, channel, args] of [
      ["web-search-source", "inf:settings:web-search:set", ["exa", false]],
      ["image-generation-source", "inf:settings:image-generation:set", ["codex", false]],
      ["diagnostics", "inf:settings:sharing:set", ["diagnostics", true]],
      ["panels-switch", "inf:settings:panels:set", [false]],
      ["private-site-allow", "inf:browser:private-sites:add", ["other.corp.example"]],
    ] as const) {
      expect(ACTIONS[action].change).toBe(channel);
      await expect(
        core.dispatch(channel, args as never, asFirstmate(action)),
        action,
      ).rejects.toThrow("This action stays with the captain in Settings.");
    }
    await expect(
      core.dispatch(
        "inf:settings:hooks:change",
        [{ kind: "enabled", enabled: true }],
        asFirstmate("hooks"),
      ),
    ).rejects.toThrow("outside its action catalog");
    expect(await hooksEnabled()).toBe(false);
    expect((await core.dispatch("inf:browser:private-sites", [])).sites).not.toContain(
      "other.corp.example",
    );
  });

  it("reaches the right proposal from app_change, and refuses a hooks value of no listed shape", async () => {
    const reached: string[] = [];
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
      propose: async (action, value) => {
        const route = proposalFor(action, value);
        reached.push(`${action}:${route}`);
        if (route === "refused") return HOOKS_VALUE_WORDS;
        return route === "switch"
          ? (await asFirstMate(action, value)).text
          : "turn-on or project proposal";
      },
    }).find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    const ask = (action: string, value: unknown) =>
      change.run({ action, value, evidence: "the captain asked" });
    await ask("hooks", { row: true, on: true });
    await ask("hooks", { id: "guard", off: true });
    await ask("hooks", { id: "guard" });
    await ask("diagnostics", { on: true });
    expect(reached).toEqual(["hooks:switch", "hooks:switch", "hooks:hook", "diagnostics:switch"]);
    reached.length = 0;
    expect((await ask("hooks", { id: "guard", on: false })).text).toBe(HOOKS_VALUE_WORDS);
    expect(reached).toEqual(["hooks:refused"]);
    core.services.supervisor.cards.hostCards.withdrawHostCard(
      consentSwitchCardId({ kind: "hooks" }),
      "test",
    );
    core.services.supervisor.cards.hostCards.withdrawHostCard(
      consentSwitchCardId({ kind: "diagnostics" }),
      "test",
    );
  });

  it("only puts the card up, and puts up none for a switch already as asked or unlisted", async () => {
    const before = await hooksEnabled();
    const asked = await asFirstMate("hooks", { row: true, on: !before });
    expect(asked.text).toContain("only their tap sets it");
    expect(await hooksEnabled()).toBe(before);
    const id = consentSwitchCardId({ kind: "hooks" });
    expect(await cardOf(id)).toBeDefined();
    core.services.supervisor.cards.hostCards.withdrawHostCard(id, "test");

    expect((await asFirstMate("hooks", { row: true, on: before })).text).toBe(
      before ? "That switch is already on." : "That switch is already off.",
    );
    expect(await cardOf(id)).toBeUndefined();
    const bad = await asFirstMate("private-site-allow", { site: "http://" });
    expect(bad.text).not.toContain("Switch card put up");
  });
});
