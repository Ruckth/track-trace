/** What a notification on a staff phone says. A locked screen shows it to anyone, so it never holds a customer's words. */
import type { DayLocale } from "./planned-day";

const en = {
  intake: "New Ticket", assignment: "Assigned to you", reply: "New reply", answers: "Questions answered",
  fixed: "Confirmed fixed", not_fixed: "Says it isn’t fixed",
  due_tomorrow: "Due next workday", due_today: "Due today", quiet: "Quiet for 3 workdays", asked_when: "Asked “when?” in LINE", price_ok: "A price waits for your OK", price_change: "An Owner wants another price",
  cannot_work: "Can’t work, they say in LINE", news_late: "Promised news is late", line_waiting: "LINE suggestions to review",
  line_question: "A question from LINE", reports_ready: "Monthly reports are ready to send", untaken: "Nobody has taken this", mention: "You were named in a team note",
};

const th: typeof en = {
  intake: "Ticket ใหม่", assignment: "มอบหมายให้คุณ", reply: "มีข้อความใหม่", answers: "ตอบคำถามแล้ว",
  fixed: "ยืนยันว่าแก้แล้ว", not_fixed: "แจ้งว่ายังไม่หาย",
  due_tomorrow: "ครบกำหนดวันทำการถัดไป", due_today: "ครบกำหนดวันนี้", quiet: "เงียบมา 3 วันทำการ", asked_when: "มีคนถามใน LINE ว่าเสร็จเมื่อไร", price_ok: "มีราคารอให้คุณตกลง", price_change: "เจ้าของต้องการให้แก้ราคา",
  cannot_work: "แจ้งใน LINE ว่าทำงานต่อไม่ได้", news_late: "ข่าวที่สัญญาไว้เลยเวลาแล้ว", line_waiting: "มี Ticket ที่แนะนำจาก LINE รอตรวจ",
  line_question: "มีคำถามจาก LINE", reports_ready: "สรุปประจำเดือนพร้อมส่ง", untaken: "ยังไม่มีใครรับ", mention: "มีคนแท็กคุณในโน้ตทีม",
};

export const pushWords: Record<DayLocale, typeof en> = { en, th };
export type PushKind = keyof typeof en;
