import { useCopy } from "@/lib/i18n";

/** Words of the chat. Customers read "issue", never "Ticket", and staff use the same chat. */
const en = {
  charactersLeft: (n: number) => n === 1 ? "1 character left" : `${n} characters left`,
  goesAs: (n: number) => `Goes as ${n} messages`,
  tooMany: (n: number) => n === 1 ? "1 character too many" : `${n.toLocaleString("en-US")} characters too many`,
  folder: "This is a folder. Open it and drag the photos.",
  photosLost: (n: number) => n === 1 ? "1 file was not kept. Add it again." : `${n} files were not kept. Add them again.`,
};

export type ChatCopy = typeof en;

const th: ChatCopy = {
  charactersLeft: n => `เหลือ ${n} ตัวอักษร`,
  goesAs: n => `จะส่งเป็น ${n} ข้อความ`,
  tooMany: n => `เกิน ${n.toLocaleString("en-US")} ตัวอักษร`,
  folder: "นี่คือโฟลเดอร์ กรุณาเปิดแล้วลากรูปมาวาง",
  photosLost: n => `ไฟล์ ${n} ไฟล์ไม่ได้เก็บไว้ กรุณาเพิ่มอีกครั้ง`,
};

export const chatCopy = { en, th };
export const useChatCopy = () => useCopy(chatCopy);
