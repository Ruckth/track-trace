/** The customer's side of a price: what they get, for how much, in how long. */
const en = {
  price: "Price", time: "Time", free: "Free", gets: "You get",
  days: (days: number) => `${days} working ${days === 1 ? "day" : "days"} after your yes`,
  reason: "If no, why? (you can leave this empty)",
  saidYes: "You said yes", saidNo: "You said no",
};
const th: typeof en = {
  price: "ราคา", time: "ใช้เวลา", free: "ฟรี", gets: "สิ่งที่จะได้",
  days: days => `${days} วันทำการ หลังจากคุณตกลง`,
  reason: "ถ้าไม่ตกลง เพราะอะไร (ไม่ใส่ก็ได้)",
  saidYes: "คุณตอบว่าตกลง", saidNo: "คุณตอบว่าไม่ตกลง",
};
export const priceCopy = { en, th };
