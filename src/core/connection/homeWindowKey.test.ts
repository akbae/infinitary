import { describe, expect, it } from "vitest";
import { admitsHomeWindow, homeWindowKey } from "./homeWindowKey";

// The captain's chosen rule for Run it on and Stop: only the app's own window or an authorized
// paired view presses them, never another program of the account that can read the door's key.
describe("the home window's key", () => {
  it("admits the key this process holds, and nothing else", () => {
    expect(admitsHomeWindow(homeWindowKey())).toBe(true);
    expect(admitsHomeWindow(undefined)).toBe(false);
    expect(admitsHomeWindow("")).toBe(false);
    expect(admitsHomeWindow(homeWindowKey().replace(/^./, (c) => (c === "0" ? "1" : "0")))).toBe(
      false,
    );
    expect(admitsHomeWindow([homeWindowKey()])).toBe(false);
  });
});
