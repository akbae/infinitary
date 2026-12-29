A copy run from source can update itself when no work is running (docs/alpha.md, "Updates from source").
`UpdateStatus` adds the optional `selfUpdate`, whether that switch is on; an older window ignores it and shows no switch.
The request `inf:update:by-itself` sets the switch and answers the status; only the person's own click on the Version row, or the captain's typed words through the first mate's `update-by-itself` line, sends it, and an older core has no such request, so its window never offers the switch.
