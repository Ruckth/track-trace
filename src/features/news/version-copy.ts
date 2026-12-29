import { useCopy } from "@/lib/i18n";

/** Versions on the News page. Staff only. */
const en = {
  title: "Versions", add: "Add version", none: "No version yet.", name: "Version", day: "Day", note: "Note (optional)", save: "Save", cancel: "Cancel",
  fixed: (count: number) => count === 1 ? "1 Ticket fixed" : `${count} Tickets fixed`, writeNews: "Write news from this",
  newsTitle: (name: string) => `Version ${name}`, failed: "That didn’t work. Try again.",
  change: "Change", more: "Show more", again: "Try again", notLoaded: "Couldn’t load the versions.", fixesNotLoaded: "Couldn’t load these Tickets.",
  errors: { VERSION_NAME_INVALID: "Use letters, numbers, dots or dashes, at most 20.", VERSION_NOTE_TOO_LONG: "Shorten the note.",
    VERSION_EXISTS: "That version is there already. The next number is filled in." } as Record<string, string>,
};
const th: typeof en = {
  title: "เวอร์ชัน", add: "เพิ่มเวอร์ชัน", none: "ยังไม่มีเวอร์ชัน", name: "เวอร์ชัน", day: "วันที่", note: "บันทึก (ไม่บังคับ)", save: "บันทึก", cancel: "ยกเลิก",
  fixed: count => `แก้ไขแล้ว ${count} Ticket`, writeNews: "เขียนข่าวจากเวอร์ชันนี้",
  newsTitle: name => `เวอร์ชัน ${name}`, failed: "ทำรายการไม่สำเร็จ โปรดลองอีกครั้ง",
  change: "แก้ไข", more: "ดูเพิ่ม", again: "ลองอีกครั้ง", notLoaded: "โหลดรายการเวอร์ชันไม่สำเร็จ", fixesNotLoaded: "โหลด Ticket เหล่านี้ไม่สำเร็จ",
  errors: { VERSION_NAME_INVALID: "ใช้ตัวอักษร ตัวเลข จุด หรือขีด ไม่เกิน 20 ตัว", VERSION_NOTE_TOO_LONG: "บันทึกยาวเกินไป",
    VERSION_EXISTS: "มีเวอร์ชันนี้แล้ว ใส่เลขถัดไปให้แล้ว" },
};

export const versionCopy = { en, th };
export const useVersionCopy = () => useCopy(versionCopy);
