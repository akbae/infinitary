import { z } from "zod";
import type { ActionLine } from "./actions";
import { approvalModeSchema, type CrewActionsView } from "./approvalMode";
import { hooksLineValueSchema } from "./consentSwitches";
import type { HooksView } from "./hooks";

/**
 * The catalog line for the person's Crew actions pick (docs/managed-policy.md,
 * "Approval modes"): the same request Settings → General sends, on the
 * captain's ask. The home refuses a mode the organization's policy does not
 * allow, naming the organization.
 */
export const crewActionsLines = {
  "crew-actions": {
    area: "general",
    tier: "asked",
    change: "inf:settings:crew-actions:set",
    current: "inf:settings:crew-actions:get",
    value: z.strictObject({ pick: approvalModeSchema }),
    line: 'Set Crew actions, how much crewmates do without a yes, when asked: "full" (Full access, every action runs), "auto" (Automatic review, a reviewer decides each command, web request and outside edit) or "ask" (Ask first, each of those waits for the captain\'s yes on a consent card). allowed lists what the organization\'s policy allows; mode is what the crew runs in.',
    toRequest: (v) => [v.pick],
    readValue: (c) => c as CrewActionsView,
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    done: (v) =>
      v.pick === "full"
        ? "give the crew full access"
        : v.pick === "auto"
          ? "review crew actions automatically"
          : "ask first for crew actions",
  },
  /**
   * The person's own hooks (docs/hooks.md): the first mate reads which are
   * on and says so, and may ask the host for one row's Turn on or Turn off
   * card, or the Hooks switch's; only the person's press, in Settings or on
   * that card, sets one.
   */
  hooks: {
    area: "general",
    tier: "hands",
    proposes: true,
    change: null,
    current: "inf:settings:hooks:get",
    value: hooksLineValueSchema,
    // i18n-exempt: served to the first mate, a model, never shown
    line: "The captain's own hooks, commands that run before and after each crewmate call on every model: this line's current value says whether Hooks is on and lists each hook with its command and state (on runs its approved copy, changed runs the approved copy of a source edited since, off and not-run never run), then the organization's hooks from its administrator's policy, which run first whatever the switch says and which no one here can change (on Claude, one Claude Code's own managed settings also hold is run by Claude's client under Claude Code's rules, beside the captain's hooks), and managedOnly when that policy keeps only those. Say which are on when asked. When the captain asks to turn one on, or a hook's file changed after it merged, call app_change with this line and the row's id; to turn one off, pass its id and off true; for the Hooks switch itself, pass row true and on true or false for the state asked, and the host says so when it is already there. The host puts up one card that shows the state now and what the tap changes (for a hook, its exact command, files and fingerprint), and only the captain's tap on it, on their phone too, sets it. You never set its words and never turn a hook on or off.",
    alwaysTrail: true,
    toRequest: () => [],
    readValue: (current) => {
      const view = current as HooksView;
      return {
        enabled: view.enabled,
        hooks: view.rows.map((row) => ({
          id: row.hook.id,
          source: row.hook.source,
          ...(row.hook.project ? { project: row.hook.project.name } : {}),
          event: row.hook.event,
          matcher: row.hook.matcher,
          command: row.hook.command,
          state: row.hook.notRun ? "not-run" : row.state,
        })),
        ...(view.organization?.length
          ? {
              organization: view.organization.map((row) => ({
                event: row.event,
                matcher: row.matcher,
                command: row.command,
                ...(row.notRun
                  ? { state: "not-run" }
                  : row.problem
                    ? { state: "stops-every-call" }
                    : {}),
              })),
            }
          : {}),
        ...(view.managedOnly ? { managedOnly: true } : {}),
      };
    },
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    done: () => "put up a hook's card",
  },
} as const satisfies Record<string, ActionLine>;
