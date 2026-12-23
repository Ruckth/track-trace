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
  back: { th: "ย้อนกลับ", en: "Back" },
  forward: { th: "ถัดไป", en: "Next" },
  playAgain: { th: "เล่นอีกครั้ง", en: "Play again" },
  phone: { th: "โทรศัพท์", en: "Phone" },
  computer: { th: "คอมพิวเตอร์", en: "Computer" },
  showPhone: { th: "ดูบนโทรศัพท์", en: "Show the phone" },
  showComputer: { th: "ดูบนคอมพิวเตอร์", en: "Show the computer" },
  whatHappens: { th: "เหตุการณ์", en: "What happens" },
  designOnly: { th: "เป็นแบบตัวอย่าง ชื่อและตัวเลขไม่ใช่ของจริง", en: "Design only. Names and numbers are samples." },
  recommended: { th: "แนะนำ", en: "Recommended" },
  unsure: { th: "ไม่แน่ใจ", en: "Not sure" },
  onlyPreview: { th: "ตัวเลือกตรงนี้ใช้ดูแบบเท่านั้น ยังไม่ส่งคำตอบ", en: "Choices here only change the preview. Nothing is sent." },
  moves: { th: "ย้ายไป", en: "Moves" },
  addFirst: { th: "เราจะเพิ่มก่อน", en: "We add this first" },
  staysBehind: { th: "ไม่ย้าย", en: "Stays behind" },
  doneWhen: { th: "เสร็จเมื่อ", en: "Done when" },
  total: { th: "รวม VAT แล้ว", en: "Total with VAT" },
  totalPlain: { th: "รวม", en: "Total" },
  work: { th: "ค่างาน", en: "Work" },
  perMonth: { th: "/เดือน", en: "/month" },
  perYear: { th: "/ปี", en: "/year" },
  whichExtras: { th: "อยากเพิ่มอะไรบ้าง", en: "What would you like to add?" },
  noExtra: { th: "ไม่เพิ่ม", en: "Without it" },
  everyMonth: { th: "ทุกเดือน", en: "Every month" },
  everyYear: { th: "ทุกปี", en: "Every year" },
  beforeVat: { th: "ก่อน VAT", en: "before VAT" },
  details: { th: "รายละเอียดทางเทคนิค", en: "Technical details" },
  included: { th: "รวมอยู่แล้ว", en: "Always included" },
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
