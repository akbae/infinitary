import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_DEVICE_WORDS,
  SECRETS_WORDS,
  type SecretDecisionInput,
  secretApprovalsSchema,
} from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { fixture, INPUT } from "../../../tests/helpers/settingsHome";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { decisionMessage, rowsDecisionMessage } from "./approvals";
import type { Rule } from "./authority";
import { FILL_BROKER } from "./brokers";
import { httpSecretBroker } from "./httpBroker";
import { phoneAlwaysCovers } from "./phoneAlways";
import { SECRET_REQUEST_LIFETIME_MS } from "./requests";
import { scriptFolder } from "./settingsTestKit";

// Intent: INFI-107's approved plan, part phone-always-allow, for the captain's
// words "let me always allow on mobile / why can't you just let iphone allow
// always": after an enrolled device signs Only this time on a card of one use,
// a second card offers Always allow as its own request that the same device
// signs, and the home saves one Allow rule per secret. The device's key is a
// real P-256 key and every signature a real ECDSA one over the phone's
// `infinitary-secrets-decision/1` bytes, so the home's own verifier decides;
// custody and the system confirmation are disposable stand-ins.

const PHONE = "8F3C2A1E-5B7D-4C9A-9E21-0D4B6F8A7C35";
const TASK = "deploy-task";

type Fix = ReturnType<typeof fixture>;
type Row = Awaited<ReturnType<Fix["settings"]["approvals"]>>["waiting"][number];

async function enrolledPhone(f: Fix) {
  await f.settings.put(INPUT);
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  await f.settings.enroll({
    device: PHONE,
    label: "Austin’s iPhone",
    key: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  });
  await f.click(SECRET_DEVICE_WORDS.confirm);
  return pair.privateKey;
}

/** The signature the released phone app makes over one listed request (`PhoneDecision.message`). */
async function signature(f: Fix, key: KeyObject, row: Row, generation?: number) {
  const approvals = await f.settings.approvals(PHONE);
  if (!approvals.home || !approvals.device || !row.nonce) throw new Error("Nothing to sign.");
  return sign(
    "sha256",
    Buffer.from(
      decisionMessage({
        home: approvals.home,
        device: PHONE,
        generation: generation ?? approvals.device.generation,
        request: row.request,
        digest: row.digest,
        nonce: row.nonce,
        expires: row.expires,
      }),
    ),
    { key, dsaEncoding: "der" },
  ).toString("base64");
}

const allow = (row: Row, sig: string, generation = 1, device = PHONE): SecretDecisionInput => ({
  kind: "allow",
  request: row.request,
  device,
  generation,
  nonce: row.nonce ?? "",
  signature: sig,
});

const waiting = async (f: Fix) => (await f.settings.approvals(PHONE)).waiting;
const alwaysRow = async (f: Fix) =>
  (await waiting(f)).find((row) => row.request.startsWith("always:"));
const rulesOf = async (f: Fix): Promise<Rule[]> => (await f.owner()).authority()?.rules ?? [];
const alwaysCards = (f: Fix) =>
  [...new Map(f.cards.map((card) => [card.id, card])).values()].filter(
    (card) => card.id.startsWith("card-secrets-use-always:") && !f.withdrawn.includes(card.id),
  );

/** A crew program run asking for the calendar secret, held on its card. */
async function askRun(
  f: Fix,
  w: Awaited<ReturnType<typeof scriptFolder>>,
  id: string,
  task = TASK,
  flag = id,
) {
  const receipt = await f.settings.commandFor({ task }).inject({
    id,
    reason: `Upload ${id}`,
    cwd: w.cwd,
    argv: ["/bin/sh", w.script, `--${flag}`],
    env: { KEY: INPUT.ref },
  });
  return receipt;
}

/** The use's own Only this time, signed by the device as the phone signs it. */
async function approveOnce(f: Fix, key: KeyObject, request: string) {
  const use = (await waiting(f)).find((row) => row.request === request);
  if (!use) throw new Error("The use is not listed.");
  const sig = await signature(f, key, use);
  return { use, sig, answer: await f.settings.decideRemotely(allow(use, sig)) };
}

/** A program run approved with Only this time by the device, leaving its Always allow offer up. */
async function offered(f: Fix, key: KeyObject, w: Awaited<ReturnType<typeof scriptFolder>>) {
  const asked = await askRun(f, w, "u1");
  const operation = (await f.owner()).describe(asked.request)?.operation;
  const approved = await approveOnce(f, key, asked.request);
  expect(["executing", "completed"]).toContain(approved.answer.state);
  const row = await alwaysRow(f);
  if (!row || !operation) throw new Error("No Always allow offer.");
  return { asked, operation, row, approved };
}

const serviceBroker = (id: string, read: boolean) =>
  httpSecretBroker({
    id,
    label: "Example service",
    resolve: (input) => ({
      url: `${typeof input === "object" && input && "site" in input ? input.site : "https://example.com"}/session`,
      method: "POST",
      credentials: {
        token: {
          ref: INPUT.ref,
          delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
        },
      },
      operation: "Fill a password",
      read,
      result: "A signed-in page",
    }),
    send: async () => new Response("{}", { headers: { "content-type": "application/json" } }),
  });

/** The real fill broker of a task's browser, lending through the home as the app wires it. */
function realFills(f: Fix) {
  const lent: string[] = [];
  const h = harness({
    computer: () => "Studio Mac",
    secrets: () => ({
      listed: async (ref) => ref === INPUT.ref,
      lendForTask: async (input) => {
        const receipt = await f.settings.broker(input);
        lent.push(receipt.request);
        return { state: receipt.state };
      },
    }),
  });
  f.settings.registerBroker(h.browsers.fillBroker);
  const fill = async (task: string, site: string) => {
    const browser = h.browsers.forTask(task);
    await browser.navigate({ url: `${site}/login` });
    const page = h.pages.at(-1) as FakePage;
    page.fields.set(12, { kind: "password", origin: site });
    await browser.fillSecret({ ref: "g1:e1", secret: INPUT.ref, reason: "Sign in" });
    return { request: lent.at(-1) ?? "", page };
  };
  return { fill, lent };
}

describe("Always allow from an approving device", () => {
  it("saves exactly one Allow rule for the signed run, keeps every device and later runs start unasked", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const w = await scriptFolder();
    const devices = (await f.owner()).authority()?.devices;
    const { operation, row } = await offered(f, key, w);
    expect(await rulesOf(f)).toEqual([]);

    const answer = await f.settings.decideRemotely(allow(row, await signature(f, key, row)));

    expect(answer).toEqual({ state: "completed" });
    const authority = (await f.owner()).authority();
    expect(authority?.rules).toEqual([
      expect.objectContaining({ effect: "allow", secret: INPUT.ref, operation }),
    ]);
    expect(authority?.rules).toHaveLength(1);
    expect(authority?.devices).toEqual(devices);
    expect(authority?.revision).toBe(2);
    expect(alwaysCards(f)).toEqual([]);
    expect(f.said).toHaveLength(1);
    expect(f.said[0]).toMatchObject({
      m: "secretsAlwaysActivity",
      a: { device: "Austin’s iPhone", secret: "Planning calendar" },
    });
    expect(await alwaysRow(f)).toBeUndefined();

    const next = await askRun(f, w, "u2", TASK, "u1");
    expect(["executing", "completed"]).toContain(next.state);
    const other = await askRun(f, w, "u3", TASK, "other-argument");
    expect(other.state).toBe("waiting");
  });

  // Intent: INFI-118's plan: the phone's second card keeps saving one exact-run
  // Allow and leaves every secret's Always allowed setting as it was.
  it("saves one exact-run rule and leaves the secrets set to Always allowed as they were", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    await f.settings.put({ ...INPUT, ref: "other-key", label: "Other key", environment: "" });
    await f.settings.action({ kind: "always-on", ref: "other-key" });
    const w = await scriptFolder();
    const { operation, row } = await offered(f, key, w);

    await f.settings.decideRemotely(allow(row, await signature(f, key, row)));

    const authority = (await f.owner()).authority();
    expect(authority?.rules).toEqual([
      expect.objectContaining({ effect: "allow", secret: INPUT.ref, operation }),
    ]);
    expect(authority?.alwaysAllowed).toEqual(["other-key"]);
    expect((await f.settings.view()).alwaysAllowed).toEqual(["other-key"]);
  });

  it("saves one rule for each secret of a run", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const w = await scriptFolder();
    await f.settings.put({ ...INPUT, ref: "deploy-key", label: "Deploy key", value: "invented-2" });
    const asked = await f.settings.commandFor({ task: TASK }).inject({
      id: "two",
      reason: "Upload two",
      cwd: w.cwd,
      argv: ["/bin/sh", w.script, "--two"],
      env: { KEY: INPUT.ref, OTHER: "deploy-key" },
    });
    await approveOnce(f, key, asked.request);
    const row = await alwaysRow(f);
    if (!row) throw new Error("No Always allow offer.");
    await f.settings.decideRemotely(allow(row, await signature(f, key, row)));
    expect((await rulesOf(f)).map((rule) => rule.secret).sort()).toEqual([
      "calendar",
      "deploy-key",
    ]);
  });

  it("lists a one-use card whose Always allow pass starts allow-once and Not now starts deny", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const w = await scriptFolder();
    const { row } = await offered(f, key, w);
    const card = alwaysCards(f)[0];
    const listing = await f.settings.approvals(PHONE);

    expect(() => secretApprovalsSchema.parse(listing)).not.toThrow();
    expect(card?.id).toBe(row.card);
    expect(row).toMatchObject({
      reason: "Upload u1",
      task: null,
      secrets: [{ ref: INPUT.ref, name: "Planning calendar" }],
    });
    expect(row.recipient.startsWith("Always allow")).toBe(true);
    expect(row.nonce).toEqual(expect.any(String));
    expect(row.expires).toBe(1000 + SECRET_REQUEST_LIFETIME_MS);
    expect(card?.actions.map(({ label }) => label)).toEqual([
      SECRETS_WORDS.always,
      SECRETS_WORDS.deny,
    ]);
    expect(card?.actions[0]?.id.startsWith("allow-once:")).toBe(true);
    expect(card?.actions[1]?.id.startsWith("deny:")).toBe(true);
    expect(card?.title).toContain(SECRETS_WORDS.always);
    expect((await f.settings.approvals("a-device-not-enrolled")).waiting.at(-1)?.nonce).toBeNull();
  });

  it("answers Not now as denied, takes the card down and saves nothing", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const { row } = await offered(f, key, await scriptFolder());

    expect(await f.settings.decideRemotely({ kind: "deny", request: row.request })).toEqual({
      state: "denied",
    });
    expect(alwaysCards(f)).toEqual([]);
    expect(await rulesOf(f)).toEqual([]);
    expect(await alwaysRow(f)).toBeUndefined();
  });

  it("saves through this computer's own confirmation when Always allow is pressed here", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const { operation } = await offered(f, key, await scriptFolder());
    const confirms = f.confirms();

    await f.click(SECRETS_WORDS.always, alwaysCards(f)[0]);

    expect(f.confirms()).toBe(confirms + 1);
    expect(f.confirmReasons().at(-1)).toBe(SECRET_APPROVAL_CARD_WORDS.confirmAlwaysRun);
    expect((await f.settings.view()).message).toBe(SECRET_APPROVAL_CARD_WORDS.allowedRun);
    expect(await rulesOf(f)).toEqual([expect.objectContaining({ secret: INPUT.ref, operation })]);
    expect(alwaysCards(f)).toEqual([]);
    expect(f.said).toEqual([]);
  });

  it("keeps the card when this computer's confirmation fails", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    await offered(f, key, await scriptFolder());
    f.confirmation(false);

    await f.click(SECRETS_WORDS.always, alwaysCards(f)[0]);

    expect(await rulesOf(f)).toEqual([]);
    expect(alwaysCards(f)).toHaveLength(1);
    expect(await alwaysRow(f)).toBeDefined();
  });

  describe("saves nothing", () => {
    it("on the signature of the use's own request, whichever nonce it is sent with", async () => {
      const f = fixture();
      const key = await enrolledPhone(f);
      const w = await scriptFolder();
      const asked = await askRun(f, w, "u1");
      const { use, sig } = await approveOnce(f, key, asked.request);
      const row = await alwaysRow(f);
      if (!row) throw new Error("No Always allow offer.");

      for (const nonce of [use.nonce ?? "", row.nonce ?? ""]) {
        const answer = await f.settings.decideRemotely(allow({ ...row, nonce }, sig));
        expect(answer.state).toBe("waiting");
      }
      expect(await rulesOf(f)).toEqual([]);
    });

    it("on a signature replayed after the save", async () => {
      const f = fixture();
      const key = await enrolledPhone(f);
      const { row } = await offered(f, key, await scriptFolder());
      const sig = await signature(f, key, row);
      await f.settings.decideRemotely(allow(row, sig));
      expect(await rulesOf(f)).toHaveLength(1);

      await f.settings.decideRemotely(allow(row, sig));

      expect(await rulesOf(f)).toHaveLength(1);
    });

    it("once its five minutes passed", async () => {
      const f = fixture();
      const key = await enrolledPhone(f);
      const { row } = await offered(f, key, await scriptFolder());
      const sig = await signature(f, key, row);
      f.advance(SECRET_REQUEST_LIFETIME_MS);

      const answer = await f.settings.decideRemotely(allow(row, sig));

      expect(answer.state).toBe("waiting");
      expect(await rulesOf(f)).toEqual([]);
      expect(alwaysCards(f)).toEqual([]);
    });

    it("on a signature for another generation of the device", async () => {
      const f = fixture();
      const key = await enrolledPhone(f);
      const { row } = await offered(f, key, await scriptFolder());

      const answer = await f.settings.decideRemotely(
        allow(row, await signature(f, key, row, 2), 2),
      );

      expect(answer.state).toBe("waiting");
      expect(await rulesOf(f)).toEqual([]);
    });

    it("from a device the home does not know", async () => {
      const f = fixture();
      const key = await enrolledPhone(f);
      const { row } = await offered(f, key, await scriptFolder());
      const stranger = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;

      const answer = await f.settings.decideRemotely(
        allow(row, await signature(f, stranger, row), 1, "5D1B7C2E-0A4F-4B8E-8C33-2E9F1A6D7B40"),
      );

      expect(answer.state).toBe("waiting");
      expect(await rulesOf(f)).toEqual([]);
    });

    it("when the saved decisions changed after the offer", async () => {
      const f = fixture();
      const key = await enrolledPhone(f);
      const { row } = await offered(f, key, await scriptFolder());
      const sig = await signature(f, key, row);
      const owner = await f.owner();
      const unrelated: Rule = { id: "other", effect: "ask", secret: "other-secret" };
      const proposal = owner.proposeAuthority({
        rules: [unrelated],
        devices: owner.authority()?.devices ?? [],
      });
      if (!proposal) throw new Error("No proposal.");
      const proof = await owner.confirmAuthority(proposal.digest, 1000 + 60_000, "test");
      expect(await owner.saveAuthority(proposal.authority, proof)).toBe("stored");

      const answer = await f.settings.decideRemotely(allow(row, sig));

      expect(answer.state).toBe("waiting");
      expect(await rulesOf(f)).toEqual([unrelated]);
      expect(alwaysCards(f)).toEqual([]);
    });
  });

  describe("raises no second card", () => {
    it("while an Ask rule covers the run, though a rule for another run leaves it", async () => {
      const f = fixture();
      const key = await enrolledPhone(f);
      const w = await scriptFolder();
      const owner = await f.owner();
      const save = async (rules: Rule[]) => {
        const proposal = owner.proposeAuthority({
          rules,
          devices: owner.authority()?.devices ?? [],
        });
        if (!proposal) throw new Error("No proposal.");
        const proof = await owner.confirmAuthority(proposal.digest, 1000 + 60_000, "test");
        expect(await owner.saveAuthority(proposal.authority, proof)).toBe("stored");
      };
      const elsewhere = "a".repeat(64);
      await save([{ id: "ask-other-run", effect: "ask", secret: INPUT.ref, operation: elsewhere }]);
      const first = await askRun(f, w, "u1");
      await approveOnce(f, key, first.request);
      expect(await alwaysRow(f)).toBeDefined();
      await f.settings.decideRemotely({
        kind: "deny",
        request: (await alwaysRow(f))?.request ?? "",
      });

      await save([
        { id: "ask-other-run", effect: "ask", secret: INPUT.ref, operation: elsewhere },
        { id: "ask-all", effect: "ask", secret: INPUT.ref },
      ]);
      const second = await askRun(f, w, "u2");
      expect(await approveOnce(f, key, second.request)).toMatchObject({
        answer: { state: expect.stringMatching(/executing|completed/) },
      });
      expect(await alwaysRow(f)).toBeUndefined();
    });

    it("after Only this time pressed on this computer", async () => {
      const f = fixture();
      await enrolledPhone(f);
      await askRun(f, await scriptFolder(), "u1");

      await f.click(
        SECRETS_WORDS.once,
        f.cards.find((one) => one.id.startsWith("card-secrets-use-")),
      );

      expect(await alwaysRow(f)).toBeUndefined();
      expect(alwaysCards(f)).toEqual([]);
    });

    it("after Allow for this task", async () => {
      const f = fixture();
      const key = await enrolledPhone(f);
      const asked = await askRun(f, await scriptFolder(), "u1");
      const use = (await waiting(f)).find((row) => row.request === asked.request);
      const card = f.cards.find((one) => one.id === use?.card);
      const pass = card?.actions.find(({ id }) => id.startsWith("allow-task:"))?.id;
      const approvals = await f.settings.approvals(PHONE);
      if (!use?.nonce || !pass || !approvals.home) throw new Error("No Allow for this task.");
      const signed = sign(
        "sha256",
        Buffer.from(
          rowsDecisionMessage({
            home: approvals.home,
            device: PHONE,
            generation: 1,
            kind: "task",
            uses: [
              { request: use.request, digest: use.digest, nonce: use.nonce, expires: use.expires },
            ],
          }),
        ),
        { key, dsaEncoding: "der" },
      ).toString("base64");

      const answer = await f.settings.decideRemotely({
        kind: "allow-rows",
        card: use.card ?? "",
        pass,
        device: PHONE,
        generation: 1,
        uses: [{ request: use.request, nonce: use.nonce }],
        refused: [],
        signature: signed,
        allows: "task",
      });

      expect(["executing", "completed"]).toContain(answer.state);
      expect(await alwaysRow(f)).toBeUndefined();
    });

    it("on a card of several uses", async () => {
      const f = fixture();
      const key = await enrolledPhone(f);
      const w = await scriptFolder();
      const first = await askRun(f, w, "u1", "task-a");
      await askRun(f, w, "u2", "task-b");

      await approveOnce(f, key, first.request);

      expect(await alwaysRow(f)).toBeUndefined();
    });

    it("where this computer cannot confirm the person, so its own card offers no Always allow", async () => {
      const f = fixture();
      const key = await enrolledPhone(f);
      f.canConfirm(false);
      const w = await scriptFolder();
      const asked = await askRun(f, w, "u1");

      await approveOnce(f, key, asked.request);

      expect(await alwaysRow(f)).toBeUndefined();
    });
  });

  describe("covers a service's use only for a browser's password fill, never one Allow for 10 minutes offers", () => {
    it("by the scope answer: runs and fills, not sudo or another service", () => {
      const program = {
        kind: "program",
        program: "/bin/sh",
        argv: [],
        cwd: "/work",
        env: {},
      } as const;
      const service = { kind: "service", label: "x", destination: "y", operation: "z" } as const;
      expect(phoneAlwaysCovers(program, undefined)).toBe(true);
      expect(phoneAlwaysCovers(service, FILL_BROKER)).toBe(true);
      expect(phoneAlwaysCovers(service, "sudo-password")).toBe(false);
      expect(phoneAlwaysCovers(service, "calendar")).toBe(false);
      expect(phoneAlwaysCovers(service, undefined)).toBe(false);
    });

    it("raises the card after a fill and not after an ordinary read, which offers Allow for 10 minutes", async () => {
      const f = fixture();
      const key = await enrolledPhone(f);
      f.settings.registerBroker(serviceBroker("sudo-password", false));
      const ask = (broker: string, id: string) =>
        f.settings.broker({ id, reason: "Sign in", broker, input: {} });

      const fill = await realFills(f).fill("t1", "https://shop.example");
      await approveOnce(f, key, fill.request);
      const row = await alwaysRow(f);
      expect(row?.recipient).toContain("(https://shop.example)");
      await f.settings.decideRemotely({ kind: "deny", request: row?.request ?? "" });

      const sudo = await ask("sudo-password", "sudo");
      await approveOnce(f, key, sudo.request);
      expect(await alwaysRow(f)).toBeUndefined();

      const read = await f.request("read");
      await approveOnce(f, key, read.request);
      expect(await alwaysRow(f)).toBeUndefined();
    });
  });

  it("keeps the first settled choice: Not now during a local confirmation is not taken", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const { row } = await offered(f, key, await scriptFolder());
    let confirmed: (value: boolean) => void = () => {};
    f.confirmation(() => new Promise<boolean>((resolve) => (confirmed = resolve)));

    const pressed = f.click(SECRETS_WORDS.always, alwaysCards(f)[0]);
    const refused = await f.settings.decideRemotely({ kind: "deny", request: row.request });
    confirmed(true);
    await pressed;

    expect(refused).toEqual({ state: "waiting" });
    expect(await rulesOf(f)).toEqual([expect.objectContaining({ secret: INPUT.ref })]);
  });

  it("keeps the first settled choice: a signed save and Not now sent together save once and deny nothing", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const { row } = await offered(f, key, await scriptFolder());
    const signed = allow(row, await signature(f, key, row));

    const [saved, refused] = await Promise.all([
      f.settings.decideRemotely(signed),
      f.settings.decideRemotely({ kind: "deny", request: row.request }),
    ]);

    expect(saved).toEqual({ state: "completed" });
    expect(refused).toEqual({ state: "waiting" });
    expect(await rulesOf(f)).toHaveLength(1);
  });

  it("saves nothing once the offered secret is replaced or forgotten", async () => {
    for (const change of ["replace", "forget"] as const) {
      const f = fixture();
      const key = await enrolledPhone(f);
      const { row } = await offered(f, key, await scriptFolder());
      const owner = await f.owner();
      if (change === "replace")
        await owner.putSecret(INPUT.ref, "Planning calendar", Buffer.from("new"));
      else await owner.forgetSecret(INPUT.ref);

      const answer = await f.settings.decideRemotely(allow(row, await signature(f, key, row)));

      expect(answer.state).not.toBe("completed");
      expect(await rulesOf(f)).toEqual([]);
      expect(alwaysCards(f)).toEqual([]);
    }
  });

  it("saves nothing at this computer after the offered secret is replaced", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    await offered(f, key, await scriptFolder());
    const card = alwaysCards(f)[0];
    await (await f.owner()).putSecret(INPUT.ref, "Planning calendar", Buffer.from("new"));

    await f.click(SECRETS_WORDS.always, card);

    expect(await rulesOf(f)).toEqual([]);
  });

  it("raises no second card when this Mac's own approval won the use", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const asked = await askRun(f, await scriptFolder(), "u1");
    const owner = await f.owner();
    const use = (await waiting(f)).find((row) => row.request === asked.request);
    if (!use) throw new Error("No use waiting.");
    const sig = await signature(f, key, use);
    const metadata = owner.metadata.bind(owner);
    vi.spyOn(owner, "metadata").mockImplementationOnce(async () => {
      const card = f.cards.find((one) => one.id === `card-secrets-use-${asked.request}`);
      await f.click(SECRETS_WORDS.once, card);
      return metadata();
    });

    const answer = await f.settings.decideRemotely(allow(use, sig));

    expect(["executing", "completed"]).toContain(answer.state);
    expect(await alwaysRow(f)).toBeUndefined();
  });

  it("still approves Only this time when the second card cannot be read", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const asked = await askRun(f, await scriptFolder(), "u1");
    const owner = await f.owner();
    const use = (await waiting(f)).find((row) => row.request === asked.request);
    if (!use) throw new Error("No use waiting.");
    const sig = await signature(f, key, use);
    const read = vi.spyOn(owner, "metadata").mockRejectedValue(new Error("store busy"));

    const answer = await f.settings.decideRemotely(allow(use, sig));
    read.mockRestore();

    expect(["executing", "completed"]).toContain(answer.state);
    expect(await alwaysRow(f)).toBeUndefined();
  });

  it("names the browser site in the device's confirmation and the Activity line", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const fills = realFills(f);
    await approveOnce(f, key, (await fills.fill("t1", "https://shop.example")).request);
    const row = await alwaysRow(f);
    if (!row) throw new Error("No Always allow offer.");

    expect(row.recipient).toContain("https://shop.example");
    await f.settings.decideRemotely(allow(row, await signature(f, key, row)));

    expect(f.said[0]).toMatchObject({ m: "secretsAlwaysActivity" });
    expect(JSON.stringify(f.said[0])).toContain("https://shop.example");
  });

  it("fills again at the saved site unasked and asks at another site, through the real fill broker", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const fills = realFills(f);
    const first = await fills.fill("t1", "https://shop.example");
    await approveOnce(f, key, first.request);
    const row = await alwaysRow(f);
    if (!row) throw new Error("No Always allow offer.");
    await f.settings.decideRemotely(allow(row, await signature(f, key, row)));

    const same = await fills.fill("t1", "https://shop.example");
    const other = await fills.fill("t2", "https://other.example");

    expect(same.page.effects).toContain(`insert ${INPUT.value}`);
    expect(other.page.effects.some((effect) => effect.startsWith("insert"))).toBe(false);
    expect((await waiting(f)).map((one) => one.request)).toContain(other.request);
  });

  it("closes the offer as unconfirmed when the signed write throws, and never retries it", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const { row } = await offered(f, key, await scriptFolder());
    const owner = await f.owner();
    const save = vi.spyOn(owner.always, "save").mockRejectedValue(new Error("native head moved"));

    const answer = await f.settings.decideRemotely(allow(row, await signature(f, key, row)));
    save.mockRestore();

    expect(answer).toEqual({ state: "unavailable" });
    expect(alwaysCards(f)).toEqual([]);
    expect(await rulesOf(f)).toEqual([]);
    expect(await f.settings.decideRemotely({ kind: "deny", request: row.request })).toEqual({
      state: "unavailable",
    });
  });

  it("ignores this computer's press while a signed save is under way", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const { row } = await offered(f, key, await scriptFolder());
    const owner = await f.owner();
    const confirm = vi.fn(async () => true);
    f.confirmation(confirm);
    const save = owner.always.save.bind(owner.always);
    let release: () => void = () => {};
    vi.spyOn(owner.always, "save").mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => (release = resolve));
      return save(...args);
    });

    const signed = f.settings.decideRemotely(allow(row, await signature(f, key, row)));
    await vi.waitFor(() => expect(owner.always.save).toHaveBeenCalled());
    const pressed = f.click(SECRETS_WORDS.always, alwaysCards(f)[0]);
    release();
    await pressed;

    expect(await signed).toEqual({ state: "completed" });
    expect(confirm).not.toHaveBeenCalled();
    expect(await rulesOf(f)).toHaveLength(1);
  });

  it("saves nothing at this computer when the secret is replaced during its confirmation", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    await offered(f, key, await scriptFolder());
    const owner = await f.owner();
    f.confirmation(async () => {
      await owner.putSecret(INPUT.ref, "Planning calendar", Buffer.from("new"));
      return true;
    });

    await f.click(SECRETS_WORDS.always, alwaysCards(f)[0]);

    expect(await rulesOf(f)).toEqual([]);
    expect(alwaysCards(f)).toEqual([]);
  });

  it("raises no second card when the approved use is invalidated before it launches", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    const asked = await askRun(f, await scriptFolder(), "u1");
    const owner = await f.owner();
    const use = (await waiting(f)).find((row) => row.request === asked.request);
    if (!use) throw new Error("No use waiting.");
    const sig = await signature(f, key, use);
    const metadata = owner.metadata.bind(owner);
    vi.spyOn(owner, "metadata").mockImplementationOnce(async () => {
      const read = await metadata();
      await owner.putSecret(INPUT.ref, "Planning calendar", Buffer.from("new"));
      return read;
    });

    const answer = await f.settings.decideRemotely(allow(use, sig));

    expect(answer.state).toBe("invalidated");
    expect(await alwaysRow(f)).toBeUndefined();
  });

  it("says a local save that did not store was not kept, and ends the card", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    await offered(f, key, await scriptFolder());
    const owner = await f.owner();
    const card = alwaysCards(f)[0];
    f.confirmation(async () => {
      await owner.putSecret(INPUT.ref, "Planning calendar", Buffer.from("new"));
      return true;
    });

    await f.click(SECRETS_WORDS.always, card);

    expect((await f.settings.view()).message).toBe(SECRET_APPROVAL_CARD_WORDS.notKeptRun("late"));
    expect(f.withdrawnWhy.get(card?.id ?? "")).toBe(SECRET_APPROVAL_CARD_WORDS.notKeptRun("late"));
    expect(await rulesOf(f)).toEqual([]);
    expect(alwaysCards(f)).toEqual([]);
  });

  it("takes the offer down when it is asked for after its five minutes", async () => {
    const f = fixture();
    const key = await enrolledPhone(f);
    await offered(f, key, await scriptFolder());
    expect(alwaysCards(f)).toHaveLength(1);

    f.advance(SECRET_REQUEST_LIFETIME_MS);

    expect(await alwaysRow(f)).toBeUndefined();
    expect(alwaysCards(f)).toEqual([]);
  });
});
