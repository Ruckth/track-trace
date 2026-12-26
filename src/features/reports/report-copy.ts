import { useCopy } from "@/lib/i18n";

/** The customer's monthly report. It loads with the page, not before sign-in. */
const en = {
  list: "Monthly reports", back: "Back", print: "Print or save as PDF",
  title: (month: string) => `${month} report`,
  fixed: "Fixed", open: "Still open", usual: "Usual fix time",
  fixedIssues: "Fixed issues", openIssues: (month: string) => `Open at the end of ${month}`,
  noneOpen: "Nothing was open.", more: (count: number) => `and ${count} more`,
  planned: (day: string) => `Planned for ${day}`,
  gone: "This report is not here.",
};

const th: typeof en = {
  list: "สรุปประจำเดือน", back: "กลับ", print: "พิมพ์หรือบันทึกเป็น PDF",
  title: month => `สรุปประจำเดือน${month}`,
  fixed: "แก้ไขเสร็จ", open: "ยังค้างอยู่", usual: "เวลาแก้ไขโดยทั่วไป",
  fixedIssues: "เรื่องที่แก้ไขเสร็จ", openIssues: month => `เรื่องที่ค้างอยู่เมื่อสิ้นเดือน${month}`,
  noneOpen: "ไม่มีเรื่องค้าง", more: count => `และอีก ${count} เรื่อง`,
  planned: day => `กำหนดเสร็จ ${day}`,
  gone: "ไม่มีสรุปนี้",
};

export const reportCopy = { en, th };
export const useReportCopy = () => useCopy(reportCopy);
