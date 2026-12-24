import type { PageLanguage } from "./types";

/** The page's own words, in both languages. Text from the content file is never translated. */
export const PAGE_WORDS = {
  before: { th: "ก่อน", en: "Before" },
  after: { th: "หลัง", en: "After" },
  now: { th: "ตอนนี้", en: "Now" },
  new: { th: "ใหม่", en: "New" },
  checked: { th: "ตรวจแล้ว", en: "Checked" },
  notChecked: { th: "ยังไม่ได้ตรวจ", en: "Not checked" },
  previous: { th: "ขั้นก่อนหน้า", en: "Previous step" },
  next: { th: "ขั้นถัดไป", en: "Next step" },
  play: { th: "เล่น", en: "Play" },
  pause: { th: "หยุด", en: "Pause" },
  oneByOne: { th: "ทีละขั้น", en: "Step by step" },
  allSteps: { th: "ดูทุกขั้น", en: "All steps" },
  howToRead: { th: "วิธีดู", en: "How to read it" },
  step: { th: "ขั้นที่", en: "Step" },
  steps: { th: "ขั้นตอน", en: "Steps" },
  print: { th: "พิมพ์", en: "Print" },
  showMe: { th: "ดูวิธีทำ", en: "Show me how" },
  language: { th: "ภาษา", en: "Language" },
  retry: { th: "แตะเพื่อลองใหม่", en: "Tap to try again" },
  done: { th: "เสร็จแล้ว", en: "Done" },
  notDone: { th: "ยังไม่เสร็จ", en: "Not yet" },
  newTab: { th: "เปิดแท็บใหม่", en: "opens in a new tab" },
} as const satisfies Record<string, Record<PageLanguage, string>>;
export type PageWord = keyof typeof PAGE_WORDS;

export const LANGUAGE_NAMES: Record<PageLanguage, string> = { th: "ไทย", en: "EN" };

const MONTHS: Record<PageLanguage, readonly string[]> = {
  th: ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

/** Written out here, so every computer draws exactly the same page. Thai readers count years from 543 BC. */
export function pageDate(date: string, language: PageLanguage) {
  const [year, month, day] = date.split("-").map(Number);
  return `${day} ${MONTHS[language][month - 1]} ${language === "th" ? year + 543 : year}`;
}
