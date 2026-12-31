# Team

A team is the peer workers one worker recruits, and the ones they recruit, so a worker can hand a slice of its work to a new worker and take it back by retiring that worker.

## Intended use

Use it when a task splits into slices that need a worker each and the workers need to read each other's notes on the task board ([`task-board.md`](task-board.md)).
A program's script is the better fit when the slices need nothing from each other; a team is for workers that go on working beside the one that recruited them.

## Owner and entry points

- Counts and bound: `Teams` in [`../src/core/tasks/teams.ts`](../src/core/tasks/teams.ts), reached as `TaskService.teams`.
  A team is named by its lead, the first worker that recruits, and the lead's `team` shape fact holds the bound.
- Recruit and retire: `TeamRecruits` in [`../src/core/orchestrator/teamRecruits.ts`](../src/core/orchestrator/teamRecruits.ts), the answer to the `team_recruit` and `team_retire` tools in [`../src/core/pi/crewmateTaskTools.ts`](../src/core/pi/crewmateTaskTools.ts).
  A computer that runs work asks its home through the `inf:work:team-recruit` and `inf:work:team-retire` requests (`../src/shared/workTools.ts`).
  Each tool is also a verb of `infinitary-task-axi` (`../docs/axi-commands.md`).

## Operations

- A recruit is a child task of its recruiter, shaped like a program part: an internal step that delivers its branch and report locally, with no pull request and no merge card.
  It carries `team_member` (`WorkShape.team_member`): the team, the recruiter, the handoff note and its context.
  The recruit's own ask is its goal, with no captain words and no premium ask.
  `inherit` adds a labeled context section to its brief with the words and constraints the recruiter's task was filed with, for background and never as authority; `fresh` adds only the note.
  Its first start follows the ready sweep like any other task's: the first mate gives the go, or it begins by itself when the first mate cannot answer (`firstStartTakesGo`).
- The bound is the most recruits a team will ever have, retired ones counted.
  The lead proposes it with its first `team_recruit`, and asks the captain on a card first when it is large, as a program's bound is asked.
  A call past it files nothing yet is kept, and the lead's timeline says so once per bound; it is raised only with a larger `bound` in a turn that holds the captain's words (`CrewSteer.carriesCaptainWords`), and a call with a `bound` on a team that has one changes the cap alone and files what was kept, never a new recruit.
  A kept request whose recruiter has retired files under that recruiter; one that cannot file leaves the queue with a line on the lead's timeline.
  A quit after a raise is recorded leaves the request kept, and the home's start files each kept request that has room, once.
  A call that repeats a whole kept request, recruiter, goal, handoff and context alike, files it once, never twice.
  A request leaves the saved queue in the same write that files its recruit.
  The kept calls are saved on the lead's `team` fact (`team.held`), so a restart keeps them and the captain's raise or a freed slot files the same request without the worker entering it again.
- Recruits open at once follow `PROGRAM_PARTS_CAP`, this computer's processors; a call past it is kept too, and files itself, oldest first, when a retire frees a slot or a later call finds room.
- A worker retires itself or a worker it recruited.
  A peer's task closes done and its work is saved as any closed task's is; its board notes whose latest version it wrote are marked stale (`BoardNotes.markStale`) in the close's own transaction (`TaskClose.alongside`), after its session stopped and whatever cleanup does next, and search says so.
  A worker that retires itself closes at the end of its turn (`TaskRuntime.retireAfterTurn`), after its report, never inside the turn.
  A retired recruit still counts against the bound.
- A recruit is served `start_program` where an ordinary worker is: `CrewmatePrograms.servedTo` refuses a program's part only, and a recruit carries no part.
- A recruit's record and its row in the task panel show its own spend beside the family total (`TaskCostView.own`, `PanelTaskRow.ownSpend`), since the total includes the recruits it recruited.

- A computer that runs work serves the two tools only when its hello lists `team-recruit-retire`, on a reopen as on the first open (`servesTool`); an older one never asks for them, and a recruit's brief says its report is enough when it has no `team_retire`.
- A member's row spend refreshes on each usage write through `TaskService.refreshPresentation`, closed members included, and reads only that member's own subtotal.

- `team_wake` steers a peer of the same team (`TeamRecruits.wake`) through `CrewSteer.steerCrewmate`, so the message is a durable row on the peer's lane (`docs/inbox.md`) that an idle, waiting or running peer reads as any steer.
  It is refused for a retired peer, the caller itself and a worker outside the team.
  A computer that runs work serves it only when its hello lists `team-wake` (`servesTool`).
- Waiting reuses `waits_on` and `check_back` on `report`: a waiting member ends its turn and makes no model calls until its wait ends or a peer wakes it.

## Not here

- Nothing else: a team has no shared turn or scheduler beyond the verbs above.
