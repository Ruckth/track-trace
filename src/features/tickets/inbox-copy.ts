import { useCopy } from "@/lib/i18n";

/** The reminders in the Ticket inbox. Staff only. */
const en = {
  mention: "Named you in a team note",
  mentionSetting: "Receive alerts when somebody names you in a team note",
  dueTomorrow: (day: string) => `Due ${day} · finish it or move the day`,
  dueToday: "Due today · finish it or move the day",
  quiet: "Quiet for 3 workdays · send them an update",
  askedWhen: "Asked “when?” in LINE · set a day",
  cannotWork: "Can’t work, they say in LINE",
  priceOk: "A price waits for your OK",
  priceChange: "An Owner wants another price",
  untaken: "Nobody has taken this",
  newsLate: (time: string) => `Next news was promised for ${time} · Write to groups`,
  lineTitle: "LINE suggestions",
  lineWaiting: "Waiting for review · open LINE",
  lineQuestion: "Asks how · send an answer",
  unansweredTitle: (count: number) => count === 1 ? "1 question from LINE ran out" : `${count} questions from LINE ran out`,
  unanswered: "Not answered in time · check the chats",
  lineEndedTitle: (count: number) => count === 1 ? "1 LINE suggestion ended unread" : `${count} LINE suggestions ended unread`,
  lineEnded: "Not reviewed in time · check the chats",
  reports: (month: string, customers: number) => `${month} reports, ${customers} ${customers === 1 ? "customer" : "customers"}`,
  sendReports: "Read them and send",
  setting: "Receive reminders about ready days, quiet Tickets, late news, LINE messages and monthly reports",
};

const th: typeof en = {
  mention: "แท็กคุณในโน้ตทีม",
  mentionSetting: "รับการแจ้งเตือนเมื่อมีคนแท็กคุณในโน้ตทีม",
  dueTomorrow: day => `ครบกำหนด ${day} · ทำให้เสร็จหรือเลื่อนวัน`,
  dueToday: "ครบกำหนดวันนี้ · ทำให้เสร็จหรือเลื่อนวัน",
  quiet: "เงียบมา 3 วันทำการ · ส่งข่าวให้ลูกค้า",
  askedWhen: "มีคนถามใน LINE ว่าเสร็จเมื่อไร · กำหนดวัน",
  cannotWork: "แจ้งใน LINE ว่าทำงานต่อไม่ได้",
  priceOk: "มีราคารอให้คุณตกลง",
  priceChange: "เจ้าของต้องการให้แก้ราคา",
  untaken: "ยังไม่มีใครรับ",
  newsLate: time => `สัญญาจะแจ้งอีกครั้ง ${time} น. · เขียนถึงกลุ่ม`,
  lineTitle: "Ticket ที่แนะนำจาก LINE",
  lineWaiting: "รอตรวจ · เปิดหน้า LINE",
  lineQuestion: "ถามวิธีทำ · ส่งคำตอบ",
  unansweredTitle: count => `คำถามจาก LINE หมดเวลา ${count} รายการ`,
  unanswered: "ไม่ได้ตอบทันเวลา · เปิดดูในแชต",
  lineEndedTitle: count => `คำแนะนำจาก LINE หมดอายุโดยไม่มีคนอ่าน ${count} รายการ`,
  lineEnded: "ไม่ได้ตรวจทันเวลา · เปิดดูในแชต",
  reports: (month, customers) => `สรุปประจำเดือน${month} ${customers} ลูกค้า`,
  sendReports: "อ่านแล้วกดส่ง",
  setting: "รับการเตือนเรื่องวันกำหนดเสร็จ Ticket ที่เงียบ ข่าวที่เลยเวลา ข้อความ LINE และสรุปประจำเดือน",
};

export const inboxCopy = { en, th };
export const useInboxCopy = () => useCopy(inboxCopy);
