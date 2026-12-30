const en = {
  together: "Change the ticked Tickets", person: "Person", nobody: "Nobody", status: "Status", tag: "Tag", clear: "Clear",
  ticked: (count: number): string => `${count} ticked`,
  most: "the most at once",
  tickets: (count: number): string => count === 1 ? "1 Ticket" : `${count} Tickets`,
  changed: (count: number): string => count === 1 ? "1 Ticket changed" : `${count} Tickets changed`,
  unchanged: "Nothing to change",
  undone: "Changes taken back",
  noneChanged: "Nothing was changed.",
  left: (refs: string): string => `${refs} unticked: no longer in this list`,
  undo: "Undo",
};

const th: typeof en = {
  together: "เปลี่ยน Ticket ที่เลือก", person: "คนรับ", nobody: "ไม่มีคนรับ", status: "สถานะ", tag: "แท็ก", clear: "ล้าง",
  ticked: count => `เลือกแล้ว ${count}`,
  most: "สูงสุดต่อครั้ง",
  tickets: count => `${count} Ticket`,
  changed: count => `เปลี่ยนแล้ว ${count} Ticket`,
  unchanged: "ไม่มีอะไรต้องเปลี่ยน",
  undone: "ย้อนการเปลี่ยนแปลงแล้ว",
  noneChanged: "ยังไม่ได้เปลี่ยนอะไรเลย",
  left: refs => `ยกเลิกเลือก ${refs}: ไม่อยู่ในรายการนี้แล้ว`,
  undo: "เลิกทำ",
};

export const tickCopy = { en, th };
