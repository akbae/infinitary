# Task board

The task board is a small set of notes the workers of one task tree share, so a worker can leave a finding, a decision or a claim for the others without a task of its own or a report.

## Intended use

Use it for short facts that more than one worker in a tree needs, such as which files a worker claims or what an earlier worker settled.
A tree is a program and its parts, or the tasks under one parent; its scope is the root task of that parent chain, and a task with no parent is a tree of one.
Another tree's board never shows, and a tree's notes stay readable after the worker that posted them is retired.

## Owner and entry points

- Owner: `BoardNotes` in [`../src/core/tasks/boardNotes.ts`](../src/core/tasks/boardNotes.ts), reached as `TaskService.board`.
  It is the one writer of the `board_notes` table ([`../src/core/storage/boardTables.ts`](../src/core/storage/boardTables.ts)); no other module writes it.
- Agent tools: `board_post`, `board_search`, `board_edit` and `board_delete` in [`../src/core/pi/crewmateTaskTools.ts`](../src/core/pi/crewmateTaskTools.ts), answered by `boardHooks` in `../src/core/orchestrator/crewToolHooks.ts`.
  A computer that runs work asks its home through the `inf:work:board-*` requests (`../src/shared/workTools.ts`), so every worker reads one board.
  Each tool is also a verb of `infinitary-task-axi` (`../docs/axi-commands.md`).
- Limits: `BOARD_NOTE_MAX_CHARS` and `BOARD_SEARCH_MAX_RESULTS` in the limits ledger (`../docs/agents-reach.md`).

## Operations

- A note has an id, a scope, an author task, a version and a body.
  Posting makes version 1.
- Any worker in the tree edits any note, including one a retired worker posted.
  An edit adds a version and keeps the older ones.
- A delete sets a flag on the note's versions.
  Search skips it and an edit of it is refused; its versions stay.
- Retiring a worker marks stale the notes whose latest version it wrote ([`team.md`](team.md)); search says so, and an edit by anyone else adds a fresh version.
- A search returns the latest version of each note not deleted, newest first, as one appended tool result.

## Not here

- No phone or card shows the board; only workers read it.
- Waking a worker and the worker contract that tells workers to use the board belong to later parts of the plan.
