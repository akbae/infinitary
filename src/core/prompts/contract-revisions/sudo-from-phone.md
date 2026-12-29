# Answer sudo's password from Secrets for a run with no terminal

The captain asked to run terminal commands from their phone (INFI-41, part sudo-from-phone, approved): a step run with Run it on a computer on the first mate's own computer now answers sudo's password prompt from the kept administrator password, after the captain's approval on a Secrets card.

What the crew and the first mate are now told:

- The fleet-work text (both personas) and the `required_actions` tool description (`cardTool.ts`): a run with no terminal cannot answer a terminal prompt, except sudo's on the first mate's own computer, which the captain's approval answers from Secrets.

Home: the host holds the rest: the helper, the approval card with the exact command, one approval per run, and no retry of a wrong password.
The words cost about 25 more tokens in each persona's fixed prompt.

Served sentences altered (`node scripts/served-sentences.ts`):

1. fleet-work · the administrator step: "… it cannot answer a terminal prompt and a prompt shown on that computer's screen stays out of reach …" now reads "… it cannot answer a terminal prompt, except sudo's on the first mate's own computer, which the captain's approval can answer from Secrets, and a prompt shown on that computer's screen stays out of reach …". Mark: kept, the one exception is added.
2. tool emit_card · required_actions: "… so it cannot answer a terminal prompt, and a prompt shown …" now reads "… so it cannot answer a terminal prompt except sudo's on the first mate's own computer, which the captain's approval answers from Secrets, and a prompt shown …". Mark: kept, the one exception is added.
