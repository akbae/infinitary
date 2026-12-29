import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { ProtectedSecrets } from "../secrets/protected";
import { SecretRequests } from "../secrets/requests";
import { FILL_BROKER } from "./secretFill";

// The captain's "figure out how to update infinitary to support this": the real vault and request
// service lend a kept password to one field, on the captain's yes, and never to the worker.
const VALUE = "invented-vault-password";

async function fixture() {
  const options = {
    dir: scratchDir("secrets-fill-"),
    custody: disposableCustody(),
    environment: () => ({}),
    authentication: { available: async () => true, confirm: async () => true },
    now: () => 10_000,
  };
  const h = harness({
    computer: () => "Studio Mac",
    secrets: () => ({
      listed: async (ref) => ref === "site-login",
      lendForTask: async (input, task) => {
        const receipt = await requests.broker(input);
        approved.push({ request: receipt.request, task });
        return { state: receipt.state };
      },
    }),
  });
  const backend = await ProtectedSecrets.open({
    ...options,
    initialize: true,
    brokers: [h.browsers.fillBroker],
  });
  await backend.putSecret("site-login", "Site password", Buffer.from(VALUE));
  const requests = new SecretRequests(backend, options.now);
  const approved: { request: string; task: string }[] = [];
  const browser = h.browsers.forTask("t1");
  await browser.navigate({ url: "https://app.example.com/login" });
  const page = h.pages[0] as FakePage;
  page.fields.set(12, { kind: "password", origin: "https://app.example.com" });
  const approve = async (request: string) => {
    const pending = requests.pending(request);
    if (!pending) throw new Error("Request is not waiting.");
    const proof = await backend.confirmUse(request, pending.digest, pending.expires, "Allow once");
    return requests.approve(request, proof);
  };
  return { h, backend, requests, browser, page, approved, approve };
}

describe("the password fill broker", () => {
  it("shows the site and the fill, and types the vault's value only on the yes", async () => {
    const f = await fixture();
    const answer = await f.browser.fillSecret({
      ref: "g1:e1",
      secret: "site-login",
      reason: "Sign in",
    });
    expect(answer.text).toContain("Nothing was filled");
    const request = f.approved[0]?.request ?? "";
    expect(f.backend.describeBrokered(request)?.facts).toMatchObject({
      broker: FILL_BROKER,
      destination: "https://app.example.com",
      operation: "Fill its password field.",
      secrets: { password: "site-login" },
    });
    expect(f.page.effects.some((effect) => effect.startsWith("insert"))).toBe(false);
    expect((await f.approve(request))?.state).toBe("completed");
    expect(f.page.effects).toContain(`insert ${VALUE}`);
    const exposed = JSON.stringify([f.requests.receipts(), f.backend.history(), answer, f.h.notes]);
    expect(exposed).not.toContain(VALUE);
  });

  it("sends nothing when the page moved on before the yes", async () => {
    const f = await fixture();
    await f.browser.fillSecret({ ref: "g1:e1", secret: "site-login", reason: "Sign in" });
    f.page.fields.set(12, { kind: "other", origin: "https://app.example.com" });
    expect((await f.approve(f.approved[0]?.request ?? ""))?.state).toBe("invalidated");
    expect(f.page.effects.some((effect) => effect.startsWith("insert"))).toBe(false);
  });

  it("binds one saved-decision key for two asks at one site, whatever words the reason holds", async () => {
    const f = await fixture();
    await f.browser.fillSecret({ ref: "g1:e1", secret: "site-login", reason: "Sign in" });
    await f.browser.fillSecret({
      ref: "g1:e1",
      secret: "site-login",
      reason: "Again, other words",
    });
    const keys = f.approved.map(
      (one) => f.backend.describeBrokered(one.request)?.facts.inputDigest,
    );
    expect(new Set(keys).size).toBe(1);
  });
});
