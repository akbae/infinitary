import type { IntegrationAsk, WriteAsk } from "@shared/writeAsk";
import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

// Intent: INFI-8 part editable-send-words, "a yes sends the words as edited, once":
// a restart after the click keeps the edited input and the taken mark, so the
// edited send is never taken or sent again.
describe("an edited Slack ask across a restart", () => {
  const kept = {
    id: "slack-1",
    kind: "integration",
    integration: "slack",
    connection: "c-slack",
    place: "Slack",
    action: "slack_send_message",
    input: '{"channel_id":"C0SUMMARY","message":"Original"}',
    editable: "message",
    scope: { key: "channel C0SUMMARY", words: "messages in C0SUMMARY" },
    at: 1,
  } as WriteAsk;
  const slackAsk = (service: TaskService) =>
    service.get("t1")?.delivery?.writeAsks?.find((one) => one.id === "slack-1") as
      | IntegrationAsk
      | undefined;

  it("keeps the edited words and the taken mark, and refuses a second take", () => {
    const db = openInMemoryDatabase();
    const open = () => new TaskService({ db, strict: true, now: () => 50_000 });
    const before = open();
    seedTask(before, { id: "t1", title: "Ask a reviewer", status: "running" });
    before.delivery.keepWriteAsk("t1", kept);
    const taken = before.delivery.takeWriteAsk("t1", "slack-1", "Can you review this?");
    expect(taken).toHaveProperty("ask.sentAt");

    const after = open();
    const saved = slackAsk(after);
    expect(JSON.parse(saved?.input ?? "{}")).toEqual({
      channel_id: "C0SUMMARY",
      message: "Can you review this?",
    });
    expect(saved?.reworded).toEqual({ was: "Original" });
    expect(saved?.sentAt).toBeDefined();
    expect(after.delivery.takeWriteAsk("t1", "slack-1", "Another edit")).toHaveProperty("refused");
    expect(JSON.parse(slackAsk(after)?.input ?? "{}").message).toBe("Can you review this?");
  });
});
