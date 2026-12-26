import { useCopy } from "@/lib/i18n";

/** The drafts of the monthly report. Staff only. */
const en = {
  title: "Monthly reports",
  none: "No report yet. Drafts are written on the first workday of a month, for customers who had something fixed.",
  numbers: (fixed: number, open: number, usual: string) => `Fixed ${fixed} · Open at month end ${open} · Usual fix ${usual}`,
  lineTh: (line: number) => `Line ${line}, Thai`, lineEn: (line: number) => `Line ${line}, English`,
  edit: "Edit lines", save: "Save", cancel: "Cancel",
  send: "Send", sendAll: (count: number) => `Send all (${count})`, sendTo: (name: string) => `Send to ${name}`,
  skip: "Skip", restore: "Bring back", remake: "Make again", remade: "Made again from the Tickets as they are now.",
  gone: "Nothing was fixed after all, so the draft is gone.",
  undo: "Undo", sendsIn: (seconds: number) => `Sends in ${seconds} s`, sending: "Sending…",
  blocked: "A listed Ticket is now restricted or archived.", refused: "LINE refused the message.",
  skipped: "Skipped", sent: (name: string | undefined, time: string) => name ? `Sent by ${name} · ${time}` : `Sent ${time}`,
  line: (chats: string) => `Also to LINE: ${chats}`, noLine: "In their app only. No LINE group with news on.",
  lineAt: (time: string) => `The LINE line goes ${time}`,
  list: (count: number) => `List (${count})`, fixed: "Fixed", open: "Open at month end", nothingOpen: "Nothing was open.",
  planned: (day: string) => `Planned ${day}`,
  failed: "That didn’t work. Try again.",
  errors: {
    REPORT_SENT: "It has already gone.", REPORT_GONE: "This draft is gone.", REPORT_LINE_TOO_LONG: "Shorten the line.",
    NAMED_STAFF_REQUIRED: "Sign in with a named staff account to send.",
  } as Record<string, string>,
};

const th: typeof en = {
  title: "สรุปประจำเดือน",
  none: "ยังไม่มีสรุป ระบบจะร่างให้ในวันทำการแรกของเดือน สำหรับลูกค้าที่มีเรื่องแก้ไขเสร็จ",
  numbers: (fixed, open, usual) => `แก้เสร็จ ${fixed} · ค้างเมื่อสิ้นเดือน ${open} · ปกติใช้ ${usual}`,
  lineTh: line => `บรรทัดที่ ${line} ภาษาไทย`, lineEn: line => `บรรทัดที่ ${line} ภาษาอังกฤษ`,
  edit: "แก้ข้อความ", save: "บันทึก", cancel: "ยกเลิก",
  send: "ส่ง", sendAll: count => `ส่งทั้งหมด (${count})`, sendTo: name => `ส่ง ให้ ${name}`,
  skip: "ข้าม", restore: "นำกลับมา", remake: "ร่างใหม่", remade: "ร่างใหม่จาก Ticket ปัจจุบันแล้ว",
  gone: "ไม่มีเรื่องที่แก้เสร็จแล้ว จึงลบร่างนี้",
  undo: "เลิกทำ", sendsIn: seconds => `จะส่งใน ${seconds} วินาที`, sending: "กำลังส่ง…",
  blocked: "มี Ticket ในรายการที่ตอนนี้จำกัดการเข้าถึงหรือเก็บเข้าคลังแล้ว", refused: "LINE ไม่รับข้อความนี้",
  skipped: "ข้ามแล้ว", sent: (name, time) => name ? `${name} ส่งเมื่อ ${time}` : `ส่งเมื่อ ${time}`,
  line: chats => `ส่งเข้า LINE ด้วย: ${chats}`, noLine: "อยู่ในแอปของลูกค้าเท่านั้น ไม่มีกลุ่ม LINE ที่เปิดรับข่าว",
  lineAt: time => `ข้อความ LINE จะไป ${time}`,
  list: count => `รายการ (${count})`, fixed: "แก้เสร็จ", open: "ค้างเมื่อสิ้นเดือน", nothingOpen: "ไม่มีเรื่องค้าง",
  planned: day => `กำหนด ${day}`,
  failed: "ไม่สำเร็จ ลองอีกครั้ง",
  errors: {
    REPORT_SENT: "ส่งไปแล้ว", REPORT_GONE: "ไม่มีร่างนี้แล้ว", REPORT_LINE_TOO_LONG: "ย่อข้อความให้สั้นลง",
    NAMED_STAFF_REQUIRED: "ต้องเข้าสู่ระบบด้วยบัญชีเจ้าหน้าที่ที่มีชื่อจึงจะส่งได้",
  },
};

export const staffReportCopy = { en, th };
export const useStaffReportCopy = () => useCopy(staffReportCopy);
