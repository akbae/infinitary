import { ACTIONS, type ActionName } from "@shared/actions";
import { expect, it } from "vitest";
import type { CoreDispatch } from "../dispatcher";
import { handoverOffer } from "./appTools";

const dispatch = (async (channel: string) =>
  channel === "inf:policy:get"
    ? { effective: { disableRemoteAccess: false } }
    : null) as unknown as CoreDispatch;

const GUIDANCE_HANDOVERS: ActionName[] = [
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
