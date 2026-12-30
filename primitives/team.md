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
  `inherit` puts the captain's words and constraints the recruiter's task was filed with in the recruit's brief; `fresh` puts in only the goal and the note.
- The bound is the most recruits a team will ever have, retired ones counted.
  The lead proposes it with its first `team_recruit`, and asks the captain on a card first when it is large, as a program's bound is asked.
  A call past it files nothing, and the lead's timeline says so once per bound; it is raised only with a larger `bound` in a turn that holds the captain's words (`CrewSteer.carriesCaptainWords`).
- Recruits open at once follow `PROGRAM_PARTS_CAP`, this computer's processors; a call past it files nothing and says to retire one.
- A worker retires itself or a worker it recruited.
  The member's task closes done and its work is saved as any closed task's is; its board notes whose latest version it wrote are marked stale (`BoardNotes.markStale`), and search says so.
  A retired recruit still counts against the bound.
- A recruit is served `start_program` where an ordinary worker is: `CrewmatePrograms.servedTo` refuses a program's part only, never a team recruit.
- A recruit's record shows its own spend beside the family total (`TaskCostView.own`), since the total includes the recruits it recruited.

## Not here

- Waking a peer and the contract text that tells workers when to recruit belong to later parts of the plan.
