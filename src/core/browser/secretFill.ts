import { randomUUID } from "node:crypto";
import { HERE } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import { appTool } from "../axi/appToolWords";
import type { BrokeredUse, SecretBroker } from "../secrets/brokers";
import { SECRETS_COMMAND } from "../secrets/commandWords";
import { canonical, sha256 } from "../secrets/custody";
import type { UseState } from "../secrets/requests";
import { type Browser, type BrowsersCore, type PageEntry, quoted, siteOf } from "./browserRecord";
import { browserCommand } from "./commandWords";
import {
  answer,
  type BrowserAnswer,
  type BrowserFillSecretInput,
  invalid,
  labelOf,
  nameOf,
  refused,
} from "./crewmateCommands";
import { isLoopbackHost } from "./destinations";
import type { RefBook, RefEntry } from "./outline";
import { clip } from "./pageNotices";
import { sameSignInSite } from "./webSignIns";

export const FILL_BROKER = "browser-password-fill";

export type FillKeys = {
  listed: (ref: string) => Promise<boolean>;
  lendForTask: (input: BrokeredUse, task: string) => Promise<{ state: UseState }>;
};

type Pending = {
  task: string;
  computer: string;
  origin: string;
  local: boolean;
  ref: string;
  current: () => Promise<boolean>;
  fill: (password: Buffer) => Promise<void>;
};

function bound(one: Pending): string {
  return sha256(
    canonical({
      computer: one.computer,
      origin: one.origin,
      kind: "password",
      task: one.local ? one.task : null,
    }),
  );
}

export function fillBroker(
  pending: ReadonlyMap<string, Pending>,
  listed: (ref: string) => Promise<boolean>,
  ended: (id: string) => void,
): SecretBroker {
  return {
    id: FILL_BROKER,
    async prepare(input) {
      const id =
        input && typeof input === "object" && !Array.isArray(input) ? input.fill : undefined;
      const one = typeof id === "string" ? pending.get(id) : undefined;
      if (!one || !(await listed(one.ref))) return undefined;
      return {
        facts: {
          broker: FILL_BROKER,
          label: m.secretsFillUseLabel(),
          destination: one.origin,
          operation: one.local
            ? m.secretsFillUseOperationLocal({ computer: one.computer })
            : m.secretsFillUseOperation(),
          inputDigest: bound(one),
          read: false,
          result: m.secretsFillUseResult(),
          secrets: { password: one.ref },
        },
        current: () => one.current(),
        dispose: async () => ended(String(id)),
        async run(values) {
          const password = values.password;
          // i18n-exempt: never shown; the broker turns a failed run into its own outcome.
          if (!password) throw new Error("Credential unavailable.");
          await one.fill(password);
          return undefined;
        },
      };
    },
  };
}

function webOrigin(origin: string): URL | undefined {
  try {
    const url = new URL(origin);
    return url.protocol === "https:" || url.protocol === "http:" ? url : undefined;
  } catch {
    return undefined;
  }
}

function withinSite(origin: URL, pageUrl: string): boolean {
  const page = webOrigin(pageUrl);
  return !!page && sameSignInSite(origin.host, page.host);
}

export class SecretFills {
  private readonly pending = new Map<string, Pending>();
  readonly broker: SecretBroker;

  constructor(
    private readonly core: BrowsersCore,
    private readonly keys: (() => FillKeys | undefined) | undefined,
    private readonly computer: () => string,
  ) {
    this.broker = fillBroker(
      this.pending,
      (ref) => this.keys?.()?.listed(ref) ?? Promise.resolve(false),
      (id) => this.release(id),
    );
  }

  async fill(taskId: string, input: BrowserFillSecretInput): Promise<BrowserAnswer> {
    const { commands } = this.core;
    const browser = this.core.browsers.get(taskId);
    if (!browser) return commands.noBrowser(taskId);
    const ref = input.ref?.trim();
    const secret = input.secret?.trim();
    const reason = input.reason?.trim();
    // i18n-exempt: served to the crewmate, which reads English.
    if (!ref) return invalid("fillsecret needs the ref of the password field to fill.");
    // i18n-exempt: served to the crewmate, which reads English.
    if (!secret) return invalid("fillsecret needs the reference of a kept secret.");
    if (!reason) {
      return invalid(
        // i18n-exempt: served to the crewmate, which reads English.
        "fillsecret needs --reason: why this site needs this secret, which the captain reads.",
      );
    }
    if (!this.keys) {
      return refused(
        // i18n-exempt: served to the crewmate, which reads English.
        `Filling a kept secret works only in a task browser on ${HERE.this}, where Secrets is kept. This task's browser runs on another computer, which has no kept secret to fill from. Ask the captain on a card with ${appTool("emit_card")} browser_handoff to sign in.`,
      );
    }
    const keys = this.keys();
    if (!keys) {
      return refused(
        // i18n-exempt: served to the crewmate, which reads English.
        "Filling a kept secret is not available now: Secrets is not open. Try again in a moment, or ask the captain.",
      );
    }
    const actedPage = browser.current;
    const refs = actedPage.refs;
    const entry = refs.resolve(ref);
    if (!entry) return refused(commands.refusedRef(taskId, browser, ref));
    if (entry.check) {
      return refused(
        // i18n-exempt: served to the crewmate, which reads English.
        `${labelOf(entry)} is in a human check from ${entry.check}, which only the captain answers.`,
      );
    }
    const page = actedPage.page;
    const field = await page.field(entry.target);
    if (!field) {
      return refused(
        // i18n-exempt: served to the crewmate, which reads English.
        `${labelOf(entry)} is not on the page now; run ${browserCommand("snapshot")} to see the page as it is.`,
      );
    }
    if (field.kind !== "password") {
      return refused(
        // i18n-exempt: served to the crewmate, which reads English.
        `${labelOf(entry)} is not a password field, by what the browser reads of it. fillsecret fills password fields only; a kept secret goes into no other field.`,
      );
    }
    const origin = webOrigin(field.origin);
    if (!origin || !withinSite(origin, page.url())) {
      return refused(
        // i18n-exempt: served to the crewmate, which reads English.
        `${labelOf(entry)} sits in a document from another site than the page, so a kept secret goes nowhere in it. Only the page's own document and a frame from its own site take one.`,
      );
    }
    if (!(await keys.listed(secret))) {
      return refused(
        // i18n-exempt: served to the crewmate, which reads English.
        `${quoted(clip(secret, 80))} is not a kept secret you may name. List the ones you may with \`${SECRETS_COMMAND}\`.`,
      );
    }
    const id = `fill-${randomUUID()}`;
    const one: Pending = {
      task: taskId,
      computer: this.computer(),
      origin: origin.origin,
      local: isLoopbackHost(origin.hostname),
      ref: secret,
      current: () => this.current(taskId, browser, actedPage, refs, entry, origin.origin),
      fill: (password) =>
        this.put(id, taskId, browser, actedPage, refs, entry, origin.origin, password),
    };
    this.pending.set(id, one);
    browser.fills = (browser.fills ?? 0) + 1;
    // i18n-exempt: served to the crewmate, which reads English.
    browser.did = `asked to fill ${nameOf(entry)} from Secrets`;
    this.core.options.onChange?.(taskId);
    let state: UseState = "unavailable";
    try {
      this.inCommand.add(id);
      state = (
        await keys.lendForTask(
          {
            id,
            reason: reason,
            broker: FILL_BROKER,
            input: { fill: id },
          },
          taskId,
        )
      ).state;
    } catch {
      state = "unavailable";
    } finally {
      this.inCommand.delete(id);
      // A use that still waits keeps its record until the broker is disposed at its end.
      if (state !== "waiting") this.release(id);
    }
    const label = labelOf(entry);
    switch (state) {
      case "completed":
        return answer(
          browser,
          // i18n-exempt: served to the crewmate, which reads English.
          `Filled ${label} from Secrets. The value went into the field and nowhere else; the page may show it hidden.`,
          undefined,
          { entry: actedPage, refs },
        );
      case "waiting":
        return answer(
          browser,
          // i18n-exempt: served to the crewmate, which reads English.
          `Asked the captain to let Secrets fill ${label} at ${origin.origin}. Nothing was filled. Carry on with other work: when the captain answers, your inbox says how the use ended, and the field then holds the value or stays empty. Read the page again before relying on it.`,
        );
      case "denied":
        return refused(
          // i18n-exempt: served to the crewmate, which reads English.
          `Secrets will not fill ${label}: the captain's saved decision for this site says never. Ask the captain on a card.`,
        );
      case "invalidated":
        return refused(
          // i18n-exempt: served to the crewmate, which reads English.
          `Did not fill ${label}: the field, the page or the secret changed before it could be filled, and nothing was sent. Read the page with ${browserCommand("snapshot")} and ask again.`,
        );
      case "cancelled":
      case "expired":
        return refused(
          // i18n-exempt: served to the crewmate, which reads English.
          `The captain did not answer the request to fill ${label}; nothing was filled.`,
        );
      default:
        return refused(
          // i18n-exempt: served to the crewmate, which reads English.
          `Secrets could not fill ${label} now (${state}); nothing is known to have been sent. Check that the secret is kept and Secrets is unlocked, then ask again.`,
        );
    }
  }

  /** A command that awaits its use already holds the task's turn; a fill released later queues for it. */
  private readonly inCommand = new Set<string>();

  private release(id: string): void {
    const one = this.pending.get(id);
    if (!one) return;
    this.pending.delete(id);
    const browser = this.core.browsers.get(one.task);
    if (browser && (browser.fills ?? 0) > 0) browser.fills = (browser.fills ?? 0) - 1;
  }

  /** Read again at the captain's yes, so a changed field or page sends nothing. */
  private async current(
    taskId: string,
    browser: Browser,
    entry: PageEntry,
    refs: RefBook,
    ref: RefEntry,
    origin: string,
  ): Promise<boolean> {
    if (
      this.core.browsers.get(taskId) !== browser ||
      browser.current !== entry ||
      entry.refs !== refs ||
      browser.control !== "crewmate" ||
      refs.resolve(ref.ref)?.target !== ref.target
    ) {
      return false;
    }
    const now = await entry.page.field(ref.target);
    const there = webOrigin(origin);
    return (
      now?.kind === "password" &&
      now.origin === origin &&
      !!there &&
      withinSite(there, entry.page.url())
    );
  }

  /** Typing goes to what has focus, so a fill released later waits its turn in the task's queue. */
  private put(
    id: string,
    taskId: string,
    browser: Browser,
    entry: PageEntry,
    refs: RefBook,
    ref: RefEntry,
    origin: string,
    password: Buffer,
  ): Promise<void> {
    const write = async () => {
      if (!(await this.current(taskId, browser, entry, refs, ref, origin))) {
        throw new Error("The field changed.");
      }
      await entry.page.focus(ref.target, { selectAll: true });
      await entry.page.insertText(password.toString("utf8"));
      refs.noteSecret(ref.target);
      browser.filled = true;
      // i18n-exempt: served to the crewmate, which reads English.
      browser.did = `filled ${nameOf(ref)} from Secrets`;
      this.core.options.note?.(
        taskId,
        // i18n-exempt: served to the crewmate, which reads English.
        `its browser filled a password field at ${siteOf(origin)} from Secrets`,
      );
      this.core.options.onChange?.(taskId);
    };
    return this.inCommand.has(id) ? write() : this.core.serial(taskId, write);
  }
}
