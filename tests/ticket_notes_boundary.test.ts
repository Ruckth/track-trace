import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { sourceFiles } from "../scripts/check-arch";
import { findMentions } from "../shared/ticket-notes";

const root = path.resolve(import.meta.dirname, "../convex");
/** The only modules that may reach the words of a team note: staff functions, and agents with a staff session or key. */
const MAY_REACH = new Set(["domain/ticket_notes", "ticket_notes", "domain/agent", "agent", "ticket_keys", "ticket_key_http", "http"]);
/** And the only ones that may name its table: the schema, and the deletion of a Ticket. */
const MAY_NAME = new Set(["domain/ticket_notes", "note_schema", "retention"]);

const sources = new Map(sourceFiles(root).map(file => [path.relative(root, file).replace(/\.ts$/, ""), readFileSync(file, "utf8")]));
function imports(name: string) {
  return ts.preProcessFile(sources.get(name)!).importedFiles.map(item => item.fileName).filter(spec => spec.startsWith("."))
    .map(spec => path.join(path.dirname(name), spec)).filter(target => sources.has(target));
}
function reaches(name: string, seen = new Set<string>()): boolean {
  if (name === "domain/ticket_notes") return true;
  if (seen.has(name)) return false;
  seen.add(name);
  return imports(name).some(target => reaches(target, seen));
}

test("no customer, LINE, shared page, report or AI module can import team notes", () => {
  assert.ok(sources.has("domain/ticket_notes"));
  for (const name of ["conversations", "tickets", "domain/reads", "domain/conversation", "pages", "customer_reports", "domain/line_compose", "line_news", "line_ai_processing", "line_webhook"]) {
    assert.ok(sources.has(name), `${name} moved: check this list`);
  }
  for (const name of sources.keys()) if (!MAY_REACH.has(name)) assert.equal(reaches(name), false, `${name} reaches the team notes`);
});

test("only the notes module and deletion name the notes table or its functions", () => {
  for (const [name, source] of sources) {
    if (MAY_NAME.has(name) || name === "schema") continue;
    assert.equal(/query\("ticketNotes"\)|internal\.ticket_notes(?!\.erase)|api\.ticket_notes/.test(source), false, `${name} reads team notes`);
  }
});

test("what agents study never holds a team note", () => {
  assert.equal(readFileSync(path.resolve(root, "../shared/ticket-study.ts"), "utf8").includes("teamNotes"), false);
});

test("@ names the longest name that stands there, and not an address", () => {
  const people = [{ name: "Boy" }, { name: "Boy K" }, { name: "Fah" }, { name: "ฟ้า" }];
  const named = (text: string) => findMentions(text, people).map(found => found.person.name);
  assert.deepEqual(named("@boy k and @Boy, not @Boyd or x@Fah"), ["Boy K", "Boy"]);
  assert.deepEqual(named("@ฟ้าช่วยดูหน่อย @Fahช่วยด้วย"), ["ฟ้า", "Fah"]);
});
