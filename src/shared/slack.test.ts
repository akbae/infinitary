import { describe, expect, it } from "vitest";
import { slackScopesIn } from "./slack";

// The ask: Slack's setup takes an existing app's approved scopes as the person copies them from Slack.
describe("the scopes a pasted list names", () => {
  it("reads the scopes out of the OAuth & Permissions table, descriptions and all", () => {
    const table = [
      "OAuth Scope\tDescription",
      "users:read.email",
      "View email addresses of people in a workspace",
      "users:read",
      "View people in a workspace",
      "chat:write",
      "Send messages on a user’s behalf",
      "channels:history",
      "View messages and other content in a user’s public channels",
      "identify",
      "View information about a user’s identity",
    ].join("\n");
    expect(slackScopesIn(table)).toEqual([
      "channels:history",
      "chat:write",
      "users:read",
      "users:read.email",
    ]);
  });

  it("reads them out of an app manifest's list, and none out of words that name no scope", () => {
    expect(slackScopesIn('"user": ["search:read.public", "im:history","reactions:read"]')).toEqual([
      "im:history",
      "reactions:read",
      "search:read.public",
    ]);
    expect(slackScopesIn("users:reading search:read admin")).toEqual([]);
  });
});
