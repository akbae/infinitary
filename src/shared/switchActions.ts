import type { ActionLine } from "./actionLine";
import { imageGenerationSourceValueSchema, webSearchSourceValueSchema } from "./consentSwitches";
import type { ImageGenerationView } from "./imageGeneration";
import type { WebSearchView } from "./webSearch";

/** Each source with its switch, as the Activity line of a change reads. */
function sourcesWords(value: Record<string, unknown>): string {
  return (value.sources as { row: string; allowed: boolean }[])
    .map((source) => `${source.row} ${source.allowed ? "on" : "off"}`)
    .join(", ");
}

/**
 * The catalog lines for two switches that have a row per source (docs/consent-switch-cards.md).
 * Like every switch line they only propose: the first mate asks the host for
 * the card, and only the captain's tap on it sets the switch.
 */
export const switchLines = {
  "web-search-source": {
    area: "intelligence",
    tier: "hands",
    proposes: true,
    change: "inf:settings:web-search:set",
    current: "inf:settings:web-search:get",
    value: webSearchSourceValueSchema,
    // i18n-exempt: served to the first mate, a model, never shown
    line: "A source on the Web search list, where a crewmate's web search may go: this line's current value lists each source shown and whether it is allowed. When the captain asks to allow or stop one, call app_change with this line, row (codex, claude, brave, exa-key or exa) and on true or false for the state asked: the host puts up one card, or says it is already so, that shows the source, its state now and what the tap changes, and only the captain's tap on it, on their phone too, sets it. You never set it. Adding or removing a service and its key stays in Settings → Intelligence.",
    toRequest: () => [],
    readValue: (current) => ({
      sources: (current as WebSearchView).rows.map((row) => ({
        row: row.id,
        allowed: row.allowed,
      })),
    }),
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    done: (v) => `web search sources ${sourcesWords(v)}`,
  },
  "image-generation-source": {
    area: "intelligence",
    tier: "hands",
    proposes: true,
    change: "inf:settings:image-generation:set",
    current: "inf:settings:image-generation:get",
    value: imageGenerationSourceValueSchema,
    // i18n-exempt: served to the first mate, a model, never shown
    line: "A source on the Image generation list, where a crewmate's pictures may be made: this line's current value lists each source shown and whether it is allowed. When the captain asks to allow or stop one, call app_change with this line, row (codex or grok) and on true or false for the state asked: the host puts up one card, or says it is already so, that shows the source, its state now and what the tap changes, and only the captain's tap on it, on their phone too, sets it. You never set it.",
    toRequest: () => [],
    readValue: (current) => ({
      sources: (current as ImageGenerationView).rows.map((row) => ({
        row: row.id,
        allowed: row.allowed,
      })),
    }),
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    done: (v) => `image generation sources ${sourcesWords(v)}`,
  },
} as const satisfies Record<string, ActionLine>;
