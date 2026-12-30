import { useCopy } from "@/lib/i18n";

/** Words for a customer with several people, once an issue or a question is open. */
const en = {
  /** Without a name nobody of theirs is on the issue yet. */
  price: (name: string) => name ? `Only ${name} can decide about the price.` : "Nobody can decide about the price yet. Ask the team to choose who does.",
  /** Without a name it was somebody who is not one of theirs now. */
  answeredBy: (name: string) => `${name || "Someone else"} answered`, sentBy: (name: string) => `${name || "Someone else"} sent this`,
  answeredFirst: "Someone else answered first. Yours was not sent.", notSent: "Not sent: your answer", useMine: "Use mine instead",
};
const th: typeof en = {
  price: name => name ? `เรื่องราคา ต้องให้ ${name} ตัดสินใจ` : "ยังไม่มีคนที่ตัดสินใจเรื่องราคาได้ โปรดให้ทีมงานเลือกคนก่อน",
  answeredBy: name => name ? `${name} ตอบแล้ว` : "คนอื่นตอบแล้ว", sentBy: name => name ? `${name} แจ้งเรื่องนี้` : "คนอื่นแจ้งเรื่องนี้",
  answeredFirst: "มีคนอื่นตอบก่อนแล้ว คำตอบของคุณยังไม่ได้ส่ง", notSent: "คำตอบของคุณที่ยังไม่ได้ส่ง", useMine: "ใช้คำตอบของคุณแทน",
};
export const colleagueCopy = { en, th };
export const useColleagueCopy = () => useCopy(colleagueCopy);
