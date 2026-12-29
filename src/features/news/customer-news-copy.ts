import { useCopy } from "@/lib/i18n";

/** News as customers read it. It loads with the news, so the first screen carries none of it. */
const en = {
  news: "News", older: "Older news", close: "Close this news", from: (day: string) => `From ${day}`, ended: "Working again",
};
const th: typeof en = {
  news: "ข่าว", older: "ข่าวก่อนหน้า", close: "ปิดข่าวนี้", from: day => `ตั้งแต่${day}`, ended: "ใช้ได้ตามปกติแล้ว",
};
export const customerNewsCopy = { en, th };
export const useCustomerNewsCopy = () => useCopy(customerNewsCopy);
