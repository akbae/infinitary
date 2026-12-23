A captain turn whose first word is `/name`, with name one of the captain's own skills (the personal and plugin skills a new crewmate reads, while Global instructions and skills is on), carries a `[skill request]` note.
The note, worded in `src/core/orchestrator/skillRequestNote.ts`, tells the first mate to have a crewmate run that skill now with the captain's whole message verbatim: steer an open task's crewmate when the skill acts on that task's work, otherwise start one task in the project the skill and words point at, or in none, on this computer when the skill acts on it.
The skill's description rides the note as data.
Source: the captain's ask to run `/keep-working` from the message box (INFI-34, part skill-commands).
The home reads the typed word, so the first mate never parses a message for it; which task and project the skill runs in stays the first mate's judgment.
Home of the rule: the captain-turn wake.
The note adds about 150 tokens to a turn that names a skill, and nothing to the fixed context.
