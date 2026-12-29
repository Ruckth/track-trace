const en = {
  staff: "Staff", customer: "Customer", unknown: "Role unavailable", key: "key",
  // Somebody in a LINE chat who is one of us.
  team: "Team", markTeam: "Mark as Team", markTeamNamed: (name: string) => `Mark as Team: ${name}`, nowTeam: (name: string) => `${name} is Team`,
  archived: "Archived", can_work: "Answered on LINE: can still work", cannot_work: "Answered on LINE: can’t work", urgency: "Urgency", unscored: "Unscored",
  tags: "Tags", readyDay: "Planned day", noDay: "none", noCustomer: "none", customer_changed: "Changed the customer", customer_undone: "Undid a customer change", title: "Title", description: "Description", before: "Before", after: "After",
  emptyValue: "Empty", textChanges: "Show text changes", showFull: "Show full text", showLess: "Show less",
  olderNotes: "Show older note changes",
  note: {
    created: (label: string) => `Note ${label} created`, updated: (label: string) => `Note ${label} updated`, deleted: (label: string) => `Note ${label} deleted`,
    restored: (label: string) => `Note ${label} restored`, update_undone: (label: string) => `Note ${label} put back as it was`,
  },
  // Customers. They cannot see who changed a text, so the words name nobody.
  sentByYou: "You sent this", openedByTeam: "The team opened this for you", textChanged: "The text was changed",
};

const th: typeof en = {
  staff: "เจ้าหน้าที่", customer: "ลูกค้า", unknown: "ไม่ทราบบทบาท", key: "คีย์",
  team: "ทีม", markTeam: "ตั้งเป็นทีม", markTeamNamed: name => `ตั้งเป็นทีม: ${name}`, nowTeam: name => `${name} เป็นทีมแล้ว`,
  archived: "เก็บเข้าคลังแล้ว", can_work: "ตอบใน LINE ว่ายังทำงานได้", cannot_work: "ตอบใน LINE ว่าทำงานไม่ได้", urgency: "ความเร่งด่วน", unscored: "ยังไม่มีคะแนน",
  tags: "แท็ก", readyDay: "กำหนดเสร็จ", noDay: "ไม่มี", noCustomer: "ไม่มี", customer_changed: "เปลี่ยนลูกค้า", customer_undone: "เลิกทำการเปลี่ยนลูกค้า", title: "หัวข้อ", description: "รายละเอียด", before: "ก่อนแก้ไข", after: "หลังแก้ไข",
  emptyValue: "ว่าง", textChanges: "ดูข้อความที่เปลี่ยน", showFull: "ดูข้อความทั้งหมด", showLess: "แสดงน้อยลง",
  olderNotes: "ดูการเปลี่ยนแปลงหมายเหตุก่อนหน้า",
  note: {
    created: label => `สร้างหมายเหตุ ${label} แล้ว`, updated: label => `แก้ไขหมายเหตุ ${label} แล้ว`, deleted: label => `ลบหมายเหตุ ${label} แล้ว`,
    restored: label => `กู้คืนหมายเหตุ ${label} แล้ว`, update_undone: label => `เลิกทำการแก้ไขหมายเหตุ ${label} แล้ว`,
  },
  sentByYou: "คุณแจ้งเรื่องนี้", openedByTeam: "ทีมงานแจ้งเรื่องนี้ให้คุณ", textChanged: "มีการแก้ไขข้อความ",
};

export const ticketHistoryCopy = { en, th };
