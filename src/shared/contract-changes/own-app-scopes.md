`inf:integrations:add`'s `app` may carry `scopes`: the scopes the person's own app has, so its sign-in asks only for those of them the server names.
A view's `ThisMac` says `ownAppScopes` when its home lists this change, and only then offers the scopes field in Slack's setup.
An older home refuses `scopes` as malformed, so a view whose home does not list this change never sends it.
