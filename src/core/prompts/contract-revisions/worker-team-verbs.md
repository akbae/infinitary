# Workers know the team verbs

INFI-93's approved plan, parts b1 and b2: workers recruit peers, retire them and wake them, and wait without polling.
`team_recruit` and `team_retire` exist, and `team_wake` is new, but no served text told a worker when to use them.
The crewmate core gets one sentence after the board sentence, its one home: recruit a worker for a slice that needs one, retire it when done, message a peer with `team_wake`, and wait by ending the turn with `report`'s `waits_on` or `check_back`, never by polling.
`team_wake` is also a new tool whose description says it refuses a retired peer.
The sentence names only the tools and speaks for every project.
It adds no sentence removed or altered.
It costs about 70 tokens in the crewmate prompt.
