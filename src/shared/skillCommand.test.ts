import { describe, expect, it } from "vitest";
import { slashChoices } from "./composer";
import { skillRequestOf } from "./skillCommand";

/** Intent: INFI-34 skill-commands - only a first word naming a listed skill, in any case, is a skill request. */
const KEEP = { name: "keep-working", description: "Keep the Mac awake with the lid closed." };
const commands = [KEEP, { name: "review-mr", description: "Review a merge request." }];

describe("skillRequestOf", () => {
  it.each(["/keep-working", "/Keep-Working until noon", "  /KEEP-WORKING\nnow"])(
    "names the skill for %j",
    (text) => {
      expect(skillRequestOf(text, commands)).toEqual(KEEP);
    },
  );

  it.each([
    "keep-working",
    "/keeping",
    "please /keep-working",
    "/keep-workingx",
    "/feedback x",
    "",
  ])("names none for %j", (text) => {
    expect(skillRequestOf(text, commands)).toBeUndefined();
  });

  it("leaves /feedback to its own path even when a skill carries the name", () => {
    expect(skillRequestOf("/feedback x", [{ name: "feedback", description: "d" }])).toBeUndefined();
  });
});

describe("slashChoices", () => {
  it("lists /feedback and the skills whose names begin with what is typed", () => {
    expect(slashChoices("/", commands).map((c) => c.name)).toEqual([
      "feedback",
      "keep-working",
      "review-mr",
    ]);
    expect(slashChoices("/KE", commands).map((c) => c.name)).toEqual(["keep-working"]);
    expect(slashChoices("/fe", commands).map((c) => c.name)).toEqual(["feedback"]);
  });

  it.each(["", "hello", "/zzz", "/keep-working now", "a /fe", "/\nmore"])(
    "lists nothing for %j",
    (text) => {
      expect(slashChoices(text, commands)).toEqual([]);
    },
  );
});
