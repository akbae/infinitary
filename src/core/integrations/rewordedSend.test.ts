/**
 * Intent: INFI-8 part editable-send-words, the review's finding that a
 * reworded send is checked against the tool's current schema, not only its
 * kept shape: an edit past the schema's own length bounds never reaches the
 * place.
 */
import type { IntegrationAsk } from "@shared/writeAsk";
import { describe, expect, it } from "vitest";
import type { IntegrationActionSpec } from "./binding";
import { rewordRefusal } from "./rewordedSend";

const ask = {
  scope: { key: "channel C0SUMMARY", words: "messages in C0SUMMARY" },
  editable: "message",
  reworded: { was: "Original" },
} as IntegrationAsk;
const spec = (message: object) =>
  ({
    editable: "message",
    schema: { type: "object", properties: { message } },
    scope: (input: unknown) => ({
      key: `channel ${(input as { channel_id: string }).channel_id}`,
      words: "x",
    }),
  }) as unknown as IntegrationActionSpec;
const input = (message: string) => ({ channel_id: "C0SUMMARY", message });

describe("a reworded send's words against the tool's current schema", () => {
  it("refuses words longer than maxLength or shorter than minLength", () => {
    const bounded = spec({ type: "string", minLength: 3, maxLength: 10 });
    expect(rewordRefusal(ask, bounded, input("x".repeat(11)), "Slack")).toContain(
      "Nothing was sent",
    );
    expect(rewordRefusal(ask, bounded, input("ab"), "Slack")).toContain("Nothing was sent");
    expect(rewordRefusal(ask, bounded, input("x".repeat(10)), "Slack")).toBeUndefined();
  });

  it("refuses an edit that names another conversation", () => {
    expect(
      rewordRefusal(
        ask,
        spec({ type: "string" }),
        { channel_id: "C0ELSE", message: "ok" },
        "Slack",
      ),
    ).toContain("another conversation");
  });

  it("counts characters, not UTF-16 units, and refuses a pattern the words break", () => {
    const emoji = "\u{1F600}".repeat(5);
    expect(
      rewordRefusal(ask, spec({ type: "string", maxLength: 5 }), input(emoji), "Slack"),
    ).toBeUndefined();
    const patterned = spec({ type: "string", pattern: "^[a-z ]+$" });
    expect(rewordRefusal(ask, patterned, input("ok words"), "Slack")).toBeUndefined();
    expect(rewordRefusal(ask, patterned, input("NOT OK"), "Slack")).toContain("Nothing was sent");
  });
});

describe("a reworded send's whole advertised schema", () => {
  it("refuses an enum value that breaks a sibling pattern and a conditional the words fail", () => {
    const enumPattern = spec({ type: "string", enum: ["ok", "NO"], pattern: "^[a-z]+$" });
    expect(rewordRefusal(ask, enumPattern, input("ok"), "Slack")).toBeUndefined();
    expect(rewordRefusal(ask, enumPattern, input("NO"), "Slack")).toContain("Nothing was sent");
    const conditional = {
      ...enumPattern,
      schema: JSON.parse(
        '{"type":"object","properties":{"message":{"type":"string"},"channel_id":{"type":"string"}},"if":{"properties":{"channel_id":{"const":"C0SUMMARY"}}},"then":{"properties":{"message":{"maxLength":4}}}}',
      ),
    } as IntegrationActionSpec;
    expect(rewordRefusal(ask, conditional, input("four"), "Slack")).toBeUndefined();
    expect(rewordRefusal(ask, conditional, input("five!"), "Slack")).toContain("Nothing was sent");
  });
});
