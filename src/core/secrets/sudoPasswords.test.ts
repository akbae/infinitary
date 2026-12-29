import { describe, expect, it } from "vitest";
import type { SecretAskAnswer, SecretAskStatus } from "./asks";
import type { BrokeredUse } from "./brokers";
import { SUDO_BROKER, SudoPasswords, type SudoRun } from "./sudoBroker";

// The captain's answer "keep": the password is asked once on the ask card, then each run asks
// for its approval; nothing is asked a second time while one is kept.
const run: SudoRun = {
  runId: "run-1",
  task: "task-1",
  generation: 1,
  command: "sudo -k true",
  computer: "Studio Mac",
};

function keys(answer: SecretAskAnswer, later: SecretAskStatus[] = []) {
  const calls = { asked: 0, used: [] as BrokeredUse[], cancelled: 0 };
  return {
    calls,
    keys: {
      askToKeep: async () => {
        calls.asked += 1;
        return answer;
      },
      askStatus: () => later.shift(),
      cancelAsk: () => {
        calls.cancelled += 1;
        return true;
      },
      use: async (input: BrokeredUse) => {
        calls.used.push(input);
        return { state: "completed" as const };
      },
    },
  };
}
const kept = (ref: string): SecretAskAnswer => ({
  ask: "sudo-password",
  state: "kept",
  secrets: [{ ref, name: "Administrator password", place: "", version: 1 }],
});

describe("a run's first sudo prompt", () => {
  it("asks for the approval of the run when the password is already kept", async () => {
    const f = keys(kept("mac-admin"));
    const sudo = new SudoPasswords(f.keys, 5);
    const session = sudo.session(run);
    expect(await session.request("1")).toBeUndefined();
    expect(f.calls.used).toMatchObject([{ broker: SUDO_BROKER, input: { run: "run-1" } }]);
  });

  it("waits on the ask card for the password to be kept, then asks for the approval", async () => {
    const f = keys({ ask: "sudo-password", state: "waiting" }, [
      { ask: "sudo-password", state: "waiting" },
      {
        ask: "sudo-password",
        state: "kept",
        secrets: [{ ref: "typed", name: "Administrator password", place: "", version: 1 }],
      },
    ]);
    const session = new SudoPasswords(f.keys, 5).session(run);
    await session.request("1");
    expect(f.calls.used).toHaveLength(1);
  });

  it("starts no use when the password is not kept, and refuses the prompt", async () => {
    const f = keys({ ask: "sudo-password", state: "waiting" }, [
      { ask: "sudo-password", state: "not-kept" },
    ]);
    const session = new SudoPasswords(f.keys, 5).session(run);
    expect(await session.request("1")).toBeUndefined();
    expect(f.calls.used).toEqual([]);
  });

  it("withdraws the ask when the run ends before the password is kept", async () => {
    const waiting: SecretAskStatus = { ask: "sudo-password", state: "waiting" };
    const f = keys({ ask: "sudo-password", state: "waiting" }, Array(50).fill(waiting));
    const session = new SudoPasswords(f.keys, 5).session(run);
    const refused = session.request("1");
    session.end();
    expect(await refused).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(f.calls.cancelled).toBe(1);
  });
});
