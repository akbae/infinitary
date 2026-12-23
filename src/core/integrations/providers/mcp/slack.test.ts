import * as m from "@shared/i18n/messages.generated";
import { mcpOwnAppReturn } from "@shared/integrations";
import { SLACK_MCP_ADDRESS, SLACK_USER_SCOPES } from "@shared/slack";
import { type IntegrationAllowance, type IntegrationAsk, rewordedAsk } from "@shared/writeAsk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { claimedPort } from "../../../../../tests/helpers/claimedPort";
import { integrationKeys } from "../../../../../tests/helpers/integrationKeys";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { SLACK_UNKNOWN_TOOL, serveSlack } from "../../../../../tests/helpers/slackStandIn";
import { hostEnv } from "../../../hostEnv";
import { atUtilityQos } from "../../../utilityQos";
import { IntegrationSettingsStore, IntegrationsService } from "../../index";
import type { IntegrationCallAudit } from "../../serviceTypes";
import { mcpIntegration } from "./mcpIntegration";
import { slackEditable } from "./slack";

/**
 * Slack through the team's own Slack app (docs/integrations.md, "Slack";
 * the approved plan's part 1): Slack's MCP server, reached at its address
 * and signed in with the person's own app, offers Slack's own tools with
 * effects from a known table, a send's yes covering one conversation, and a
 * 429 holding that tool alone for its Retry-After. The stand-in Slack
 * (`tests/helpers/slackStandIn.ts`) stands at Slack's address through the
 * binding's `slackReach`, as `INFINITARY_SLACK_URL` puts it in a run.
 */

vi.setConfig({ testTimeout: 10_000 });

vi.mock("../../../utilityQos", async (importOriginal) =>
  (await import("../../../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const APP_ID = "30783181203.12823211213939";
const APP_SECRET = "slack-app-secret-7d41c0";
const REASON = "Post the summary the task asks for.";
const closing: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

async function slackWorld(listed?: readonly string[], has?: readonly string[]) {
  const port = await claimedPort();
  const root = scratchDir("mcp-slack-");
  const secrets = integrationKeys();
  const slack = await serveSlack(
    {
      id: APP_ID,
      redirect: mcpOwnAppReturn(port),
      secret: APP_SECRET,
    },
    listed,
    has,
  );
  let clock = Date.parse("2026-12-08T10:00:00Z");
  let browsed: Promise<string> | undefined;
  const signedIn = async () => browsed;
  let service: IntegrationsService | undefined;
  const kept = new Map<string, IntegrationAsk>();
  const allowances = new Map<string, IntegrationAllowance[]>();
  const audits: IntegrationCallAudit[] = [];
  const binding = mcpIntegration({
    root,
    env: () => hostEnv(),
    belowUi: (file, args) => atUtilityQos(file, args),
    cwd: () => root,
    version: "0.0.0-test",
    changed: () => service?.changed(),
    keys: secrets.keys,
    open: async (page) => {
      browsed = slack.browse(page);
    },
    ownAppPort: port,
    now: () => clock,
    slackReach: slack.url,
  });
  const integrations = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(root),
    audit: (_caller, call) => {
      audits.push(call);
    },
    asks: {
      keep: (_taskId, ask) => {
        kept.set(ask.id, ask);
      },
      present: () => {},
      take: (_taskId, id) => {
        const ask = kept.get(id);
        if (!ask || ask.sentAt !== undefined) return { refused: "already taken or absent" };
        ask.sentAt = Date.now();
        return { ask };
      },
      record: () => {},
      allow: (taskId, allowance) => {
        allowances.set(taskId, [...(allowances.get(taskId) ?? []), allowance]);
      },
      allowances: (taskId) => allowances.get(taskId) ?? [],
    },
  });
  service = integrations;
  closing.push(
    () => slack.close(),
    () => integrations.dispose(),
  );
  const add = async (name: string, runs: string, scopes?: string[]) => {
    const added = await integrations.add("mcp", { name, runs }, true, undefined, {
      clientId: APP_ID,
      clientSecret: APP_SECRET,
      ...(scopes ? { scopes } : {}),
    });
    await browsed;
    return added;
  };
  const latest = () => {
    const ask = [...kept.values()].at(-1);
    if (!ask) throw new Error("no ask was kept");
    return ask;
  };
  return {
    service: integrations,
    slack,
    secrets,
    kept,
    audits,
    add,
    signedIn,
    latest,
    send: (taskId: string, channel: string, text: string) =>
      integrations
        .forTask(taskId)
        .call(
          "Slack",
          "slack_send_message",
          { channel_id: channel, message: text },
          undefined,
          REASON,
        ),
    call: (action: string, input: Record<string, unknown>) =>
      integrations.call({ kind: "task", taskId: "task-1" }, "Slack", action, input, REASON),
    allowAll: () => {
      for (const row of integrations.view().integrations)
        for (const action of row.actions)
          integrations.setRule(row.id, action.name, true, row.runsRevision);
    },
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("Slack through the team's own app", () => {
  it("offers Slack's tools with the table's effects, whatever Slack marks them, and only at Slack's address", async () => {
    const world = await slackWorld();
    await world.add("Slack", SLACK_MCP_ADDRESS);
    const page = world.slack.notes.url;
    await world.add("Not Slack", page);
    const effects = (name: string) =>
      Object.fromEntries(
        world.service
          .view()
          .integrations.find((row) => row.name === name)
          ?.actions.filter((action) => action.name.startsWith("slack_"))
          .map((action) => [action.name, action.effect]) ?? [],
      );
    expect(effects("Slack")).toEqual({
      slack_search_channels: "reads",
      slack_read_channel: "reads",
      slack_send_message: "sends",
      slack_schedule_message: "sends",
      slack_complete_file_upload: "sends",
      slack_list_todos: "reads",
      slack_read_list_comments: "reads",
      slack_add_reaction: "changes",
      [SLACK_UNKNOWN_TOOL]: "changes",
    });
    // The same tools at another address keep the server's own read-only marks.
    expect(effects("Not Slack")).toEqual({
      slack_search_channels: "reads",
      slack_read_channel: "reads",
      slack_send_message: "changes",
      slack_schedule_message: "changes",
      slack_complete_file_upload: "changes",
      slack_list_todos: "changes",
      slack_read_list_comments: "changes",
      slack_add_reaction: "changes",
      [SLACK_UNKNOWN_TOOL]: "reads",
    });
    // The row keeps Slack's address, never the stand-in's it was reached at.
    expect(world.service.view().integrations.find((row) => row.name === "Slack")?.runs).toBe(
      SLACK_MCP_ADDRESS,
    );
    const entries = await world.secrets.entries();
    expect(entries.map((entry) => entry.label).sort()).toEqual([
      "Not Slack sign-in",
      "Not Slack sign-in app",
      "Slack sign-in",
      "Slack sign-in app",
    ]);
  });

  // A sign-in asks only for the manifest's scopes that Slack still lists,
  // since Slack refuses a scope the team's app lacks and its list grows
  // without the app.
  it("signs in and signs in again asking only for the app's scopes when Slack lists one more", async () => {
    const world = await slackWorld([...SLACK_USER_SCOPES, "huddles:read"]);
    await world.add("Slack", SLACK_MCP_ADDRESS);
    const slackRow = () => world.service.view().integrations.find((row) => row.name === "Slack");
    expect(slackRow()?.health).toBe("ok");
    world.slack.signOutThere();
    const view = await world.service.signInAgain(slackRow()?.id ?? "");
    expect(await world.signedIn()).toContain("Signed in to Slack.");
    expect(view.integrations.find((row) => row.name === "Slack")?.health).toBe("ok");
    expect(world.slack.scopesAsked).toEqual([
      SLACK_USER_SCOPES.join(" "),
      SLACK_USER_SCOPES.join(" "),
    ]);
  });

  // The ask: an existing app connects with what it was approved for, so Slack asks for no new approval.
  it("signs in and signs in again asking only for the scopes an existing app has", async () => {
    const approved = ["users:read", "chat:write", "channels:history"];
    const world = await slackWorld(undefined, approved);
    await world.add("Slack", SLACK_MCP_ADDRESS, approved);
    const slackRow = () => world.service.view().integrations.find((row) => row.name === "Slack");
    expect(slackRow()?.health).toBe("ok");
    world.slack.signOutThere();
    const view = await world.service.signInAgain(slackRow()?.id ?? "");
    expect(await world.signedIn()).toContain("Signed in to Slack.");
    expect(view.integrations.find((row) => row.name === "Slack")?.health).toBe("ok");
    expect(world.slack.scopesAsked).toEqual([
      "channels:history chat:write users:read",
      "channels:history chat:write users:read",
    ]);
    // The ask: Slack's page read `scope` as bot scopes and asked for approval of bot access.
    expect(world.slack.scopeParams).toEqual(["user_scope", "user_scope"]);
  });

  it("says how a Slack link names its conversation and message, on Slack's row alone", async () => {
    const world = await slackWorld();
    await world.add("Slack", SLACK_MCP_ADDRESS);
    await world.add("Not Slack", world.slack.notes.url);
    const about = (name: string) => (world.service.show(name) as { about?: string }).about;
    expect(about("Slack")).toContain(
      "https://<workspace>.slack.com/archives/<conversation>/p<16 digits>",
    );
    expect(about("Slack")).toContain("p1712345678123456 is 1712345678.123456");
    expect(about("Slack")).toContain("slack_read_thread");
    expect(about("Not Slack")).toBeUndefined();
  });

  it.each(["task", "always"] as const)(
    "lets a yes to send (%s) cover the one conversation it named, and asks again for another",
    async (choice) => {
      const world = await slackWorld();
      await world.add("Slack", SLACK_MCP_ADDRESS);
      expect((await world.send("task-1", "C0SUMMARY", "First")).refused).toBe("refused");
      const ask = world.latest();
      expect(ask.scope).toEqual({
        key: "channel C0SUMMARY",
        words: "messages in the Slack conversation C0SUMMARY",
      });
      expect((await world.service.sendAsk("task-1", ask.id, choice)).outcome).toEqual({
        kind: "ran",
      });
      const asked = world.kept.size;
      expect((await world.send("task-1", "C0SUMMARY", "Second")).refused).toBeUndefined();
      expect(world.kept.size).toBe(asked);
      expect((await world.send("task-1", "C0ELSEWHERE", "Third")).refused).toBe("refused");
      expect(world.latest().scope?.key).toBe("channel C0ELSEWHERE");
      expect(world.slack.notes.sent.map((sent) => [sent.channel, sent.text])).toEqual([
        ["C0SUMMARY", "First"],
        ["C0SUMMARY", "Second"],
      ]);
    },
  );

  // Intent: the captain's 3:08 PM ask under common !3002 (INFI-8, part
  // editable-send-words): a Slack send's message is editable on its approval
  // card, and a yes sends the words as edited, once, to the conversation the
  // ask named.
  describe("a send whose message the captain reworded on its card", () => {
    const askedSend = async () => {
      const world = await slackWorld();
      await world.add("Slack", SLACK_MCP_ADDRESS);
      expect((await world.send("task-1", "C0SUMMARY", "Original")).refused).toBe("refused");
      return { world, ask: world.latest() };
    };
    const takenAs = (ask: IntegrationAsk) => ({ ask: { ...ask, sentAt: 1 } });

    it("declares the message field on Slack's two sends only, when the tool's schema lists it as text", async () => {
      const { ask } = await askedSend();
      expect(ask.editable).toBe("message");
      const text = { properties: { message: { type: "string" } } };
      expect(slackEditable("slack_schedule_message", text)).toBe("message");
      expect(slackEditable("slack_read_channel", text)).toBeUndefined();
      expect(
        slackEditable("slack_send_message", { properties: { message: { type: "number" } } }),
      ).toBeUndefined();
      expect(
        slackEditable("slack_send_message", { properties: { text: { type: "string" } } }),
      ).toBeUndefined();
    });

    it("sends the edited words once, as audited and reported, and not the words it was asked with", async () => {
      const { world, ask } = await askedSend();
      const reworded = rewordedAsk(ask, "Can you review common !3002?");
      if (!reworded) throw new Error("the ask has a field to reword");
      const sent = await world.service.sendTaken("task-1", takenAs(reworded), "once");
      expect(sent.outcome).toEqual({ kind: "ran" });
      expect(sent.ask?.reworded).toEqual({ was: "Original" });
      expect(world.slack.notes.sent.map((one) => [one.channel, one.text])).toEqual([
        ["C0SUMMARY", "Can you review common !3002?"],
      ]);
      expect(world.audits.at(-1)).toMatchObject({
        approval: "captain-once",
        reworded: true,
        input: { channel_id: "C0SUMMARY", message: "Can you review common !3002?" },
      });
    });

    it("sends the kept words unchanged, with no reworded mark, when the captain left them as they were", async () => {
      const { world, ask } = await askedSend();
      expect(rewordedAsk(ask, "Original")).toBeUndefined();
      expect((await world.service.sendTaken("task-1", takenAs(ask), "once")).outcome).toEqual({
        kind: "ran",
      });
      expect(world.audits.at(-1)?.reworded).toBeUndefined();
      expect(world.slack.notes.sent.map((one) => one.text)).toEqual(["Original"]);
    });

    it.each([
      ["another conversation", { channel_id: "C0ELSEWHERE", message: "Moved" }],
      ["no message", { channel_id: "C0SUMMARY", message: "  " }],
      ["no text there", { channel_id: "C0SUMMARY", message: 7 }],
    ])("sends nothing when the reworded input holds %s", async (_name, input) => {
      const { world, ask } = await askedSend();
      const reworded = rewordedAsk(ask, "Edited");
      if (!reworded) throw new Error("the ask has a field to reword");
      const sent = await world.service.sendTaken(
        "task-1",
        takenAs({ ...reworded, input: JSON.stringify(input) }),
        "once",
      );
      expect(sent.outcome.kind).toBe("refused");
      expect(world.slack.notes.sent).toEqual([]);
    });

    it("sends nothing when the action no longer declares the field the ask reworded", async () => {
      const { world, ask } = await askedSend();
      const reworded = rewordedAsk(ask, "Edited");
      if (!reworded) throw new Error("the ask has a field to reword");
      const sent = await world.service.sendTaken(
        "task-1",
        takenAs({ ...reworded, editable: "text" }),
        "once",
      );
      expect(sent.outcome.kind).toBe("refused");
      expect(world.slack.notes.sent).toEqual([]);
    });
  });

  // Finishing an upload can share the file in a conversation, so its yes covers
  // the one conversation it names, as a message's does.
  it("lets a yes to share a file cover the one conversation it named, and an upload naming none only as itself", async () => {
    const world = await slackWorld();
    await world.add("Slack", SLACK_MCP_ADDRESS);
    const share = (input: Record<string, unknown>) =>
      world.service
        .forTask("task-1")
        .call("Slack", "slack_complete_file_upload", input, undefined, REASON);
    expect((await share({ files: ["F0ONE"], channel_id: "C0SUMMARY" })).refused).toBe("refused");
    const ask = world.latest();
    expect(ask.scope?.key).toBe("channel C0SUMMARY");
    expect((await world.service.sendAsk("task-1", ask.id, "task")).outcome).toEqual({
      kind: "ran",
    });
    const asked = world.kept.size;
    expect((await share({ files: ["F0TWO"], channel_id: "C0SUMMARY" })).refused).toBeUndefined();
    expect(world.kept.size).toBe(asked);
    expect((await share({ files: ["F0THREE"], channel_id: "C0ELSEWHERE" })).refused).toBe(
      "refused",
    );
    expect(
      (
        await share({
          files: ["F0LIST"],
          channel_id: "C0SUMMARY",
          channels: "C0SUMMARY,C0ELSEWHERE",
        })
      ).refused,
    ).toBe("refused");
    expect((await share({ files: ["F0FOUR"] })).refused).toBe("refused");
    expect(world.latest().scope?.key).toBe('exact {"files":["F0FOUR"]}');
    expect(world.slack.notes.sent.map((sent) => [sent.tool, sent.channel])).toEqual([
      ["slack_complete_file_upload", "C0SUMMARY"],
      ["slack_complete_file_upload", "C0SUMMARY"],
    ]);
  });

  it("holds a tool Slack answered 429 for its Retry-After, while its other tools run", async () => {
    const world = await slackWorld();
    await world.add("Slack", SLACK_MCP_ADDRESS);
    world.allowAll();
    world.slack.notes.limitNext("slack_search_channels", "30");
    const limited = await world.call("slack_search_channels", { query: "general" });
    expect(limited.refused).toBe("refused");
    expect(limited.text).toContain("Slack asked slack_search_channels to wait");
    expect(limited.text).toContain("2026-12-08T10:00:30.000Z");
    world.advance(29_000);
    expect((await world.call("slack_search_channels", { query: "general" })).refused).toBe(
      "refused",
    );
    expect(
      (await world.call("slack_read_channel", { channel_id: "C0SUMMARY" })).refused,
    ).toBeUndefined();
    world.advance(1_000);
    expect(
      (await world.call("slack_search_channels", { query: "general" })).refused,
    ).toBeUndefined();
    // The call Slack refused and the one made while it waited never reached a tool.
    expect(world.slack.notes.calls).toEqual(["slack_read_channel", "slack_search_channels"]);
  });

  it("waits a minute for a 429 that names no Retry-After", async () => {
    const world = await slackWorld();
    await world.add("Slack", SLACK_MCP_ADDRESS);
    world.allowAll();
    world.slack.notes.limitNext("slack_read_channel", null);
    expect((await world.call("slack_read_channel", { channel_id: "C0SUMMARY" })).text).toContain(
      "2026-12-08T10:01:00.000Z",
    );
  });

  it("says to turn the app's MCP switch on when Slack answers 400, and keeps no row or key", async () => {
    const world = await slackWorld();
    world.slack.notes.mcpOff = true;
    await expect(world.add("Slack", SLACK_MCP_ADDRESS)).rejects.toThrow(
      m.integrationsSlackMcpOff(),
    );
    expect(world.service.view().integrations).toEqual([]);
    expect(await world.secrets.entries()).toEqual([]);
  });
});
