import type { ActionLine } from "./actionLine";
import { imageGenerationSourceValueSchema, webSearchSourceValueSchema } from "./consentSwitches";
import type { ImageGenerationView } from "./imageGeneration";
import type { WebSearchView } from "./webSearch";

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
    line: "A source on the Web search list, where a crewmate's web search may go (docs/web-search.md): this line's current value lists each source shown and whether it is allowed. When the captain asks to allow or stop one, call app_change with this line and row (codex, claude, brave, exa-key or exa): the host puts up one card that shows the source, its state now and what the tap changes, and only the captain's tap on it, on their phone too, sets it. You never set it. Adding or removing a service and its key stays in Settings → Intelligence.",
    alwaysTrail: true,
    toRequest: () => [],
    readValue: (current) => ({
      sources: (current as WebSearchView).rows.map((row) => ({
        row: row.id,
        allowed: row.allowed,
      })),
    }),
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    done: () => "put up a Web search source's switch card",
  },
  "image-generation-source": {
    area: "intelligence",
    tier: "hands",
    proposes: true,
    change: "inf:settings:image-generation:set",
    current: "inf:settings:image-generation:get",
    value: imageGenerationSourceValueSchema,
    // i18n-exempt: served to the first mate, a model, never shown
    line: "A source on the Image generation list, where a crewmate's pictures may be made (docs/image-generation.md): this line's current value lists each source shown and whether it is allowed. When the captain asks to allow or stop one, call app_change with this line and row (codex or grok): the host puts up one card that shows the source, its state now and what the tap changes, and only the captain's tap on it, on their phone too, sets it. You never set it.",
    alwaysTrail: true,
    toRequest: () => [],
    readValue: (current) => ({
      sources: (current as ImageGenerationView).rows.map((row) => ({
        row: row.id,
        allowed: row.allowed,
      })),
    }),
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    done: () => "put up an Image generation source's switch card",
  },
} as const satisfies Record<string, ActionLine>;
