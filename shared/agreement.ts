/** What was agreed about an issue in a LINE chat. Pure: no network, no database. */

export type AgreedPoint = { text: string; wish: boolean };

/** A number of an issue is no amount. */
const REFERENCE = /(?<![A-Za-z0-9])[A-Za-z][A-Za-z0-9]{1,9}-\d+/g;
/** Any other number may be a date or an amount. Thai digits count too. */
const NUMBER = /\p{Nd}/u;
const MONEY = /[฿$€£¥]|(?<![a-z])(baht|thb|usd|eur|dollars?|euros?|pounds?|satang|cents?|hundred|thousand|million|price[ds]?|costs?|fees?|charges?|free|money|deposit|discount|refund(s|ed)?)(?![a-z])|บาท|สตางค์|ดอลลาร์|ยูโร|ราคา|(?<!น้ำ)เงิน|ฟรี|มัดจำ|ส่วนลด|ค่าบริการ|ค่าใช้จ่าย|ค่าแรง|ตังค์/i;
const TIME = /(?<![a-z])((mon|tues|wednes|thurs|fri|satur|sun)days?|mon|tue|tues|wed|thu|thur|thurs|fri|january|february|march|april|june|july|august|september|october|november|december|jan|feb|apr|jun|jul|aug|sep|sept|oct|nov|dec|today|tonight|tomorrow|yesterday|weekend|weekly|weeks?|months?|monthly|years?|days?|daily|hours?|date|deadline|morning|noon|afternoon|evening|midnight|soon|asap)(?![a-z])/i;
const THAI_TIME = /วัน(จันทร์|อังคาร|พุธ|พฤหัส|ศุกร์|เสาร์|อาทิตย์|ที่|นี้|ทำการ)|(จันทร์|อังคาร|พุธ|พฤหัส|ศุกร์|เสาร์|อาทิตย์)(นี้|หน้า)|(หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|กี่)\s*วัน|พรุ่งนี้|มะรืน|เมื่อวาน|สัปดาห์|เดือน|ปีหน้า|สิ้นปี|ชั่วโมง|โมง|ทุ่ม|เที่ยง|มกรา|กุมภา|มีนา|เมษา|พฤษภา|มิถุนา|กรกฎา|สิงหา|กันยา|ตุลา|พฤศจิกา|ธันวา|(ม|ก|มี|เม|พ|มิ|ส|ต|ธ)\.(ค|พ|ย)\./;

/**
 * A point with a date, an amount or money in it is the customer's wish, never a planned day, a price or a
 * promise. Code decides this, not the AI, and marks it when in doubt.
 */
export const isWish = (point: string) =>
  NUMBER.test(point.replace(REFERENCE, " ")) || MONEY.test(point) || TIME.test(point) || THAI_TIME.test(point);

export const agreedPoints = (points: string[]): AgreedPoint[] => points.map(text => ({ text, wish: isWish(text) }));
