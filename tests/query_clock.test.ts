/** Queries do not read the clock (scripts/lint/no-clock-in-queries.mjs), checked with the configuration that `pnpm lint` uses. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { ESLint } from "eslint";
import * as constructors from "../convex/functions";
import { sourceFiles } from "../scripts/check-arch";

const root = process.cwd(), RULE = "local/no-clock-in-queries";
const eslint = new ESLint({ cwd: root });
/** The rules a piece of code breaks. An `eslint-disable` that is not needed has no rule. */
const broken = async (code: string, file = "convex/domain/example.ts") =>
  (await eslint.lintText(code, { filePath: resolve(root, file) })).flatMap(result => result.messages).map(message => message.ruleId);
const inQuery = (read: string) => `export const get = staffQuery({ name: "x:get", args: {}, handler: async (ctx, { at }) => { return ${read}; } });`;

test("every constructor of a query is known", async () => {
  const exported = Object.keys(constructors).filter(name => /query/i.test(name));
  assert.ok(exported.includes("staffQuery") && exported.includes("ticketKeyQuery") && exported.length >= 10);
  for (const name of ["query", "internalQuery", "queryOperation", ...exported]) {
    const call = name === "publicIdentityQuery" ? `${name}("viewer")` : name;
    assert.deepEqual(await broken(`export const get = ${call}({ args: {}, handler: async ctx => Date.now() });`), [RULE], name);
  }
});

test("clock and random reads are found wherever they stand in the handler", async () => {
  for (const read of ["Date.now()", "new Date()", "Date()", "Math.random()", "crypto.randomUUID()", "crypto.getRandomValues(new Uint8Array(4))", "performance.now()",
    "globalThis.crypto.randomUUID()", "[1].map(Date.now)", "await Promise.all([1].map(async () => { const now = Date.now(); return now; }))"]) {
    assert.deepEqual(await broken(inQuery(read)), [RULE], read);
  }
  for (const code of [
    "export const get = staffQuery({ args: {}, handler(ctx) { return Date.now(); } });",
    "async function read() { return Date.now(); } export const get = staffQuery({ args: {}, handler: read });",
    "const definition = { args: {}, handler: () => Date.now() }; export const get = staffQuery(definition);",
    "export const get = query(async () => Date.now());",
  ]) assert.deepEqual(await broken(code), [RULE], code);
});

test("a given time, and code that is no query, are left alone", async () => {
  for (const read of ["new Date(at)", "new Date(at).getTime()", "Date.UTC(2026, 0, 1)", "Math.max(1, at)", "crypto.subtle.digest('SHA-256', at)", "at.now()"]) {
    assert.deepEqual(await broken(inQuery(read)), [], read);
  }
  for (const name of ["staffMutation", "internalJobMutation", "internalJobAction", "lineStaffAction", "mutationOperation", "mutation", "action"]) {
    assert.deepEqual(await broken(`export const set = ${name}({ args: {}, handler: async ctx => [Date.now(), crypto.randomUUID()] });`), [], name);
  }
  assert.deepEqual(await broken("export const http = pageHttp('view', async () => new Response(String(Date.now()))); export const now = () => Date.now();"), []);
  assert.deepEqual(await broken("export const useNow = () => useQuery(api.x.get, { now: Date.now() });", "src/lib/example.ts"), []);
});

test("an exception covers one line, and has to go when its read is gone", async () => {
  const excepted = (read: string) => `export const get = staffQuery({ args: {}, handler: ctx => {\n// eslint-disable-next-line ${RULE} -- the lease\nreturn ${read};\n} });`;
  assert.deepEqual(await broken(excepted("Date.now()")), []);
  assert.deepEqual(await broken(excepted("1")), [null]);
});

test("the lint step reads convex/, where every exception gives its reason", () => {
  const { scripts } = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
  assert.match(scripts.lint, /"convex\/\*\*\/\*\.ts".*--max-warnings=0/);
  assert.match(scripts.check, /pnpm:lint/);
  const exceptions = sourceFiles(resolve(root, "convex")).flatMap(file => readFileSync(file, "utf8").split("\n").filter(line => line.includes("eslint-disable")));
  assert.ok(exceptions.length > 0);
  for (const line of exceptions) assert.match(line, new RegExp(`^\\s*// eslint-disable-next-line ${RULE} -- \\S.{15,}$`));
});
