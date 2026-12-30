# The review pass

An independent review of a change (`docs/delivery-rigor.md`) runs as one bounded read, a pass, unless the ask names a full session.
A pass costs a few model requests, not a worker's whole session, and it ends in the same typed verdict.

## What stays the same

The review is still a task row, a child of its builder, with its own routing, its working copy at the reviewed commit and the typed verdict the builder's delivery reads.
Only the session and its assignment change.
`commissionReview` (`src/core/orchestrator/intakeReviews.ts`) takes a typed depth, `pass` or `session` (`src/shared/reviewDepth.ts`).
The default is policy data, `REVIEW_PASS_POLICY.depthByCare`: a Default-care change and a Careful one both open a pass.
`spawn_crewmate` with `review_of` names `review_depth: "session"` for a full worker session, which opens as every review did before the pass.

## The session

`CrewSessions.openBound` opens a review task at depth `pass` as a `ReviewPassSession` (`src/core/orchestrator/reviewPasses.ts`), not a crewmate session.
Each of its turns opens a new inner session on the review's routed model and account, from `reviewPassSessionSpec` (`src/core/session/reviewPassSession.ts`), the preset beside `questionSessionSpec`:

- `fenced`: read, grep and ls inside the review's working copy, plus `readRoots`: the builder's evidence folder, the folders of the kept proof files, the merge card file and the card's pictures the assignment names, and the review's own source-cards folder, which holds the approved plan's card (on a computer that runs work, that computer's own folder, since the card is copied there).
  No shell, no app tool, no skill listing.
- A short prompt (`reviewPassInstruction`), then the person's own instruction file as text (`personalInstructionsText`, when their personal resources setting and policy allow it) and the project's, which comes from the working copy.
  Their skills and plugins are not served: a fenced session reads nothing outside its working copy, so a skill staged outside it would be listed and then refused.
- `bounds.request.maxModelTurns` from `REVIEW_PASS_POLICY.maxModelTurns`.
- Reasoning is the level's choice, capped at `REVIEW_PASS_POLICY.maxReasoning`.
- A new conversation every pass (`record.fresh`): nothing resumes.
  The session holds no saved conversation, so the steer, resume and restart paths accept a review at depth pass without one (`opensWithoutConversation`), and a restart opens a new pass.
  Its `sessionId` changes after every pass, so the host serves the next turn's directions, rows and assignment whole.
- The limit holds for the pass: the one re-ask below is a second prompt of the same session that answers only, from what the pass already read.
  The wrapper ends it at its first read and records `blocked`, so a pass makes at most `maxModelTurns` plus one requests.

Pi and Claude sessions both honor the fence and its `readRoots` (`fencedPiReadTools`, `claudeFenceHook`).
Antigravity cannot open a fenced session, so the router leaves it out of the pick for a review at depth pass, as it does for a task that reads unsafe data.
On a computer that runs work, the placed spec carries `readRoots` and `maxModelTurns` (`review-pass.md`); the home refuses to open a pass on a computer that lacks that change.
That computer's review has no diff text, because the host holds none of its files: the assignment names every changed path for the pass to read.

## The assignment

The host builds it from `reviewBriefParts`: the user's words, the goal, the reviewer's rules (risks, simplification, whether the builder's Verified and evidence could show the intent, document currency), the scope, the checklist, what was honored and decided, the live-proof rules and record, and the verdict rules, plus the diff (`renderPassAssignment`).
A pass leaves out what only a worker can do: it runs no check, so the push-condition rule is the builder's to report, and it reads kept proof files as text.
The turn's own directions and rows ride every pass, taken from the prompt the turn composed.
The review's minted brief is one short line plus, for a review of work built on an approved plan, the plan section naming the saved card file; the saved-remote, basis and knowledge sections are left out for a pass (`opensWithoutConversation`).
A first turn's prompt carries that brief and the assignment once, and each later pass is given the brief's sections after its prompt again (`briefAfterPrompt`), since it is a new conversation.
The two assignment sentences that name the tasks tool are worded for a pass (`forPass`).
Every pass is given all of it, since each is a new conversation; a pass after an earlier recorded read is also given the findings that read recorded and the diff since its version.
The diff is read per path (`readReviewDiff`).
Generated files and translation catalogs go by name only (`reviewPathKind`).
A path whose patch passes `REVIEW_PASS_POLICY.diffBytes`, or that falls past the total, is named for the pass to read.
Paths named for the pass to read are `mustRead`.

## The answer and the record

The pass ends with one JSON object, checked against `validationReviewSchema` with the version and revision the host assigned (`parsePassAnswer`).
An answer that fails the schema, or that the record refuses, is sent back once.
One host function records it through `recordValidationReport`, which calls `recordLiveValidation`, and the turn then settles through `settleReview`.

A pass with no verdict records `blocked` with what it did not read, never `clear`: the cap or no valid answer after the one re-ask (`blockedPass`).
A stop the host asked for, before the pass starts or during either ask, records nothing, and any other failed turn (a sign-in, a context limit, a provider error), in the first ask or the re-ask, is handed to the host with the backend's own words and records nothing.
The pass's own request limit is a typed fact, not the backend's words: the wrapper counts `request_started` events and reads a failed turn at `maxModelTurns` requests as the cap.
A `clear` over a `mustRead` path the pass left in `omitted`, or after it made no read at all, is recorded as `blocked` too (`holdUnread`).

## Later turns

A fix round, a proof read, a validation change and an answer to a finding are each a new pass.
What an earlier pass read comes from the review record, never from the wrapper's memory: the last review that was not blocked names the version and the findings, so a retry after a blocked pass reads the whole change again, and an app restart changes nothing.
`ask-user` findings go to the builder (handoff stage `ask`), who puts them on its own decision card, since a pass has no card tool; the review task is not told to.
A question is handed once, keyed by its findings and the captain's newest answer: a fix at a new version does not ask it again, and a question raised after an answer is handed again.
An unanswered question is given to the next pass as an earlier finding to keep under its id until the history shows the captain's answer, so the review does not pass while the captain's card waits.
The captain's answer on the builder's card counts as the answer: the builder's report returns to the review once and a new pass reads the answer in its history.

## Tests

`reviews.pass.test.ts` drives the default path through the real supervisor: a review commissioned with no depth named opens a fenced pass, records its answer and settles; an ask-user finding reaches the builder and the captain's answer returns the builder's report to the review once, at the same version; a first pass's prompt holds the assignment once and no worker brief, and a pass reviewing work built on an approved plan is told the plan's saved card file, which sits under a read root, on the first and a later pass; a later turn after a restart opens a new pass with no saved conversation; a retry after a blocked pass reads the whole change; the person's instruction file reaches the pass.
`reviewPasses.test.ts` holds the wrapper: one typed verdict, a capped pass recorded as blocked, the one re-ask, a stopped pass recorded as nothing, and a new conversation per pass.
`reviewPassSession.test.ts` holds the spec's fence, tool list and reasoning cap.
`reviewPassAnswer.test.ts`, `reviewPassAssignment.test.ts`, `reviewDiff.test.ts` and `fencedReads.test.ts` hold the answer, the assignment, the diff and the fence.
The real cost, a median under 8% of a Codex five-hour window over the first five passes, is read from real usage after release.
