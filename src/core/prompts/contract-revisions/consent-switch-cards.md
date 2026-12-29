# A card for each consent switch

The captain asked to update settings from mobile (INFI-57, part switch-cards): a consent switch that only a Mac click changed has a card the host draws and the captain presses on the iPhone too.

What changed for the first mate:

- `app_change` on `hooks` (`row: true` for the Hooks switch, `id` with `off: true` for one hook's Turn off), `web-search-source`, `image-generation-source`, `diagnostics`, `panels-switch` and `private-site-allow` puts up one host card with Settings' words, the state now and what the tap changes. Only the captain's tap sets the switch; the first mate never sets one. A two-way switch's value carries `on` (true or false); a switch already in that state answers so and puts up no card.
- `web-search-source` and `image-generation-source` are new lines, each taking the source's `row`. No card goes up for a switch already in the asked state or one that is not listed.
- The Settings button the first mate offered for Hooks, and the Allow card for a private site, give way to this card.
- A crewmate that needs a switch set says so with `report`'s `needs_firstmate`, naming the switch.

Homes: the catalog lines in `src/shared/crewActionsActions.ts`, `src/shared/switchActions.ts` and `src/shared/actions.ts`, and the `needs_firstmate` field of `report` in `src/core/pi/crewmateTaskTools.ts`.
The fixed context grows by about 90 tokens (characters / 4).

## Served sentences removed or altered

From `node scripts/served-sentences.ts`, run against main: the crewmate's `report` tool `needs_firstmate` sentence and its twin on the `infinitary-task-axi report --needs-firstmate` command, one sentence in two places. The first mate's served text lists none.

1. tool report, needs_firstmate, and command infinitary-task-axi report, --needs-firstmate
   - Before: Relay captain-approved builds by reply, merges, discards, stronger models or unrelated work (exact words/spec), unrunnable checks/other-computer work (computer, need, destination), or a hook's Turn on after its file changed (name the hook's command; the host draws the card, never you).
   - After: Relay captain-approved builds by reply, merges, discards, stronger models or unrelated work (exact words/spec), unrunnable checks/other-computer work (computer, need, destination), or a hook's Turn on after its file changed or a consent switch's tap, such as Diagnostics or a web search source (name the hook's command or the switch; the host draws the card, never you).
   - Mark: kept. It says all it did and adds a consent switch's tap, such as Diagnostics or a web search source, naming the switch.
