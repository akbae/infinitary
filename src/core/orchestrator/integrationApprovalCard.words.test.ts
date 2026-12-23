/**
 * Intent: the captain's 3:08 PM ask under common !3002 (INFI-8, part
 * editable-send-words): a Slack send's message is open for editing on the
 * app's own approval card, for one ask and for each row of a grouped card,
 * above the folded whole request. A send that declares no field, and a read,
 * draw as before.
 */
import { wordsFieldOf } from "@shared/integrations";
import type { IntegrationAsk } from "@shared/writeAsk";
import { describe, expect, it } from "vitest";
import { integrationApprovalCard } from "./integrationApprovalCard";

const send: IntegrationAsk = {
  id: "dm-1",
  kind: "integration",
  integration: "slack",
  connection: "slack#1",
  place: "Slack",
  action: "slack_send_message",
  label: "Send message",
  description: "Sends a message in a Slack conversation.",
  effect: "sends",
  reason: "Hand-off to the suggested reviewer, who owns the deploy chart.",
  signature: "slack_send_message:sends",
  input: JSON.stringify({
    channel_id: "D0REVIEWER",
    message:
      "- [common !3002](https://gitlab.example/common/-/merge_requests/3002) chore: <b>x</b>",
  }),
  scope: { key: "channel D0REVIEWER", words: "messages in the Slack conversation D0REVIEWER" },
  editable: "message",
  at: 1,
};
const task = { id: "task-1", title: "Hand off the review" };

describe("a Slack send's Message field on its approval card", () => {
  it("draws the kept words, escaped, in a named text field above the folded whole request", () => {
    const body = integrationApprovalCard(send, task).body;
    const name = wordsFieldOf("dm-1");
    expect(body).toContain(`<textarea id="${name}" name="${name}" rows="4">`);
    expect(body).toContain("chore: &lt;b&gt;x&lt;/b&gt;</textarea>");
    expect(body.indexOf("<textarea")).toBeLessThan(body.indexOf("data-inf-ask-whole"));
    expect(body).toContain("data-inf-ask-whole");
    expect(body).not.toContain("required");
  });

  it("draws a field for each row of a grouped card, named by its ask", () => {
    const body = integrationApprovalCard(
      [
        send,
        {
          ...send,
          id: "dm-2",
          input: JSON.stringify({ channel_id: "D0REVIEWER", message: "Second" }),
        },
      ],
      task,
    ).body;
    expect(body).toContain(`name="${wordsFieldOf("dm-1")}"`);
    expect(body).toContain(`name="${wordsFieldOf("dm-2")}"`);
    expect(body.match(/<textarea/g)).toHaveLength(2);
    expect(body.match(/<details class="inf-grants-more" data-inf-ask-whole>/g)).toHaveLength(2);
    expect(body.indexOf("<textarea")).toBeLessThan(body.indexOf("data-inf-ask-whole"));
    const open = body.replace(/<details[\s\S]*?<\/details>/g, "");
    expect(open).not.toContain("<dt>channel_id</dt>");
    expect(body).toContain("<dt>channel_id</dt>");
  });

  it("draws none for a send that declares no editable field, or whose input holds no text there", () => {
    const { editable: _editable, ...plain } = send;
    expect(integrationApprovalCard(plain, task).body).not.toContain("<textarea");
    expect(
      integrationApprovalCard(
        { ...send, input: JSON.stringify({ channel_id: "D0REVIEWER" }) },
        task,
      ).body,
    ).not.toContain("<textarea");
  });

  it("draws the field on the brain's own card, whose click takes the same words", () => {
    const body = integrationApprovalCard({ ...send, by: "firstmate" }).body;
    expect(body).toContain(`name="${wordsFieldOf("dm-1")}"`);
    expect(body).toMatch(/<details[^>]*data-inf-ask-whole>[\s\S]*channel_id/);
    expect(body.replace(/<details[\s\S]*?<\/details>/g, "")).not.toContain("channel_id");
  });
});
