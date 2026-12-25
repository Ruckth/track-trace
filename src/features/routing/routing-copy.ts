import { useCopy } from "@/lib/i18n";
import { routingFieldCopy } from "./routing-field-copy";

const en = {
  ...routingFieldCopy.en,
  routing: "Ticket routing", assignment: "Assignment", all: "All assignments", mine: "Mine", unassigned: "Unassigned", you: "you",
  area: "Area", noArea: "No area", assignee: "Assignee", hold: "Hold routing", held: "Routing held",
  needsReview: "The assignee is unavailable. Review this assignment.", editAssignment: "Edit assignment", saveAssignment: "Save assignment", history: "Assignment history",
  reviewClassification: "Review routing classification",
  saveClassification: "Save classification",
  pendingReview: "Classification needs staff review", checkRule: "Check routing rule", manual: "This Ticket needs manual routing.",
  suggestionSaved: "Suggestion is ready for review.",
  stale: "The suggestion is out of date.", saved: "Saved",
};

const th: typeof en = {
  ...routingFieldCopy.th,
  routing: "การจัดเส้นทาง Ticket", assignment: "การมอบหมาย", all: "การมอบหมายทั้งหมด", mine: "ของฉัน", unassigned: "ยังไม่มอบหมาย", you: "คุณ",
  area: "ขอบเขตงาน", noArea: "ไม่ระบุขอบเขต", assignee: "ผู้รับผิดชอบ", hold: "พักการจัดเส้นทาง", held: "พักการจัดเส้นทางแล้ว",
  needsReview: "ผู้รับผิดชอบไม่พร้อม โปรดตรวจสอบการมอบหมายนี้", editAssignment: "แก้ไขการมอบหมาย", saveAssignment: "บันทึกการมอบหมาย", history: "ประวัติการมอบหมาย",
  reviewClassification: "ตรวจสอบการจัดประเภท",
  saveClassification: "บันทึกการจัดประเภท",
  pendingReview: "รอเจ้าหน้าที่ตรวจสอบการจัดประเภท", checkRule: "ตรวจสอบกฎการจัดเส้นทาง", manual: "Ticket นี้ต้องจัดเส้นทางด้วยตนเอง",
  suggestionSaved: "คำแนะนำพร้อมให้ตรวจสอบ",
  stale: "คำแนะนำหมดอายุหรือข้อมูลเปลี่ยนแล้ว", saved: "บันทึกแล้ว",
};

export type RoutingCopy = typeof en;
export const routingCopy = { en, th };
export const useRoutingCopy = () => useCopy(routingCopy);
