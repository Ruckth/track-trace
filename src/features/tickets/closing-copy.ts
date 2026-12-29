/** What customers read over the three lines. A file of its own, so the first screen does not carry it. */
const en = { closingWhat: "What we fixed", closingProblem: "Problem", closingChanged: "Changed", closingTodo: "For you to do", closingVersion: (name: string) => `Fixed in version ${name}` };
const th: typeof en = { closingWhat: "สิ่งที่แก้ไข", closingProblem: "ปัญหา", closingChanged: "สิ่งที่แก้", closingTodo: "สิ่งที่คุณต้องทำ", closingVersion: name => `แก้ไขแล้วในเวอร์ชัน ${name}` };
export const closingCopy = { en, th };
