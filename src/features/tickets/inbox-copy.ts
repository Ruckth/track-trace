import { useCopy } from "@/lib/i18n";

/** The reminders in the Ticket inbox. Staff only. */
const en = {
  dueTomorrow: (day: string) => `Due ${day} · finish it or move the day`,
  dueToday: "Due today · finish it or move the day",
  quiet: "Quiet for 3 workdays · send them an update",
  askedWhen: "Asked “when?” in LINE · set a day",
  newsLate: (time: string) => `Next news was promised for ${time} · Write to groups`,
  setting: "Receive reminders about ready days, quiet Tickets and late news",
};

const th: typeof en = {
  dueTomorrow: day => `ครบกำหนด ${day} · ทำให้เสร็จหรือเลื่อนวัน`,
  dueToday: "ครบกำหนดวันนี้ · ทำให้เสร็จหรือเลื่อนวัน",
  quiet: "เงียบมา 3 วันทำการ · ส่งข่าวให้ลูกค้า",
  askedWhen: "มีคนถามใน LINE ว่าเสร็จเมื่อไร · กำหนดวัน",
  newsLate: time => `สัญญาจะแจ้งอีกครั้ง ${time} น. · เขียนถึงกลุ่ม`,
  setting: "รับการเตือนเรื่องวันกำหนดเสร็จ Ticket ที่เงียบ และข่าวที่เลยเวลา",
};

export const inboxCopy = { en, th };
export const useInboxCopy = () => useCopy(inboxCopy);
