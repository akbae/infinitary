import { describe, expect, it } from "vitest";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import type { BrokeredUse, PreparedBroker } from "../secrets/brokers";
import type { UseState } from "../secrets/requests";
import { TASK_BROWSER_IDLE_MS } from "./taskBrowsers";

// INFI-89's ask: "figure out how to update infinitary to support this" - a kept Secrets value goes
// into a password field of the task's browser and never reaches the worker.
const VALUE = "invented-site-password";
const SECRET = "site-login";
const PAGE = { url: "https://app.example.com/login" };
const PASSWORD = { kind: "password" as const, origin: "https://app.example.com" };

/** Secrets as the browser sees it: the real broker, with the captain's yes either saved or still to come. */
function keys(mode: "saved" | "ask", hidden: string[] = []) {
  const state: { approve?: () => Promise<UseState>; prepared?: PreparedBroker } = {};
  let browsers: ReturnType<typeof harness>["browsers"] | undefined;
  const lend = () => ({
    listed: async (ref: string) => ref === SECRET && !hidden.includes(ref),
    lendForTask: async (input: BrokeredUse) => {
      const prepared = await browsers?.fillBroker.prepare(input.input);
      if (!prepared) return { state: "unavailable" as const };
      state.prepared = prepared;
      const run = async (): Promise<UseState> => {
        try {
          if (prepared.current && !(await prepared.current())) return "invalidated";
          await prepared.run({ password: Buffer.from(VALUE) });
          return "completed";
        } catch {
          return "unknown";
        } finally {
          await prepared.dispose?.();
        }
      };
      if (mode === "saved") return { state: await run() };
      state.approve = run;
      return { state: "waiting" as const };
    },
  });
  return {
    state,
    lend,
    bind: (to: ReturnType<typeof harness>["browsers"]) => {
      browsers = to;
    },
  };
}

async function open(mode: "saved" | "ask" = "saved", options: { hidden?: string[] } = {}) {
  const k = keys(mode, options.hidden);
  const h = harness({ secrets: k.lend, computer: () => "Studio Mac" });
  k.bind(h.browsers);
  const browser = h.browsers.forTask("t1");
  await browser.navigate(PAGE);
  const page = h.pages[0] as FakePage;
  page.fields.set(12, PASSWORD);
  return { h, k, browser, page };
}

describe("fillsecret", () => {
  it("types the value into the password field within the command under a saved decision", async () => {
    const { h, browser, page } = await open("saved");
    const result = await browser.fillSecret({ ref: "g1:e1", secret: SECRET, reason: "Sign in" });
    expect(result.refused).toBeUndefined();
    expect(result.text).toContain("Filled");
    expect(page.effects).toContain(`insert ${VALUE}`);
    const seen = JSON.stringify([result, h.notes, h.browsers.fact("t1")]);
    expect(seen).not.toContain(VALUE);
    expect(result.page?.signedIn).toBe(true);
  });

  it("answers waiting and fills nothing until the captain's yes, then fills and counts as signed in", async () => {
    const { h, k, browser, page } = await open("ask");
    const result = await browser.fillSecret({ ref: "g1:e1", secret: SECRET, reason: "Sign in" });
    expect(result.refused).toBeUndefined();
    expect(result.text).toContain("Nothing was filled");
    expect(page.effects.some((effect) => effect.startsWith("insert"))).toBe(false);
    expect(await k.state.approve?.()).toBe("completed");
    expect(page.effects).toContain(`insert ${VALUE}`);
    const after = await browser.inspect({});
    expect(after.page?.signedIn).toBe(true);
    expect(JSON.stringify([after, h.notes, h.browsers.fact("t1")])).not.toContain(VALUE);
  });

  it("does not idle-stop a browser while its fill waits, and does once it ends", async () => {
    const { h, k, browser } = await open("ask");
    await browser.fillSecret({ ref: "g1:e1", secret: SECRET, reason: "Sign in" });
    h.fire(TASK_BROWSER_IDLE_MS);
    expect(h.browsers.fact("t1")?.state).toBe("open");
    await k.state.approve?.();
    h.fire(TASK_BROWSER_IDLE_MS);
    expect(h.browsers.fact("t1")?.state).not.toBe("open");
  });

  it("sends nothing when the field turned into a text field before the yes", async () => {
    const { k, browser, page } = await open("ask");
    await browser.fillSecret({ ref: "g1:e1", secret: SECRET, reason: "Sign in" });
    page.fields.set(12, { kind: "other", origin: PASSWORD.origin });
    expect(await k.state.approve?.()).toBe("invalidated");
    expect(page.effects.some((effect) => effect.startsWith("insert"))).toBe(false);
  });

  it("sends nothing when the field moved to another site's document before the yes", async () => {
    const { k, browser, page } = await open("ask");
    await browser.fillSecret({ ref: "g1:e1", secret: SECRET, reason: "Sign in" });
    page.fields.set(12, { kind: "password", origin: "https://evil.example.net" });
    expect(await k.state.approve?.()).toBe("invalidated");
    expect(page.effects.some((effect) => effect.startsWith("insert"))).toBe(false);
  });

  it("refuses a field that is not a password field, by the browser's own reading", async () => {
    const { browser, page } = await open("saved");
    page.fields.set(12, { kind: "other", origin: PASSWORD.origin });
    const result = await browser.fillSecret({ ref: "g1:e1", secret: SECRET, reason: "Sign in" });
    expect(result.refused).toBe("refused");
    expect(result.text).toContain("not a password field");
    expect(page.effects.some((effect) => effect.startsWith("insert"))).toBe(false);
  });

  it("refuses a password field in a frame from another site, and takes one from the same site", async () => {
    const { browser, page } = await open("saved");
    page.fields.set(12, { kind: "password", origin: "https://evil.example.net" });
    const foreign = await browser.fillSecret({ ref: "g1:e1", secret: SECRET, reason: "Sign in" });
    expect(foreign.refused).toBe("refused");
    expect(foreign.text).toContain("another site");
    page.fields.set(12, { kind: "password", origin: "https://login.app.example.com" });
    const same = await browser.fillSecret({ ref: "g1:e1", secret: SECRET, reason: "Sign in" });
    expect(same.refused).toBeUndefined();
    expect(page.effects).toContain(`insert ${VALUE}`);
  });

  it("refuses a secret the worker may not name, and a ref it does not hold", async () => {
    const { browser, page } = await open("saved");
    const hidden = await browser.fillSecret({
      ref: "g1:e1",
      secret: "service-key",
      reason: "Sign in",
    });
    expect(hidden.refused).toBe("refused");
    const stale = await browser.fillSecret({ ref: "g9:e1", secret: SECRET, reason: "Sign in" });
    expect(stale.refused).toBe("refused");
    expect(page.effects.some((effect) => effect.startsWith("insert"))).toBe(false);
  });

  it("asks for each piece of the command", async () => {
    const { browser } = await open("saved");
    for (const input of [
      { ref: "", secret: SECRET, reason: "x" },
      { ref: "g1:e1", secret: "", reason: "x" },
      { ref: "g1:e1", secret: SECRET, reason: "" },
    ])
      expect((await browser.fillSecret(input)).refused).toBe("invalid");
  });

  it("refuses in words on a computer that keeps no Secrets", async () => {
    const h = harness();
    const browser = h.browsers.forTask("t1");
    await browser.navigate(PAGE);
    (h.pages[0] as FakePage).fields.set(12, PASSWORD);
    const result = await browser.fillSecret({ ref: "g1:e1", secret: SECRET, reason: "Sign in" });
    expect(result.refused).toBe("refused");
    expect(result.text).toContain("another computer");
  });

  it("refuses to drag from the field it filled", async () => {
    const { browser, page } = await open("saved");
    await browser.fillSecret({ ref: "g1:e1", secret: SECRET, reason: "Sign in" });
    const before = [...page.effects];
    const result = await browser.act({ action: "drag", ref: "g1:e1", to: "g1:e3" });
    expect(result.text).toContain("kept secret");
    expect(page.effects).toEqual(before);
  });

  it("binds the same digest for two tasks at one site, and a task of its own on a page this computer serves", async () => {
    const digest = async (task: string, url: string, origin: string) => {
      const k = keys("ask");
      const h = harness({ secrets: k.lend, computer: () => "Studio Mac" });
      k.bind(h.browsers);
      const browser = h.browsers.forTask(task);
      await browser.navigate({ url });
      (h.pages[0] as FakePage).fields.set(12, { kind: "password", origin });
      await browser.fillSecret({ ref: "g1:e1", secret: SECRET, reason: "Sign in" });
      return k.state.prepared?.facts;
    };
    const a = await digest("t1", PAGE.url, PASSWORD.origin);
    const b = await digest("t2", PAGE.url, PASSWORD.origin);
    expect(a?.inputDigest).toBe(b?.inputDigest);
    expect(a?.destination).toBe("https://app.example.com");
    const l1 = await digest("t1", "http://localhost:5173/", "http://localhost:5173");
    const l2 = await digest("t2", "http://localhost:5173/", "http://localhost:5173");
    expect(l1?.inputDigest).not.toBe(l2?.inputDigest);
    expect(l1?.operation).toContain("Studio Mac");
    expect(l1?.operation).toContain("program can read");
  });
});
