import type { Language } from "@/lib/language";

export const TITLE_MAX_LENGTH = 100;
export const DESCRIPTION_MAX_LENGTH = 10_000;
/** A topic made from the first words is short enough for two lines of a list on a phone. */
const TOPIC_LENGTH = 60;

/** Optional attachments and review never participate in the text-only gate. */
export function ticketDraftIssue(draft: { title: string; description: string }): "REQUIRED_TITLE" | "TITLE_TOO_LONG" | "DESCRIPTION_TOO_LONG" | null {
  if (!draft.title.trim()) return "REQUIRED_TITLE";
  if (draft.title.trim().length > TITLE_MAX_LENGTH) return "TITLE_TOO_LONG";
  if (draft.description.trim().length > DESCRIPTION_MAX_LENGTH) return "DESCRIPTION_TOO_LONG";
  return null;
}

/** The first line, or its first sentence when that is not just "No. 4". Too long, it ends between two words: Thai has no spaces to look for. */
export function topicFromText(text: string, language: Language) {
  const line = text.trim().match(/^.{11,}?[.!?](?=\s)|^.*/)?.[0].trim() ?? "";
  if (line.length <= TOPIC_LENGTH) return line;
  let topic = "";
  // Firefox before 125 cannot tell words apart; a space is the next best place.
  const words = "Segmenter" in Intl ? Array.from(new Intl.Segmenter(language, { granularity: "word" }).segment(line), word => word.segment) : line.split(/(\s+)/);
  for (const word of words) {
    if (topic.length + word.length >= TOPIC_LENGTH) break;
    topic += word;
  }
  return `${topic.trim() || line.slice(0, TOPIC_LENGTH - 1)}…`;
}

const fileTopic = {
  en: { photo: "Photo of the problem", video: "Video of the problem" },
  th: { photo: "รูปของปัญหา", video: "วิดีโอของปัญหา" },
};
/** What an issue is called: the customer's own topic, else their first words, else what they added. Empty while there is nothing. */
export function topicOf({ title, description, items }: { title: string; description: string; items: readonly { isVideo: boolean }[] }, language: Language) {
  return title.trim() || topicFromText(description, language)
    || (items.length ? fileTopic[language][items.some(item => !item.isVideo) ? "photo" : "video"] : "");
}
