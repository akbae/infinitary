import * as m from "./i18n/messages.generated";
import type { ImageGenerationRow } from "./imageGeneration";
import { DIAGNOSTICS_SUMMARY, type SharingView } from "./sharing";
import { WEB_SEARCH_SOURCE_NAMES, type WebSearchRow } from "./webSearch";

/** Settings → Intelligence, Web search: each row's name, what it spends and where its queries go. */
export const WEB_SEARCH_ROW_WORDS: Record<
  WebSearchRow,
  { name: () => string; uses: () => string; where: () => string }
> = {
  codex: {
    // i18n-exempt: a product's own name
    name: () => "Codex",
    uses: () => m.settingsWebSearchCodexUses(),
    where: () => m.settingsWebSearchCodexWhere(),
  },
  claude: {
    // i18n-exempt: a product's own name
    name: () => "Claude",
    uses: () => m.settingsWebSearchClaudeUses(),
    where: () => m.settingsWebSearchClaudeWhere(),
  },
  brave: {
    name: () => WEB_SEARCH_SOURCE_NAMES.brave,
    uses: () => m.settingsWebSearchKeyUses(),
    where: () => m.settingsWebSearchBraveWhere(),
  },
  "exa-key": {
    name: () => WEB_SEARCH_SOURCE_NAMES["exa-key"],
    uses: () => m.settingsWebSearchKeyUses(),
    where: () => m.settingsWebSearchExaKeyWhere(),
  },
  exa: {
    name: () => m.settingsWebSearchExaName(),
    uses: () => m.settingsWebSearchExaUses(),
    where: () => m.settingsWebSearchExaWhere(),
  },
};

/** Settings → Intelligence, Image generation: each row's name, what it spends and where its prompts go. */
export const IMAGE_GENERATION_ROW_WORDS: Record<
  ImageGenerationRow,
  { name: () => string; uses: () => string; where: () => string }
> = {
  codex: {
    // i18n-exempt: a product's own name
    name: () => "Codex",
    uses: () => m.settingsImageGenerationCodexUses(),
    where: () => m.settingsImageGenerationCodexWhere(),
  },
  grok: {
    // i18n-exempt: a product's own name
    name: () => "Grok",
    uses: () => m.settingsImageGenerationGrokUses(),
    where: () => m.settingsImageGenerationGrokWhere(),
  },
};

/** Settings → General, Sharing: what the Diagnostics row says it records and where it goes. */
export function diagnosticsRowWords(view: SharingView): string {
  return view.diagnosticsDestination
    ? m.settingsSharingDiagnosticsSent({
        summary: DIAGNOSTICS_SUMMARY,
        destination: view.diagnosticsDestination,
      })
    : m.settingsSharingDiagnosticsNowhere({ summary: DIAGNOSTICS_SUMMARY });
}
