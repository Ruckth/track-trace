import { useCopy } from "@/lib/i18n";

export const count = (n: number) => n.toLocaleString("en-US");

/** The nav chip and the shop's frame. They load with the workspace; the rest of the shop text comes with the shop. */
const en = {
  title: "Your shop",
  shop: "Shop",
  // The chip's accessible name is its visible text ("Shop" / "Lv N") followed by these details.
  chipClosed: ". Your shop hasn't opened yet. It opens with your first Ticket.",
  chipOpen: (level: number, exp: number, next: number | null) => next === null
    ? `. ${count(exp)} EXP. Open your shop.`
    : `. ${count(exp)} of ${count(next)} EXP to level ${level + 1}. Open your shop.`,
  somethingNew: " Something new is waiting.",
  levelShort: (level: number) => `Lv ${level}`,
  unavailable: "The shop needs a named staff account.",
};

const th: typeof en = {
  title: "ร้านของคุณ",
  shop: "ร้าน",
  chipClosed: " ร้านของคุณยังไม่เปิด จะเปิดเมื่อมี Ticket แรก",
  chipOpen: (level, exp, next) => next === null
    ? ` มี ${count(exp)} EXP เปิดร้านของคุณ`
    : ` มี ${count(exp)} จาก ${count(next)} EXP สู่เลเวล ${level + 1} เปิดร้านของคุณ`,
  somethingNew: " มีของใหม่",
  levelShort: level => `Lv ${level}`,
  unavailable: "ร้านนี้ใช้ได้กับบัญชีเจ้าหน้าที่ที่มีชื่อเท่านั้น",
};

export const shopEntryCopy = { en, th };
export const useShopEntryCopy = () => useCopy(shopEntryCopy);
