import { useI18n } from "@/lib/i18n";

/** Words for the staff side of customer questions. Customers never read these. */
const en = {
  // Block in the Ticket detail
  questions: "Questions", waiting: "Waiting", seen: "Seen", notSeen: "Not seen", answered: "Answered", changed: "Changed", locked: "Locked",
  remind: "Remind", reminded: "Reminded today", reminderSent: "Reminder sent",
  withdraw: "Withdraw", withdrawTitle: "Withdraw these questions?", withdrawBody: "The customer will not need to answer them.",
  draft: "Draft", continueDraft: "Continue", showAnswers: "Show answers", copyJson: "Copy JSON", copied: "Copied",
  copyFailed: "Could not copy", noAnswer: "No answer", notSure: "Not sure", other: "Other", yes: "Yes", no: "No",
  confirmedFix: "Customer confirmed the fix", chosen: "chosen",
  late: "Late", today: "Today", tomorrow: "Tomorrow",
  questionCount: (count: number) => count === 1 ? "1 question" : `${count} questions`,
  // Editor
  editorTitle: (reference: string) => `Questions · ${reference}`,
  titlePlaceholder: "Title (optional)", titleLabel: "Title",
  saving: "Saving…", saved: "Draft saved", notSaved: "Not saved",
  strip: "Questions in this set", questionN: (n: number) => `Question ${n}`, addQuestion: "Add question",
  moveEarlier: "Move earlier", moveLater: "Move later", deleteQuestion: "Delete question",
  caseLabel: "Case", caseNone: "No case", caseText: "Text", caseCode: "Code",
  casePlaceholder: "What happens now. Use → for steps",
  codePlaceholder: "Paste code",
  promptPlaceholder: "Ask one thing",
  answerType: "Answer type", pickOne: "Pick one", pickOneShort: "One", pickMany: "Pick many", pickManyShort: "Many", write: "Write", required: "Required",
  optionN: (n: number) => `Option ${n}`, detail: "Detail", detailN: (n: number) => `Detail of option ${n}`,
  recommended: "Recommended", recommendN: (n: number) => `Recommend option ${n}`,
  exampleN: (n: number) => `Example for option ${n}`, removeExampleN: (n: number) => `Remove the example of option ${n}`, exampleKind: "Example type",
  removeOptionN: (n: number) => `Remove option ${n}`, addOption: "Option",
  addedForYou: "“Not sure” and “Other” are added for you.",
  neededBy: "Needed by", noDate: "No date", threeDays: "In 3 days", oneWeek: "In 1 week",
  send: "Send", sent: "Questions sent", preview: "Customer view", deleteDraft: "Delete draft",
  deleteTitle: "Delete this draft?", deleteBody: "Its questions will be removed.",
  json: "Edit as JSON", jsonLabel: "Questions as JSON", apply: "Apply", back: "Back",
  problemPrompt: (n: number) => `Question ${n}: write the question.`,
  problemOptions: (n: number) => `Question ${n} needs two options.`,
  problemLabel: (n: number, option: number) => `Question ${n}: name option ${option}.`,
  problemCode: (n: number) => `Question ${n}: add the code.`,
  pastDate: "The needed-by day has passed. Choose another.",
  conflict: "This draft was changed somewhere else. Your text is still here.",
  loadSaved: "Load saved", saveAsNew: "Save mine as new",
  alreadySent: "This draft was already sent.",
  unsavedClose: "Your changes are not saved yet.", closeAnyway: "Close anyway", retry: "Try again",
  /** A file or paste problem. The parser's own English message already names the question and field. */
  fileProblem: (_problem: { code: string; path: string }, message: string) => message,
  // Reply box
  replyKind: "How they answer", writtenReply: "Written", yesNoButtons: "Yes or no buttons",
  yesNoPlaceholder: "Ask a yes or no question",
  yesNoNoExtras: "Yes or no buttons cannot go with files, links or quotes.",
  yesNoLimit: (length: number, limit: number) => length > limit ? `${length}/${limit}. Shorten the question.` : `${length}/${limit} characters`,
  // Inbox
  unreadCount: (count: number) => count >= 10 ? "10 or more unread" : `${count} unread`,
  replySetting: "Customer replies",
};

const th: typeof en = {
  questions: "คำถาม", waiting: "รอคำตอบ", seen: "เปิดดูแล้ว", notSeen: "ยังไม่เปิดดู", answered: "ตอบแล้ว", changed: "แก้คำตอบแล้ว", locked: "ล็อกแล้ว",
  remind: "เตือนลูกค้า", reminded: "วันนี้เตือนแล้ว", reminderSent: "ส่งการเตือนแล้ว",
  withdraw: "ยกเลิกคำถาม", withdrawTitle: "ยกเลิกคำถามชุดนี้?", withdrawBody: "ลูกค้าจะไม่ต้องตอบคำถามชุดนี้",
  draft: "ฉบับร่าง", continueDraft: "ทำต่อ", showAnswers: "ดูคำตอบ", copyJson: "คัดลอก JSON", copied: "คัดลอกแล้ว",
  copyFailed: "คัดลอกไม่สำเร็จ", noAnswer: "ไม่ได้ตอบ", notSure: "ไม่แน่ใจ", other: "อื่น ๆ", yes: "ใช่", no: "ไม่ใช่",
  confirmedFix: "ลูกค้ายืนยันว่าใช้ได้แล้ว", chosen: "เลือกแล้ว",
  late: "เลยกำหนด", today: "วันนี้", tomorrow: "พรุ่งนี้",
  questionCount: count => `${count} ข้อ`,
  editorTitle: reference => `คำถาม · ${reference}`,
  titlePlaceholder: "ชื่อชุดคำถาม (ไม่บังคับ)", titleLabel: "ชื่อชุดคำถาม",
  saving: "กำลังบันทึก…", saved: "บันทึกร่างแล้ว", notSaved: "ยังไม่ได้บันทึก",
  strip: "คำถามในชุดนี้", questionN: n => `คำถามที่ ${n}`, addQuestion: "เพิ่มคำถาม",
  moveEarlier: "เลื่อนขึ้นก่อน", moveLater: "เลื่อนไปทีหลัง", deleteQuestion: "ลบคำถาม",
  caseLabel: "สถานการณ์", caseNone: "ไม่มีสถานการณ์", caseText: "ข้อความ", caseCode: "โค้ด",
  casePlaceholder: "ตอนนี้เกิดอะไรขึ้น ใช้ → คั่นแต่ละขั้น",
  codePlaceholder: "วางโค้ด",
  promptPlaceholder: "ถามทีละเรื่อง",
  answerType: "วิธีตอบ", pickOne: "เลือกข้อเดียว", pickOneShort: "ข้อเดียว", pickMany: "เลือกหลายข้อ", pickManyShort: "หลายข้อ", write: "พิมพ์ตอบ", required: "ต้องตอบ",
  optionN: n => `ตัวเลือก ${n}`, detail: "รายละเอียด", detailN: n => `รายละเอียดของตัวเลือก ${n}`,
  recommended: "แนะนำ", recommendN: n => `แนะนำตัวเลือก ${n}`,
  exampleN: n => `ตัวอย่างของตัวเลือก ${n}`, removeExampleN: n => `ลบตัวอย่างของตัวเลือก ${n}`, exampleKind: "ชนิดตัวอย่าง",
  removeOptionN: n => `ลบตัวเลือก ${n}`, addOption: "ตัวเลือก",
  addedForYou: "ระบบเพิ่ม “ไม่แน่ใจ” และ “อื่น ๆ” ให้เอง",
  neededBy: "ต้องการภายใน", noDate: "ไม่กำหนดวัน", threeDays: "ใน 3 วัน", oneWeek: "ใน 1 สัปดาห์",
  send: "ส่ง", sent: "ส่งคำถามแล้ว", preview: "มุมมองลูกค้า", deleteDraft: "ลบฉบับร่าง",
  deleteTitle: "ลบฉบับร่างนี้?", deleteBody: "คำถามในฉบับร่างจะถูกลบ",
  json: "แก้เป็น JSON", jsonLabel: "คำถามในรูปแบบ JSON", apply: "นำไปใช้", back: "กลับ",
  problemPrompt: n => `คำถามที่ ${n}: กรุณาเขียนคำถาม`,
  problemOptions: n => `คำถามที่ ${n} ต้องมีอย่างน้อยสองตัวเลือก`,
  problemLabel: (n, option) => `คำถามที่ ${n}: กรุณาตั้งชื่อตัวเลือก ${option}`,
  problemCode: n => `คำถามที่ ${n}: กรุณาใส่โค้ด`,
  pastDate: "วันที่ต้องการผ่านมาแล้ว กรุณาเลือกใหม่",
  conflict: "มีการแก้ฉบับร่างนี้จากที่อื่น ข้อความของคุณยังอยู่",
  loadSaved: "เปิดฉบับที่บันทึกไว้", saveAsNew: "บันทึกของฉันเป็นฉบับใหม่",
  alreadySent: "ฉบับร่างนี้ถูกส่งไปแล้ว",
  unsavedClose: "ยังบันทึกการแก้ไขไม่ได้", closeAnyway: "ปิดเลย", retry: "ลองอีกครั้ง",
  fileProblem: ({ code, path }) => {
    const [, question, option] = /^questions(?:\[(\d+)\])?(?:\.options\[(\d+)\])?/.exec(path) ?? [];
    const where = [question !== undefined && `คำถามที่ ${Number(question) + 1}`, option !== undefined && `ตัวเลือก ${Number(option) + 1}`].filter(Boolean).join(" ");
    const why = code === "ASK_TOO_LARGE" ? "ยาวหรือมากเกินไป" : code === "ASK_INCOMPLETE" ? "ยังกรอกไม่ครบ" : "รูปแบบไม่ถูกต้อง";
    return `${where || "ไฟล์"}: ${why}${path ? ` (${path})` : ""}`;
  },
  replyKind: "วิธีให้ลูกค้าตอบ", writtenReply: "พิมพ์ตอบ", yesNoButtons: "ปุ่มใช่ / ไม่ใช่",
  yesNoPlaceholder: "ถามคำถามที่ตอบว่าใช่หรือไม่ใช่",
  yesNoNoExtras: "ปุ่มใช่ / ไม่ใช่ ใช้กับไฟล์ ลิงก์ หรือข้อความอ้างอิงไม่ได้",
  yesNoLimit: (length, limit) => length > limit ? `${length}/${limit} กรุณาย่อคำถาม` : `${length}/${limit} ตัวอักษร`,
  unreadCount: count => count >= 10 ? "ยังไม่ได้อ่าน 10 รายการขึ้นไป" : `ยังไม่ได้อ่าน ${count} รายการ`,
  replySetting: "คำตอบจากลูกค้า",
};

export const staffQuestionCopy = { en, th };
export type StaffQuestionCopy = typeof en;
export function useStaffQuestionCopy(): StaffQuestionCopy { const { language } = useI18n(); return staffQuestionCopy[language]; }
