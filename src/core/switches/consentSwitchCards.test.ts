import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import type { HooksChange, SavedHooks } from "@shared/hooks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ResolveClaudeSettings } from "../claude/claudeAccess";
import { HomeHooks } from "../hooks/homeHooks";
import { ConsentSwitchCards, consentSwitchCardId } from "./consentSwitchCards";

/**
 * INFI-57's approved plan, part switch-cards: one hook's card only turns it
 * off, through the same `HomeHooks` change as Settings' Turn off, and a hook
 * that left the list has no card.
 */

let root: string;
let saved: SavedHooks;
let cards: Map<string, Card>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "inf-switch-card-"));
  mkdirSync(join(root, "home", ".claude", "hooks"), { recursive: true });
  saved = { enabled: true, approved: [], written: [] };
  cards = new Map();
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function setup() {
  const path = join(root, "home", ".claude", "hooks", "guard.sh");
  writeFileSync(path, "#!/bin/sh\nexit 0\n");
  chmodSync(path, 0o755);
  const resolve: ResolveClaudeSettings = async () => ({
    effective: {},
    provenance: {},
    sources: [
      {
        source: "user" as never,
        settings: {
          hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: path }] }] },
        } as never,
        path: join(root, "home", ".claude", "settings.json"),
      },
    ],
  });
  const hooks = new HomeHooks({
    saved: { get: () => saved, set: (next) => (saved = next) },
    copies: join(root, "userData", "hooks", "files"),
    home: join(root, "home"),
    projects: () => [],
    now: () => 1_000,
    resolve,
  });
  const notes: string[] = [];
  const switches = new ConsentSwitchCards({
    cards: {
      raiseHostCard: (card) => cards.set(card.id, card as Card),
      withdrawHostCard: (id) => cards.delete(id),
    },
    note: (text) => notes.push(text),
  });
  switches.bindDispatch((async (channel: string, args: unknown[]) => {
    if (channel === "inf:settings:hooks:get") return hooks.view();
    if (channel === "inf:settings:hooks:change") return hooks.change(args[0] as HooksChange);
    throw new Error(`Unexpected request ${channel}`);
  }) as never);
  return { hooks, switches, notes };
}

describe("one hook's Turn off card", () => {
  it("turns an approved hook off through Settings' own change and takes the card down", async () => {
    const { hooks, switches } = setup();
    const [row] = (await hooks.view()).rows;
    if (!row) throw new Error("no hook listed");
    await hooks.change({ kind: "on", id: row.hook.id, fingerprint: row.hook.fingerprint });
    expect(saved.approved.map((hook) => hook.id)).toEqual([row.hook.id]);

    const asked = await switches.propose("hooks", { id: row.hook.id, off: true });
    const id = consentSwitchCardId({ kind: "hook", id: row.hook.id });
    expect(asked.cardId).toBe(id);
    const effect = cards.get(id)?.actions.find((action) => action.id === "set")?.effect;
    if (effect?.kind !== "host") throw new Error("The card has no host button");
    await switches.tap(effect.arg);
    expect(saved.approved).toEqual([]);
    expect(cards.size).toBe(0);
  });

  it("puts up no card for a hook that is off or not listed", async () => {
    const { hooks, switches } = setup();
    const [row] = (await hooks.view()).rows;
    expect(
      (await switches.propose("hooks", { id: row?.hook.id, off: true })).cardId,
    ).toBeUndefined();
    expect(
      (await switches.propose("hooks", { id: "no-such-hook", off: true })).cardId,
    ).toBeUndefined();
    expect(cards.size).toBe(0);
  });
});

describe("a tap Settings refuses", () => {
  const drawn = (switches: ConsentSwitchCards, id: string) => {
    const effect = cards.get(id)?.actions.find((action) => action.id === "set")?.effect;
    if (effect?.kind !== "host") throw new Error("The card has no host button");
    return effect.arg;
  };

  it("leaves the switch as it was, says why on the redrawn card and in one feed line", async () => {
    const notes: string[] = [];
    let on = false;
    const switches = new ConsentSwitchCards({
      cards: {
        raiseHostCard: (card) => cards.set(card.id, card as Card),
        withdrawHostCard: (id) => cards.delete(id),
      },
      note: (text) => notes.push(text),
    });
    switches.bindDispatch((async (channel: string) => {
      if (channel === "inf:shell:preferences") return { panels: { enabled: on } };
      throw new Error("An organization's policy keeps this off.");
    }) as never);
    await switches.propose("panels-switch", { on: true });
    const id = consentSwitchCardId({ kind: "panels" });
    await switches.tap(drawn(switches, id));
    expect(on).toBe(false);
    expect(notes).toEqual(["An organization's policy keeps this off."]);
    expect(cards.get(id)?.body).toContain(
      "<mark>An organization&#39;s policy keeps this off.</mark>",
    );
    on = true;
  });

  it("reads a refusal Settings answers as a value, as a private site's add does", async () => {
    const notes: string[] = [];
    const switches = new ConsentSwitchCards({
      cards: {
        raiseHostCard: (card) => cards.set(card.id, card as Card),
        withdrawHostCard: (id) => cards.delete(id),
      },
      note: (text) => notes.push(text),
    });
    switches.bindDispatch((async (channel: string) =>
      channel === "inf:browser:private-sites"
        ? { available: true, sites: [] }
        : { ok: false, text: "The list is full." }) as never);
    await switches.propose("private-site-allow", { site: "wiki.corp.example" });
    const id = consentSwitchCardId({ kind: "private-site", site: "wiki.corp.example" });
    await switches.tap(drawn(switches, id));
    expect(notes).toEqual(["The list is full."]);
    expect(cards.get(id)?.body).toContain("The list is full.");
  });
});

describe("an Image generation source's card", () => {
  it("sends Settings' own request for the row, turning it on from off", async () => {
    const sent: unknown[][] = [];
    const switches = new ConsentSwitchCards({
      cards: {
        raiseHostCard: (card) => cards.set(card.id, card as Card),
        withdrawHostCard: (id) => cards.delete(id),
      },
      note: () => undefined,
    });
    switches.bindDispatch((async (channel: string, args: unknown[]) => {
      if (channel === "inf:settings:image-generation:get")
        return { rows: [{ id: "grok", allowed: sent.length > 0 }] };
      sent.push([channel, ...args]);
      return undefined;
    }) as never);
    await switches.propose("image-generation-source", { row: "grok", on: true });
    const id = consentSwitchCardId({ kind: "image-generation", row: "grok" });
    const effect = cards.get(id)?.actions.find((action) => action.id === "set")?.effect;
    if (effect?.kind !== "host") throw new Error("The card has no host button");
    await switches.tap(effect.arg);
    expect(sent).toEqual([["inf:settings:image-generation:set", "grok", true]]);
    expect(cards.size).toBe(0);
  });
});
