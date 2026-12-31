# A card redraws when the worker's answer lands

INF-128's approved plan, part redraw-at-answer: the captain asked for a refresh when their feedback changes a card.
A worker's answer on its own card on the stage, and any later revision of it whose line shows in the thread, now reach the stage at once, as show-card's per-card idle close-out.
The receipt a worker reads (`cardMutationText.ts`) says the captain sees the new version when the turn ends or, for a reworked merge card, when its checks pass; otherwise "The captain can see it now."
No served sentence is removed; the card rules' moment is a code comment in `cardContract.ts`, so the fixed context grows by no tokens.
