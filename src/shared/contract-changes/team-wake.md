This adds the `inf:work:team-wake` order, with which a worker on a computer that runs work sends a message to a peer of its team at its home.
A home asks a computer to serve `team_wake` only when that computer's hello lists this change.
An older computer is never asked for it, so its workers cannot wake a peer, and an older home never lists it, so a newer computer serves nothing it cannot ask.
