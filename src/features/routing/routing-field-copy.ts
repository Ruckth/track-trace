import { useCopy } from "@/lib/i18n";

/** The composer's Options, which customers fill in too. The rest of the routing text is for staff. */
const en = {
  options: "Options", product: "Product", symptom: "Symptom", unknown: "Unknown", restricted: "Restricted: only its own person can read it, and staff choose who works on it",
};

const th: typeof en = {
  options: "ตัวเลือก", product: "ผลิตภัณฑ์", symptom: "อาการ", unknown: "ไม่ทราบ", restricted: "จำกัดการเข้าถึง: ลูกค้าอ่านได้เฉพาะคนที่แจ้ง และเจ้าหน้าที่เลือกผู้รับผิดชอบเอง",
};

export const routingFieldCopy = { en, th };
export const useRoutingFieldCopy = () => useCopy(routingFieldCopy);
