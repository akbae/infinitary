import type { Scenario } from "../mockProvider";
import { sinceLastUser } from "../providerRequest";

export const COMMAND_KEYS_BIND = "Bind Open the conversation to prefix b.";
export const COMMAND_KEYS_TAKE = "Bind Open the conversation to prefix r.";

/**
 * The first mate answers each ask with one `command-keys` change and hands
 * the test the tool's own answer, not the scripted model's paraphrase.
 */
export function commandKeys(observe: (result: string) => void): Scenario {
  const asks: Record<string, { key: string; ctrl: true; second: { key: string } }> = {
    [COMMAND_KEYS_BIND]: { key: "b", ctrl: true, second: { key: "b" } },
    [COMMAND_KEYS_TAKE]: { key: "b", ctrl: true, second: { key: "r" } },
  };
  return () =>
    ({ isFirstmate, wantsStream, latestUserTail, body }) => {
      if (!isFirstmate || !wantsStream) return undefined;
      const ask = Object.entries(asks).find(([words]) => latestUserTail.includes(words));
      if (!ask) return undefined;
      const [words, key] = ask;
      const { results } = sinceLastUser(body);
      if (!results.length)
        return {
          calls: [
            {
              name: "app_change",
              args: {
                action: "command-keys",
                value: { command: "firstmate.reply", key, mode: "add" },
                evidence: words,
              },
            },
          ],
        };
      observe(results[0] ?? "");
      return { text: "I changed the key." };
    };
}
