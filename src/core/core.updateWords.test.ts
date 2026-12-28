import { rmSync } from "node:fs";
import type { ActionName } from "@shared/actions";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type Core, startCore } from "./index";
import { createAppTools } from "./pi/appTools";
import { catalogRefreshesSettled } from "./pi/modelRuntime";

vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// The captain's ask (INF-57, update-on-words): typed words to the first mate, or to a worker
// whose report quotes them, install an app update on the home Mac and set Update by itself.
describe("updates on the captain's typed words, driven through the whole core", () => {
  let userDataDir: string;
  let core: Core;

  beforeAll(async () => {
    userDataDir = scratchDir("infinitary-update-words-");
    process.env.PI_OFFLINE = "1";
    quotaFixture("infinitary-update-words-quota-", []);
    core = await startCore(fakeHost(userDataDir).host);
  }, 60_000);

  afterAll(async () => {
    await core?.dispose();
    await core?.services.workspace.poolSettled();
    await core?.services.workspace.deletionsSettled();
    await catalogRefreshesSettled();
    rmSync(userDataDir, { recursive: true, force: true });
    delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
  });

  const tool = () => {
    const found = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((each) => each.name === "app_change");
    if (!found) throw new Error("Missing app_change");
    return found;
  };
  const operations = () => core.services.tasks.list().filter((task) => task.kind === "operation");
  const asked = async (action: ActionName, value: Record<string, unknown>, evidence: string) => {
    const before = new Set(operations().map((task) => task.id));
    const answer = await tool().run({ action, value, evidence });
    let reply: { answer?: Record<string, unknown> } = {};
    try {
      reply = JSON.parse(answer.text);
    } catch {
      throw new Error(`${action} was refused: ${answer.text}`);
    }
    return {
      reply,
      lines: operations()
        .filter((task) => !before.has(task.id))
        .map((task) => task.title),
    };
  };

  const offered = async () => {
    const status = await core.dispatch("inf:update:status", []);
    return {
      ...status,
      updateAvailable: true,
      latestVersion: "10.0.0",
      install: { asksPassword: false },
    };
  };

  /** An install that ends only when the test lets it, as a real one outlasts the request that started it. */
  const installUnderWay = () => {
    let finish: () => void = () => {};
    const running = new Promise<{ ok: true }>((resolve) => {
      finish = () => resolve({ ok: true });
    });
    const end = async () => {
      finish();
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    return { running, finish: end };
  };

  it("starts the offered update once on typed words and says so in one feed line", async () => {
    const status = await offered();
    vi.spyOn(core.services.updateChecker, "getStatus").mockResolvedValue(status);
    const { running, finish } = installUnderWay();
    const install = vi.spyOn(core.services.updateChecker, "install").mockReturnValue(running);
    const started = await asked("update-install", {}, "Update the app now.");
    expect(install).toHaveBeenCalledTimes(1);
    expect(started.reply.answer).toMatchObject({
      step: "starting",
      offered: "10.0.0",
      underWay: true,
    });
    expect(started.lines).toEqual([
      'started the update on the captain\'s words: "Update the app now."',
    ]);
    const again = await asked("update-install", {}, "Update the app now, I said.");
    expect(again.reply.answer).toMatchObject({ underWay: true });
    expect(again.lines).toEqual([]);
    expect(install).toHaveBeenCalledTimes(1);
    await finish();
    vi.restoreAllMocks();
  });

  it("leaves no line when the captain presses Update themselves", async () => {
    vi.spyOn(core.services.updateChecker, "getStatus").mockResolvedValue(await offered());
    const { running, finish } = installUnderWay();
    const install = vi.spyOn(core.services.updateChecker, "install").mockReturnValue(running);
    const before = operations().length;
    await core.dispatch("inf:home-update:install", []);
    expect(install).toHaveBeenCalledTimes(1);
    expect(operations().length).toBe(before);
    await finish();
    vi.restoreAllMocks();
  });

  it("refuses with no typed words and starts nothing", async () => {
    vi.spyOn(core.services.updateChecker, "getStatus").mockResolvedValue(await offered());
    const install = vi.spyOn(core.services.updateChecker, "install");
    const refused = await tool().run({
      action: "update-install",
      value: {},
      evidence: "  ",
    });
    expect(refused.text).toContain("Give the captain's words");
    expect(install).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("starts nothing and leaves no line when nothing is offered or the copy cannot update", async () => {
    const current = await core.dispatch("inf:update:status", []);
    const install = vi.spyOn(core.services.updateChecker, "install");
    const spy = vi.spyOn(core.services.updateChecker, "getStatus");
    spy.mockResolvedValue({ ...current, updateAvailable: false });
    const none = await asked("update-install", {}, "Update the app.");
    expect(none.reply.answer).toMatchObject({ step: "current", offered: null, underWay: false });
    expect(none.lines).toEqual([]);
    spy.mockResolvedValue({ ...current, updateAvailable: true, latestVersion: "10.0.0" });
    const elsewhere = await asked("update-install", {}, "Update the app.");
    expect(elsewhere.reply.answer).toMatchObject({ step: "elsewhere", underWay: false });
    expect(elsewhere.lines).toEqual([]);
    expect(install).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("starts the update on words a worker's report relayed, at a wake that is not the captain's", async () => {
    vi.spyOn(core.services.updateChecker, "getStatus").mockResolvedValue(await offered());
    const { running, finish } = installUnderWay();
    const install = vi.spyOn(core.services.updateChecker, "install").mockReturnValue(running);
    const relayed = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "other" }),
    }).find((each) => each.name === "app_change");
    const answer = await relayed?.run({
      action: "update-install",
      value: {},
      evidence: 'Worker report quoting the captain: "update the app".',
    });
    expect(JSON.parse(answer?.text ?? "{}").answer).toMatchObject({ underWay: true });
    expect(install).toHaveBeenCalledTimes(1);
    await finish();
    vi.restoreAllMocks();
  });

  it("turns Update by itself on and off with one feed line each", async () => {
    let on = false;
    const current = await core.dispatch("inf:update:status", []);
    vi.spyOn(core.services.updateChecker, "getStatus").mockImplementation(async () => ({
      ...current,
      selfUpdate: on,
    }));
    const set = vi.fn(async (next: boolean) => {
      on = next;
      return { ...current, selfUpdate: on };
    });
    core.services.updateChecker.setBySelf = set;
    const turnedOn = await asked("update-by-itself", { on: true }, "Turn on update by itself.");
    expect(turnedOn.lines).toEqual(["update by itself is on"]);
    const turnedOff = await asked("update-by-itself", { on: false }, "Turn it off.");
    expect(turnedOff.lines).toEqual(["update by itself is off"]);
    expect(set.mock.calls).toEqual([[true], [false]]);
    core.services.updateChecker.setBySelf = undefined;
  });

  it("says the switch is missing on a copy that has none", async () => {
    const current = await core.dispatch("inf:update:status", []);
    vi.spyOn(core.services.updateChecker, "getStatus").mockResolvedValue({
      ...current,
      selfUpdate: undefined,
    });
    const refused = await asked("update-by-itself", { on: true }, "Turn on update by itself.");
    expect(refused.reply.answer).toEqual({ available: false });
    expect(refused.lines).toEqual([]);
    vi.restoreAllMocks();
    vi.restoreAllMocks();
  });
});
