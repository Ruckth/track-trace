import { ConvexError } from "convex/values";
import { useCopy } from "@/lib/i18n";

/** Ready answers, on the LINE page, on a guide and on a question a chat asked. Staff only. */
const en = {
  title: "Ready answers", add: "Add", change: "Change", addTitle: "New answer", changeTitle: "Change answer",
  none: "Questions people ask often go here.", waiting: "Waiting for an answer",
  stats: (sent: number, helped: number) => `Sent ${sent} · helped ${helped}`,
  appStats: (opened: number, helped: number) => `Opened ${opened} · helped ${helped}`,
  inLine: "LINE", inApp: "Show in the app", showInApp: (question: string) => `Show in the app: ${question}`,
  misses: "Searched in Guides, nothing found",
  on: (question: string) => `Use: ${question}`, changeOne: (question: string) => `Change: ${question}`, remove: (question: string) => `Delete: ${question}`,
  removed: "Answer deleted", undo: "Undo", saved: "Answer saved", savedOff: "Saved, switched off. 40 are on already.",
  language: "Language", question: "Question", answer: "Answer", steps: "Steps", stepsHint: "One per line, up to 5.",
  page: "Page", thisPage: "The page it has", noPage: "No page", save: "Save", tooManySteps: "Keep it to 5 steps.", both: "Write the question and the answer.",
  pageWhy: { gone: "The page was taken back, so it is left out.", priced: "The page shows a price, so it is left out.", closed: "This group can’t open the page, so it is left out." },
  fromPage: "Make an answer from this page", reading: "Reading the page…",
  all: (count: number) => `All answers · ${count}`,
  team: "Team", asks: "A question from LINE", send: "Send", notNow: "Not now", write: "Write an answer", sentNow: "Sent", keep: "Keep in list", done: "Done",
  withPage: (title: string) => `With a button to “${title}”`, buttons: "Buttons: That helped · Still stuck",
  again: "They tried it and are still stuck.", failed: "The last answer did not arrive.", cameBack: "Still stuck", notSent: "Did not arrive",
  answerGone: { off: "That answer was switched off.", removed: "That answer was deleted." },
  held: {
    chat: "Nothing can be sent: the bot is not in this chat any more.", off: "Nothing can be sent: the chat is switched off.",
    owner: "Nothing can be sent: the chat has another customer now.", hidden: "Nothing can be sent: this issue is closed to the chat.",
  },
  closed: { sending: "This is being sent.", sent: "This was already answered.", expired: "A day passed, so nothing was sent.", withdrawn: "The message was taken back.", waiting: "" },
  gone: "This question is gone.",
  failedChange: "That didn’t work. Try again.",
  errors: {
    INVALID_INPUT: "Check the words and try again.",
    LINE_ANSWER_PRICE: "Leave prices out. LINE never gets one.",
    LINE_ANSWER_PAGE: "That page can’t be linked. Choose another.",
    LINE_ANSWER_GONE: "That answer was switched off or deleted. Nothing was sent.",
    LINE_ANSWER_CHANGED: "The answer changed. Read it again, then send.",
    LINE_ANSWER_FULL: "40 are on already. Switch one off first.",
    LINE_ANSWER_LIST_FULL: "The list is full. Delete one first.",
    LINE_QUESTION_GONE: "Too late: this question is closed. Nothing was sent.",
    LINE_QUESTION_CHAT: "The bot is not in this chat any more. Nothing was sent.",
    LINE_QUESTION_OFF: "The chat is switched off. Nothing was sent.",
    LINE_QUESTION_OWNER: "The chat has another customer now. Nothing was sent.",
    LINE_QUESTION_HIDDEN: "This issue is closed to the chat. Nothing was sent.",
    PAGE_UNAVAILABLE: "The page can’t be read.",
  } as Record<string, string>,
};

const th: typeof en = {
  title: "คำตอบสำเร็จรูป", add: "เพิ่ม", change: "แก้", addTitle: "คำตอบใหม่", changeTitle: "แก้คำตอบ",
  none: "เก็บคำถามที่ถูกถามบ่อยไว้ที่นี่", waiting: "รอคำตอบ",
  stats: (sent, helped) => `ส่ง ${sent} · ได้ผล ${helped}`,
  appStats: (opened, helped) => `เปิดอ่าน ${opened} · ได้ผล ${helped}`,
  inLine: "LINE", inApp: "แสดงในแอป", showInApp: question => `แสดงในแอป: ${question}`,
  misses: "ค้นในคู่มือแล้วไม่พบ",
  on: question => `ใช้: ${question}`, changeOne: question => `แก้: ${question}`, remove: question => `ลบ: ${question}`,
  removed: "ลบคำตอบแล้ว", undo: "เลิกทำ", saved: "บันทึกคำตอบแล้ว", savedOff: "บันทึกแล้วแต่ปิดไว้ เปิดใช้ครบ 40 ข้อแล้ว",
  language: "ภาษา", question: "คำถาม", answer: "คำตอบ", steps: "ขั้นตอน", stepsHint: "บรรทัดละข้อ ไม่เกิน 5 ข้อ",
  page: "หน้าคู่มือ", thisPage: "หน้าเดิม", noPage: "ไม่แนบ", save: "บันทึก", tooManySteps: "ใส่ได้ไม่เกิน 5 ข้อ", both: "เขียนทั้งคำถามและคำตอบ",
  pageWhy: { gone: "หน้านี้ถูกเก็บกลับแล้ว จะไม่แนบไป", priced: "หน้านี้มีราคา จะไม่แนบไป", closed: "กลุ่มนี้เปิดหน้านี้ไม่ได้ จะไม่แนบไป" },
  fromPage: "ทำเป็นคำตอบจากหน้านี้", reading: "กำลังอ่านหน้า…",
  all: count => `คำตอบทั้งหมด · ${count}`,
  team: "ทีม", asks: "คำถามจาก LINE", send: "ส่ง", notNow: "ไว้ก่อน", write: "เขียนคำตอบ", sentNow: "ส่งแล้ว", keep: "เก็บเข้ารายการ", done: "เสร็จ",
  withPage: title => `มีปุ่มเปิด “${title}”`, buttons: "ปุ่ม: ใช้ได้แล้ว · ยังติดอยู่",
  again: "ลองแล้วยังติดอยู่", failed: "คำตอบครั้งก่อนส่งไม่ถึง", cameBack: "ยังติดอยู่", notSent: "ส่งไม่ถึง",
  answerGone: { off: "คำตอบนั้นถูกปิดไว้", removed: "คำตอบนั้นถูกลบแล้ว" },
  held: {
    chat: "ส่งไม่ได้ บอตไม่อยู่ในแชตนี้แล้ว", off: "ส่งไม่ได้ แชตนี้ปิดอยู่",
    owner: "ส่งไม่ได้ แชตนี้เปลี่ยนลูกค้าแล้ว", hidden: "ส่งไม่ได้ แชตนี้ดูเรื่องนี้ไม่ได้แล้ว",
  },
  closed: { sending: "กำลังส่ง", sent: "ตอบไปแล้ว", expired: "ครบหนึ่งวันแล้ว จึงไม่ได้ส่ง", withdrawn: "เจ้าของยกเลิกข้อความแล้ว", waiting: "" },
  gone: "ไม่มีคำถามนี้แล้ว",
  failedChange: "ทำไม่สำเร็จ ลองอีกครั้ง",
  errors: {
    INVALID_INPUT: "ตรวจข้อความแล้วลองอีกครั้ง",
    LINE_ANSWER_PRICE: "ตัดราคาออก ไม่ส่งราคาทาง LINE",
    LINE_ANSWER_PAGE: "แนบหน้านี้ไม่ได้ เลือกหน้าอื่น",
    LINE_ANSWER_GONE: "คำตอบนั้นถูกปิดหรือลบแล้ว ยังไม่ได้ส่ง",
    LINE_ANSWER_CHANGED: "คำตอบถูกแก้ อ่านอีกครั้งแล้วค่อยส่ง",
    LINE_ANSWER_FULL: "เปิดใช้ครบ 40 ข้อแล้ว ปิดสักข้อก่อน",
    LINE_ANSWER_LIST_FULL: "รายการเต็มแล้ว ลบสักข้อก่อน",
    LINE_QUESTION_GONE: "คำถามนี้ปิดแล้ว ยังไม่ได้ส่ง",
    LINE_QUESTION_CHAT: "บอตไม่อยู่ในแชตนี้แล้ว ยังไม่ได้ส่ง",
    LINE_QUESTION_OFF: "แชตนี้ปิดอยู่ ยังไม่ได้ส่ง",
    LINE_QUESTION_OWNER: "แชตนี้เปลี่ยนลูกค้าแล้ว ยังไม่ได้ส่ง",
    LINE_QUESTION_HIDDEN: "แชตนี้ดูเรื่องนี้ไม่ได้แล้ว ยังไม่ได้ส่ง",
    PAGE_UNAVAILABLE: "อ่านหน้านี้ไม่ได้",
  },
};

export type AnswerCopy = typeof en;
export const answerCopy = { en, th };
export const useAnswerCopy = () => useCopy(answerCopy);

export const answerProblem = (copy: AnswerCopy, error: unknown) =>
  (error instanceof ConvexError && copy.errors[(error.data as { code?: string }).code ?? ""]) || copy.failedChange;

/** The steps as they are typed, one on a line. */
export const stepLines = (text: string) => text.split("\n").map(line => line.trim()).filter(Boolean);
