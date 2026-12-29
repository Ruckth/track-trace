/**
 * What the LINE bot says in a customer's chat, and how it looks there. Customers
 * read "issue" (Thai "เรื่อง"), never "Ticket". Pure: no network, no database.
 */
import { declinedClose } from "./request";
import type { AgreedPoint } from "./agreement";
import { ASK_UNSURE, optionLabel, type AskQuestion } from "./customer-asks";
import type { LinePeriod } from "./line-choice";
import type { Closing } from "./ticket-closing";
import { longDay } from "./news";

export type LineLocale = "th" | "en";
type Action = { type: "postback"; label: string; data: string; displayText: string } | { type: "uri"; label: string; uri: string };
type Part =
  | { type: "image"; url: string; size: "full"; aspectRatio: string; aspectMode: "fit"; margin?: "md"; flex?: number; action?: Action }
  | { type: "text"; text: string; wrap?: true; size?: "xs" | "sm" | "md"; weight?: "bold"; color?: string; align?: "center"; margin?: "sm" | "md"; action?: Action }
  | { type: "box"; layout: "vertical" | "horizontal"; contents: Part[]; spacing?: "sm"; margin?: "md"; flex?: number;
    borderWidth?: "1px"; borderColor?: string; cornerRadius?: "8px"; paddingAll?: "10px"; justifyContent?: "center"; action?: Action };
export type LineMessage =
  | { type: "text"; text: string }
  | { type: "flex"; altText: string; contents: { type: "bubble"; body: Part } };

/** LINE takes at most this many messages in one request, and counts the request once for each person in the chat. */
export const LINE_MESSAGES = 5;
export const LINE_TEXT = 5_000;
const ALT_TEXT = 400;
const LABEL = 40;
const DISPLAY = 300;

/** The day an issue will be ready. */
const enPlanned = {
  plannedFor: (day: string) => `Planned for ${day}.`, plannedHint: "If that changes, I’ll write here.",
  newDay: (day: string) => `New day: ${day}.`, why: (reason: string) => `Why: ${reason}`,
  noDayNow: "No day is set right now.", noDay: "No day is set yet.", toldTeam: "I’ve told the team.",
  dayPassed: (day: string) => `It was planned for ${day}. No new day is set yet.`, listDay: (day: string) => `planned for ${day}`,
};
/** Pictures, guides and prices. */
const enPictures = { priceReady: "We have a price for you", priceAccepted: "Price accepted. We’ll start." };
/** What goes with an issue the bot opened: its files, and whether work can go on. */
const enNewIssue = {
  canWork: "Can you still work?", workYes: "Yes", workNo: "No",
  workNoted: "Noted, thank you.", workTold: "Thank you. We’ve told the team.",
  fileLeftOut: "We couldn’t add all of your files to it.",
};
/** Catch me up, and replies to the bot. */
const enStory = {
  thisWeek: (days: string) => `This week, ${days}`, lastWeek: (days: string) => `Last week, ${days}`,
  quietThisWeek: "No news for this week.", quietLastWeek: "No news for last week.",
  added: "Added to this issue.",
  writeNumber: "Which issue? Write its number too, or reply to that issue’s own message.",
  openAgain: "This issue is closed. Open it again?", openYes: "Yes, open it", openNo: "No", staysClosed: "OK, it stays closed.",
  started: "We started", asked: (title: string) => `We asked: ${title}`, askedSomething: "We asked a question",
  answered: "Question answered", openedAgain: "Opened again",
};
/** The bot answers by itself (docs/line-bots.md): the chat is told, and what it says to what it read. */
const enWords = {
  ownWords: "You can now write to me in your own words: tag me or reply to me. An AI sorts what is sent to me. I still read only messages that tag me or reply to me, and files sent with them.",
  ownWordsAlone: "You can now write to me in your own words. An AI sorts what you send me here.",
  sentToTeam: "Sent to our team.", passed: "I’ve passed this to the team.", notPassed: "I couldn’t pass this on. Please contact the team directly.",
  today: (day: string) => `Today, ${day}`, thisMonth: (days: string) => `This month, ${days}`,
  quietToday: "No news for today.", quietThisMonth: "No news for this month.",
};
/** Ready answers: what the chat reads when somebody asks how to do something. */
const enAnswers = {
  askedTeam: "I’ve asked the team.", fullGuide: "See the full guide", thatHelped: "That helped", stillStuck: "Still stuck",
  glad: "Good to hear.", gladWorking: "Good. We’ll keep working on it.", stuckTold: "OK, I’ve told the team.",
  stuckAfter: (question: string) => `Still stuck after: ${question}`,
  writeItAgain: "Please write it again and tag me, so the team can help.",
};
/** A problem that came back, and what was agreed. */
const enAgain = {
  sameAs: (issue: string, day: string) => `Is it the same as ${issue}, fixed on ${day}?`, sameYes: "Yes, the same", sameNo: "No, something new",
  openWithLast: "Open again. The team can see what was done last time.",
  rightQuestion: "Did I get this right?", right: "Right", notRight: "Not right",
  writtenDown: "Written down.", writeAgain: "OK. Write it again in your words.", wish: "customer’s wish",
  agreedBy: (day: string, name: string) => name ? `Agreed on ${day}, confirmed by ${name}:` : `Agreed on ${day}, confirmed in this chat:`,
  nothingAgreed: "Nothing is written down for this issue yet.",
  takenBack: (day: string) => `The team took back what was written down on ${day}.`,
};
/** The monthly report is ready. */
const enReport = {
  reportReady: (month: string) => `Your ${month} report is ready`,
  reportNumbers: (fixed: number, open: number, usual: string) => `Fixed: ${fixed}\nOpen at month end: ${open}\nUsual fix time: ${usual}`,
};
/** What a person marked as Team reads when they tap. */
const enTeam = { forCustomer: "This one is for the customer." };
const en = {
  ...enTeam,
  ...enAnswers,
  ...enPlanned,
  ...enStory,
  ...enWords,
  ...enAgain,
  ...enReport,
  ...enPictures,
  ...enNewIssue,
  working: "We’re on it", waiting: "Your turn", sent: "Sent", done: "Fixed", notGoing: "Not going ahead",
  isItFixed: "We fixed this. Does it work now?", fixedYes: "Yes, it works", fixedNo: "Not yet",
  yes: "Yes", no: "No", unsure: "Not sure",
  answer: "Answer", open: "Open", questions: (count: number) => count === 1 ? "1 question" : `${count} questions`,
  files: (count: number) => count === 1 ? "1 file" : `${count} files`, page: "Page",
  saved: (label: string) => `Saved: ${label}`, thanks: "Thanks! This issue is closed.", keepGoing: "OK, we’ll keep working on it.",
  closed: "This question is closed.", answeredElsewhere: "This was already answered in the app.",
  openIssues: (count: number) => count === 1 ? "1 open issue" : `${count} open issues`, more: (count: number) => `${count} more`, none: "No open issues.",
  // News for many groups.
  worksAgain: "It works again. You don’t need to do anything.", nextNews: (time: string) => `Next news at ${time}.`,
  newsFrom: (day: string) => `From ${day}`, fixedIn: (version: string) => `Fixed in version ${version}`,
  hello: "Hi! Our team will approve this chat soon. Then news about your issues comes here.\n\nTo see what is open, tag me and write “status”.\n\nI read only messages that tag me or reply to me, and files sent with them.",
  // What we fixed
  problem: "Problem", changed: "Changed", todo: "For you to do", worksNow: "Does it work now?",
};
const thPlanned: typeof enPlanned = {
  plannedFor: day => `กำหนดเสร็จ ${day}`, plannedHint: "ถ้าเลื่อนจะแจ้งที่นี่",
  newDay: day => `เลื่อนเป็น ${day}`, why: reason => `เหตุผล: ${reason}`,
  noDayNow: "ตอนนี้ยังไม่มีกำหนดวันเสร็จ", noDay: "ยังไม่ได้กำหนดวันเสร็จ", toldTeam: "แจ้งทีมแล้ว",
  dayPassed: day => `เดิมกำหนดเสร็จ ${day} ยังไม่มีวันใหม่`, listDay: day => `กำหนดเสร็จ ${day}`,
};
const thPictures: typeof enPictures = { priceReady: "มีราคาให้คุณดูแล้ว", priceAccepted: "ยืนยันราคาแล้ว ทีมจะเริ่มทำ" };
const thNewIssue: typeof enNewIssue = {
  canWork: "ยังทำงานต่อได้อยู่ไหม", workYes: "ได้", workNo: "ไม่ได้",
  workNoted: "รับทราบ ขอบคุณ", workTold: "ขอบคุณ แจ้งทีมแล้ว",
  fileLeftOut: "มีบางไฟล์ที่ใส่ในเรื่องนี้ไม่ได้",
};
const thStory: typeof enStory = {
  thisWeek: days => `สัปดาห์นี้ ${days}`, lastWeek: days => `สัปดาห์ที่แล้ว ${days}`,
  quietThisWeek: "สัปดาห์นี้ยังไม่มีความคืบหน้า", quietLastWeek: "สัปดาห์ที่แล้วไม่มีความคืบหน้า",
  added: "เพิ่มลงในเรื่องนี้แล้ว",
  writeNumber: "เรื่องไหน พิมพ์เลขเรื่องมาด้วย หรือตอบกลับข้อความของเรื่องนั้น",
  openAgain: "เรื่องนี้ปิดแล้ว จะเปิดใหม่ไหม", openYes: "เปิดใหม่", openNo: "ไม่ต้อง", staysClosed: "รับทราบ ยังปิดเรื่องไว้",
  started: "ทีมเริ่มดูแล", asked: title => `ทีมถาม: ${title}`, askedSomething: "ทีมส่งคำถามมา",
  answered: "ตอบคำถามแล้ว", openedAgain: "เปิดเรื่องอีกครั้ง",
};
const thWords: typeof enWords = {
  ownWords: "ต่อไปนี้พิมพ์ถึงบอตด้วยคำพูดของคุณเองได้ แท็กบอตหรือตอบกลับบอต จะมี AI ช่วยแยกข้อความที่ส่งถึงบอต บอตยังอ่านเฉพาะข้อความที่แท็กถึงบอตหรือตอบกลับบอต และไฟล์ที่ส่งมาด้วยกัน",
  ownWordsAlone: "ต่อไปนี้พิมพ์ถึงบอตด้วยคำพูดของคุณเองได้ จะมี AI ช่วยแยกข้อความที่คุณส่งมาที่นี่",
  sentToTeam: "ส่งให้ทีมแล้ว", passed: "ส่งต่อให้ทีมแล้ว", notPassed: "ส่งต่อให้ทีมไม่ได้ กรุณาติดต่อทีมโดยตรง",
  today: day => `วันนี้ ${day}`, thisMonth: days => `เดือนนี้ ${days}`,
  quietToday: "วันนี้ยังไม่มีความคืบหน้า", quietThisMonth: "เดือนนี้ยังไม่มีความคืบหน้า",
};
const thAnswers: typeof enAnswers = {
  askedTeam: "ถามทีมให้แล้ว", fullGuide: "ดูคู่มือทั้งหมด", thatHelped: "ใช้ได้แล้ว", stillStuck: "ยังติดอยู่",
  glad: "ดีเลย", gladWorking: "ดีเลย ทีมจะดูแลเรื่องนี้ต่อ", stuckTold: "รับทราบ แจ้งทีมแล้ว",
  stuckAfter: question => `ลองแล้วยังติดอยู่: ${question}`,
  writeItAgain: "ช่วยแท็กบอตแล้วพิมพ์มาอีกครั้ง ทีมจะได้ช่วยดู",
};
const thAgain: typeof enAgain = {
  sameAs: (issue, day) => `ใช่เรื่องเดียวกับ ${issue} ที่แก้ไขเมื่อ ${day} ไหม`, sameYes: "ใช่ เรื่องเดิม", sameNo: "ไม่ใช่ เรื่องใหม่",
  openWithLast: "เปิดเรื่องอีกครั้งแล้ว ทีมเห็นว่าครั้งก่อนแก้อย่างไร",
  rightQuestion: "สรุปแบบนี้ถูกไหม", right: "ถูกต้อง", notRight: "ไม่ถูก",
  writtenDown: "จดไว้แล้ว", writeAgain: "ได้ ช่วยพิมพ์ใหม่ด้วยคำพูดของคุณเอง", wish: "ความต้องการของลูกค้า",
  agreedBy: (day, name) => name ? `ตกลงกันเมื่อ ${day} ยืนยันโดย ${name}` : `ตกลงกันเมื่อ ${day} ยืนยันในแชตนี้`,
  nothingAgreed: "ยังไม่มีอะไรจดไว้สำหรับเรื่องนี้",
  takenBack: day => `ทีมยกเลิกสิ่งที่จดไว้เมื่อ ${day}`,
};
const thReport: typeof enReport = {
  reportReady: month => `สรุปประจำเดือน${month}พร้อมแล้ว`,
  reportNumbers: (fixed, open, usual) => `แก้ไขแล้ว: ${fixed} เรื่อง\nค้างเมื่อสิ้นเดือน: ${open} เรื่อง\nเวลาแก้โดยทั่วไป: ${usual}`,
};
const thTeam: typeof enTeam = { forCustomer: "ปุ่มนี้ให้ลูกค้าเป็นคนกด" };
const th: typeof en = {
  ...thTeam,
  ...thAnswers,
  ...thPlanned,
  ...thStory,
  ...thWords,
  ...thAgain,
  ...thReport,
  ...thPictures,
  ...thNewIssue,
  working: "ทีมกำลังดูแล", waiting: "รอคุณตอบ", sent: "ส่งแล้ว", done: "แก้ไขแล้ว", notGoing: "ไม่ได้ทำต่อ",
  isItFixed: "ทีมแก้ไขแล้ว ใช้ได้แล้วไหม", fixedYes: "ได้แล้ว", fixedNo: "ยังไม่ได้",
  yes: "ใช่", no: "ไม่ใช่", unsure: "ไม่แน่ใจ",
  answer: "ตอบ", open: "เปิดดู", questions: count => `${count} คำถาม`,
  files: count => `${count} ไฟล์`, page: "หน้าเอกสาร",
  saved: label => `บันทึกคำตอบแล้ว: ${label}`, thanks: "ขอบคุณ ปิดเรื่องนี้แล้ว", keepGoing: "รับทราบ ทีมจะดูต่อให้",
  closed: "คำถามนี้ปิดแล้ว", answeredElsewhere: "คำถามนี้มีคนตอบในแอปแล้ว",
  openIssues: count => `ยังไม่เสร็จ ${count} เรื่อง`, more: count => `อีก ${count} เรื่อง`, none: "ไม่มีเรื่องค้าง",
  worksAgain: "ใช้งานได้ตามปกติแล้ว ไม่ต้องทำอะไรเพิ่ม", nextNews: time => `จะแจ้งอีกครั้ง ${time} น.`,
  newsFrom: day => `ตั้งแต่${day}`, fixedIn: version => `แก้ไขแล้วในเวอร์ชัน ${version}`,
  hello: "สวัสดี ทีมงานจะอนุมัติแชตนี้เร็ว ๆ นี้ จากนั้นข่าวของเรื่องที่แจ้งจะมาที่นี่\n\nถ้าอยากดูเรื่องที่ยังไม่เสร็จ ให้แท็กบอตแล้วพิมพ์ “สถานะ”\n\nบอตอ่านเฉพาะข้อความที่แท็กถึงบอตหรือตอบกลับบอต และไฟล์ที่ส่งมาด้วยกัน",
  // What we fixed
  problem: "ปัญหา", changed: "สิ่งที่แก้", todo: "สิ่งที่คุณต้องทำ", worksNow: "ใช้ได้แล้วไหม",
};
export const lineTexts = { en, th };
export type LineTexts = typeof en;

/** What a status means to the customer. Two of ours are the same news to them. */
export type LineStatus = "sent" | "working" | "waiting" | "done";
export const lineStatus = (status: "new" | "acknowledged" | "in_progress" | "waiting" | "done"): LineStatus =>
  status === "new" ? "sent" : status === "acknowledged" || status === "in_progress" ? "working" : status;

/** The word for where an issue stands. A Request closed after the customer's no was not fixed. */
export const statusWord = (texts: LineTexts, ticket: Parameters<typeof declinedClose>[0] & { status: Parameters<typeof lineStatus>[0] }) =>
  declinedClose(ticket) ? texts.notGoing : texts[lineStatus(ticket.status)];

const cut = (text: string, length: number) => {
  const characters = Array.from(text);
  return characters.length <= length ? text : `${characters.slice(0, length - 1).join("")}…`;
};

export const textMessage = (text: string): LineMessage => ({ type: "text",
  text: text.length <= LINE_TEXT ? text : `${text.slice(0, LINE_TEXT - 1).replace(/[\uD800-\uDBFF]$/, "")}…` });
const amount = /[0-9๐-๙]|ร้อย|พัน|หมื่น|แสน|ล้าน|\b(?:hundred|thousand|million)\b/i;
// "The pound key" is a button.
const coins = String.raw`(?<![a-z])(?:baht|thb|usd|eur|gbp|jpy|cny|sgd|dollars?|euros?|pounds?(?!\s*(?:key|sign|symbol|button))|yen|yuan|satang)(?![a-z])`;
const thaiCoins = "บาท|สตางค์|ดอลลาร์|ยูโร|เยน|หยวน";
const currency = new RegExp(String.raw`[฿$€£¥]|${thaiCoins}|[0-9๐-๙]\s*(?:บ\.|\.-)|${coins}`, "i");
const tens = "ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety";
const units = "one|two|three|four|five|six|seven|eight|nine", thaiUnits = "หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า";
// A number written as a word counts only right beside the money: "one receipt" is no price.
const spelled = new RegExp(String.raw`(?:\b(?:${units}|${tens})[\s-]*${coins}|(?:${thaiUnits}|เอ็ด|สิบ)\s*(?:${thaiCoins}))`, "i");
// Beside a price word no currency is needed. One digit alone may be a button, as "Price 2" on a till.
const priced = new RegExp(String.raw`(?:ราคา|ค่าบริการ|ค่าธรรมเนียม|ค่าใช้จ่าย|(?<![a-z])(?:price[sd]?|costs?|fees?))(?:\s*(?:คือ|อยู่ที่|เพียง|แค่|ละ|is|of|only|[:=])){0,2}\s*(?:[0-9๐-๙][0-9๐-๙,]|(?:${thaiUnits}|ยี่)?(?:สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน)|(?:(?:${units})[\s-]*)?(?:${tens}|hundred|thousand|million)\b)`, "i");
/** An amount with a currency, or beside a price word. No price goes into a LINE message, so such a title stays in the app. */
export const namesMoney = (words: string) => amount.test(words) && currency.test(words) || spelled.test(words) || priced.test(words);
/** The first line of anything about one issue. */
export const heading = (issue: { reference: string; title: string }) =>
  namesMoney(issue.title) ? issue.reference : `${issue.reference} ${cut(issue.title, 80)}`;

const GREY = "#6B7280", INK = "#111111", GREEN = "#047857", LINE = "#D1D5DB";
const small = (text: string): Part => ({ type: "text", text, size: "xs", color: GREY, wrap: true });
const strong = (text: string, color = INK): Part => ({ type: "text", text, size: "md", weight: "bold", color, wrap: true, margin: "sm" });
/** LINE's own buttons cut long words off, so a button here is a box whose words can wrap. */
const button = (text: string, action: Action, hint?: string, centered = false): Part => ({
  type: "box", layout: "vertical", borderWidth: "1px", borderColor: LINE, cornerRadius: "8px", paddingAll: "10px", action,
  ...(centered ? { flex: 1, justifyContent: "center" as const } : {}),
  contents: [{ type: "text", text, size: "sm", color: INK, wrap: true, ...(centered ? { align: "center" as const } : {}) }, ...(hint ? [small(hint)] : [])],
});
const bubble = (altText: string, contents: Part[]): LineMessage =>
  ({ type: "flex", altText: cut(altText, ALT_TEXT), contents: { type: "bubble", body: { type: "box", layout: "vertical", contents } } });

/** What a button sends back. The server checks that the chat may use it. */
export type LineTap = { kind: "ask"; id: string; version: number; choice: string } | { kind: "fixed"; id: string; fixed: boolean }
  | { kind: "reopen"; id: string; open: boolean } | { kind: "agree"; id: string; right: boolean } | { kind: "work"; id: string; works: boolean }
  /** Under a ready answer. `version` names the sending, so an old button cannot speak for a later one. */
  | { kind: "help"; id: string; version: number; helped: boolean };
const tapData = (tap: LineTap) => tap.kind === "ask" ? `1|ask|${tap.id}|${tap.version}|${tap.choice}`
  : tap.kind === "help" ? `1|help|${tap.id}|${tap.version}|${tap.helped ? "yes" : "no"}`
  : `1|${tap.kind}|${tap.id}|${(tap.kind === "fixed" ? tap.fixed : tap.kind === "reopen" ? tap.open : tap.kind === "agree" ? tap.right : tap.works) ? "yes" : "no"}`;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function readTap(data: string): LineTap | undefined {
  const [version, kind, id, ...rest] = data.split("|");
  if (version !== "1" || !ID.test(id ?? "")) return undefined;
  if (kind === "ask" && rest.length === 2 && /^\d{1,15}$/.test(rest[0]) && ID.test(rest[1])) return { kind, id, version: Number(rest[0]), choice: rest[1] };
  if (kind === "help" && rest.length === 2 && /^\d{1,15}$/.test(rest[0]) && (rest[1] === "yes" || rest[1] === "no")) return { kind, id, version: Number(rest[0]), helped: rest[1] === "yes" };
  if ((kind === "fixed" || kind === "reopen" || kind === "agree" || kind === "work") && rest.length === 1 && (rest[0] === "yes" || rest[0] === "no")) {
    const yes = rest[0] === "yes";
    return kind === "fixed" ? { kind, id, fixed: yes } : kind === "reopen" ? { kind, id, open: yes } : kind === "agree" ? { kind, id, right: yes } : { kind, id, works: yes };
  }
  return undefined;
}

type Issue = { reference: string; title: string };
/** The tap shows in the chat as a message, so everyone sees who answered what. */
const tapAction = (issue: Issue, label: string, tap: LineTap): Action =>
  ({ type: "postback", label: cut(label, LABEL), data: tapData(tap), displayText: cut(`${issue.reference} · ${label}`, DISPLAY) });

/** One question whose answer is one of the choices: the only kind a tap can answer. */
export const tappable = (questions: AskQuestion[]) => questions.length === 1 && questions[0].answer === "one" ? questions[0] : undefined;
export const choiceName = (question: AskQuestion, choice: string, texts: LineTexts) => {
  const option = question.options.find(item => item.id === choice);
  return option ? optionLabel(option, texts) : choice === ASK_UNSURE ? texts.unsure : undefined;
};

/** A button that opens the app or a page. */
const opener = (label: string, uri: string | undefined): Part[] =>
  uri ? [{ type: "box", layout: "vertical", margin: "md", contents: [button(label, { type: "uri", label, uri }, undefined, true)] }] : [];

/** An open copy of a picture somebody chose (shared/chat-picture.ts). */
export type ChatImage = { url: string; width: number; height: number };
/** Phone screens stand side by side; anything wider gets the whole width. Nothing is cut off. */
function pictureParts(pictures: ChatImage[], action?: (picture: ChatImage) => Action): Part[] {
  if (!pictures.length) return [];
  const beside = pictures.length > 1 && pictures.every(picture => picture.height > picture.width);
  const image = ({ url, width, height }: ChatImage, index: number): Part => ({
    type: "image", url, size: "full", aspectRatio: `${width}:${Math.min(height, beside ? width * 3 : Math.round(width * 4 / 3))}`, aspectMode: "fit",
    ...(beside ? { flex: 1 } : index ? { margin: "md" as const } : {}), ...(action ? { action: action({ url, width, height }) } : {}),
  });
  return [{ type: "box", layout: beside ? "horizontal" : "vertical", margin: "md", ...(beside ? { spacing: "sm" as const } : {}), contents: pictures.map(image) }];
}

/** The one picture of a piece of news, under its words. */
export const newsPicture = (alt: string, picture: ChatImage): LineMessage =>
  bubble(alt, pictureParts([picture], shown => ({ type: "uri", label: "Open", uri: shown.url })));

/** A shared page: its title, up to three of its pictures and Open. */
export function pageMessage(texts: LineTexts, issue: Issue, title: string, pictures: ChatImage[], link: string): LineMessage {
  return bubble(`${issue.reference} · ${title}`, [small(heading(issue)), strong(title),
    ...pictureParts(pictures, () => ({ type: "uri", label: texts.open, uri: link })), ...opener(texts.open, link)]);
}

/**
 * Anything about a page with a price. Everyone in the chat reads along, so neither the
 * amount nor any word of the page is here: its owner opens it signed in.
 */
export function priceMessage(texts: LineTexts, issue: Issue, link?: string): LineMessage {
  return bubble(`${issue.reference} · ${texts.priceReady}`, [small(heading(issue)), strong(texts.priceReady), ...opener(texts.open, link)]);
}

/** A question that names an amount. The chat hears that there is one, and it is read and answered in the app. */
export function askedMessage(texts: LineTexts, issue: Issue, link?: string): LineMessage {
  return bubble(`${issue.reference} · ${texts.askedSomething}`, [small(heading(issue)), strong(texts.askedSomething), ...opener(texts.answer, link)]);
}

export function askMessage(texts: LineTexts, issue: Issue, ask: { id: string; sentAt: number; title: string; questions: AskQuestion[] }, link?: string): LineMessage {
  const question = tappable(ask.questions), head = small(heading(issue)), count = texts.questions(ask.questions.length);
  if (!question) return bubble(`${issue.reference} · ${ask.title}`, [head, strong(ask.title), small(count), ...opener(texts.answer, link)]);
  const tap = (choice: string) => tapAction(issue, choiceName(question, choice, texts)!, { kind: "ask", id: ask.id, version: ask.sentAt, choice });
  // Two short answers stand side by side.
  const pair = question.options.length === 2 && question.options.every(option => !option.hint && optionLabel(option, texts).length <= 12);
  const options = question.options.map(option => button(optionLabel(option, texts), tap(option.id), option.hint, pair));
  const pictured = question.case !== undefined || question.options.some(option => option.example);
  return bubble(`${issue.reference} · ${question.prompt}`, [
    head, strong(question.prompt), ...(question.case?.kind === "text" ? [small(question.case.text)] : []),
    { type: "box", layout: pair ? "horizontal" : "vertical", spacing: "sm", margin: "md", contents: options },
    { type: "text", text: texts.unsure, size: "sm", color: GREY, align: "center", margin: "md", action: tap(ASK_UNSURE) },
    ...(pictured && link ? [{ type: "text" as const, text: texts.open, size: "sm" as const, color: GREY, align: "center" as const, margin: "md" as const, action: { type: "uri" as const, label: texts.open, uri: link } }] : []),
  ]);
}

/**
 * Sent once an issue is fixed, with what was fixed when somebody wrote it down.
 * `eventId` names this fix, so an old button cannot speak for a later one.
 * Without it nobody is asked whether it works.
 */
export function fixedMessage(texts: LineTexts, issue: Issue, eventId?: string, closing?: Closing, pictures: ChatImage[] = [], version?: string): LineMessage {
  const tap = (fixed: boolean) => { const label = fixed ? texts.fixedYes : texts.fixedNo; return button(label, tapAction(issue, label, { kind: "fixed", id: eventId!, fixed }), undefined, true); };
  const lines: Part[] = closing ? [strong(texts.done, GREEN), ...(["problem", "changed", "todo"] as const).flatMap((key): Part[] => closing[key]
    ? [{ type: "box", layout: "vertical", margin: "md", contents: [small(texts[key]), { type: "text", text: closing[key], size: "sm", color: INK, wrap: true }] }] : [])] : [];
  const question: Part[] = eventId ? [closing ? { ...strong(texts.worksNow), margin: "md" } : strong(texts.isItFixed, GREEN),
    { type: "box", layout: "horizontal", spacing: "sm", margin: "md", contents: [tap(true), tap(false)] }] : [];
  // A tap on a photo shows it large.
  const photos = pictureParts(pictures, picture => ({ type: "uri", label: texts.open, uri: picture.url }));
  return bubble(`${issue.reference} · ${closing ? `${texts.done}: ${closing.changed}` : texts.isItFixed}`, [small(heading(issue)), ...lines,
    ...(version ? [{ ...small(texts.fixedIn(version)), margin: "md" as const }] : []), ...photos, ...question]);
}

/** `day`: already in words. Left out when none is set, or it has passed. */
export function openIssues(texts: LineTexts, issues: (Issue & { status: LineStatus; day?: string })[], total: number): LineMessage {
  if (!total) return textMessage(texts.none);
  return textMessage([texts.openIssues(total), ...issues.map(issue => `${heading(issue)}\n${texts[issue.status]}${issue.day ? ` · ${texts.listDay(issue.day)}` : ""}`), ...(total > issues.length ? [texts.more(total - issues.length)] : [])].join("\n\n"));
}

/** A new day, or one the chat heard about that moved. */
export const plannedNews = (texts: LineTexts, day: string, moved: boolean, reason?: string) =>
  !moved ? `${texts.plannedFor(day)} ${texts.plannedHint}` : reason ? `${texts.newDay(day)}\n${texts.why(reason)}` : texts.newDay(day);

/** The answer about one issue somebody asked "when?" about. `day` is in words; `told`: the team hears that somebody asked. */
export function whenAnswer(texts: LineTexts, issue: { done: boolean; day?: string; passed?: boolean; told: boolean; declined?: boolean }) {
  if (issue.done) return issue.declined ? texts.notGoing : texts.done;
  if (issue.day && !issue.passed) return `${texts.plannedFor(issue.day)} ${texts.plannedHint}`;
  return [issue.day ? texts.dayPassed(issue.day) : texts.noDay, issue.told ? texts.toldTeam : ""].filter(Boolean).join(" ");
}

/** The open issues and their days, for "when?" without a number. */
export function whenList(texts: LineTexts, issues: (Issue & { day?: string; passed?: boolean })[], total: number, told: boolean): LineMessage {
  if (!total) return textMessage(texts.none);
  const lines = issues.map(issue => `${heading(issue)}\n${!issue.day ? texts.noDay : issue.passed ? texts.dayPassed(issue.day) : texts.plannedFor(issue.day)}`);
  return textMessage([...lines, ...(total > issues.length ? [texts.more(total - issues.length)] : []), ...(told ? [texts.toldTeam] : [])].join("\n\n"));
}

const commands = new Set(["", "status", "open", "list", "help", "whats open", "what is open", "สถานะ", "เช็คสถานะ", "เช็กสถานะ", "มีอะไรค้าง", "มีอะไรค้างบ้าง", "ค้างอะไรบ้าง", "เรื่องค้าง"]);
const plain = (text: string) => text.toLowerCase().replace(/[?!.,’'"“”]/g, "").replace(/\s+/g, " ").trim();
/** Somebody asks the bot what is open. Tagging it without words asks the same. */
export const asksWhatIsOpen = (text: string) => commands.has(plain(text));

const whenWords = new Set([
  "when", "when ready", "ready when", "when is it ready", "when will it be ready", "when will it be done", "when is ready", "when will be ready", "when will be done",
  "eta", "any eta", "when is it done", "when is done", "when is it fixed", "when will it be fixed", "when is fixed", "when will be fixed",
  "วันไหน", "ได้วันไหน", "จะได้วันไหน", "ได้เมื่อไร", "ได้เมื่อไหร่", "จะได้เมื่อไร", "จะได้เมื่อไหร่", "เมื่อไรได้", "เมื่อไหร่ได้", "เมื่อไรจะได้", "เมื่อไหร่จะได้",
  "เมื่อไร", "เมื่อไหร่", "เสร็จเมื่อไร", "เสร็จเมื่อไหร่", "จะเสร็จเมื่อไร", "จะเสร็จเมื่อไหร่", "เมื่อไรเสร็จ", "เมื่อไหร่เสร็จ", "เมื่อไรจะเสร็จ", "เมื่อไหร่จะเสร็จ", "เสร็จวันไหน", "จะเสร็จวันไหน",
]);
/** Issue numbers as somebody wrote them: `POS-7`. */
export const writtenReferences = (text: string): string[] => text.match(/(?<![A-Za-z0-9])[A-Za-z][A-Za-z0-9]{1,9}-\d{1,9}(?!\d)/g) ?? [];
/** One of these fixed requests, about one issue or none. `reference` is the number as written, upper case. */
function request(text: string, known: Set<string>): { reference?: string } | undefined {
  const references = writtenReferences(text);
  if (references.length > 1) return undefined;
  const [written] = references;
  let words = plain(written ? text.replace(written, " ") : text);
  // Politeness at the end asks nothing else.
  words = words.replace(/(\s*(ครับ|คะ|ค่ะ|คับ|จ้า|นะ))+$/, "").replace(/ (please|pls)$/, "");
  return known.has(words.trim()) ? written ? { reference: written.toUpperCase() } : {} : undefined;
}
/** Somebody asks the bot when it is ready, about one issue or all of them. */
export const asksWhen = (text: string) => request(text, whenWords);

const HOUR = 3_600_000, BANGKOK = 7 * HOUR;
/** Nobody hears a status at night: from 21:00 to 8:00 in Bangkok it waits for the morning. */
export function awakeAt(time: number) {
  const local = time + BANGKOK, day = Math.floor(local / (24 * HOUR)) * 24 * HOUR, hour = (local - day) / HOUR;
  return hour < 8 ? day + 8 * HOUR - BANGKOK : hour >= 21 ? day + 32 * HOUR - BANGKOK : time;
}

/** Staff are asked "now or at 8:00" from shortly before nine: the clock their screen goes by can be a minute behind. */
const NEAR_MS = 2 * 60_000;
export const nightNear = (time: number) => awakeAt(time) !== time || awakeAt(time + NEAR_MS) !== time + NEAR_MS;
/** When "at 8:00" goes, for whoever chose it where they were asked. */
export const morningAfter = (time: number) => !nightNear(time) ? time : awakeAt(awakeAt(time) !== time ? time : time + NEAR_MS);

const bangkokDay = (time: number) => Math.floor((time + BANGKOK) / (24 * HOUR));
/** The next time the clock in Bangkok shows `clock` ("14:30"), after `now`. */
export function bangkokClock(clock: string, now: number) {
  const [hours, minutes] = clock.split(":").map(Number);
  const at = bangkokDay(now) * 24 * HOUR - BANGKOK + hours * HOUR + minutes * 60_000;
  return at > now ? at : at + 24 * HOUR;
}
/** News for many groups, as staff wrote it. A promised time for more stands under it, with its day when that is not today. */
export function noticeMessage(locale: LineLocale, words: string, nextAt: number | undefined, now: number,
  { title, startsOn }: { title?: string; startsOn?: number } = {}): LineMessage {
  const head = [title, startsOn === undefined ? undefined : lineTexts[locale].newsFrom(longDay(startsOn, locale))].filter(Boolean).join("\n");
  const text = head ? `${head}\n\n${words}` : words;
  if (nextAt === undefined || nextAt <= now) return textMessage(text);
  const time = new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-GB", {
    timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    ...(bangkokDay(nextAt) === bangkokDay(now) ? {} : { day: "numeric", month: "short" }),
  }).format(nextAt);
  return textMessage(`${text}\n${lineTexts[locale].nextNews(time)}`);
}

// Catch me up, and replies to the bot

const storyWords = new Set(["what happened", "เกิดอะไรขึ้น", "ถึงไหนแล้ว"]);
/** Somebody asks what happened to one issue. */
export const asksStory = (text: string) => request(text, storyWords);
const thisWeek = new Set(["this week", "สัปดาห์นี้", "อาทิตย์นี้"]), lastWeek = new Set(["last week", "สัปดาห์ที่แล้ว", "อาทิตย์ที่แล้ว"]);
/** Somebody asks what happened this week or last week. */
export function asksWeek(text: string) {
  if (writtenReferences(text).length) return undefined;
  return request(text, thisWeek) ? "this" as const : request(text, lastWeek) ? "last" as const : undefined;
}
/** Words that mean the list only when the bot is tagged. As a reply to a message they are about its issue. */
export const looseWords = (text: string) => ["", "open", "list", "help"].includes(plain(text));

/** At most this many issues stand under one heading of a week. */
export const WEEK_LIST = 10;
const periodTexts = {
  today: ["today", "quietToday"], this_week: ["thisWeek", "quietThisWeek"], last_week: ["lastWeek", "quietLastWeek"], this_month: ["thisMonth", "quietThisMonth"],
} as const satisfies Record<LinePeriod, readonly [keyof LineTexts, keyof LineTexts]>;

/** `days`: the period in words. `line`: what was changed. `day`: the planned day in words. */
export function weekMessage(texts: LineTexts, week: {
  period: LinePeriod; days: string; fixed: (Issue & { line?: string })[]; working: (Issue & { day?: string })[]; waiting: Issue[];
}): LineMessage {
  const { period, days, fixed, working, waiting } = week, [title, quiet] = periodTexts[period];
  if (!fixed.length && !working.length && !waiting.length) return textMessage(texts[quiet]);
  const part = <T extends Issue>(name: string, issues: T[], line: (issue: T) => string) => issues.length
    ? [[name, ...issues.slice(0, WEEK_LIST).map(line), ...(issues.length > WEEK_LIST ? [texts.more(issues.length - WEEK_LIST)] : [])].join("\n")] : [];
  return textMessage([
    texts[title](days),
    ...part(texts.done, fixed, issue => `${heading(issue)}${issue.line ? `\n– ${cut(issue.line, 100)}` : ""}`),
    ...part(texts.working, working, issue => `${heading(issue)}${issue.day ? ` · ${texts.listDay(issue.day)}` : ""}`),
    ...part(texts.waiting, waiting, heading),
  ].join("\n\n"));
}

/** A story is no longer than this, not counting its heading. */
export const STORY_LINES = 12;
/** The dated facts about one issue, oldest first. What does not fit is left out from the old end. */
export function storyMessage(issue: Issue, facts: { day: string; lines: string[] }[]): LineMessage {
  const head = heading(issue), kept: string[] = [];
  let lines = 0, length = head.length;
  for (const fact of [...facts].reverse()) {
    const text = `${fact.day} · ${fact.lines.join("\n")}`;
    lines += fact.lines.length;
    length += text.length + 1;
    if (kept.length && (lines > STORY_LINES || length > LINE_TEXT)) break;
    kept.unshift(text);
  }
  return textMessage([head, ...kept].join("\n"));
}

/** Asked when somebody adds words to a closed issue. The words stay on the server; `id` names them. */
export function reopenMessage(texts: LineTexts, issue: Issue, id: string): LineMessage {
  const tap = (open: boolean) => { const label = open ? texts.openYes : texts.openNo; return button(label, tapAction(issue, label, { kind: "reopen", id, open }), undefined, true); };
  return bubble(`${issue.reference} · ${texts.openAgain}`, [small(heading(issue)), strong(texts.openAgain),
    { type: "box", layout: "horizontal", spacing: "sm", margin: "md", contents: [tap(true), tap(false)] }]);
}

/**
 * A ready answer staff tapped Send on: its words, its steps, its page, and two buttons. `id` names the
 * question it answers and `version` this sending of it.
 */
export function readyMessage(texts: LineTexts, ready: {
  issue?: Issue; answer: string; steps: string[]; link?: string; id: string; version: number;
}): LineMessage {
  const { issue, answer, steps, link, id, version } = ready;
  const tap = (helped: boolean) => {
    const label = helped ? texts.thatHelped : texts.stillStuck;
    const data = tapData({ kind: "help", id, version, helped });
    return button(label, { type: "postback", label: cut(label, LABEL), data, displayText: cut(issue ? `${issue.reference} · ${label}` : label, DISPLAY) }, undefined, true);
  };
  return bubble(issue ? `${issue.reference} · ${answer}` : answer, [
    ...(issue ? [small(heading(issue))] : []),
    strong(answer),
    ...steps.map((step, index): Part => ({ type: "text", text: `${index + 1}. ${step}`, size: "sm", color: INK, wrap: true, margin: "sm" })),
    ...(link ? [{ type: "box" as const, layout: "vertical" as const, margin: "md" as const, contents: [button(texts.fullGuide, { type: "uri", label: cut(texts.fullGuide, LABEL), uri: link }, undefined, true)] }] : []),
    { type: "box", layout: "horizontal", spacing: "sm", margin: "md", contents: [tap(true), tap(false)] },
  ]);
}

/** The answer to a new issue that also asks whether work can go on. `note`: something more the chat should know. */
export function workMessage(texts: LineTexts, issue: Issue, id: string, question: string, note?: string): LineMessage {
  const tap = (works: boolean) => { const label = works ? texts.workYes : texts.workNo; return button(label, tapAction(issue, label, { kind: "work", id, works }), undefined, true); };
  return bubble(`${heading(issue)}\n${texts.sentToTeam} ${question}`, [small(heading(issue)), small(texts.sentToTeam), ...(note ? [small(note)] : []), strong(question),
    { type: "box", layout: "horizontal", spacing: "sm", margin: "md", contents: [tap(true), tap(false)] }]);
}

/**
 * Asked when a problem that was fixed seems to be back. The words stay on the server; `id` names them.
 * `changed`: what was done last time, when somebody wrote it down.
 */
export function againMessage(texts: LineTexts, issue: Issue, id: string, day: string, changed?: string): LineMessage {
  const tap = (open: boolean) => { const label = open ? texts.sameYes : texts.sameNo; return button(label, tapAction(issue, label, { kind: "reopen", id, open }), undefined, true); };
  const question = texts.sameAs(heading(issue), day);
  return bubble(question, [{ ...strong(question), margin: undefined }, ...(changed ? [small(`${texts.changed}: ${changed}`)] : []),
    { type: "box", layout: "horizontal", spacing: "sm", margin: "md", contents: [tap(true), tap(false)] }]);
}

/** Nothing counts as agreed before somebody taps "Right". The points wait on the server; `id` names them. */
export function agreeMessage(texts: LineTexts, issue: Issue, id: string, points: AgreedPoint[]): LineMessage {
  const tap = (right: boolean) => { const label = right ? texts.right : texts.notRight; return button(label, tapAction(issue, label, { kind: "agree", id, right }), undefined, true); };
  return bubble(`${issue.reference} · ${texts.rightQuestion}`, [small(heading(issue)), strong(texts.rightQuestion),
    ...points.map((point): Part => ({ type: "box", layout: "vertical", margin: "md", contents: [
      { type: "text", text: `• ${point.text}`, size: "sm", color: INK, wrap: true }, ...(point.wish ? [small(texts.wish)] : []),
    ] })),
    { type: "box", layout: "horizontal", spacing: "sm", margin: "md", contents: [tap(true), tap(false)] }]);
}

/** "What did we agree?", from what was confirmed. `day` is in words; `name` is empty while it is unknown. */
export function agreedMessage(texts: LineTexts, issue: Issue, agreed?: { day: string; name: string; points: AgreedPoint[] }): LineMessage {
  return textMessage([heading(issue), ...(agreed ? [texts.agreedBy(agreed.day, agreed.name),
    ...agreed.points.map(point => `• ${point.text}${point.wish ? ` (${texts.wish})` : ""}`)] : [texts.nothingAgreed])].join("\n"));
}

// Monthly report

/** Three numbers and a way to open it. Nothing about any one issue goes to the chat. `month` and `usual` are in words. */
export function reportMessage(texts: LineTexts, report: { month: string; fixed: number; open: number; usual: string }, link?: string): LineMessage {
  const ready = texts.reportReady(report.month), numbers = texts.reportNumbers(report.fixed, report.open, report.usual);
  if (!link) return textMessage(`${ready}\n${numbers}`);
  return bubble(ready, [strong(ready), small(numbers),
    { type: "box", layout: "vertical", margin: "md", contents: [button(texts.open, { type: "uri", label: texts.open, uri: link }, undefined, true)] }]);
}
