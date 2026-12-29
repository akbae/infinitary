# Updates on the captain's typed words

The captain asked to change Mac settings from the iPhone (INFI-57, part update-on-words), and chose to build it with a careful review: typed words install an app update and set Update by itself.

What changed for the first mate:

- Two own-words catalog lines, `update-install` and `update-by-itself`, so `app_change` takes them on the captain's typed words, or on words a worker relayed. The first mate runs `update-check` first, says so and starts nothing when nothing is offered or the copy cannot update, answers before the restart, and never starts an update on a merge, a schedule or its own judgment. `update-by-itself` says when the copy has no switch.
- A worker that is asked to update or to set Update by itself relays the words with `needs_firstmate` and `captain_words_from`, keeps its card up and never updates from the shell (the card contract's CARD REPLIES).

Homes: the catalog lines in `src/shared/settingsActs.ts` and one sentence in `cardReply` in `src/core/prompts/cardContract.ts`.
The fixed context grows by about 320 tokens (characters / 4).
