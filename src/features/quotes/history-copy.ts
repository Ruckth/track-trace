/** The history lines of Problem or Request and of a Request's price steps. Staff only. */
const en = {
  kind_changed: "Kind changed", kind_undone: "Kind put back", quote_changed: "Price step", quote_undone: "Price step undone",
  price: (price: string, days: number) => `Price ${price} · ${days} working ${days === 1 ? "day" : "days"}`, free: "Free",
  ok: "Owner’s OK", change: (line: string) => `Owner asks to change: ${line}`, sent: "Customer asked", yes: "Customer’s yes", no: "Customer said no",
  without: (reason: string) => `Going on without the marks: ${reason}`,
};
const th: typeof en = {
  kind_changed: "เปลี่ยนประเภท", kind_undone: "เลิกทำการเปลี่ยนประเภท", quote_changed: "ขั้นตอนราคา", quote_undone: "เลิกทำขั้นตอนราคา",
  price: (price, days) => `ราคา ${price} · ${days} วันทำการ`, free: "ฟรี",
  ok: "เจ้าของตกลง", change: line => `เจ้าของให้แก้: ${line}`, sent: "ถามลูกค้าแล้ว", yes: "ลูกค้าตกลง", no: "ลูกค้าไม่ตกลง",
  without: reason => `เริ่มโดยไม่รอ: ${reason}`,
};
export const quoteHistoryCopy = { en, th };
