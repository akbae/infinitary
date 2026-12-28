import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { type HooksView, hookTurnOnArgSchema, type SavedHooks } from "@shared/hooks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ResolveClaudeSettings } from "../claude/claudeAccess";
import { HomeHooks } from "./homeHooks";
import { HookTurnOnCards, hookTurnOnCardId } from "./hookTurnOnCard";

/**
 * INFI-41's approved plan, part hook-turn-on-card: a host card for one hook
 * row shows the exact command, files and fingerprint; its Turn on calls the
 * same `HomeHooks` change as Settings, bound to the fingerprint shown, so a
 * file changed after the card was drawn is refused and the card redraws.
 */

let root: string;
let home: string;
let saved: SavedHooks;
let cards: Map<string, Card>;
let notes: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "inf-hook-card-"));
  home = join(root, "home");
  mkdirSync(join(home, ".claude", "hooks"), { recursive: true });
  saved = { enabled: true, approved: [], written: [] };
  cards = new Map();
  notes = [];
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function script(body: string): string {
  const path = join(home, ".claude", "hooks", "guard.sh");
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

function setup(command: string) {
  const resolve: ResolveClaudeSettings = async () => ({
    effective: {},
    provenance: {},
    sources: [
      {
        source: "user" as never,
        settings: {
          hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command }] }] },
        } as never,
        path: join(home, ".claude", "settings.json"),
      },
    ],
  });
  const hooks = new HomeHooks({
    saved: { get: () => saved, set: (next) => (saved = next) },
    copies: join(root, "userData", "hooks", "files"),
    home,
    projects: () => [],
    now: () => 1_000,
    resolve,
  });
  const turnOns = new HookTurnOnCards({
    hooks,
    cards: {
      raiseHostCard: (card) => cards.set(card.id, card as Card),
      withdrawHostCard: (id) => cards.delete(id),
    },
    note: (text) => notes.push(text),
  });
  return { hooks, turnOns };
}

async function firstRow(hooks: HomeHooks): Promise<HooksView["rows"][number]> {
  const [row] = (await hooks.view()).rows;
  if (!row) throw new Error("no hook listed");
  return row;
}

function turnOnArg(card: Card | undefined): string | undefined {
  const effect = card?.actions.find((action) => action.id === "turn-on")?.effect;
  return effect?.kind === "host" ? effect.arg : undefined;
}

describe("a hook's Turn on card", () => {
  it("shows the command, each file's fingerprint and the hook's, and Turn on turns it on", async () => {
    const guard = script("exit 0");
    const { hooks, turnOns } = setup(`${guard} --strict`);
    const row = await firstRow(hooks);
    const answer = await turnOns.propose({ id: row.hook.id });
    expect(answer.cardId).toBe(hookTurnOnCardId(row.hook.id));
    const card = cards.get(hookTurnOnCardId(row.hook.id));
    expect(card?.author).toBe("host");
    expect(card?.body).toContain(`${guard} --strict`);
    expect(card?.body).toContain(row.hook.files[0]?.sha256.slice(0, 16));
    expect(card?.body).toContain(row.hook.fingerprint.slice(0, 16));
    const turnOn = card?.actions.find((action) => action.id === "turn-on");
    // A swipe on the iPhone only presses a non-danger choice, so Turn on is marked danger.
    expect(turnOn?.danger).toBe(true);
    expect(hookTurnOnArgSchema.parse(JSON.parse(turnOnArg(card) ?? ""))).toEqual({
      id: row.hook.id,
      fingerprint: row.hook.fingerprint,
    });
    expect(saved.approved).toEqual([]);
    await turnOns.turnOn(turnOnArg(card));
    expect(saved.approved.map((hook) => hook.id)).toEqual([row.hook.id]);
    expect(cards.size).toBe(0);
  });

  it("refuses a file changed after the card was drawn and draws the card again", async () => {
    const guard = script("exit 0");
    const { hooks, turnOns } = setup(guard);
    const row = await firstRow(hooks);
    await turnOns.propose({ id: row.hook.id });
    const drawn = cards.get(hookTurnOnCardId(row.hook.id));
    script("exit 2");
    await turnOns.turnOn(turnOnArg(drawn));
    expect(saved.approved).toEqual([]);
    expect(notes).toHaveLength(1);
    const redrawn = cards.get(hookTurnOnCardId(row.hook.id));
    const now = await firstRow(hooks);
    expect(now.hook.fingerprint).not.toBe(row.hook.fingerprint);
    expect(hookTurnOnArgSchema.parse(JSON.parse(turnOnArg(redrawn) ?? "")).fingerprint).toBe(
      now.hook.fingerprint,
    );
    expect(redrawn?.body).toContain(notes[0]);
  });

  it("puts up no card for a row that is not listed", async () => {
    const { turnOns } = setup(script("exit 0"));
    const answer = await turnOns.propose({ id: "no-such-row" });
    expect(answer.cardId).toBeUndefined();
    expect(cards.size).toBe(0);
  });
});
