import { useCopy } from "@/lib/i18n";
import type { AskAnswerWords } from "../../../shared/customer-asks";

/** Words for customer questions and the customer's home. Customers read "issue", never "Ticket". */
const en = {
  yes: "Yes", no: "No", fixedYes: "Yes", fixedNo: "Not yet", isItFixed: "Is it fixed?", happenedAgain: "It happened again",
  unsure: "Not sure", other: "Other", noAnswer: "No answer", recommended: "Recommended", pickAny: "Pick any", optional: "Optional",
  yourAnswer: "Your answer", otherAnswer: "What would you like?", note: "Note", addNote: "Add a note",
  seeExample: "See example: {x}", chooseThis: "Choose this",
  pickOne: "Pick one, or “Not sure”.", pickSome: "Pick at least one, or “Not sure”.", writeAnswer: "Write an answer.",
  writeOther: "Write what you want.", tooLong: "Too long. Please shorten it.",
  unsentTitle: "You have words that are not sent", unsentHint: "Signing out deletes them. Cancel to keep them.",
  back: "Back", questions: "Questions", questionNumber: "Question {n}", answeredMark: "answered", saved: "Saved",
  next: "Next", send: "Send", useRecommended: "Use recommended", filled: "{n} filled in",
  sent: "Sent", change: "Change", done: "Done",
  withdrawnLine: "The team withdrew this. No answer needed.", lockedLine: "The team has started, so answers can’t change.",
  unavailable: "This question is no longer available.",
  waitsFor: "Waiting for {n}", oneQuestion: "1 question", manyQuestions: "{n} questions", more: "{n} more",
  late: "Late", today: "Today", tomorrow: "Tomorrow", neededBy: "Needed by {x}",
  conversation: "Conversation", answerNamed: "Answer: {x}", results: "Search results", sendUpdate: "Send us an update",
  newReply: "New reply", newQuestions: "New questions", fixedNews: "Fixed", reminder: "Reminder", updated: "Updated",
  youAnswered: "You answered: {x}", howIsItNow: "How is it now? (optional)", noteSent: "Sent to the team: {x}",
  open: "Answer", view: "View", answered: "Answered", withdrawn: "Withdrawn", waiting: "Waiting",
  withdrawnPost: "The team withdrew a question.",
};

export type QuestionCopy = Record<keyof typeof en, string>;

const th: QuestionCopy = {
  yes: "ใช่", no: "ไม่ใช่", fixedYes: "ได้แล้ว", fixedNo: "ยังไม่ได้", isItFixed: "ใช้ได้แล้วไหม", happenedAgain: "เป็นอีกแล้ว",
  unsentTitle: "มีข้อความที่ยังไม่ได้ส่ง", unsentHint: "ถ้าออกจากระบบ ข้อความจะถูกลบ กดยกเลิกเพื่อเก็บไว้",
  unsure: "ไม่แน่ใจ", other: "อื่น ๆ", noAnswer: "ไม่ได้ตอบ", recommended: "แนะนำ", pickAny: "เลือกได้หลายข้อ", optional: "ไม่บังคับ",
  yourAnswer: "คำตอบของคุณ", otherAnswer: "อยากได้แบบไหน", note: "หมายเหตุ", addNote: "เพิ่มหมายเหตุ",
  seeExample: "ดูตัวอย่าง: {x}", chooseThis: "เลือกข้อนี้",
  pickOne: "เลือกหนึ่งข้อ หรือ “ไม่แน่ใจ”", pickSome: "เลือกอย่างน้อยหนึ่งข้อ หรือ “ไม่แน่ใจ”", writeAnswer: "กรุณาเขียนคำตอบ",
  writeOther: "กรุณาเขียนสิ่งที่ต้องการ", tooLong: "ยาวเกินไป กรุณาย่อให้สั้นลง",
  back: "กลับ", questions: "คำถาม", questionNumber: "คำถามที่ {n}", answeredMark: "ตอบแล้ว", saved: "บันทึกแล้ว",
  next: "ถัดไป", send: "ส่ง", useRecommended: "ใช้ตามที่แนะนำ", filled: "เลือกให้แล้ว {n} ข้อ",
  sent: "ส่งแล้ว", change: "แก้ไข", done: "เสร็จ",
  withdrawnLine: "ทีมงานยกเลิกคำถามนี้แล้ว ไม่ต้องตอบ", lockedLine: "ทีมเริ่มดำเนินการแล้ว จึงแก้คำตอบไม่ได้",
  unavailable: "ไม่พบคำถามนี้แล้ว",
  waitsFor: "รอ {n} ตอบ", oneQuestion: "1 คำถาม", manyQuestions: "{n} คำถาม", more: "อีก {n} รายการ",
  late: "เลยกำหนด", today: "วันนี้", tomorrow: "พรุ่งนี้", neededBy: "ภายใน{x}",
  conversation: "บทสนทนา", answerNamed: "ตอบ: {x}", results: "ผลการค้นหา", sendUpdate: "ส่งข้อมูลเพิ่มให้ทีม",
  newReply: "คำตอบใหม่", newQuestions: "คำถามใหม่", fixedNews: "แก้ไขแล้ว", reminder: "เตือนอีกครั้ง", updated: "มีอัปเดต",
  youAnswered: "คุณตอบ: {x}", howIsItNow: "ตอนนี้เป็นอย่างไร (ไม่บังคับ)", noteSent: "ส่งให้ทีมแล้ว: {x}",
  open: "ตอบ", view: "ดู", answered: "ตอบแล้ว", withdrawn: "ยกเลิกแล้ว", waiting: "รอคำตอบ",
  withdrawnPost: "ทีมงานยกเลิกคำถามหนึ่งข้อ",
};

export const questionCopy = { en, th };

export function fill(text: string, values: Record<string, string | number>) {
  return text.replace(/{(\w+)}/g, (_, name) => String(values[name] ?? ""));
}

/** The built-in words of an answer, for `answerText` and stored summaries. */
export const answerWords = (copy: QuestionCopy): AskAnswerWords =>
  ({ yes: copy.yes, no: copy.no, unsure: copy.unsure, other: copy.other, none: copy.noAnswer });

export const useQuestionCopy = () => useCopy(questionCopy);
