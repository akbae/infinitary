# A task's browser fills a kept password from Secrets

INFI-86's approved plan, part 3: the captain asked to update the app so a task's browser can sign in with a password kept in Secrets.
A crewmate is now served a command, `infinitary-browser-axi fillsecret @ref <secret> --reason <why>`, whose help says what it does:

- It puts a kept Secrets value into one password field, by the browser's own reading of the field, in the page's own document or a frame from its site. The crewmate never reads the value.
- With no saved decision it answers waiting at once; the captain answers on a Secrets card and the crewmate's inbox says how the use ended (`secrets-use-ended`).
- After it the browser counts as signed in, and a field it filled cannot be dragged.

The first mate's prompt and tools do not change.
The standing direction that says the browser cannot type a login from Secrets is stale once this merges; the first mate rewords it with part 4.

Home: the command's help, `browserCommands.ts`. The first mate's fixed context does not grow.
