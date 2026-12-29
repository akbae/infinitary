# Consent switch cards

A consent switch that only a click in Settings changed before has a card the host draws, so the captain can press it from the home window or a paired view that may change things, the iPhone included.
`src/core/switches/consentSwitchCards.ts` holds one table of switches and one card builder.

## The switches

| Switch | Settings' words | Reads its state from | Tap sends |
| --- | --- | --- | --- |
| The Hooks row | Hooks | `inf:settings:hooks:get` | `inf:settings:hooks:change` `{kind: "enabled"}` |
| One hook's Turn off | the hook's own row | `inf:settings:hooks:get` | `inf:settings:hooks:change` `{kind: "off"}` |
| A web search source | its row in Web search | `inf:settings:web-search:get` | `inf:settings:web-search:set` |
| An image generation source | its row in Image generation | `inf:settings:image-generation:get` | `inf:settings:image-generation:set` |
| Diagnostics | Diagnostics in Sharing | `inf:settings:sharing:get` | `inf:settings:sharing:set` |
| Your panels | Your panels in General | `inf:shell:preferences` | `inf:settings:panels:set` |
| Allow a private site | Private sites | `inf:browser:private-sites` | `inf:browser:private-sites:add` |

A row names the ways a tap may go: a hook's card only turns it off, and a private site's only adds the site.
A hook's Turn on keeps its own card ([hooks](hooks.md), "Turn on from a card"), which shows the exact command and files first.
The words on a card are Settings' own: web search and image generation rows share `src/shared/switchWords.ts` with their Settings sections.

## Asking for a card

The first mate asks through `app_change` on the switch's catalog line (`hooks` with `row: true` or an `id` with `off: true`, `web-search-source`, `image-generation-source`, `diagnostics`, `panels-switch`, `private-site-allow`).
A two-way switch's value carries the state asked for (`on: true` or `on: false`), so a switch already there gets the answer already on or already off and no card.
Each line is `tier: "hands"` and `proposes: true`, so `app_change` hands the request to the host, which reads the switch, and raises the card, and never sets it.
No card goes up for a switch that is not listed, one already in the state the tap would give, one that Settings would refuse (an organization's policy, a locked Diagnostics) or a private site name that does not check.
A crewmate asks the first mate with `report`'s `needs_firstmate`.

## The tap

The card shows the state now, Settings' words for the switch and what the tap changes.
Its one button, Turn on or Turn off, is marked danger so the phone's swipe never presses it, and Not now declines.
The button is the host op `set-switch` (`CONSENT_SWITCH_OP`) whose argument names the switch and the state the card drew.
The host reads the switch again.
When it still reads as drawn, it sends the request Settings sends and takes the card down.
When it changed since, or Settings refuses the request, the tap sets nothing: the home says why in one feed line and draws the card again from the switch as it stands now, with the reason above its words.
A card nobody could press takes itself down.
The card has no Share (`UNSHAREABLE_HOST_OPS`).

## Views

A desktop view whose hello does not list `consent-switch-card` gets each card with Not now alone (`taskAllow.ts`); the phone reads the operation as text, so the released iPhone app draws and sends the button as it does the hook card, with no phone change.

## What stays at the Mac

Keys and sign-ins, saved website sign-ins, Always allow in Secrets, destructive acts, other devices and the built-in Tailscale device, the live voice pick and the allowance reader command have no card.
