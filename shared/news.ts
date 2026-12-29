/** "Monday 4 January", "วันจันทร์ที่ 4 มกราคม": the day a piece of news starts. */
export const longDay = (day: number, locale: "en" | "th") => new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-GB",
  { timeZone: "Asia/Bangkok", weekday: "long", day: "numeric", month: "long" }).format(day).replace(",", "");
