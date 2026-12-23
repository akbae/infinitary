import { describe, expect, it } from "vitest";
import { COMMAND_CHANNELS, commandReaches } from "./commandDoor";

// INFI-26's approved plan, part self-update-when-idle: only the person's own
// click on the Version row sets Update by itself, never a command the crew runs.
describe("what infinitary-axi reaches", () => {
  it("never reaches the switch that updates a copy by itself, while it still reads the update status", () => {
    expect(commandReaches("inf:update:by-itself")).toBe(false);
    expect(COMMAND_CHANNELS).not.toContain("inf:update:by-itself");
    expect(commandReaches("inf:update:status")).toBe(true);
  });
});
