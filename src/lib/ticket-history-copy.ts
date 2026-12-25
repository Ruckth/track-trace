const en = {
  staff: "Staff", customer: "Customer", unknown: "Role unavailable", key: "key",
  archived: "Archived", status: "Status", urgency: "Urgency score", unscored: "Unscored",
  tags: "Tags", title: "Title", description: "Description", before: "Before", after: "After",
  emptyValue: "Empty", textChanges: "Show text changes", showFull: "Show full text", showLess: "Show less",
  recentNotes: "Latest note changes (up to 30 initially)",
  olderNotes: "Show older note changes",
  // Customers. They cannot see who changed a text, so the words name nobody.
  sentByYou: "You sent this", openedByTeam: "The team opened this for you", textChanged: "The text was changed",
};

const th: typeof en = {
  staff: "เจ้าหน้าที่", customer: "ลูกค้า", unknown: "ไม่ทราบบทบาท", key: "คีย์",
  archived: "เก็บเข้าคลังแล้ว", status: "สถานะ", urgency: "คะแนนความเร่งด่วน", unscored: "ยังไม่มีคะแนน",
  tags: "แท็ก", title: "หัวข้อ", description: "รายละเอียด", before: "ก่อนแก้ไข", after: "หลังแก้ไข",
  emptyValue: "ว่าง", textChanges: "ดูข้อความที่เปลี่ยน", showFull: "ดูข้อความทั้งหมด", showLess: "แสดงน้อยลง",
  recentNotes: "การเปลี่ยนแปลงหมายเหตุล่าสุด (เริ่มต้นไม่เกิน 30 รายการ)",
  olderNotes: "ดูการเปลี่ยนแปลงหมายเหตุก่อนหน้า",
  sentByYou: "คุณแจ้งเรื่องนี้", openedByTeam: "ทีมงานแจ้งเรื่องนี้ให้คุณ", textChanged: "มีการแก้ไขข้อความ",
};

export const ticketHistoryCopy = { en, th };
