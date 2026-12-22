import { INTEGRATIONS_COMMAND } from "../../../src/core/integrations";
import { crewmateSteps } from "./githubPlaceAllow";

/**
 * A crewmate hands a merge request to a reviewer through Slack
 * (`slack-send-words.spec.ts`): a brief carrying this marker sends one
 * message in a direct message through the integrations command, with the
 * reason that names who gets it and why, then reports what it heard.
 */
export const SLACK_SEND_MARKER = "hand the deploy chart review to the reviewer through Slack";
export const SLACK_SEND_REASON =
  "The reviewer owns the deploy chart, so the hand-off goes to them.";
export const SLACK_SEND_CHANNEL = "D0REVIEWER";
export const SLACK_SEND_ASKED =
  "- [common !3002](https://gitlab.example/common/-/merge_requests/3002) chore: remove the cronjob";
const INPUT = JSON.stringify({ channel_id: SLACK_SEND_CHANNEL, message: SLACK_SEND_ASKED });

export const slackSend = crewmateSteps(SLACK_SEND_MARKER, [
  {
    command: `${INTEGRATIONS_COMMAND} call Slack slack_send_message '${INPUT}' --reason '${SLACK_SEND_REASON}'`,
    issued: (body) => body.includes(SLACK_SEND_CHANNEL),
  },
]);
