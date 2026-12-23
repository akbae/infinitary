# A window changes a command's keys

The live frame `inf:view:ask` also asks a window for the preset and prefix it uses (`inf:keyboard:keys`) and to change one command's keys (`inf:keyboard:change`), which the window saves through its installed keymap whole or refuses.
A home sends these two asks only to a window that lists this change; a window from before is never asked, and the first mate says so instead of waiting.
