import { useCopy } from "@/lib/i18n";

const en = {
  share: "Share", shareNamed: (name: string) => `Share ${name}`, shareTitle: "Who can open this page?",
  customer: "The customer", customerHint: "Gets a message with the page",
  link: "Anyone with the link", linkHint: "No sign-in. The customer gets a message too",
  staff: "Only staff", staffHint: "The page closes for everyone else",
  noCustomer: "There is no customer to share with.",
  priceOpen: "This page shows a price. Anyone who gets the link can read it.",
  message: "Message (optional)",
  takeBack: "Take back", takenBack: "Only staff can open the page now", shared: "Page shared",
  held: "The page goes out in 5 seconds.",
  sendTo: "Send the link", email: "Email", copy: "Copy", more: "More",
  shareFailed: "Couldn’t open the share menu. Choose an app or copy the link.",
  state: { customer: "Customer can open", link: "Anyone with the link" },
  seeChange: "See what changed",
  asksToo: (count: number) => count === 1 ? "1 question goes with it" : `${count} questions go with it`,
  wholePlan: "Show the whole plan", backToQuestion: "Back to the question",
  answer: (count: number) => count === 1 ? "Answer 1 question" : `Answer ${count} questions`, yourAnswers: "See your answers",
};
type PageCopy = typeof en;
const th: PageCopy = {
  share: "แชร์", shareNamed: name => `แชร์ ${name}`, shareTitle: "ใครเปิดหน้านี้ได้บ้าง",
  customer: "ลูกค้า", customerHint: "ลูกค้าจะได้รับข้อความพร้อมหน้านี้",
  link: "ทุกคนที่มีลิงก์", linkHint: "ไม่ต้องเข้าสู่ระบบ ลูกค้าได้รับข้อความด้วย",
  staff: "เฉพาะเจ้าหน้าที่", staffHint: "คนอื่นจะเปิดหน้านี้ไม่ได้",
  noCustomer: "ยังไม่มีลูกค้าให้แชร์",
  priceOpen: "หน้านี้มีราคา ทุกคนที่ได้ลิงก์จะเห็น",
  message: "ข้อความ (ไม่บังคับ)",
  takeBack: "เลิกแชร์", takenBack: "ตอนนี้เปิดได้เฉพาะเจ้าหน้าที่", shared: "แชร์หน้าแล้ว",
  held: "หน้านี้จะถูกส่งใน 5 วินาที",
  sendTo: "ส่งลิงก์", email: "อีเมล", copy: "คัดลอก", more: "อื่น ๆ",
  shareFailed: "เปิดเมนูแชร์ไม่ได้ เลือกแอปหรือคัดลอกลิงก์ได้เลย",
  state: { customer: "ลูกค้าเปิดได้", link: "ทุกคนที่มีลิงก์" },
  seeChange: "ดูว่าเปลี่ยนอะไร",
  asksToo: count => `ส่งคำถาม ${count} ข้อไปด้วย`,
  wholePlan: "ดูแผนทั้งหมด", backToQuestion: "กลับไปที่คำถาม",
  answer: count => `ตอบ ${count} คำถาม`, yourAnswers: "ดูคำตอบของคุณ",
};

export const usePageCopy = () => useCopy({ en, th });
