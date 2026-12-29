const en = {
  together: "Change the ticked Tickets", person: "Set person", nobody: "Nobody", status: "Set status", tag: "Add tag", clear: "Clear",
  ticked: (count: number): string => `${count} ticked`,
  most: "the most at once",
  tickets: (count: number): string => count === 1 ? "1 Ticket" : `${count} Tickets`,
  changed: (count: number): string => count === 1 ? "1 Ticket changed" : `${count} Tickets changed`,
  unchanged: "Nothing to change",
  undone: "Changes taken back",
  undo: "Undo",
};

const th: typeof en = {
  together: "เปลี่ยน Ticket ที่เลือก", person: "ตั้งคนรับ", nobody: "ไม่มีคนรับ", status: "ตั้งสถานะ", tag: "เพิ่มแท็ก", clear: "ล้าง",
  ticked: count => `เลือกแล้ว ${count}`,
  most: "สูงสุดต่อครั้ง",
  tickets: count => `${count} Ticket`,
  changed: count => `เปลี่ยนแล้ว ${count} Ticket`,
  unchanged: "ไม่มีอะไรต้องเปลี่ยน",
  undone: "ย้อนการเปลี่ยนแปลงแล้ว",
  undo: "เลิกทำ",
};

export const tickCopy = { en, th };
