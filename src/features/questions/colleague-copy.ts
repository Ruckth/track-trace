import { useCopy } from "@/lib/i18n";

/** Words for a customer with several people, once an issue or a question is open. */
const en = {
  /** Without a name nobody of theirs is on the issue yet. */
  price: (name: string) => name ? `Only ${name} can decide about the price.` : "Nobody can decide about the price yet. Ask the team to choose who does.",
  answeredBy: (name: string) => `${name} answered`, sentBy: (name: string) => `${name} sent this`,
};
const th: typeof en = {
  price: name => name ? `เรื่องราคา ต้องให้ ${name} ตัดสินใจ` : "ยังไม่มีคนที่ตัดสินใจเรื่องราคาได้ โปรดให้ทีมงานเลือกคนก่อน",
  answeredBy: name => `${name} ตอบแล้ว`, sentBy: name => `${name} แจ้งเรื่องนี้`,
};
export const colleagueCopy = { en, th };
export const useColleagueCopy = () => useCopy(colleagueCopy);
