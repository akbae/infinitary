import { linkCommand } from "./linkCommand";
import { runCommand } from "./runCommand";
import { statusCommand } from "./runStatus";
import { helpCommand, startAtBootCommand } from "./startAtBoot";
import { workCommand } from "./workCommand";

/**
 * Whether a launch's words are one a start with no window takes (`run`, `work`, `status`, `link`,
 * `start-at-boot`, `help`). The launch may be a packaged copy while the holder runs from source, so
 * its words are read both ways, never by the holder's own `defaultApp`.
 */
export function isWindowlessLaunch(argv: readonly string[]): boolean {
  return [false, true].some((defaultApp) =>
    [workCommand, runCommand, statusCommand, linkCommand, startAtBootCommand, helpCommand].some(
      (reader) => reader(argv, defaultApp) !== null,
    ),
  );
}
