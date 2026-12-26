export const agreementCopy = {
  en: {
    staffTitle: "Agreed in LINE", title: "What was agreed", wish: "customer’s wish", takeBack: "Take back", takenBack: "Agreement taken back",
    confirmed: (name: string, day: string) => name ? `confirmed by ${name} on ${day}` : `confirmed on ${day}`,
    written: "Agreement written down", replaced: "replaced", gone: "taken back",
  },
  th: {
    staffTitle: "ตกลงกันใน LINE", title: "ที่ตกลงกันไว้", wish: "ความต้องการของลูกค้า", takeBack: "ถอนกลับ", takenBack: "ถอนข้อตกลงแล้ว",
    confirmed: (name: string, day: string) => name ? `${name} ยืนยันเมื่อ ${day}` : `ยืนยันเมื่อ ${day}`,
    written: "จดข้อตกลงไว้", replaced: "มีฉบับใหม่แทน", gone: "ถอนแล้ว",
  },
};
