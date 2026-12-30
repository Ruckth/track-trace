import { useCopy } from "@/lib/i18n";

/** Words of the chat. Customers read "issue", never "Ticket", and staff use the same chat. */
const en = {
  today: "Today", yesterday: "Yesterday", newLine: "New",
  copy: "Copy", copied: "Copied", readMore: "Read more", sent: "Sent",
  teamStarted: "The team started", teamFixed: "The team fixed it", teamClosed: "The team closed it",
  toldNotFixed: "Not fixed yet. The team knows", toldFixed: "Confirmed as fixed",
  customerNotFixed: "The customer said it is not fixed yet", customerFixed: "The customer said it is fixed",
  newest: "Newest", newMessages: (n: number) => n === 1 ? "1 new message" : `${n} new messages`, backThere: "Back to where you were",
  file: (video: boolean, n: number, all: number) => `${video ? "Video" : "Photo"}${all > 1 ? ` ${n} of ${all}` : ""}`,
  notes: (n: number) => n === 1 ? "1 note" : `${n} notes`, more: (n: number) => `${n} more`,
  details: "Details of this issue", photos: "Photos and notes", close: "Close", sentHere: "Sent. We'll reply here.",
  writeAnswer: "Write an answer…", howIsItNow: "How is it now?", bigger: "Write bigger", smaller: "Write smaller",
  charactersLeft: (n: number) => n === 1 ? "1 character left" : `${n} characters left`,
  goesAs: (n: number) => `Goes as ${n} messages`,
  tooMany: (n: number) => n === 1 ? "1 character too many" : `${n.toLocaleString("en-US")} characters too many`,
  find: "Find in this chat", findHint: "Word or number", older: "Older", newer: "Newer",
  foundOf: (place: number, all: string) => `${place} of ${all}`, findNone: "None", stillLooking: "Still looking", lookFurther: "Look further back",
  addPhoto: "Add a photo",
  photosLost: (n: number) => n === 1 ? "1 file was not kept. Add it again." : `${n} files were not kept. Add them again.`,
  sendingFiles: (photos: number, videos: number): string => photos && videos ? "Sending files…" : videos ? "Sending video…" : photos === 1 ? "Sending photo…" : "Sending photos…",
  sending: "Sending…", waitingForConnection: "Waiting for connection", notSent: "Not sent", tryAgain: "Try again", remove: "Delete", deleted: "Message deleted",
  somethingNew: "Something new came in. Check it, then try again.", notSure: "We're not sure it was sent. Try again; it won't be sent twice.",
  noConnection: "No connection. Your message goes out when it is back.", next: (x: string) => `Next: ${x}`,
};

export type ChatCopy = typeof en;

const th: ChatCopy = {
  today: "วันนี้", yesterday: "เมื่อวาน", newLine: "ใหม่",
  copy: "คัดลอก", copied: "คัดลอกแล้ว", readMore: "อ่านต่อ", sent: "ส่งแล้ว",
  teamStarted: "ทีมเริ่มดูแลแล้ว", teamFixed: "ทีมแก้ไขแล้ว", teamClosed: "ทีมปิดเรื่องแล้ว",
  toldNotFixed: "ยังใช้ไม่ได้ ทีมทราบแล้ว", toldFixed: "ยืนยันแล้วว่าใช้ได้",
  customerNotFixed: "ลูกค้าบอกว่ายังใช้ไม่ได้", customerFixed: "ลูกค้าบอกว่าใช้ได้แล้ว",
  newest: "ล่าสุด", newMessages: n => `ข้อความใหม่ ${n} ข้อความ`, backThere: "กลับไปที่เดิม",
  file: (video, n, all) => `${video ? "วิดีโอ" : "รูป"}${all > 1 ? `ที่ ${n} จาก ${all}` : ""}`,
  notes: n => `${n} หมายเหตุ`, more: n => `อีก ${n} ไฟล์`,
  details: "รายละเอียดเรื่องนี้", photos: "รูปและหมายเหตุ", close: "ปิด", sentHere: "ส่งแล้ว ทีมจะตอบที่นี่",
  writeAnswer: "เขียนคำตอบ…", howIsItNow: "ตอนนี้เป็นอย่างไร", bigger: "ขยายช่องเขียน", smaller: "ย่อช่องเขียน",
  charactersLeft: n => `เหลือ ${n} ตัวอักษร`,
  goesAs: n => `จะส่งเป็น ${n} ข้อความ`,
  tooMany: n => `เกิน ${n.toLocaleString("en-US")} ตัวอักษร`,
  find: "ค้นหาในแชตนี้", findHint: "คำหรือตัวเลข", older: "เก่ากว่า", newer: "ใหม่กว่า",
  foundOf: (place, all) => `${place} จาก ${all}`, findNone: "ไม่พบ", stillLooking: "กำลังค้นหา", lookFurther: "ค้นย้อนไปอีก",
  addPhoto: "เพิ่มรูป",
  photosLost: n => `ไฟล์ ${n} ไฟล์ไม่ได้เก็บไว้ กรุณาเพิ่มอีกครั้ง`,
  sendingFiles: (photos, videos) => photos && videos ? "กำลังส่งไฟล์…" : videos ? "กำลังส่งวิดีโอ…" : "กำลังส่งรูป…",
  sending: "กำลังส่ง…", waitingForConnection: "รอสัญญาณ", notSent: "ส่งไม่สำเร็จ", tryAgain: "ลองอีกครั้ง", remove: "ลบ", deleted: "ลบข้อความแล้ว",
  somethingNew: "มีข้อมูลใหม่เข้ามา ตรวจดูแล้วลองอีกครั้ง", notSure: "ไม่แน่ใจว่าส่งสำเร็จไหม ลองอีกครั้งได้เลย จะไม่ส่งซ้ำ",
  noConnection: "ไม่มีสัญญาณ ข้อความจะส่งเมื่อสัญญาณกลับมา", next: x => `ถัดไป: ${x}`,
};

export const chatCopy = { en, th };
export const useChatCopy = () => useCopy(chatCopy);
