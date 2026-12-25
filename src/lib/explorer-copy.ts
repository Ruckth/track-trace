import { useCopy } from "./i18n";

const en = {
  highOrCritical: "High or critical",
  bands: { unscored: "Unscored", low: "Low", medium: "Medium", high: "High", critical: "Critical" },
  action: "Action", loadedEmpty: "No matches among loaded Tickets.", emptyView: "No Tickets in this view.",
  matching: (shown: number, loaded: number) => `${shown} matching among ${loaded} loaded`,
  laneTotal: (total: number) => `${total} total`,
  cappedMatches: (shown: number, returned: number) => `${shown} shown from the first ${returned} matches · Refine search`,
  loadedScope: "Filters, sorting and table totals apply to loaded Tickets. Load older Tickets to include more.",
  urgency: "Urgency", unset: "Unset",
  board: "Board", table: "Table", view: "Ticket view", filters: "Filters", clearAll: "Clear all", tags: "Tags", status: "Status",
  createdDate: "Created date", updatedDate: "Updated date", anyOf: "is any of", between: "between", from: "From", to: "Through",
  dateHint: "Includes both dates, in your local timezone.", semantics: "Filters combine with search. Each tag filter matches any selected tag.",
  invalidDate: "Choose valid dates with the end on or after the start.", apply: "Apply", cancel: "Cancel", title: "Title", ticketNumber: "Ticket number",
  noResults: "No Tickets match these filters.", results: "Tickets", page: "Page", of: "of", perPage: "Rows per page", previous: "Previous page", next: "Next page",
  first: "First page", last: "Last page", open: "Open Ticket", archived: "Archived", remove: "Remove", sort: "Sort",
  sortBy: {
    createdAt: { desc: "Newest first", asc: "Oldest first" },
    updatedAt: { desc: "Latest change first", asc: "Oldest change first" },
    urgencyScore: { desc: "Most urgent first", asc: "Least urgent first" },
    status: { asc: "Status: New first", desc: "Status: Resolved first" },
    title: { asc: "Title A–Z", desc: "Title Z–A" },
    tags: { asc: "Tags A–Z", desc: "Tags Z–A" },
    ticketNumber: { desc: "Highest number first", asc: "Lowest number first" },
  },
};
const th: typeof en = {
  highOrCritical: "เร่งด่วนสูงหรือวิกฤต",
  bands: { unscored: "ยังไม่ระบุ", low: "ต่ำ", medium: "ปานกลาง", high: "สูง", critical: "วิกฤต" },
  action: "การดำเนินการ", loadedEmpty: "ไม่พบรายการที่ตรงกันใน Ticket ที่โหลดแล้ว", emptyView: "ไม่มี Ticket ในมุมมองนี้",
  matching: (shown, loaded) => `ตรงเงื่อนไข ${shown} จาก ${loaded} รายการที่โหลดแล้ว`,
  laneTotal: total => `ทั้งหมด ${total} รายการ`,
  cappedMatches: (shown, returned) => `แสดง ${shown} จาก ${returned} ผลลัพธ์แรก · ระบุคำค้นหาให้เจาะจงขึ้น`,
  loadedScope: "ตัวกรอง การเรียง และจำนวนในตารางใช้กับ Ticket ที่โหลดแล้ว โหลดรายการเก่าเพื่อรวมเพิ่มเติม",
  urgency: "ความเร่งด่วน", unset: "ยังไม่ระบุ",
  board: "บอร์ด", table: "ตาราง", view: "มุมมอง Ticket", filters: "ตัวกรอง", clearAll: "ล้างทั้งหมด", tags: "แท็ก", status: "สถานะ",
  createdDate: "วันที่สร้าง", updatedDate: "วันที่แก้ไข", anyOf: "ตรงกับรายการใดก็ได้", between: "ระหว่าง", from: "ตั้งแต่", to: "ถึง",
  dateHint: "รวมทั้งวันเริ่มต้นและวันสิ้นสุด ตามเขตเวลาของคุณ", semantics: "ตัวกรองใช้ร่วมกับคำค้นหา แต่ละตัวกรองแท็กจะตรงกับแท็กที่เลือกอย่างน้อยหนึ่งแท็ก",
  invalidDate: "เลือกวันที่ที่ถูกต้อง โดยวันสิ้นสุดไม่ก่อนวันเริ่มต้น", apply: "ใช้ตัวกรอง", cancel: "ยกเลิก", title: "หัวข้อ", ticketNumber: "หมายเลข Ticket",
  noResults: "ไม่พบ Ticket ที่ตรงกับตัวกรอง", results: "Ticket", page: "หน้า", of: "จาก", perPage: "แถวต่อหน้า", previous: "หน้าก่อนหน้า", next: "หน้าถัดไป",
  first: "หน้าแรก", last: "หน้าสุดท้าย", open: "เปิด Ticket", archived: "อยู่ในคลัง", remove: "นำออก", sort: "เรียงตาม",
  sortBy: {
    createdAt: { desc: "ใหม่สุดก่อน", asc: "เก่าสุดก่อน" },
    updatedAt: { desc: "แก้ไขล่าสุดก่อน", asc: "แก้ไขเก่าสุดก่อน" },
    urgencyScore: { desc: "ด่วนที่สุดก่อน", asc: "ด่วนน้อยสุดก่อน" },
    status: { asc: "สถานะ: ใหม่ก่อน", desc: "สถานะ: แก้ไขแล้วก่อน" },
    title: { asc: "หัวข้อ ก–ฮ", desc: "หัวข้อ ฮ–ก" },
    tags: { asc: "แท็ก ก–ฮ", desc: "แท็ก ฮ–ก" },
    ticketNumber: { desc: "หมายเลขมากสุดก่อน", asc: "หมายเลขน้อยสุดก่อน" },
  },
};
export const explorerCopy = { en, th };
export const useExplorerCopy = () => useCopy(explorerCopy);
