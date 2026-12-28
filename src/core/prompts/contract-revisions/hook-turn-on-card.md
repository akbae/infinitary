# A changed hook's Turn on card

The captain asked to run Mac steps from the iPhone (INFI-41, part hook-turn-on-card): a changed hook's Turn on lived only in Settings, General, Hooks, which a phone has no page for.

What changed for the first mate:

- The `hooks` catalog line now takes the row's `id`, which its current value lists beside each hook. `app_change` with that id puts up one host card showing the exact command, files and fingerprint, and only the captain's press on it turns the hook on. The first mate never sets the card's words and never turns a hook on. With no id the line answers that it needs one.
- A crewmate that needs a hook turned on says so with `report`'s `needs_firstmate` naming the hook's command, and the first mate asks the host for the card.

Homes: the catalog line in `src/shared/crewActionsActions.ts` and the `needs_firstmate` field of `report` in `src/core/pi/crewmateTaskTools.ts`.
The fixed context grows by about 60 tokens (characters / 4).
