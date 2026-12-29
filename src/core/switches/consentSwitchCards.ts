import { createHash } from "node:crypto";
import { escapeHtml } from "@shared/cardBodyMarkup";
import { type Card, FIRSTMATE_CARD_META } from "@shared/cards";
import {
  CONSENT_SWITCH_OP,
  type ConsentSwitch,
  type ConsentSwitchKind,
  type ConsentSwitchLine,
  consentSwitchArgSchema,
  encodeConsentSwitch,
  hooksLineValueSchema,
  imageGenerationSourceValueSchema,
  isConsentSwitchLine,
  privateSiteAllowValueSchema,
  wantedSchema,
  webSearchSourceValueSchema,
} from "@shared/consentSwitches";
import type { HooksChange, HooksView } from "@shared/hooks";
import { hookCallsWords, hookSourceWords, hookWhenWords } from "@shared/hooksWords";
import * as m from "@shared/i18n/messages.generated";
import type { CoreInvokeChannel } from "@shared/ipc";
import { normalizePrivateSite, type PrivateSiteChange } from "@shared/privateSites";
import type { SharingView } from "@shared/sharing";
import {
  diagnosticsRowWords,
  IMAGE_GENERATION_ROW_WORDS,
  WEB_SEARCH_ROW_WORDS,
} from "@shared/switchWords";
import type { CoreDispatch } from "../dispatcher";
import { hostCard } from "../orchestrator/hostCards";

type RaisedCard = Omit<Card, "author" | "priority" | "status" | "createdAt">;

/** Characters of a hook's command that go in a title; the whole command is in the body. */
const TITLE_COMMAND = 60;
const SHOWN = 16;

/**
 * A switch as it reads now, in Settings' own words: whether it is on, its
 * name, the paragraphs Settings shows beside it, and why a tap cannot change
 * it (`blocked`, the words Settings gives).
 */
type Look = {
  on: boolean;
  name: string;
  title: (to: boolean) => string;
  about: string[];
  /** A command shown whole in the card, as Settings shows a hook's. */
  command?: string;
  says: (to: boolean) => string;
  blocked?: (to: boolean) => string | undefined;
};

/** The request Settings sends for a tap: its channel and arguments. */
type Request = { channel: CoreInvokeChannel; args: unknown[] };

type Ask = CoreDispatch;

/**
 * One row of the table of switches: how to read the switch as Settings
 * does, which way a tap may go, and the request Settings sends. A switch
 * Settings never turns one of the ways has no row for it.
 */
type SwitchRow<S extends ConsentSwitch> = {
  ways: { on: boolean; off: boolean };
  /** Undefined when the switch is not listed now (a hook that left, a source not connected). */
  look: (ask: Ask, sw: S) => Promise<Look | undefined>;
  request: (sw: S, to: boolean) => Request;
};

type Of<K extends ConsentSwitchKind> = Extract<ConsentSwitch, { kind: K }>;
const plainTitle =
  (name: string) =>
  (to: boolean): string =>
    to ? m.cardSwitchTitleOn({ name }) : m.cardSwitchTitleOff({ name });

/** Settings' own request for each switch, read the way its row reads it. */
const TABLE: { [K in ConsentSwitchKind]: SwitchRow<Of<K>> } = {
  hooks: {
    ways: { on: true, off: true },
    look: async (ask) => {
      const view = (await ask("inf:settings:hooks:get", [])) as HooksView;
      const name = m.settingsHooks();
      return {
        on: view.enabled,
        name,
        title: plainTitle(name),
        about: [view.managedOnly ? m.settingsHooksManagedOnly() : m.settingsHooksDescription()],
        says: (to) => (to ? m.cardSwitchHooksOn() : m.cardSwitchHooksOff()),
        blocked: () => (view.managedOnly ? m.settingsHooksManagedOnly() : undefined),
      };
    },
    request: (_sw, to) => ({
      channel: "inf:settings:hooks:change",
      args: [{ kind: "enabled", enabled: to } satisfies HooksChange],
    }),
  },
  hook: {
    ways: { on: false, off: true },
    look: async (ask, sw) => {
      const view = (await ask("inf:settings:hooks:get", [])) as HooksView;
      const row = view.rows.find((each) => each.hook.id === sw.id);
      if (!row) return undefined;
      const { hook } = row;
      return {
        on: row.state !== "off",
        name: hook.command,
        title: () =>
          m.cardSwitchHookTitleOff({
            command:
              hook.command.length > TITLE_COMMAND
                ? `${hook.command.slice(0, TITLE_COMMAND)}…`
                : hook.command,
          }),
        about: [
          m.settingsHooksWhenCalls({
            when: hookWhenWords(hook.event),
            calls: hookCallsWords(hook.matcher),
          }),
          hook.origin
            ? m.settingsHooksFoundIn({ source: hookSourceWords(hook), file: hook.origin })
            : hookSourceWords(hook),
          m.settingsHooksTimeLimit({ seconds: String(hook.timeout) }),
          ...hook.files.map((file) =>
            m.settingsHooksFile({ path: file.path, fingerprint: file.sha256.slice(0, SHOWN) }),
          ),
        ],
        command: hook.command,
        says: () => m.cardSwitchHookOff(),
      };
    },
    request: (sw) => ({
      channel: "inf:settings:hooks:change",
      args: [{ kind: "off", id: sw.id } satisfies HooksChange],
    }),
  },
  "web-search": {
    ways: { on: true, off: true },
    look: async (ask, sw) => {
      const view = await ask("inf:settings:web-search:get", []);
      const row = view.rows.find((each) => each.id === sw.row);
      if (!row) return undefined;
      const words = WEB_SEARCH_ROW_WORDS[sw.row];
      const name = words.name();
      return {
        on: row.allowed,
        name,
        title: plainTitle(name),
        about: [words.uses(), words.where()],
        says: (to) =>
          to
            ? m.cardSwitchWebSearchOn({ source: name })
            : m.cardSwitchWebSearchOff({ source: name }),
      };
    },
    request: (sw, to) => ({ channel: "inf:settings:web-search:set", args: [sw.row, to] }),
  },
  "image-generation": {
    ways: { on: true, off: true },
    look: async (ask, sw) => {
      const view = await ask("inf:settings:image-generation:get", []);
      const row = view.rows.find((each) => each.id === sw.row);
      if (!row) return undefined;
      const words = IMAGE_GENERATION_ROW_WORDS[sw.row];
      const name = words.name();
      return {
        on: row.allowed,
        name,
        title: plainTitle(name),
        about: [words.uses(), words.where()],
        says: (to) =>
          to ? m.cardSwitchImageOn({ source: name }) : m.cardSwitchImageOff({ source: name }),
      };
    },
    request: (sw, to) => ({ channel: "inf:settings:image-generation:set", args: [sw.row, to] }),
  },
  diagnostics: {
    ways: { on: true, off: true },
    look: async (ask) => {
      const view = (await ask("inf:settings:sharing:get", [])) as SharingView;
      const name = m.settingsSharingDiagnostics();
      return {
        on: view.diagnostics.enabled,
        name,
        title: plainTitle(name),
        about: [diagnosticsRowWords(view)],
        says: (to) => (to ? m.cardSwitchDiagnosticsOn() : m.cardSwitchDiagnosticsOff()),
        blocked: (to) =>
          to && view.diagnosticsLocked ? m.settingsSharingDiagnosticsLocked() : undefined,
      };
    },
    request: (_sw, to) => ({ channel: "inf:settings:sharing:set", args: ["diagnostics", to] }),
  },
  panels: {
    ways: { on: true, off: true },
    look: async (ask) => {
      const { panels } = await ask("inf:shell:preferences", []);
      const name = m.settingsGeneralYourPanels();
      return {
        on: panels.enabled,
        name,
        title: plainTitle(name),
        about: [
          panels.enabled || panels.offReason !== "safe-mode"
            ? m.settingsGeneralYourPanelsOn()
            : m.settingsGeneralYourPanelsSafeMode(),
        ],
        says: (to) => (to ? m.cardSwitchPanelsOn() : m.cardSwitchPanelsOff()),
      };
    },
    request: (_sw, to) => ({ channel: "inf:settings:panels:set", args: [to] }),
  },
  "private-site": {
    ways: { on: true, off: false },
    look: async (ask, sw) => {
      const checked = normalizePrivateSite(sw.site);
      const view = await ask("inf:browser:private-sites", []);
      const site = checked.ok ? checked.site : sw.site;
      return {
        on: view.sites.includes(site),
        name: site,
        title: () => m.cardSwitchPrivateSiteTitle({ site }),
        about: [m.settingsPrivateSitesLead()],
        says: () => m.cardSwitchPrivateSiteOn(),
        blocked: () => (checked.ok ? undefined : checked.text),
      };
    },
    // The site is normalized in `switchFor`, so the request names the entry Settings would keep.
    request: (sw) => ({ channel: "inf:browser:private-sites:add", args: [sw.site] }),
  },
};

export function consentSwitchCardId(sw: ConsentSwitch): string {
  return `card-switch-${createHash("sha256").update(JSON.stringify(sw)).digest("hex").slice(0, SHOWN)}`;
}

/**
 * The card for one switch as it reads now: Settings' own words for it, the
 * state now, and what the tap changes. Its one button goes the other way
 * from the state shown and is bound to it; it is marked danger so the
 * phone's swipe never presses it, only a tap does.
 */
export function consentSwitchCard(sw: ConsentSwitch, look: Look, refused?: string): RaisedCard {
  const to = !look.on;
  return hostCard({
    id: consentSwitchCardId(sw),
    title: look.title(to),
    meta: FIRSTMATE_CARD_META,
    body: [
      ...(refused ? [`<p><mark>${escapeHtml(refused)}</mark></p>`] : []),
      `<p>${escapeHtml(look.on ? m.cardSwitchNowOn() : m.cardSwitchNowOff())}</p>`,
      ...look.about.map((words) => `<p>${escapeHtml(words)}</p>`),
      ...(look.command ? [`<pre>${escapeHtml(look.command)}</pre>`] : []),
      `<p>${escapeHtml(look.says(to))}</p>`,
    ].join(""),
    actions: [
      {
        id: "set",
        label: to ? m.settingsHooksTurnOn() : m.settingsHooksTurnOff(),
        variant: "primary",
        default: true,
        danger: true,
        effect: {
          kind: "host",
          op: CONSENT_SWITCH_OP,
          arg: encodeConsentSwitch({ switch: sw, from: look.on }),
        },
      },
      { id: "not-now", label: m.cardSwitchNotNow(), variant: "secondary", declines: true },
    ],
  });
}

// i18n-exempt: served to the first mate, a model
const NAME_HOOK =
  "Pass row true and on true or false for the Hooks switch, or id with off true for one hook's Turn off.";
// i18n-exempt: served to the first mate, a model
const NAME_SOURCE = "Name the source as row.";
// i18n-exempt: served to the first mate, a model
const NAME_SITE = "Name the site.";
// i18n-exempt: served to the first mate, a model
const NAME_WANTED = "Pass on true or false for the state asked.";
// i18n-exempt: served to the first mate, a model
const NO_SWITCH = "That line has no switch card.";

/** The switch a catalog line's value names and the state asked for, or the reason it names none. */
export function switchFor(
  action: ConsentSwitchLine,
  raw: unknown,
): { switch: ConsentSwitch; want?: boolean } | string {
  switch (action) {
    case "hooks": {
      const value = hooksLineValueSchema.safeParse(raw);
      if (!value.success) return NAME_HOOK;
      if (value.data.row && value.data.on !== undefined)
        return { switch: { kind: "hooks" }, want: value.data.on };
      if (value.data.id && value.data.off) return { switch: { kind: "hook", id: value.data.id } };
      return NAME_HOOK;
    }
    case "web-search-source": {
      const value = webSearchSourceValueSchema.safeParse(raw);
      return value.success
        ? { switch: { kind: "web-search", row: value.data.row }, want: value.data.on }
        : NAME_SOURCE;
    }
    case "image-generation-source": {
      const value = imageGenerationSourceValueSchema.safeParse(raw);
      return value.success
        ? { switch: { kind: "image-generation", row: value.data.row }, want: value.data.on }
        : NAME_SOURCE;
    }
    case "diagnostics":
    case "panels-switch": {
      const value = wantedSchema.safeParse(raw);
      return value.success
        ? {
            switch: { kind: action === "diagnostics" ? "diagnostics" : "panels" },
            want: value.data.on,
          }
        : NAME_WANTED;
    }
    case "private-site-allow": {
      const value = privateSiteAllowValueSchema.safeParse(raw);
      if (!value.success) return NAME_SITE;
      const checked = normalizePrivateSite(value.data.site);
      return checked.ok ? { switch: { kind: "private-site", site: checked.site } } : checked.text;
    }
  }
}

export type ConsentSwitchCardsOptions = {
  cards: {
    raiseHostCard: (card: RaisedCard) => unknown;
    withdrawHostCard: (id: string, reason: string) => void;
  };
  /** One feed line, for a tap the home refused. */
  note: (text: string) => void;
};

/**
 * Switches from a card (docs/consent-switch-cards.md): the first mate asks
 * for the card of a named switch and the host draws it from what Settings
 * reads, so no agent sets its words or the switch. The card's button sends
 * the same request Settings does, bound to the state the card drew; a switch
 * that changed since is refused and the card is drawn again from its state now.
 */
export class ConsentSwitchCards {
  private ask: Ask | undefined;

  constructor(private readonly options: ConsentSwitchCardsOptions) {}

  bindDispatch(dispatch: Ask): void {
    this.ask = dispatch;
  }

  private ready(): Ask {
    if (!this.ask) throw new Error("Switches are not connected yet.");
    return this.ask;
  }

  private async look(sw: ConsentSwitch): Promise<Look | undefined> {
    const ask = this.ready();
    const row = TABLE[sw.kind] as SwitchRow<ConsentSwitch>;
    return row.look(ask, sw);
  }

  /** Puts up the card for the switch a catalog line names, answering what the asker is told. */
  async propose(action: string, raw: unknown): Promise<{ text: string; cardId?: string }> {
    if (!isConsentSwitchLine(action)) return { text: NO_SWITCH };
    const named = switchFor(action, raw);
    if (typeof named === "string") return { text: named };
    const sw = named.switch;
    const row = TABLE[sw.kind] as SwitchRow<ConsentSwitch>;
    const look = await this.look(sw);
    // i18n-exempt: served to the first mate, a model
    if (!look) return { text: "That switch is not listed now, so there is no card for it." };
    const to = !look.on;
    if (named.want === look.on || !(to ? row.ways.on : row.ways.off))
      // i18n-exempt: served to the first mate, a model
      return { text: look.on ? "That switch is already on." : "That switch is already off." };
    const blocked = look.blocked?.(to);
    if (blocked) return { text: blocked };
    const card = consentSwitchCard(sw, look);
    this.options.cards.raiseHostCard(card);
    return {
      // i18n-exempt: served to the first mate, a model
      text: `Switch card put up on ${card.id}; only their tap sets it.`,
      cardId: card.id,
    };
  }

  /** The card's button: Settings' own request, only while the switch still reads what the card drew. */
  async tap(arg: string | undefined): Promise<void> {
    let parsed: ReturnType<typeof consentSwitchArgSchema.safeParse>;
    try {
      parsed = consentSwitchArgSchema.safeParse(JSON.parse(arg ?? ""));
    } catch {
      return;
    }
    if (!parsed.success) return;
    const { switch: sw, from } = parsed.data;
    const cardId = consentSwitchCardId(sw);
    const row = TABLE[sw.kind] as SwitchRow<ConsentSwitch>;
    const ask = this.ready();
    try {
      const before = await row.look(ask, sw);
      if (!before || before.on !== from) {
        await this.redraw(sw, cardId, before && m.cardSwitchChanged({ name: before.name }));
        return;
      }
      const to = !from;
      const { channel, args } = row.request(sw, to);
      const answer = await ask(channel, args, { kind: "captain" });
      // A private site's add answers a refusal as a value, as Settings reads it.
      const change = answer as Partial<PrivateSiteChange> | undefined;
      if (change?.ok === false) throw new Error(change.text);
      this.options.cards.withdrawHostCard(cardId, "set");
    } catch (error) {
      await this.redraw(sw, cardId, error instanceof Error ? error.message : String(error));
    }
  }

  /** Draws the card again from the switch as it is now, or takes it down when no tap could change it. */
  private async redraw(sw: ConsentSwitch, cardId: string, refused: string | undefined) {
    const row = TABLE[sw.kind] as SwitchRow<ConsentSwitch>;
    const now = await this.look(sw).catch(() => undefined);
    const to = now ? !now.on : false;
    if (refused) this.options.note(refused);
    if (now && (to ? row.ways.on : row.ways.off) && !now.blocked?.(to))
      this.options.cards.raiseHostCard(consentSwitchCard(sw, now, refused));
    else this.options.cards.withdrawHostCard(cardId, "refused");
  }
}
