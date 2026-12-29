import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AskpassSession } from "../terminalStep/askpass";
import type { BrokeredUse } from "./brokers";
import { ProtectedSecrets } from "./protected";
import { SecretRequests } from "./requests";
import { SUDO_BROKER, type SudoRun, sudoBroker } from "./sudoBroker";

// The captain's "let me run terminal commands from mobile": sudo in a step run from the phone gets
// the administrator password kept in Secrets only on an approval of the exact command, for that run.
const PASSWORD = "invented-admin-password";

const run = (command: string, extra: Partial<SudoRun> = {}): SudoRun => ({
  runId: "run-1",
  task: "task-1",
  generation: 2,
  command,
  computer: "Studio Mac",
  ...extra,
});

async function fixture(runs: SudoRun[]) {
  const dir = scratchDir("secrets-sudo-");
  const waiting = new Map(
    runs.map((one) => [
      one.runId,
      { run: one, ref: "mac-admin", session: new AskpassSession(() => {}) },
    ]),
  );
  const options = {
    dir,
    custody: disposableCustody(),
    environment: () => ({}),
    authentication: { available: async () => true, confirm: async () => true },
    now: () => 10_000,
    brokers: [sudoBroker(waiting)],
  };
  const backend = await ProtectedSecrets.open({ ...options, initialize: true });
  await backend.putSecret("mac-admin", "Administrator password", Buffer.from(PASSWORD));
  const requests = new SecretRequests(backend, options.now);
  const use = (runId: string): BrokeredUse => ({
    id: `sudo-${runId}`,
    reason: "A step asked sudo for the administrator password.",
    broker: SUDO_BROKER,
    input: { run: runId },
  });
  const approve = async (request: string) => {
    const pending = requests.pending(request);
    if (!pending) throw new Error("Request is not waiting.");
    const proof = await backend.confirmUse(request, pending.digest, pending.expires, "Allow once");
    return requests.approve(request, proof);
  };
  return { dir, waiting, backend, requests, use, approve };
}

describe("the administrator password broker", () => {
  it("waits for approval, shows the exact command, and hands the password to the run until it ends", async () => {
    const command = "sudo -k true";
    const f = await fixture([run(command)]);
    const session = f.waiting.get("run-1")?.session as AskpassSession;
    const receipt = await f.requests.broker(f.use("run-1"));
    expect(receipt.state).toBe("waiting");
    expect(f.backend.describeBrokered(receipt.request)?.facts).toMatchObject({
      broker: SUDO_BROKER,
      destination: "Studio Mac",
      operation: expect.stringContaining(command),
      secrets: { password: "mac-admin" },
    });
    const approved = f.approve(receipt.request);
    expect((await session.request("101"))?.toString()).toBe(PASSWORD);
    expect((await session.request("102"))?.toString()).toBe(PASSWORD);
    // A second prompt from the same sudo means its password was wrong: nothing more goes out in this run.
    expect(await session.request("101")).toBeUndefined();
    expect(await session.request("104")).toBeUndefined();
    session.end();
    expect(await approved).toEqual({ request: receipt.request, state: "completed" });
    expect(await session.request("103")).toBeUndefined();
    const exposed = JSON.stringify([f.requests.receipts(), f.backend.history()]);
    expect(exposed).not.toContain(PASSWORD);
    expect(await readFile(join(f.dir, "history.jsonl"), "utf8")).not.toContain(PASSWORD);
  });

  it("binds the exact command: one changed character is another operation", async () => {
    const f = await fixture([
      run("sudo true", { runId: "a" }),
      run("sudo truf", { runId: "b" }),
      run("sudo true", { runId: "c", folder: "/work" }),
      run("sudo true", { runId: "d", generation: 3 }),
      run("sudo true", { runId: "e", computer: "Laptop" }),
      run("sudo true", { runId: "f", task: "task-2" }),
      run("sudo true", { runId: "g", version: "a".repeat(40) }),
    ]);
    const digests = new Set<string>();
    for (const id of ["a", "b", "c", "d", "e", "f", "g"]) {
      const receipt = await f.requests.broker(f.use(id));
      digests.add(f.backend.describeBrokered(receipt.request)?.facts.inputDigest ?? "");
    }
    expect(digests.size).toBe(7);
    const again = await f.requests.broker({ ...f.use("a"), id: "second-intent" });
    expect(f.backend.describeBrokered(again.request)?.facts.inputDigest).toBe([...digests][0]);
  });

  it("shows a command of several lines on lines of their own, below what the use does", async () => {
    const command = "sudo a # note\nsudo b";
    const f = await fixture([run(command)]);
    const receipt = await f.requests.broker(f.use("run-1"));
    expect(f.backend.describeBrokered(receipt.request)?.facts.operation.split("\n")).toEqual([
      expect.stringContaining("Studio Mac"),
      "sudo a # note",
      "sudo b",
    ]);
  });

  it("answers nothing for a run no session waits for", async () => {
    const f = await fixture([]);
    expect((await f.requests.broker(f.use("gone"))).state).toBe("unavailable");
  });
});
