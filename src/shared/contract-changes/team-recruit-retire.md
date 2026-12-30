This adds the `inf:work:team-recruit` and `inf:work:team-retire` orders, with which a worker on a computer that runs work recruits and retires peers at its home.
A home asks a computer to serve `team_recruit` and `team_retire` only when that computer's hello lists this change.
An older computer is never asked for them, so its workers have no peer recruiting, and an older home never lists them, so a newer computer serves nothing it cannot ask.
A board row and its changes carry an optional `ownSpend`, a team member's own estimated spend in US dollars.
A view built before this change ignores the field and shows no spend on the row, and an older home never sends it.
A record carries the same figure as `own` beside its family total, and a view built before this change shows the family total alone.
