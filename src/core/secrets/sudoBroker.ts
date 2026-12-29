import * as m from "@shared/i18n/messages.generated";
import type { TerminalStepRun } from "@shared/terminalStep";
import { AskpassSession } from "../terminalStep/askpass";
import type { SecretAskAnswer, SecretAskInput, SecretAskStatus } from "./asks";
import type { BrokeredUse, SecretBroker } from "./brokers";
import { canonical, sha256 } from "./custody";
import type { UseState } from "./requests";

export const SUDO_BROKER = "sudo-password";
const SUDO_ASK = "sudo-password";

/** What the run is, as its approval binds it: the computer, the step and its generation, and the exact command and folder. */
export type SudoRun = Pick<
  TerminalStepRun,
  "runId" | "task" | "generation" | "command" | "folder" | "version"
> & { computer: string };

type Waiting = { run: SudoRun; ref: string; session: AskpassSession };

/**
 * The broker that releases the administrator password to one run's `sudo`
 * (docs/secrets.md, "The administrator password for a step run from a phone").
 * Its facts bind the computer, the step and its generation, and the SHA-256 of
 * the exact command and folder; the run's id picks the waiting session and is
 * not bound, so the saved decision of a Mac's own card names the same run each
 * time. `run` hands the password to the session and holds it until the run ends.
 */
export function sudoBroker(waiting: ReadonlyMap<string, Waiting>): SecretBroker {
  return {
    id: SUDO_BROKER,
    async prepare(input) {
      const id =
        input && typeof input === "object" && !Array.isArray(input) ? input.run : undefined;
      const one = typeof id === "string" ? waiting.get(id) : undefined;
      if (!one) return undefined;
      const { run } = one;
      return {
        facts: {
          broker: SUDO_BROKER,
          label: m.secretsSudoUseLabel(),
          destination: run.computer,
          operation: run.folder
            ? m.secretsSudoUseOperationFolder({
                computer: run.computer,
                folder: run.folder,
                command: run.command,
              })
            : m.secretsSudoUseOperation({ computer: run.computer, command: run.command }),
          inputDigest: sha256(
            canonical({
              computer: run.computer,
              task: run.task,
              generation: run.generation,
              command: sha256(run.command),
              folder: run.folder === undefined ? null : sha256(run.folder),
              version: run.version ?? null,
            }),
          ),
          read: false,
          result: m.secretsSudoUseResult(),
          secrets: { password: one.ref },
        },
        async run(values) {
          const password = values.password;
          // i18n-exempt: never shown; the broker turns a failed run into its own outcome.
          if (!password) throw new Error("Credential unavailable.");
          await one.session.grant(password);
          return undefined;
        },
      };
    },
  };
}

/** What the service reads of Secrets. */
export type SudoKeys = {
  askToKeep: (task: string | null, input: SecretAskInput) => Promise<SecretAskAnswer>;
  askStatus: (task: string | null, id: string) => SecretAskStatus | undefined;
  cancelAsk: (task: string | null, id: string) => boolean;
  use: (input: BrokeredUse) => Promise<{ state: UseState }>;
};

/**
 * Raises what a run's first sudo prompt needs: the kept password, asked once
 * on the ask card with its masked field, then the use's approval card. The
 * password a run gets is the one entry kept under the one name, so a second
 * entry is never asked for while one stands.
 */
export class SudoPasswords {
  private readonly waiting = new Map<string, Waiting>();
  readonly broker = sudoBroker(this.waiting);

  constructor(
    private readonly keys: SudoKeys,
    private readonly pollMs = 1_000,
  ) {}

  /** A session for one run: its first prompt starts the asking. */
  session(run: SudoRun): AskpassSession {
    const session: AskpassSession = new AskpassSession(() => void this.begin(run, session));
    return session;
  }

  private async begin(run: SudoRun, session: AskpassSession): Promise<void> {
    try {
      const ref = await this.kept(session);
      if (!ref) return;
      this.waiting.set(run.runId, { run, ref, session });
      await this.keys.use({
        id: `sudo-${run.runId}`,
        reason: m.secretsSudoUseReason(),
        broker: SUDO_BROKER,
        input: { run: run.runId },
      });
    } catch {
      // A failed ask or use leaves the run's prompt refused, as a refusal does.
    } finally {
      this.waiting.delete(run.runId);
      session.refuse();
    }
  }

  /** The kept password's reference, asking once on the ask card while none is kept. */
  private async kept(session: AskpassSession): Promise<string | undefined> {
    const answer = await this.keys.askToKeep(null, {
      id: SUDO_ASK,
      reason: m.secretsSudoAskReason(),
      secrets: [{ name: m.secretsSudoName() }],
    });
    if (answer.state === "kept") return answer.secrets[0]?.ref;
    if (answer.state === "unavailable") return undefined;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, this.pollMs));
      if (session.finished) {
        this.keys.cancelAsk(null, SUDO_ASK);
        return undefined;
      }
      const status = this.keys.askStatus(null, SUDO_ASK);
      if (status?.state === "kept") return status.secrets[0]?.ref;
      if (status?.state !== "waiting") return undefined;
    }
  }
}
