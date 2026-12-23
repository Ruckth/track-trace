import { useCopy } from "@/lib/i18n";

/** The composer's Options, which customers fill in too. The rest of the routing text is for staff. */
const en = {
  options: "Options", product: "Product", symptom: "Symptom", unknown: "Unknown", restricted: "Require manual assignment",
};

const th: typeof en = {
  options: "ตัวเลือก", product: "ผลิตภัณฑ์", symptom: "อาการ", unknown: "ไม่ทราบ", restricted: "ให้เจ้าหน้าที่เลือกผู้รับผิดชอบเอง",
};

export const routingFieldCopy = { en, th };
export const useRoutingFieldCopy = () => useCopy(routingFieldCopy);
