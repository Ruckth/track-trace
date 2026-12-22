import type { ShownState } from "@/components/step-mark";
import { useI18n } from "./i18n";

/** Steps of a big Ticket. Staff only; customers never see these words. */
const en = {
  steps: "Steps", all: "All steps", addSteps: "Add steps",
  state: { todo: "To do", in_progress: "In progress", check: "To check", stuck: "Stuck", asked: "With customer", done: "Done", skip: "Skip" } as Record<ShownState, string>,
  of: (done: number, total: number) => `${done} of ${total} done`,
  needYou: (count: number): string => count === 1 ? "1 needs you" : `${count} need you`,
  planWaiting: "Plan to approve",
  // Plan
  hello: "Big Ticket? Break it into steps.", tell: (ticket: string) => `Or tell your agent: “Plan ${ticket}”`,
  planSay: "Does this plan look right?", planSize: (parts: number, steps: number) => `${parts === 1 ? "1 part" : `${parts} parts`}, ${steps === 1 ? "1 step" : `${steps} steps`}`,
  needed: "Needed", skipped: "Skipped", tap: "Tap a square to skip it.",
  approve: "Approve and start", edit: "Edit steps", endEdit: "Finish editing",
  part: "New part", kind: "Kind", add: "Add", remove: (part: string) => `Remove ${part}`, removed: (part: string) => `Removed ${part}`,
  // Map and one step
  cell: (part: string, step: string, state: string) => `${part}, ${step}: ${state}`,
  show: "Find by state",
  allDone: (total: number): string => total === 1 ? "The only step is done" : `All ${total} steps are done`,
  undo: "Undo",
  // One decision
  needsYou: "Needs you", look: "Please take a look",
  good: "Looks good", back: "Send back", later: "Later", wrong: "What is wrong?", yourAnswer: "Your answer", otherAnswer: "Write another answer", send: "Send", cancel: "Cancel",
  fixed: (note: string) => `Fixed. You said: “${note}”`, fixedPlain: "Fixed. Please look again.", youSaid: (words: string) => `You said: “${words}”`,
  sentBackNow: (step: string) => `${step}: sent back`, answeredNow: (step: string, words: string) => `${step}: ${words}`,
  /** Fits a square of the map. */
  askedShort: "Customer",
  askCustomer: "Ask customer", askedNow: (step: string) => `${step}: sent to the customer`, waitsForCustomer: "Waiting for the customer", seen: "Seen", notSeen: "Not seen",
  customerSaid: (words: string) => `Customer: “${words}”`, customerUnsure: "The customer is not sure.", useAnswer: "Use this answer",
  lookAt: "What to look at", line: (line: number) => `line ${line}`, lines: (from: number, to: number) => `lines ${from} to ${to}`,
  openPage: (page: string) => `Open ${page} in a new tab`, spots: "Places to look at", pageGone: "This page cannot be shown now. Ask your agent to send it again.",
  // Resolve with work left
  leftTitle: (left: number): string => left === 1 ? "1 step is not done" : `${left} steps are not done`,
  leftHint: (ticket: string) => `Resolve ${ticket} anyway? You can reopen it later.`, leftConfirm: "Resolve anyway",
  // History
  history: "Step history", noHistory: "Nothing yet", agent: "Agent", staff: "Staff",
  planned: (parts: number) => `planned ${parts === 1 ? "1 part" : `${parts} parts`}`, plannedOne: (part: string) => `planned ${part}`,
  approved: "approved the plan", addedPart: (part: string) => `added ${part}`, removedPart: (part: string) => `removed ${part}`,
  updated: (steps: number) => `changed ${steps === 1 ? "1 step" : `${steps} steps`}`,
  set: (step: string, state: string) => `set ${step} to ${state}`, checked: (step: string) => `said ${step} is good`,
  sentBack: (step: string) => `sent back ${step}`, asked: (step: string) => `asked the customer about ${step}`, answered: (step: string) => `answered ${step}`, tookBack: (step: string) => `took back ${step}`,
};
export type StepCopy = typeof en;
const th: StepCopy = {
  steps: "ขั้นตอน", all: "ทุกขั้นตอน", addSteps: "เพิ่มขั้นตอน",
  state: { todo: "ยังไม่เริ่ม", in_progress: "กำลังทำ", check: "รอตรวจ", stuck: "ติดปัญหา", asked: "รอลูกค้า", done: "เสร็จแล้ว", skip: "ข้าม" },
  of: (done, total) => `เสร็จ ${done} จาก ${total}`,
  needYou: count => `${count} รายการรอคุณ`,
  planWaiting: "แผนรออนุมัติ",
  hello: "งานใหญ่? แบ่งเป็นขั้นตอน", tell: ticket => `หรือบอกเอเจนต์ว่า “วางแผน ${ticket}”`,
  planSay: "แผนนี้ถูกต้องไหม?", planSize: (parts, steps) => `${parts} งาน ${steps} ขั้นตอน`,
  needed: "ต้องทำ", skipped: "ข้าม", tap: "แตะช่องเพื่อข้าม",
  approve: "อนุมัติและเริ่ม", edit: "แก้ไขขั้นตอน", endEdit: "แก้เสร็จแล้ว",
  part: "ชื่องานใหม่", kind: "ประเภท", add: "เพิ่ม", remove: part => `ลบ ${part}`, removed: part => `ลบ ${part} แล้ว`,
  cell: (part, step, state) => `${part}, ${step}: ${state}`,
  show: "หาตามสถานะ",
  allDone: total => `เสร็จครบ ${total} ขั้นตอน`,
  undo: "เลิกทำ",
  needsYou: "รอคุณ", look: "กรุณาดูขั้นตอนนี้",
  good: "ถูกต้อง", back: "ส่งกลับแก้", later: "ไว้ก่อน", wrong: "ตรงไหนไม่ถูก?", yourAnswer: "คำตอบของคุณ", otherAnswer: "พิมพ์คำตอบอื่น", send: "ส่ง", cancel: "ยกเลิก",
  fixed: note => `แก้แล้ว คุณบอกว่า “${note}”`, fixedPlain: "แก้แล้ว ลองดูอีกครั้ง", youSaid: words => `คุณบอกว่า “${words}”`,
  sentBackNow: step => `${step}: ส่งกลับแก้แล้ว`, answeredNow: (step, words) => `${step}: ${words}`,
  askedShort: "รอลูกค้า", askCustomer: "ถามลูกค้า", askedNow: step => `${step}: ส่งให้ลูกค้าแล้ว`, waitsForCustomer: "กำลังรอลูกค้าตอบ", seen: "เปิดดูแล้ว", notSeen: "ยังไม่เปิดดู",
  customerSaid: words => `ลูกค้า: “${words}”`, customerUnsure: "ลูกค้าไม่แน่ใจ", useAnswer: "ใช้คำตอบนี้",
  lookAt: "สิ่งที่ต้องดู", line: line => `บรรทัด ${line}`, lines: (from, to) => `บรรทัด ${from} ถึง ${to}`,
  openPage: page => `เปิด ${page} ในแท็บใหม่`, spots: "จุดที่ต้องดู", pageGone: "เปิดหน้านี้ไม่ได้ตอนนี้ ให้เอเจนต์ส่งมาอีกครั้ง",
  leftTitle: left => `ยังเหลือ ${left} ขั้นตอน`,
  leftHint: ticket => `ปิด ${ticket} เลยไหม? เปิดใหม่ภายหลังได้`, leftConfirm: "ปิดงานเลย",
  history: "ประวัติขั้นตอน", noHistory: "ยังไม่มี", agent: "เอเจนต์", staff: "ทีมงาน",
  planned: parts => `วางแผน ${parts} งาน`, plannedOne: part => `วางแผน ${part}`,
  approved: "อนุมัติแผน", addedPart: part => `เพิ่ม ${part}`, removedPart: part => `ลบ ${part}`,
  updated: steps => `เปลี่ยน ${steps} ขั้นตอน`,
  set: (step, state) => `เปลี่ยน ${step} เป็น ${state}`, checked: step => `บอกว่า ${step} ถูกต้อง`,
  sentBack: step => `ส่งกลับ ${step}`, asked: step => `ถามลูกค้าเรื่อง ${step}`, answered: step => `ตอบ ${step}`, tookBack: step => `ย้อน ${step}`,
};

/** The starter kinds and steps are stored in English. Names an agent or staff wrote stay as written. */
const starterThai: Record<string, string> = {
  Screens: "หน้าจอ", Server: "เซิร์ฟเวอร์", Devices: "อุปกรณ์", Guides: "คู่มือ",
  Design: "แบบ", Build: "สร้าง", Thai: "ไทย", Test: "ทดสอบ", Live: "ใช้จริง", Plan: "วางแผน", Move: "ย้าย",
  Order: "สั่งซื้อ", "Set up": "ติดตั้ง", Write: "เขียน", Photos: "รูป", Share: "แจก",
};
const readName = {
  en: (name: string) => name,
  th: (name: string) => Object.prototype.hasOwnProperty.call(starterThai, name) ? starterThai[name] : name,
};

export function useStepCopy() {
  const { language } = useI18n();
  return { s: language === "th" ? th : en, name: readName[language] };
}
