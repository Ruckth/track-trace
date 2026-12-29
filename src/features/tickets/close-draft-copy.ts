/** The "Draft" button of the closing dialog. It loads with the dialog. */
const en = {
  draft: "Draft", none: "No AI is connected for this Project.", limit: "Today’s AI limit is used up.",
  failed: "Couldn’t draft. Write the lines yourself.", nothing: "Not enough here to draft from.",
  toMany: "The customers of these Tickets all read the same lines. LINE groups too: no prices.",
};
const th: typeof en = {
  draft: "ร่างให้", none: "โปรเจกต์นี้ยังไม่ได้เชื่อมต่อ AI", limit: "ใช้ AI ครบจำนวนของวันนี้แล้ว",
  failed: "ร่างไม่ได้ พิมพ์เองได้เลย", nothing: "ข้อมูลยังไม่พอให้ร่าง",
  toMany: "ลูกค้าของ Ticket เหล่านี้อ่านข้อความเดียวกัน รวมถึงกลุ่ม LINE ห้ามใส่ราคา",
};
export const closeDraftCopy = { en, th };
