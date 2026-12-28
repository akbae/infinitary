import { ACTIONS, type ActionName } from "@shared/actions";
import type { HooksView } from "@shared/hooks";
import { expect, it } from "vitest";
import type { CoreDispatch } from "../dispatcher";
import { handoverOffer } from "./appTools";

const changedHooks = {
  enabled: true,
  rows: [{ state: "changed" }, { state: "on" }, { state: "changed" }],
} as unknown as HooksView;

const dispatch = (async (channel: string) =>
  channel === "inf:policy:get"
    ? { effective: { disableRemoteAccess: false } }
    : channel === "inf:settings:hooks:get"
      ? changedHooks
      : null) as unknown as CoreDispatch;

const GUIDANCE_HANDOVERS: ActionName[] = [
  "hooks",
  "integration-key",
  "device-added-address",
  "device-address",
  "account-sign-in",
  "decision-key",
  "custom-connection",
];

// SCR-545: the captain found the Hooks card wordy because it showed the model's line twice.
it("no hand-over card shows a line written for the model", async () => {
  for (const action of GUIDANCE_HANDOVERS) {
    const offer = await handoverOffer(dispatch, action, {});
    expect(offer.title, action).not.toBe(ACTIONS[action].line);
    expect(offer.paragraphs, action).not.toContain(ACTIONS[action].line);
    expect(offer.title.split(/\s+/).length, action).toBeLessThanOrEqual(10);
    for (const paragraph of offer.paragraphs)
      expect(paragraph.split(/\s+/).length, `${action}: ${paragraph}`).toBeLessThanOrEqual(20);
  }
});

it("the Hooks card counts the changed hooks it reads", async () => {
  const offer = await handoverOffer(dispatch, "hooks", {});
  expect(offer.title).toBe("Turn on 2 changed hooks again");
  const plain = await handoverOffer(
    (async (c: string) =>
      c === "inf:settings:hooks:get"
        ? { enabled: true, rows: [] }
        : null) as unknown as CoreDispatch,
    "hooks",
    {},
  );
  expect(plain.title).toBe("Turn hooks on or off in Settings");
});
