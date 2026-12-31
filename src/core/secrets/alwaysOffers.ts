import { randomUUID } from "node:crypto";
import type { LocalApprovals, LocalProof, RemoteApprovals, RemoteDecision } from "./approvals";
import type { Authority, ProtectedAuthority, Rule } from "./authority";

type Held = { rules: Rule[]; digest: string; expires: number; writes: number[] };

type Host = {
  /** The authority write, run after any change queued ahead of it (`ProtectedSecrets.writeAuthority`). */
  write: (
    authority: Authority,
    authorize: (ready: {
      authority: ProtectedAuthority;
      remote: RemoteApprovals;
      local: LocalApprovals;
    }) => boolean,
  ) => Promise<"stored" | "refused" | "invalid" | "locked" | "unavailable">;
  /** A secret's count of writes and removals, so an offer ends when one is replaced or forgotten. */
  writes: (ref: string) => number;
};

/**
 * The Always allow an enrolled device signs as its own request (docs/secrets.md,
 * "Always allow from a phone"): one exact-run Allow per secret appended to the
 * saved rules, never a secret's Always allowed setting. Memory only, so a
 * restart drops every offer.
 */
export class AlwaysOffers {
  private readonly offers = new Map<string, Held>();

  constructor(
    private readonly ready: { authority: ProtectedAuthority; remote: RemoteApprovals } | undefined,
    private readonly host: Host,
  ) {}

  /**
   * An offer's own request, challenge and digest of the exact next revision,
   * which adds `rules` after every rule and device kept. Undefined where that
   * is no revision this way may save, or storage is not open.
   */
  offer(
    rules: readonly Rule[],
    expires: number,
  ): { request: string; digest: string; expires: number } | undefined {
    const proposal = this.revision(rules);
    if (!this.ready || !proposal) return undefined;
    const request = `always:${randomUUID()}`;
    const challenge = this.ready.remote.challenge(request, proposal.digest, expires);
    if (!challenge) return undefined;
    this.offers.set(request, {
      rules: structuredClone([...rules]),
      digest: proposal.digest,
      expires: challenge.expires,
      writes: rules.map((rule) => this.host.writes(rule.secret)),
    });
    return { request, digest: proposal.digest, expires: challenge.expires };
  }

  private revision = (rules: readonly Rule[]) => this.ready?.authority.alwaysAllow(rules);

  /** Still the offered revision, over secrets no one has replaced or forgotten since. */
  private current(held: Held): boolean {
    return (
      this.revision(held.rules)?.digest === held.digest &&
      held.rules.every((rule, at) => this.host.writes(rule.secret) === held.writes[at])
    );
  }

  /**
   * What an enrolled device reads of an offer it can still sign: the revision
   * as it would be written now, never an older one, and the challenge it
   * signs; undefined once the offer is spent, expired or out of date.
   */
  challenge(
    request: string,
  ): { digest: string; nonce: string; expires: number; home: string } | undefined {
    const held = this.offers.get(request);
    if (!this.ready || !held || !this.current(held)) return undefined;
    const challenge = this.ready.remote.challenge(request, held.digest, held.expires);
    return challenge
      ? { ...challenge, digest: held.digest, home: this.ready.authority.authority.home }
      : undefined;
  }

  /** For this computer's own confirmation (`saveAuthority`); undefined once out of date. */
  proposal(request: string): { authority: Authority; digest: string } | undefined {
    const held = this.offers.get(request);
    return held && this.current(held) ? this.revision(held.rules) : undefined;
  }

  forget(request: string): void {
    this.offers.delete(request);
    this.ready?.remote.forget(request);
  }

  /**
   * Saves an offered Always allow on one enrolled device's signature over its
   * own request (never a use's), or on this computer's own confirmation of
   * the same digest. The revision and the named credentials are checked again
   * in the write queue, so a change that ran ahead saves nothing and spends
   * no challenge. Answers the device that signed.
   */
  async save(
    request: string,
    proof: RemoteDecision | LocalProof,
  ): Promise<{
    saved: "stored" | "refused" | "invalid" | "locked" | "unavailable";
    device?: string;
  }> {
    const held = this.offers.get(request);
    const proposal = held && this.current(held) ? this.revision(held.rules) : undefined;
    if (!held || !proposal) return { saved: "refused" };
    let device: string | undefined;
    const saved = await this.host.write(proposal.authority, ({ authority, remote, local }) => {
      if (!this.current(held)) return false;
      if (proof.kind === "local") return local.consume(proof, "authority", held.digest);
      const now = authority.authority;
      device = remote.consume(proof, {
        home: now.home,
        request,
        digest: held.digest,
        devices: now.devices,
      });
      return device !== undefined;
    });
    if (saved === "stored") this.forget(request);
    return { saved, ...(saved === "stored" && device ? { device } : {}) };
  }
}
