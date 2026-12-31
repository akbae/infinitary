import { randomUUID } from "node:crypto";
import { type Said, said } from "@shared/i18n/said";
import { secretName as nameOf } from "@shared/secretNames";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_USE_CARD,
  SECRETS_WORDS,
  type SecretDecision,
  type SecretDecisionInput,
  type SecretUseAnswer,
  secretProgramName,
  secretsNamedWords,
} from "@shared/secrets";
import { saveDecision, withoutKept } from "./answersForUse";
import { runWords, type SecretAsk, secretApprovalBody } from "./approvalCard";
import type { RemoteDecision } from "./approvals";
import type { Rule } from "./authority";
import { FILL_BROKER } from "./brokers";
import type { ProtectedSecrets } from "./protected";
import { receiptView } from "./receiptView";
import { SECRET_REQUEST_LIFETIME_MS, type SecretRequests } from "./requests";
import { savedIdentities, withUse } from "./settingsUseView";
import { cardGroupOf, type UseCards } from "./useCards";

type Owner = { protected: ProtectedSecrets; requests: SecretRequests };
type Use = ReturnType<typeof receiptView>;
type Identities = Awaited<ReturnType<typeof savedIdentities>>;

/** The start of an Always allow request's id, which names no use. */
export const ALWAYS_REQUEST = "always:";

/**
 * Which uses an approving device may follow with Always allow (INFI-107's
 * scope answer, "fills-and-runs"): a browser's password fill and a program's
 * run. A sudo password, any other service's use and a short read are left to
 * this computer's own confirmation.
 */
export function phoneAlwaysCovers(run: SecretAsk["run"], broker: string | undefined): boolean {
  return run.kind === "program" || broker === FILL_BROKER;
}

/** A use that may be followed by an Always allow, read before its approval ends it. */
export type AlwaysPlan = {
  /** The Allow rules the saved decision adds, one per secret. */
  rules: Rule[];
  use: Use;
  ask: SecretAsk;
  identities: Identities;
};

type Held = {
  plan: AlwaysPlan;
  card: string;
  expires: number;
  timer: ReturnType<typeof setTimeout>;
  /** A save or a local confirmation is under way, so a refusal cannot also settle the offer. */
  settling: boolean;
};

/** The run as the device's confirmation and the Activity line name it: a fill names its site. */
const runLine = (run: SecretAsk["run"]) =>
  run.kind === "service" && run.destination
    ? `${runWords(run)} (${run.destination})`
    : runWords(run);

/** What `SecretsSettings` lends the second card (`offer`, `withdraw` are its own). */
export type PhoneAlwaysHost = {
  now: () => number;
  useCards: UseCards;
  /** Whether the card of this group offers `answer` now. */
  offers: (group: string, answer: SecretUseAnswer) => boolean;
  ask: (
    owner: Owner,
    request: string,
  ) => SecretAsk & { operation: string; operations?: readonly string[] };
  offer: (
    group: string,
    title: string,
    body: string,
    actions: { label: string; run: () => Promise<void>; kind: SecretUseAnswer }[],
    taskId: undefined,
    card: string,
  ) => void;
  withdraw: (card: string, reason: string) => void;
  say: (line: string) => void;
  note: ((line: Said) => void) | undefined;
  changed: () => void;
};

/**
 * Always allow from an approving device (docs/secrets.md, "Remote
 * decisions"): after a device signs Only this time on a card of one use, a
 * second card for five minutes offers Always allow as its own request, whose
 * digest is the next authority revision adding that run's Allow rules. A
 * signature on the use's own request never saves anything. The protected
 * owner keeps and checks the offer (`AlwaysOffers.offer`).
 */
export class PhoneAlways {
  private readonly held = new Map<string, Held>();

  constructor(private readonly host: PhoneAlwaysHost) {}

  /**
   * What an Always allow after this use's approval would add, read while the
   * use still waits; undefined when none may follow: the use does not
   * share a card with others, its card offers no Always allow, the scope does
   * not cover it, or an Ask or Never rule covers the run (an Ask would outrank
   * the new Allow, and only this computer's own press removes one).
   */
  async plan(owner: Owner, request: string): Promise<AlwaysPlan | undefined> {
    const { useCards } = this.host;
    if (!useCards.has(request)) return undefined;
    const card = useCards.card(request);
    if (useCards.on(card).length !== 1 || !this.host.offers(cardGroupOf(card), "allow-always"))
      return undefined;
    const ask = this.host.ask(owner, request);
    if (!phoneAlwaysCovers(ask.run, owner.protected.describeBrokered(request)?.facts.broker))
      return undefined;
    const use = receiptView(owner, { request, state: "waiting" });
    const refs = use.secrets.map((secret) => secret.ref);
    const keys = ask.operations ?? [ask.operation];
    const authority = owner.protected.authority();
    if (
      !authority ||
      !ask.operation ||
      refs.length === 0 ||
      authority.rules.some(
        (rule) =>
          rule.effect !== "allow" &&
          refs.includes(rule.secret) &&
          (rule.operation === undefined || keys.includes(rule.operation)),
      )
    )
      return undefined;
    const rules: Rule[] = refs.map((secret) => ({
      id: randomUUID(),
      effect: "allow",
      secret,
      operation: ask.operation,
      note: runWords(ask.run),
    }));
    // A secret the person gave with a program is consent already, never a saved decision.
    if (withoutKept(rules, await owner.protected.metadata()).length !== rules.length)
      return undefined;
    const identities = withUse(await savedIdentities(owner), use.secrets);
    return { rules, use, ask, identities };
  }

  /** The second card, after the device's Only this time started the use. */
  async raise(owner: Owner, plan: AlwaysPlan): Promise<void> {
    const offered = owner.protected.always.offer(
      plan.rules,
      this.host.now() + SECRET_REQUEST_LIFETIME_MS,
    );
    if (!offered) return;
    const { request } = offered;
    const timer = setTimeout(
      () => this.end(owner, request, SECRET_APPROVAL_CARD_WORDS.gone),
      SECRET_REQUEST_LIFETIME_MS,
    );
    timer.unref();
    this.held.set(request, {
      plan,
      card: `${SECRET_USE_CARD}${request}`,
      expires: offered.expires,
      timer,
      settling: false,
    });
    this.draw(owner, request);
    this.host.changed();
  }

  /** What an enrolled device reads of the offers it can still sign, in its own `waiting` shape. */
  listed(owner: Owner, enrolled: boolean) {
    return [...this.held].flatMap(([request, held]) => {
      const challenge = owner.protected.always.challenge(request);
      if (!challenge) {
        this.end(owner, request, SECRET_APPROVAL_CARD_WORDS.gone);
        return [];
      }
      const { use, ask, identities } = held.plan;
      return [
        {
          request,
          card: held.card,
          digest: challenge.digest,
          expires: challenge.expires,
          nonce: enrolled ? challenge.nonce : null,
          reason: use.reason,
          recipient: SECRET_APPROVAL_CARD_WORDS.alwaysRecipient(runLine(ask.run)),
          task: null,
          secrets: use.secrets.map(({ ref, label, version, environment }) => ({
            ref,
            label,
            version,
            environment,
            name: nameOf(identities, ref),
          })),
          facts: use.facts,
        },
      ];
    });
  }

  /** A device's answer on an offer: Not now needs no key; Always allow saves only on its signature over this request. */
  async decide(owner: Owner, input: SecretDecisionInput): Promise<SecretDecision> {
    if (input.kind === "allow-rows" || !this.held.has(input.request))
      return { state: "unavailable" };
    const held = this.held.get(input.request);
    if (!held) return { state: "unavailable" };
    // The first settled choice stands: a refusal arriving mid-save is not taken.
    if (held.settling) return { state: "waiting" };
    if (input.kind === "deny") {
      this.end(owner, input.request, SECRET_APPROVAL_CARD_WORDS.gone);
      return { state: "denied" };
    }
    const decision: RemoteDecision = {
      kind: "remote",
      device: input.device,
      generation: input.generation,
      nonce: input.nonce,
      signature: input.signature,
    };
    held.settling = true;
    let result: Awaited<ReturnType<ProtectedSecrets["always"]["save"]>>;
    try {
      result = await owner.protected.always.save(input.request, decision);
    } catch {
      // The write's outcome is unknown: the offer closes and no device retries it.
      const unconfirmed = SECRET_APPROVAL_CARD_WORDS.notKeptRun("unconfirmed");
      this.host.say(unconfirmed);
      this.end(owner, input.request, unconfirmed);
      return { state: "unavailable" };
    } finally {
      held.settling = false;
    }
    const { saved, device } = result;
    if (saved !== "stored") {
      // An offer that cannot save any more comes down, so no device keeps pressing it.
      if (!owner.protected.always.challenge(input.request))
        this.end(owner, input.request, SECRET_APPROVAL_CARD_WORDS.gone);
      return { state: saved === "unavailable" ? "unavailable" : "waiting" };
    }
    const label = owner.protected.authority()?.devices.find((one) => one.device === device)?.label;
    if (label) {
      const names = held.plan.use.secrets.map((secret) => nameOf(held.plan.identities, secret.ref));
      this.host.note?.(
        said("secretsAlwaysActivity", {
          device: label,
          secret: names.join(", "),
          run: runLine(held.plan.ask.run),
        }),
      );
    }
    this.end(owner, input.request, SECRET_APPROVAL_CARD_WORDS.allowedRun);
    return { state: "completed" };
  }

  /** Every offer comes down: a restore or start over replaced the home. */
  clear(): void {
    for (const held of this.held.values()) clearTimeout(held.timer);
    this.held.clear();
  }

  private end(owner: Owner | undefined, request: string, reason: string): void {
    const held = this.held.get(request);
    if (!held) return;
    clearTimeout(held.timer);
    this.held.delete(request);
    owner?.protected.always.forget(request);
    this.host.withdraw(held.card, reason);
    this.host.changed();
  }

  private draw(owner: Owner, request: string, notice?: string): void {
    const held = this.held.get(request);
    if (!held) return;
    const { plan } = held;
    const words = SECRET_APPROVAL_CARD_WORDS;
    const names = plan.use.secrets.map((secret) => nameOf(plan.identities, secret.ref));
    const run =
      plan.ask.run.kind === "program"
        ? secretProgramName(plan.ask.run.program)
        : plan.ask.run.destination || plan.ask.run.label;
    this.host.offer(
      cardGroupOf(held.card),
      words.alwaysTitle(secretsNamedWords(names), run),
      secretApprovalBody(
        plan.use,
        plan.ask,
        plan.identities,
        notice,
        false,
        "here",
        [],
        false,
        true,
      ),
      [
        // The pass starts allow-once, the one answer the released phone app signs.
        { label: SECRETS_WORDS.always, run: () => this.press(owner, request), kind: "allow-once" },
        {
          label: SECRETS_WORDS.deny,
          run: async () => {
            if (!this.held.get(request)?.settling) this.end(owner, request, words.gone);
          },
          kind: "deny",
        },
      ],
      undefined,
      held.card,
    );
  }

  /** This computer's own press of Always allow: the existing confirmation, then the save. */
  private async press(owner: Owner, request: string): Promise<void> {
    const held = this.held.get(request);
    if (held?.settling) return;
    const proposal = owner.protected.always.proposal(request);
    if (!held || !proposal) {
      this.end(owner, request, SECRET_APPROVAL_CARD_WORDS.gone);
      return;
    }
    held.settling = true;
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      held.expires,
      SECRET_APPROVAL_CARD_WORDS.confirmAlwaysRun,
    );
    if (!this.held.has(request)) return;
    if (!proof) {
      held.settling = false;
      this.host.say(SECRET_APPROVAL_CARD_WORDS.unconfirmed);
      this.draw(owner, request, SECRET_APPROVAL_CARD_WORDS.unconfirmed);
      return;
    }
    const result = await saveDecision(
      { saveAuthority: async () => (await owner.protected.always.save(request, proof)).saved },
      proposal.authority,
      proof,
      true,
    );
    this.host.say(result);
    this.end(owner, request, result);
  }
}
