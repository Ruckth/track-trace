import { useCopy } from "@/lib/i18n";

/** Ready answers as a customer reads them: under a new issue and in Guides. */
const en = {
  maybe: "This may help", title: "Guides", search: "Search guides", none: "No guides yet.", noMatch: "Nothing found.",
  helped: "That helped", gone: "This answer is no longer shown.", page: "Page",
  failed: "Couldn’t load the guides.", pageFailed: "Couldn’t open the page.", again: "Try again",
  closeTitle: "Close without sending?", closeText: "What you wrote and any photos are thrown away.", close: "Close", keep: "Keep writing",
};

const th: typeof en = {
  maybe: "อาจช่วยได้", title: "คู่มือ", search: "ค้นหาคู่มือ", none: "ยังไม่มีคู่มือ", noMatch: "ไม่พบ",
  helped: "ช่วยได้แล้ว", gone: "คำตอบนี้ไม่แสดงแล้ว", page: "หน้าคู่มือ",
  failed: "โหลดคู่มือไม่สำเร็จ", pageFailed: "เปิดหน้าคู่มือไม่สำเร็จ", again: "ลองอีกครั้ง",
  closeTitle: "ปิดโดยไม่ส่งไหม", closeText: "ข้อความและรูปที่ใส่ไว้จะถูกทิ้ง", close: "ปิด", keep: "เขียนต่อ",
};

export const guideCopy = { en, th };
export const useGuideCopy = () => useCopy(guideCopy);
