# Reviews run as one bounded pass

INF-113's approved plan, part 1: an independent review is one bounded read-only pass, not a full worker session.
The captain chose one pass for every change, and a full session only when they ask.
The first mate's `spawn_crewmate` gains the optional `review_depth` beside `review_of`: `pass` or `session`.
Its one home is that parameter's description, which says to name `session` only when the captain asked for a full worker session, and that the host otherwise reads the change in one bounded pass.
It adds no sentence removed or altered, and about 40 tokens to the tool surface.
A builder is also served one new review-handoff line, `REVIEW_HANDOFF_NEXT.ask` in `reportWakes.ts`, when a pass reviewer's verdict holds findings for the captain: the pass has no card tool, so the builder puts them on one decision card itself.
