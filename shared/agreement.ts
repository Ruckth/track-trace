/** What was agreed about an issue in a LINE chat. Pure: no network, no database. */

export type AgreedPoint = { text: string; wish: boolean };

/** Any number may be a date or an amount. Thai digits count too. */
const NUMBER = /\p{Nd}/u;
const MONEY = /[฿$€£¥]|(?<![a-z])(baht|thb|usd|eur|dollars?|euros?|pounds?|bucks?|quid|grand|satang|cents?|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|dozens?|price[ds]?|pricing|costs?|fees?|charge[ds]?|free|money|budget|deposit|discount|refund(s|ed)?)(?![a-z])/i;
/** Thai number words from ten up, and money. "เรียบร้อย" is done, "สัมพันธ์" a relation and "น้ำเงิน" blue. */
const THAI_MONEY = /สิบ|(?<!เรียบ)ร้อย|พัน(?!ธ)|หมื่น|แสน|ล้าน|บาท|(?<![\u0E00-\u0E7F])บ\.|สตางค์|ดอลล่?าร์|ยูโร|ราคา|(?<!น้ำ)เงิน|ฟรี|มัดจำ|ส่วนลด|ค่าบริการ|ค่าใช้จ่าย|ค่าแรง|ตังค์|คิดเพิ่ม|เก็บเพิ่ม|จ่ายเพิ่ม|เสียเพิ่ม/;
const TIME = /(?<![a-z])((mon|tues|wednes|thurs|fri|satur|sun)days?|mon|tue|tues|wed|weds|thu|thur|thurs|fri|january|february|march|april|june|july|august|september|october|november|december|jan|feb|apr|jun|jul|aug|sep|sept|oct|nov|dec|today|tonight|tonite|tomorrow|tmr|tmrw|tmw|yesterday|weekends?|weekly|weeks?|wks?|months?|monthly|quarter|fortnight|years?|yearly|annual(ly)?|days?|daily|hours?|hrs?|minutes?|mins?|date|deadline|morning|noon|midday|lunchtime|afternoon|evening|night|overnight|midnight|o'?clock|pm|soon|asap|eod|eow|christmas|xmas|easter|songkran|new year|halloween|valentine'?s?|ramadan|diwali|loy ?krathong|holidays?)(?![a-z])/i;
/** "may", "sat" and "sun" are also ordinary words, so they count after a word of time or with a capital. */
const AFTER = /(?<![a-z])(on|in|by|before|after|until|till|since|next|last|every|early|mid|late|end of)[\s-]+(may|sat|sun)(?![a-z])/i;
const CAPITAL = /(?<![A-Za-z])(May|MAY|Sat|SAT|Sun|SUN)(?![A-Za-z])/;
/** Days also without "วัน", times of day and holidays. */
const THAI_TIME = /จันทร์|อังคาร|พุธ|พฤหัส|ศุกร์|เสาร์|อาทิตย์|วัน(ที่|นี้|ทำการ|หยุด|พระ)|(หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|กี่)\s*วัน|พรุ่ง|พน\.|มะรืน|เมื่อวาน|เมื่อคืน|สัปดาห์|เดือน|ปี(หน้า|นี้|ใหม่)|สิ้นปี|ต้นปี|กลางปี|ปลายปี|ชั่วโมง|นาที|โมง|ทุ่ม|เที่ยง|บ่าย|เช้า|ค่ำ|ดึก|คืนนี้|กลางคืน|(ตอน|ช่วง|ก่อน|ภายใน)(สาย|เย็น|คืน)|เย็น(นี้|วัน|พรุ่ง)|ตี\s?(หนึ่ง|สอง|สาม|สี่|ห้า)|นาฬิกา|สงกรานต์|คริสต์?มาส|ตรุษจีน|ลอยกระทง|เข้าพรรษา|ออกพรรษา|ฮาโลวีน|วาเลนไทน์|หยุดยาว|เทศกาล|มกรา|กุมภา|มีนา|เมษา|พฤษภา|มิถุนา|กรกฎา|สิงหา|กันยา|ตุลา|พฤศจิกา|ธันวา|(ม|ก|มี|เม|พ|มิ|ส|ต|ธ)\.(ค|พ|ย)\./;

/**
 * A point with a date, an amount or money in it is the customer's wish, never a planned day, a price or a
 * promise. Code decides this, not the AI, and marks it when in doubt. The number of an issue of the Project,
 * written as the app writes it, is no amount.
 */
export function isWish(point: string, projectKey?: string) {
  const text = projectKey ? point.replace(new RegExp(`(?<![A-Za-z0-9])${projectKey}-\\d{4,}`, "g"), " ") : point;
  return [NUMBER, MONEY, THAI_MONEY, TIME, AFTER, CAPITAL, THAI_TIME].some(sign => sign.test(text));
}

export const agreedPoints = (points: string[], projectKey?: string): AgreedPoint[] => points.map(text => ({ text, wish: isWish(text, projectKey) }));
