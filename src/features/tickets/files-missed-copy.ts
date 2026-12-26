/** Files sent on LINE that are not on the Ticket. A file of its own, so the first screen does not carry it. */
const en = { filesMissed: (count: number) => count === 1 ? "1 file from LINE couldn’t be added" : `${count} files from LINE couldn’t be added` };
const th: typeof en = { filesMissed: count => `มีไฟล์จาก LINE ที่เพิ่มไม่ได้ ${count} ไฟล์` };
export const filesMissedCopy = { en, th };
