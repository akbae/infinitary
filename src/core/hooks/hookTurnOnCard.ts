import { createHash } from "node:crypto";
import { escapeHtml } from "@shared/cardBodyMarkup";
import { type Card, FIRSTMATE_CARD_META } from "@shared/cards";
import {
  encodeHookTurnOn,
  HOOK_TURN_ON_OP,
  type HookRow,
  type HooksChange,
  type HooksView,
  hookTurnOnArgSchema,
} from "@shared/hooks";
import { hookCallsWords, hookSourceWords, hookWhenWords } from "@shared/hooksWords";
import * as m from "@shared/i18n/messages.generated";
import { hostCard } from "../orchestrator/hostCards";
import { HooksRefused } from "./homeHooks";

/** The fingerprint shown is its first 16 hex characters, as Settings shows a file's. */
const SHOWN = 16;

export function hookTurnOnCardId(hookId: string): string {
  return `card-hook-turn-on-${createHash("sha256").update(hookId).digest("hex").slice(0, SHOWN)}`;
}

type RaisedCard = Omit<Card, "author" | "priority" | "status" | "createdAt">;

/**
 * What a row can be turned on from: a row Settings would give a Turn on
 * button, so the card never offers what Settings would not.
 */
export function turnOnable(row: HookRow | undefined): boolean {
  return row !== undefined && !row.hook.notRun && (row.state === "off" || row.state === "changed");
}

/**
 * The card for one hook row, drawn by the host from the row as the home
 * reads it now: what Settings shows before Turn on (the exact command, each
 * file with its fingerprint, the time limit, where it was found) and Turn on
 * bound to the whole hook's fingerprint. Turn on is marked danger so the
 * phone's swipe never presses it; only a tap does.
 */
export function hookTurnOnCard(row: HookRow, refused?: string): RaisedCard {
  const { hook, state } = row;
  const again = state === "changed";
  const arg = encodeHookTurnOn({ id: hook.id, fingerprint: hook.fingerprint });
  return hostCard({
    id: hookTurnOnCardId(hook.id),
    title: again ? m.cardHookTurnOnAgainTitle() : m.cardHookTurnOnTitle(),
    meta: FIRSTMATE_CARD_META,
    body: [
      ...(refused ? [`<p><mark>${escapeHtml(refused)}</mark></p>`] : []),
      `<p>${escapeHtml(m.cardHookTurnOnBody())}</p>`,
      ...(again ? [`<p>${escapeHtml(m.settingsHooksChangedNote())}</p>`] : []),
      `<p>${escapeHtml(
        m.settingsHooksWhenCalls({
          when: hookWhenWords(hook.event),
          calls: hookCallsWords(hook.matcher),
        }),
      )}</p>`,
      `<p>${escapeHtml(
        hook.origin
          ? m.settingsHooksFoundIn({ source: hookSourceWords(hook), file: hook.origin })
          : hookSourceWords(hook),
      )}</p>`,
      `<p><strong>${escapeHtml(m.cardHookTurnOnCommand())}</strong></p>`,
      `<pre>${escapeHtml(hook.command)}</pre>`,
      ...(hook.files.length > 0
        ? [
            `<p><strong>${escapeHtml(m.cardHookTurnOnFiles())}</strong></p>`,
            `<ul>${hook.files
              .map(
                (file) =>
                  `<li><code>${escapeHtml(
                    m.settingsHooksFile({
                      path: file.path,
                      fingerprint: file.sha256.slice(0, SHOWN),
                    }),
                  )}</code></li>`,
              )
              .join("")}</ul>`,
          ]
        : []),
      `<p>${escapeHtml(m.settingsHooksTimeLimit({ seconds: String(hook.timeout) }))}</p>`,
      `<p>${escapeHtml(m.cardHookTurnOnFingerprint({ fingerprint: hook.fingerprint.slice(0, SHOWN) }))}</p>`,
    ].join(""),
    actions: [
      {
        id: "turn-on",
        label: again ? m.settingsHooksTurnOnAgain() : m.settingsHooksTurnOn(),
        variant: "primary",
        default: true,
        danger: true,
        effect: { kind: "host", op: HOOK_TURN_ON_OP, arg },
      },
      { id: "not-now", label: m.cardHookTurnOnNotNow(), variant: "secondary", declines: true },
    ],
  });
}

export type HookTurnOnCardsOptions = {
  hooks: {
    view: () => Promise<HooksView>;
    change: (change: HooksChange) => Promise<HooksView>;
  };
  cards: {
    raiseHostCard: (card: RaisedCard) => unknown;
    withdrawHostCard: (id: string, reason: string) => void;
  };
  /** One feed line, for a Turn on the home refused. */
  note: (text: string) => void;
};

/**
 * Turn on from a card (docs/hooks.md, "Turn on from a card"): the first mate
 * asks for the card of a named row and the host draws it, so no agent sets
 * its words or turns a hook on. The card's Turn on calls the same
 * `HomeHooks.change` Settings does, with the fingerprint the card drew; a
 * source changed since is refused and the card is drawn again from the row
 * as it now stands.
 */
export class HookTurnOnCards {
  constructor(private readonly options: HookTurnOnCardsOptions) {}

  /** Puts up the card for a row, answering what the asker is told. */
  async propose(raw: unknown): Promise<{ text: string; cardId?: string }> {
    const id = (raw as { id?: unknown } | null | undefined)?.id;
    if (typeof id !== "string" || id === "")
      return {
        // i18n-exempt: served to the first mate, a model
        text: "Name the hook row by its id, as app_state lists it, to put up its Turn on card.",
      };
    const view = await this.options.hooks.view();
    if (!view.enabled) return { text: m.settingsHooksRefusedOff() };
    const row = view.rows.find((each) => each.hook.id === id);
    if (!row) return { text: m.settingsHooksRefusedGone() };
    if (row.hook.notRun || row.state === "removed")
      return { text: m.settingsHooksRefusedCannotRun() };
    if (!turnOnable(row))
      // i18n-exempt: served to the first mate, a model
      return { text: "That hook is already on with this fingerprint." };
    const card = hookTurnOnCard(row);
    this.options.cards.raiseHostCard(card);
    return {
      // i18n-exempt: served to the first mate, a model
      text: `Turn on card put up for that hook on ${card.id}; only their press turns it on.`,
      cardId: card.id,
    };
  }

  /** The card's Turn on: the home's own change, bound to what the card drew. */
  async turnOn(arg: string | undefined): Promise<void> {
    let parsed: ReturnType<typeof hookTurnOnArgSchema.safeParse>;
    try {
      parsed = hookTurnOnArgSchema.safeParse(JSON.parse(arg ?? ""));
    } catch {
      return;
    }
    if (!parsed.success) return;
    const { id, fingerprint } = parsed.data;
    const cardId = hookTurnOnCardId(id);
    try {
      await this.options.hooks.change({ kind: "on", id, fingerprint });
      this.options.cards.withdrawHostCard(cardId, "turned-on");
    } catch (error) {
      const words = error instanceof Error ? error.message : String(error);
      this.options.note(words);
      if (!(error instanceof HooksRefused)) return;
      const row = (await this.options.hooks.view()).rows.find((each) => each.hook.id === id);
      if (row && turnOnable(row)) this.options.cards.raiseHostCard(hookTurnOnCard(row, words));
      else this.options.cards.withdrawHostCard(cardId, "refused");
    }
  }
}
