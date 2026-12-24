// "Match": two exports in, one checked table out. What is read from a file, what
// stops the command, what travels with the page, and what the page counts.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { decodeText, joinFiles, MatchStop, parseCsv, readMatches, satang } from "../scripts/pages/match";
import { checkPage, readTemplatePage } from "../scripts/ticket/page-template";
import { baht, countMatch } from "../shared/page-templates/match";
import { parsePage, problemLines } from "../shared/page-templates/parse";
import { renderPage } from "../shared/page-templates/render";
import type { MatchFile, MatchPart, MatchRow } from "../shared/page-templates/types";
import { commandText } from "../shared/ticket-text";

type Loose = Record<string, unknown>;
const HERE: MatchFile = { file: "receipts.csv", key: "เลขใบเสร็จ", amount: "ยอดรวม", note: "วิธีชำระ", skip: { "สถานะ": ["ยกเลิก"] } };
const THERE: MatchFile = { file: "documents.csv", key: "เลขที่อ้างอิง", amount: "ยอดรวม", name: "เลขที่เอกสาร" };
const receipts = (...rows: string[]) => ["เลขใบเสร็จ,ชื่อคนไข้,วิธีชำระ,ยอดรวม,สถานะ", ...rows].join("\r\n");
const documents = (...rows: string[]) => ["เลขที่เอกสาร,เลขที่อ้างอิง,ลูกค้า,ยอดรวม", ...rows].join("\n");
const join2 = (a: string, b: string, here: Partial<MatchFile> = {}, there: Partial<MatchFile> = {}) => joinFiles({ spec: { ...HERE, ...here }, text: a }, { spec: { ...THERE, ...there }, text: b }, "2026-12-24");
const stop = (run: () => unknown) => { try { run(); } catch (error) { assert.ok(error instanceof MatchStop); return error.message; } throw new Error("did not stop"); };
const part = (read?: Loose, more: Loose = {}) => ({ type: "match", sides: ["Shop", "Books"], here: { ...HERE }, there: { ...THERE }, fix: { amount: "Open it", missing: "Look for it", twice: "Take one back" }, ...more, ...(read ? { read } : {}) });
const page = (match: Loose, template = "result") => ({ template, version: 1, title: "Match", summary: "Every amount.", date: "2026-12-24", parts: [match, { type: "checks", checked: ["a"], notChecked: ["b"] }] });
const problems = (match: Loose, toTake = false) => problemLines(parsePage(page(match), {}, { toTake }).problems);
const READ = { date: "2026-12-24", skipped: [1, 0], rows: [["R-1", [6000, null, "Cash"], [6000, "D-1"]], ["R-2", [1250000], [1205000, "D-2"]], ["R-3", [100], null]] };
const count = (read: Loose) => countMatch(parsePage(page(part(read)), {}).page!.parts[0] as MatchPart);

test("an export is read in the ways Excel and other systems write it", () => {
  const cells = (text: string, separator = ",") => parseCsv(text, separator).map(row => row.cells);
  assert.deepEqual(cells('a,"b, c","say ""hi"""\r\n"two\nlines",,x\r\n\r\n'), [["a", "b, c", 'say "hi"'], ["two\nlines", "", "x"]]);
  assert.deepEqual(cells("a;b\n1;2", ";"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(parseCsv('a\n"1\n2"\nb', ",").map(row => row.line), [1, 2, 4]);
  assert.match(stop(() => parseCsv('a\n"b', ",")), /a quote that never ends, from line 2/);

  const text = receipts("R-1,ก,เงินสด,60.00,ชำระแล้ว"), utf8 = new TextEncoder().encode(text), utf16 = Buffer.from(`\ufeff${text}`, "utf16le");
  const thai = Uint8Array.from([...text].map(letter => letter >= "\u0e01" ? letter.charCodeAt(0) - 0xe00 + 0xa0 : letter.charCodeAt(0)));
  for (const bytes of [utf8, Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8]), new Uint8Array(utf16), new Uint8Array(Buffer.from(utf16).swap16()), thai]) assert.equal(decodeText(bytes).replace("\ufeff", ""), text);
  assert.match(stop(() => decodeText(new Uint8Array([0x50, 0x4b, 3, 4]))), /Save it as CSV first/);

  // The head can stand below the name of the shop, and each separator is found.
  const other = documents("D-1,R-1,x,60");
  for (const [mark, name] of [[",", "comma"], [";", "semicolon"], ["\t", "tab"]] as const) {
    const { read } = join2(`Mali Clinic${mark}${mark}\nรายงาน\n${text.split(",").join(mark)}`, other);
    assert.deepEqual(read.rows, [["R-1", [6000, null, "เงินสด"], [6000, "D-1"]]], name);
  }
});

test("amounts are whole satang from the start", () => {
  for (const [text, is] of [["1,234.50", 123450], ["฿60", 6000], ["60 บาท", 6000], ["(500.00)", -50000], ["-5", -500], ["-", 0], ["0", 0], ["-0", 0], [" 10755.5 ", 1075550], ["12.3400", 1234]] as const) assert.equal(satang(text), is, text);
  for (const text of ["", "abc", "1,23", "1.234,50", "12.345", "1.500", "-2.000", "1.2E+4", "(5", "1 2 3x", "9".repeat(20)]) assert.equal(satang(text), undefined, text);
  assert.equal(satang("0.10")! + satang("0.20")!, satang("0.30"));
  assert.deepEqual([1075500, -500, 5, 123456789].map(baht), ["฿10,755.00", "-฿5.00", "฿0.05", "฿1,234,567.89"]);
});

test("the two files are joined, and what does not count is counted", () => {
  const { read, warnings } = join2(
    receipts('RCT-1,ก,โอน,"10,755.00",ชำระแล้ว', "RCT-2,ข,QR,60.00,ชำระแล้ว", "RCT-3,ค,เงินสด,5000,ยกเลิก", " RCT-4 ,ง,เงินสด,70,ชำระแล้ว", ",,รวม,10885,"),
    documents("CA-1,RCT-1,x,10755", "CA-2,RCT-2,x,65", "CA-9,RCT-9,x,1", "CA-4,RCT-4,x,70", "CA-5,RCT-4,x,70"));
  assert.deepEqual(read, { date: "2026-12-24", skipped: [1, 0], rows: [
    ["RCT-1", [1075500, null, "โอน"], [1075500, "CA-1"]], ["RCT-2", [6000, null, "QR"], [6500, "CA-2"]], ["RCT-4", [7000, null, "เงินสด"], [14000, "CA-4", null, 2]], ["RCT-9", null, [100, "CA-9"]]] });
  assert.deepEqual(warnings, ["receipts.csv line 6: the total of the lines above. Not counted"]);
  // Several lines of one receipt are added, and then they are not there twice.
  assert.deepEqual(join2(receipts("R-1,ก,โอน,0.10,", "R-1,ก,โอน,0.20,"), documents("D,R-1,x,0.30"), { sum: true }).read.rows, [["R-1", [30, null, "โอน"], [30, "D"]]]);
});

/** Everything here once gave a page that says "all agree" while something was missing or wrong. */
test("a page never says that all agree when a line was lost on the way", () => {
  const simple: Partial<MatchFile> = { key: "No", amount: "Total", name: undefined, note: undefined, skip: undefined };
  const both = (a: string, b: string, here: Partial<MatchFile> = {}) => join2(a, b, { ...simple, ...here }, simple);
  // A document typed by hand has no reference. It stands on the page, as only on that side.
  const { read, warnings } = join2(receipts("R-1,ก,โอน,100,", "R-2,ข,โอน,200,"), documents("D-1,R-1,x,100", "D-2,R-2,x,200", "D-3,,x,5000", ",,y,7000"));
  assert.deepEqual(read.rows.slice(2), [["there:4", null, [500000, "D-3"]], ["there:5", null, [700000, "documents.csv:5"]]]);
  assert.equal(warnings[0], 'documents.csv line 4 has no "เลขที่อ้างอิง", so it shows as only on this side. Is it no document? Leave it out with "skip"');
  assert.deepEqual([count(read as unknown as Loose).same, count(read as unknown as Loose).apart], [2, 1200000]);
  // The same line without a number in both files is not the same receipt.
  assert.deepEqual(both("No,Total\nR,1\n,5", "No,Total\nR,1\n,5").read.rows.map(row => row[0]), ["R", "here:3", "there:3"]);

  // An amount that was cut in two at its comma.
  const cut = /receipts\.csv line 2 was cut in the wrong place/;
  for (const lines of ["R1,1,234.50\nR2,2,100.00", "R1,1,234.50\nR2,60", "R1,1,234.50,\nR2,2,100.00,"]) assert.match(stop(() => both(`No,Total\n${lines}`, "No,Total\nR1,1\nR2,2")), cut, lines);
  for (const line of ["R1,1,234.50", "R1,THB 1,234.50,", "R1,1,234.50 บาท,"]) assert.match(stop(() => both(`No,Total,Note\n${line}\nR2,60,Cash`, "No,Total\nR1,1\nR2,60")), cut, line);
  // A real column of amounts beside this one is no cut.
  assert.equal(both("No,Total,Left\nR1,5,234.50\nR2,60,0.00", "No,Total\nR1,5\nR2,60").read.rows.length, 2);
  // Some exports end each line with a separator, also when the last line does not.
  assert.equal(both("No,Total\nR1,1,\nR2,2,\nR3,3", "No,Total\nR1,1\nR2,2\nR3,3").read.rows.length, 3);

  // A lost quote takes in whole lines.
  assert.match(stop(() => both('No,Total,Who\nR1,100,"abc\nR2,200,x\nR3,300,"y\nR4,5,z', "No,Total\nR1,100\nR4,5")), /receipts\.csv line 4 has text after a closing quote/);
  assert.match(stop(() => both('No,Total,Who\nR1,100,"abc\nR2,200,x\nR3,300,"\nR4,5,z', "No,Total\nR1,100\nR4,5")), /receipts\.csv line 2 has a quote that takes in the lines after it/);
  const lost = /line 2 has a quote that takes in the lines after it/;
  assert.match(stop(() => both('No,Name,Total\nR1,"Ann,100\nR2,Bob",100\nR3,Cat,300', "No,Total\nR1,100\nR3,300")), lost);
  for (const end of ["\n", "\r", "\r\n"]) assert.match(stop(() => both(['No,Total,Who,Tel', 'R1,100,"abc', 'R2,200,x', 'R3,300,"', 'R4,5,z'].join(end), "No,Total\nR1,100\nR4,5")), lost, JSON.stringify(end));
  assert.equal(both('No,Address,Total\nR1,"Soi 1\nBangkok, 10110",100\nR2,"House 5,\nBangkok,10110",60', "No,Total\nR1,100\nR2,60").read.rows.length, 2);
  // A note on two lines is no lost quote, and neither is a quote in a file with another separator.
  assert.equal(both('No,Total,Who\nR1,100,"near the bank,\nsecond floor"', "No,Total\nR1,100").read.rows.length, 1);
  assert.equal(both('"No";"Total"\n"R1";"100"', "No,Total\nR1,100").read.rows.length, 1);

  assert.equal(stop(() => both("No,Total\nR1,1.500", "No,Total\nR1,1.50")), 'receipts.csv line 2: "Total" is "1.500", which can be read in two ways. Export it with two decimals');

  // A line that adds up the others is no receipt.
  const total = both("No,Total\nR1,100\nR2,200\nTotal,300", "No,Total\nR1,100\nR2,200\nรวมทั้งสิ้น,300");
  assert.deepEqual([total.read.rows.length, total.warnings.length], [2, 2]);
  assert.match(stop(() => both("No,Total\nR1,100\nR2,200\nTotal,999", "No,Total\nR1,100")), /line 4: "Total" looks like a total, but the lines above it come to ฿300\.00\. Leave it out with "skip": \{ "No": \["Total"\] \}/);
  assert.equal(both("No,Total\nR1,100\nTotal,999", "No,Total\nR1,100", { skip: { No: ["Total"] } }).read.rows.length, 1);
  // A day ends with its own total, and a new page has the head again.
  const days = ["No,Total", "วันที่ 1/12/2026,", "R1,100", "R2,200", ",รวม,300", "วันที่ 2/12/2026,", "R3,50", "รวมวันที่ 2/12/2026,50", "No,Total", "R4,70", "Sub-total,70", "Grand total,420", `${"Printed by the till of the shop ".repeat(3)},`];
  const daily = both(days.join("\n").replace(",รวม,300", "รวม,300"), "No,Total\nR1,100\nR2,200\nR3,50\nR4,70");
  assert.deepEqual([daily.read.rows.length, daily.warnings], [4, ["receipts.csv has 3 lines without an amount, such as a heading. Not counted", "receipts.csv lines 5, 8, 11, 12: totals of the lines above. Not counted"]]);
  assert.match(stop(() => both("No,Total\nR1,100\nR2,", "No,Total\nR1,100\nR2,")), /line 3: "Total" is empty/);
  // A dash is no number, so two of them are not the same receipt.
  assert.deepEqual(both("No,Total\nR1,1\nR2,1\n-,500", "No,Total\nR1,1\nR2,1\n-,500").read.rows.map(row => row[0]), ["R1", "R2", "here:4", "there:4"]);
  // Without the word it could be a document, so it shows.
  assert.equal(both("No,Total\nR1,100\nR2,200\n,300", "No,Total\nR1,100\nR2,200").read.rows.length, 3);
});

test("a wrong column or a broken number stops with what to do", () => {
  const lines = (n: number, row: (i: number) => string) => Array.from({ length: n }, (_, i) => row(i + 1)), one = documents("D,R-1,x,60"), a = receipts("R-1,ก,โอน,60,");
  assert.equal(stop(() => join2(a, one, { key: "เลขใบเสรจ" })), 'receipts.csv has no column "เลขใบเสรจ". Did you mean "เลขใบเสร็จ"? It has: เลขใบเสร็จ, ชื่อคนไข้, วิธีชำระ, ยอดรวม, สถานะ');
  assert.equal(stop(() => join2(receipts(...lines(6, i => `RCT-${i},ก,โอน,60,`)), documents(...lines(6, i => `D,${i > 5 ? "RCT-1" : `INV-${i}`},x,60`)))), 'only 1 of 6 are on both sides. "เลขใบเสร็จ" looks like "RCT-1", "เลขที่อ้างอิง" looks like "INV-1". Is this the right column?');
  assert.equal(stop(() => join2(receipts(...lines(12, i => `R-${Math.ceil(i / 2)},ก,โอน,60,`)), one)), 'receipts.csv: 6 numbers are there more than once. Are they lines of one receipt? Then write "sum": true');
  assert.match(stop(() => join2(receipts("1.23E+10,ก,โอน,60,"), one)), /receipts\.csv line 2: "1\.23E\+10" is a number that Excel shortened/);
  assert.equal(stop(() => join2(receipts("R-1,ก,โอน,,"), one)), 'receipts.csv line 2: "ยอดรวม" is empty');
  assert.equal(stop(() => join2(receipts("R-1,ก,โอน,6O,"), one)), 'receipts.csv line 2: "ยอดรวม" is "6O", not an amount');
  assert.equal(stop(() => join2(receipts("R-1,ก,โอน,60,ยกเลิก"), one)), "receipts.csv has no rows after 1 were skipped");
  assert.match(stop(() => join2("เลขใบเสร็จ,ยอดรวม,ยอดรวม,วิธีชำระ,สถานะ\nR-1,1,2,x,", one)), /has the column "ยอดรวม" twice/);
  assert.match(stop(() => join2(receipts(...lines(500, i => `R-${i},ก,โอน,60,`)), documents(...lines(500, i => `D,R-${i},x,${i <= 201 ? 61 : 60}`)))), /201 of 500 rows do not agree/);
  assert.match(stop(() => join2(receipts(...lines(50_001, i => `R-${i},ก,โอน,60,`)), one)), /more than 50,000 rows/);
});

test("500 rows that agree are listed; with 501 their number and total stay", () => {
  const files = (n: number) => { const ids = Array.from({ length: n }, (_, i) => `INV-2601-AB01-${String(i).padStart(4, "0")}`); return join2(receipts(...ids.map(id => `${id},ก,โอน,10.10,`)), documents(...ids.map(id => `CA20261200${id.slice(-4)},${id},x,10.10`), "D-X,RCT-X,x,5")).read; };
  const listed = files(500), counted = files(501);
  assert.equal(listed.rows.length, 501);
  assert.equal(listed.same, undefined);
  assert.deepEqual([counted.rows.length, counted.same], [1, { count: 501, amount: 506010 }]);
  for (const [read, same, of] of [[listed, 500, 501], [counted, 501, 502]] as const) {
    const parsed = parsePage(page(part(read as unknown as Loose)), {}), drawn = renderPage(parsed.page!, {});
    assert.deepEqual([countMatch(parsed.page!.parts[0] as MatchPart).same, countMatch(parsed.page!.parts[0] as MatchPart).of], [same, of]);
    assert.ok(drawn.includes(`${same}/${of}`));
    assert.ok(gzipSync(drawn).length < 20 * 1024, `${gzipSync(drawn).length} bytes`);
  }
  assert.match(renderPage(parsePage(page(part(counted as unknown as Loose)), {}).page!, {}), /501 rows match, too many to list here/);
});

test("the page counts from the rows, so nobody can write a total", () => {
  const result = count(READ);
  assert.deepEqual([result.same, result.of, result.apart, result.totals], [1, 3, 45100, [1256100, 1211000]]);
  assert.deepEqual(result.bad.map(({ kind, row }) => [kind, row[0]]), [["amount", "R-2"], ["here", "R-3"]]);
  // Two mistakes that hide each other in the totals still show.
  const hidden = count({ ...READ, rows: [["a", [100], [200]], ["b", [200], [100]]] });
  assert.deepEqual([hidden.totals[0] === hidden.totals[1], hidden.same, hidden.apart], [true, 0, 200]);
  // Sent twice comes first, also when both sides have the same total.
  assert.deepEqual(count({ ...READ, rows: [["a", [100], [900]], ["b", [200], [200, "D", null, 2]]] as unknown as MatchRow[] }).bad.map(item => item.kind), ["twice", "amount"]);
  const wrong = "is not what the command wrote. Run ./ticket page check again", refused = (read: Loose) => problems(part({ ...READ, ...read }));
  assert.deepEqual(refused({ rows: [...READ.rows, ["R-1", [1], [1]]] }), [`parts[0].read.rows[3]: ${wrong}`]);
  for (const row of [["R", null, null], ["R", [1.5], [1]], ["R", ["1"], [1]], ["", [1], [1]], ["R", [1, "x".repeat(61)], [1]], ["R", [1, null, null, 1], [1]], ["R", [1], [1], 1]]) assert.deepEqual(refused({ rows: [row] }), [`parts[0].read.rows[0]: ${wrong}`], JSON.stringify(row));
  assert.deepEqual(refused({ same: { count: 900, amount: 1 } }), [`parts[0].read.same: ${wrong}`]);
  assert.deepEqual(refused({ rows: [["R", [1], null]], same: { count: 7, amount: 1 } }), [`parts[0].read.same: ${wrong}`]);
  assert.deepEqual(refused({ counted: [9, 9] }).length, 1);
});

test("the content file names two files and their columns", () => {
  assert.deepEqual(problems(part(), true), []);
  assert.deepEqual(problems(part()), ["parts[0].read: is missing: nobody read the two files yet. Run ./ticket page check first"]);
  assert.deepEqual(problems(part(undefined, { here: { ...HERE, file: "receipts.xlsx" } }), true), ["parts[0].here.file: is an Excel file. Save it as CSV first"]);
  for (const file of ["../receipts.csv", "/etc/passwd.csv", ".env.csv", "a/../../b.csv", "C:\\x.csv", "receipts.json"]) assert.deepEqual(problems(part(undefined, { here: { ...HERE, file } }), true), ["parts[0].here.file: must be a CSV file next to the content file"], file);
  assert.deepEqual(problems(part(undefined, { here: { ...HERE, key: undefined, total: "x" } }), true).length, 2);
  assert.match(problemLines(parsePage(page(part(READ), "guide"), {}).problems).join(), /"match" does not belong in a guide/);
});

test("a name in another column is nowhere: not in the page, not in what is sent, not in what the command says", async () => {
  const folder = await mkdtemp(join(tmpdir(), "match-")), own = JSON.stringify(page(part())), secret = "สมหญิง ใจดี", phone = "0812345678";
  try {
    await writeFile(join(folder, "result.json"), own);
    await writeFile(join(folder, "receipts.csv"), receipts(`RCT-1,${secret} ${phone},โอน,60.00,`, `RCT-2,${secret} ${phone},โอน,70.00,`));
    await writeFile(join(folder, "documents.csv"), documents(`CA-1,RCT-1,${secret},60.00`, `CA-2,RCT-2,${secret},75.00`));
    const { html, source, page: drawn } = await readTemplatePage(join(folder, "result.json")), told = await checkPage(join(folder, "result.json"));
    assert.deepEqual(told.match, { same: 1, of: 2, apart: 500 });
    assert.match(commandText.pageChecked(told), /^match {2}1 of 2, ฿5\.00 apart$/m);
    const files = await Promise.all(["result.html"].map(name => readFile(join(folder, ".look", name), "utf8")));
    for (const text of [html, source, JSON.stringify(drawn), JSON.stringify(told), commandText.pageChecked(told), ...files]) for (const name of [secret, "สมหญิง", phone]) assert.ok(!text.includes(name));
    assert.equal(await readFile(join(folder, "result.json"), "utf8"), own, "the own file never changes");
    // Cells of a person are not said either when the file has no line with names, or a comma moved them.
    for (const text of [`R-1,${secret},${phone},60`, receipts(`R-1,${secret},โอน,${secret},`), receipts(`R-1,ก,โอน,081-234-5678,`), `รหัส,ลูกค้า,จำนวน\nR-1,${secret} ${phone},ยอดรวม`, `รหัส,ยอดรวม\nยอดรวม,${secret},${phone},500`]) {
      const said = stop(() => join2(text, documents("D,R-1,x,60")));
      for (const name of ["สมหญิง", "ใจดี", phone, "081-234"]) assert.ok(!said.includes(name), said);
    }
    await mkdir(join(folder, "inside")); await symlink(tmpdir(), join(folder, "out")); await symlink(join(folder, "inside"), join(folder, "in"));
    const other = join(tmpdir(), `${basename(folder)}.csv`);
    await writeFile(other, "x"); await writeFile(join(folder, "inside", "a.csv"), receipts("RCT-1,ก,โอน,60,", "RCT-2,ก,โอน,75,"));
    try {
      const with_ = async (file: string) => (await readMatches(JSON.stringify(page(part(undefined, { here: { ...HERE, file } }))), folder)).problems;
      assert.deepEqual(await with_(`out/${basename(other)}`), [{ at: "parts[0].here.file", problem: "is not in the folder of the content file" }]);
      assert.deepEqual(await with_("in/a.csv"), []);
    } finally { await rm(other); }
    // The same in a mistake.
    await writeFile(join(folder, "documents.csv"), documents(`CA-1,RCT-1,${secret},`));
    await assert.rejects(readTemplatePage(join(folder, "result.json")), (error: Error) => /line 2: "ยอดรวม" is empty/.test(error.message) && !error.message.includes(secret));

    // Fetched back, the page has its rows but no files.
    const back = join(folder, "back");
    await mkdir(back);
    const again = await readMatches(source, back);
    assert.deepEqual(again.problems, []);
    assert.equal(again.source, source);
    assert.match(problemLines(again.warnings).join(), /receipts\.csv and documents\.csv are not here, so the page shows the rows read on 20\d\d-/);
    assert.deepEqual(problemLines((await readMatches(own, back)).problems), ['parts[0].here.file: "receipts.csv" is not next to the content file', 'parts[0].there.file: "documents.csv" is not next to the content file']);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test("text from a file never becomes markup", () => {
  const nasty = `<img src=x onerror=alert(1)>**b**`, drawn = renderPage(parsePage(page(part({ ...READ, rows: [[nasty, [1, nasty, nasty], [1, nasty, nasty]], ["R-2", [1, nasty], [2, nasty]]] })), {}).page!, {});
  assert.ok(!drawn.includes("<img"));
  assert.ok(drawn.includes("&lt;img src=x onerror=alert(1)&gt;**b**"));
  const scripts = (text: string) => text.split("<script").length - 1;
  assert.equal(scripts(drawn), scripts(renderPage(parsePage(page(part(READ)), {}).page!, {})));
});
