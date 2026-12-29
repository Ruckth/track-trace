import { useCopy } from "@/lib/i18n";

/** Notes only the team sees. Staff only. */
const en = {
  group: "Write a reply or a team note",
  reply: "Reply",
  note: "Team note",
  placeholder: "Only the team reads this. @ names somebody.",
  save: "Save note",
  mention: "Name somebody",
  people: "Team",
  edit: "Edit",
  remove: "Delete",
  saveEdit: "Save",
  cancel: "Cancel",
  edited: "Edited",
  changed: "Note changed",
  removed: "Note deleted",
  undo: "Undo",
  notUndone: "This note was changed again, so nothing was undone.",
  older: "Older team notes are not shown.",
  tooLong: (length: number) => `${length} of 5,000 letters`,
};

const th: typeof en = {
  group: "เขียนข้อความตอบ หรือโน้ตทีม",
  reply: "ตอบกลับ",
  note: "โน้ตทีม",
  placeholder: "เห็นเฉพาะทีม พิมพ์ @ เพื่อแท็ก",
  save: "บันทึกโน้ต",
  mention: "แท็กเพื่อนร่วมทีม",
  people: "ทีม",
  edit: "แก้ไข",
  remove: "ลบ",
  saveEdit: "บันทึก",
  cancel: "ยกเลิก",
  edited: "แก้ไขแล้ว",
  changed: "แก้โน้ตแล้ว",
  removed: "ลบโน้ตแล้ว",
  undo: "เลิกทำ",
  notUndone: "โน้ตนี้ถูกแก้อีกครั้งแล้ว จึงไม่ได้เลิกทำ",
  older: "ไม่แสดงโน้ตทีมที่เก่ากว่านี้",
  tooLong: length => `${length} จาก 5,000 ตัวอักษร`,
};

export const useNoteCopy = () => useCopy({ en, th });
