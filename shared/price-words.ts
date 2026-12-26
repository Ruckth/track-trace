/**
 * Prices said without a currency ("4,500 in total", "ราคา ๔๕๐๐"). Only what the AI reads and writes for
 * closing lines goes through this, so dropping too much is fine: a number beside a price word is enough.
 */
import { namesMoney } from "./line-messages";

const number = /\p{Nd}|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|grand|dozen)\b|(?<!เรียบ)(?:หนึ่ง|เอ็ด|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ยี่|ร้อย|พัน|หมื่น|แสน|ล้าน)/iu;
const priceWord = new RegExp([
  String.raw`\b(?:price[sd]?|pricing|total(?:s|led)?|quot(?:e[sd]?|ation)|cost(?:s|ing)?|fees?|charg(?:e[sd]?|ing)|pay(?:s|ing|ments?)?|paid|deposit|discount|amount|budget|invoice[sd]?|bill(?:s|ed|ing)?|rates?|refund(?:s|ed)?|subscription|setup|set-up|monthly|yearly|annually|vat|tax|estimate[sd]?)\b`,
  String.raw`\b(?:per|a|each|every) (?:month|year|day|hour|user|seat)\b|\/\s?(?:mo|month|yr|year)\b`,
  // "ตั้งค่า" is a setting, not a fee.
  "ราคา|รวม|(?<!ตั้ง)ค่า|เรียกเก็บ|เก็บเงิน|คิดเงิน|จ่าย|ชำระ|มัดจำ|ส่วนลด|ยอด|เดือนละ|ปีละ|ต่อเดือน|ต่อปี|งบ|ภาษี|บิล|ใบแจ้งหนี้|โอน|ตังค์|เงิน",
].join("|"), "iu");

/** The text without the lines that may hold a price: an amount with a currency, or a number by a price word, on its line or the next one. */
export function withoutPrices(text: string) {
  const lines = text.split(/[\n\r\u2028\u2029]+/);
  return lines.filter((line, at) => !namesMoney(line)
    && !(number.test(line) && [lines[at - 1], line, lines[at + 1]].some(near => near !== undefined && priceWord.test(near)))).join("\n");
}
