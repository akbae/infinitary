import * as m from "@shared/i18n/messages.generated";
import type { TerminalStepRun } from "@shared/terminalStep";
import { AskpassSession } from "../terminalStep/askpass";
import type { SecretAskAnswer, SecretAskInput, SecretAskStatus } from "./asks";
import type { BrokeredUse, SecretBroker } from "./brokers";
import { canonical, sha256 } from "./custody";
import type { UseState } from "./requests";

export const SUDO_BROKER = "sudo-password";
const SUDO_ASK = "sudo-password";

export type SudoRun = Pick<
  TerminalStepRun,
  "runId" | "task" | "generation" | "command" | "folder" | "version"
> & { computer: string };

type Waiting = { run: SudoRun; ref: string; session: AskpassSession };

/**
 * Releases the administrator password to one run's `sudo` (docs/secrets.md,
 * "The administrator password for a step run from a phone"). The run's id
 * picks the waiting session but is not bound, so a saved decision names the
 * same command each time.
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
      const where = run.folder
        ? m.secretsSudoUseOperationFolder({ computer: run.computer, folder: run.folder })
        : m.secretsSudoUseOperation({ computer: run.computer });
      return {
        facts: {
          broker: SUDO_BROKER,
          label: m.secretsSudoUseLabel(),
          destination: run.computer,
          // The command stands on its own lines, so the cards keep its line breaks (pre-wrap).
          operation: `${where}\n${run.command}`,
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

type SudoKeys = {
  askForApp: (input: SecretAskInput) => Promise<SecretAskAnswer>;
  askStatus: (task: string | null, id: string) => SecretAskStatus | undefined;
  cancelAsk: (task: string | null, id: string) => boolean;
  use: (input: BrokeredUse) => Promise<{ state: UseState }>;
};

/** Raises what a run's first sudo prompt needs: the kept password, asked once, then the use's approval. */
export class SudoPasswords {
  private readonly waiting = new Map<string, Waiting>();
  readonly broker = sudoBroker(this.waiting);

  constructor(
    private readonly keys: SudoKeys,
    private readonly pollMs = 1_000,
  ) {}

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
      // A failed ask or use leaves the prompt refused, as a denial does.
    } finally {
      this.waiting.delete(run.runId);
      session.refuse();
    }
  }

  private async kept(session: AskpassSession): Promise<string | undefined> {
    const answer = await this.keys.askForApp({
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
