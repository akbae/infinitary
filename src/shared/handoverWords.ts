import type { HandoverOffer } from "./actionLine";
import { englishOf, type Said, said } from "./i18n/said";

/** A hand-over card with its own short catalog words, in place of the line the model reads. */
export function wordedOffer(
  action: string,
  title: Said,
  paragraphs: Said[],
  extra: Partial<HandoverOffer> = {},
): HandoverOffer {
  const label = said("handoverOfferOpenSettings");
  const decline = said("handoverOfferNotNow");
  return {
    cardId: `app-${action}`,
    title: englishOf(title),
    paragraphs: paragraphs.map(englishOf),
    label: englishOf(label),
    decline: englishOf(decline),
    said: { title, paragraphs, label, decline },
    ...extra,
  };
}
