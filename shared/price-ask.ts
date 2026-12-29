/** The customer's question. The amount never stands in its words: they reach lists, alerts and history. */
export const PRICE_ASK = {
  title: "ราคาและจำนวนวันทำงาน · Price and working days",
  prompt: "ให้เริ่มทำเลยไหม · Shall we start?",
} as const;

/** LINE and the history keep them in both languages; a screen shows the reader's own. */
export const inOneLanguage = (words: string, language: "en" | "th") =>
  words === PRICE_ASK.title || words === PRICE_ASK.prompt ? words.split(" · ")[language === "th" ? 0 : 1] : words;
