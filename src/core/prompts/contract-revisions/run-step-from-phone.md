# Run a terminal step from a phone

The captain asked to run terminal commands from their phone (INFI-41, part run-step-from-phone, approved): a step's card now carries Run it on a computer, drawn only where Run in Terminal is not, which runs the declared command on that computer with no terminal.

What the crew and the first mate are now told:

- The fleet-work text (both personas): the step's `terminal` command is started by the captain with one press, not run by them in their own terminal. Run in Terminal opens it in their terminal where they sit; from a phone or another computer, Run it on a computer runs it there with no terminal, so it cannot answer a terminal prompt and a prompt shown on that computer's screen stays out of reach.

The `required_actions` tool description (`cardTool.ts`) now names Run it on a computer beside Run in Terminal, with the same limit on prompts.

Home: the sentence stays in the fleet-work text. The host holds the rest: who may press, the folder and version checks, Stop, and the one-run-at-a-time refusal.
The words cost about 45 more tokens in each persona's fixed prompt.

Served sentences altered (`node scripts/served-sentences.ts`):

1. fleet-work · the administrator step: "… declare the exact command as the step's terminal, which the captain runs in their own terminal, with its folder and version pinned …" now reads "… which the captain starts with one press: Run in Terminal opens it in their own terminal where they sit, and from a phone or another computer Run it on a computer runs it there with no terminal, so it cannot answer a terminal prompt and a prompt shown on that computer's screen stays out of reach, with its folder and version pinned …". Mark: kept, the way the captain starts it is added.
2. tool emit_card · required_actions: "… which the card shows whole with Copy, Run in Terminal and I ran it myself, …" now reads "… with Copy, Run in Terminal, Run it on a computer (from a phone or another computer: it runs there with no terminal, so it cannot answer a terminal prompt, and a prompt shown on that computer's screen stays out of reach) and I ran it myself, …". Mark: kept, the new button is added.
