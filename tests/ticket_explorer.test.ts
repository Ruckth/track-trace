import assert from "node:assert/strict";
import test from "node:test";
import type { Id } from "../convex/_generated/dataModel";
import { createFilterQuery, createFilterRule } from "../src/components/reui/filters/filters-query";
import { countCommittedRules, dateBoundary, filterTickets, paginateTickets, sortTickets, type ExplorerTicket } from "../src/lib/ticket-explorer";
const ticket = (n: number, extra: Partial<ExplorerTicket> = {}): ExplorerTicket => ({ _id: String(n) as Id<"tickets">, projectId: "project" as Id<"projects">, projectKey: "POS", version: 0, urgencyScore: undefined, archivedAt: undefined, lifecycle: "active", tagIds: [], tags: [], mediaCount: 0, annotationCount: 0, ticketNumber: n, title: `Ticket ${n}`, excerpt: "Printer", status: "new", createdAt: new Date(2026,8,15,12).getTime(), updatedAt: new Date(2026,8,16,12).getTime(), ...extra });
const rule = (field: string, value: unknown) => createFilterRule({ id: crypto.randomUUID(), path: [field], operator: field.endsWith("At") ? "between" : "in", value });

test("search and multiple filters combine, any selected tag matches, missing tags do not", () => {
  const rows = [ticket(1,{tagIds:["a" as Id<"ticketTags">]}),ticket(2,{tagIds:["b" as Id<"ticketTags">],status:"done"}),ticket(3),ticket(4,{tagIds:["c" as Id<"ticketTags">]})];
  const query=createFilterQuery([rule("tags",["a","b"]),rule("status",["new"])]);
  assert.deepEqual(filterTickets(rows,"printer",query).map(r=>r.ticketNumber),[1]);
  assert.deepEqual(filterTickets(rows,"POS-0001",query).map(r=>r.ticketNumber),[1]);
  assert.equal(filterTickets(rows,"no match",query).length,0);
  assert.equal(filterTickets(rows,"",createFilterQuery()).length,4);
});

test("date ranges include both whole local days and exclude the next midnight", () => {
  const start=dateBoundary("2026-09-15")!; const end=dateBoundary("2026-09-16",true)!;
  const rows=[ticket(1,{createdAt:start-1}),ticket(2,{createdAt:start}),ticket(3,{createdAt:end-1}),ticket(4,{createdAt:end})];
  assert.deepEqual(filterTickets(rows,"",createFilterQuery([rule("createdAt",["2026-09-15","2026-09-16"])] )).map(r=>r.ticketNumber),[2,3]);
  assert.equal(filterTickets(rows,"",createFilterQuery([rule("updatedAt",["2026-09-16","2026-09-16"])] )).length,4);
  assert.equal(dateBoundary("2026-02-30"),null);
  assert.equal(dateBoundary("invalid"),null);
});

test("negated chips use the inverse of their visible condition", () => {
  const condition={...rule("status",["done"]),negated:true};
  assert.deepEqual(filterTickets([ticket(1),ticket(2,{status:"done"})],"",createFilterQuery([condition])).map(r=>r.ticketNumber),[1]);
});

test("sort before pagination, stable ties, no mutation, and clamp on live deletion", () => {
  const rows=Array.from({length:51},(_,i)=>ticket(51-i));
  const sorted=sortTickets(rows,{field:"ticketNumber",direction:"asc"},[],"en");
  assert.equal(rows[0].ticketNumber,51);
  assert.deepEqual(paginateTickets(sorted,2,25).rows.map(r=>r.ticketNumber),Array.from({length:25},(_,i)=>i+26));
  assert.equal(paginateTickets(sorted,3,25).rows[0].ticketNumber,51);
  assert.equal(paginateTickets(sorted.slice(0,5),3,25).page,1);
  assert.deepEqual(paginateTickets([],9,10),{page:1,pages:1,rows:[]});
  assert.deepEqual(sortTickets([ticket(2),ticket(1)],{field:"createdAt",direction:"desc"},[],"en").map(r=>r.ticketNumber),[1,2]);
});

test("urgency ranges never treat unset as zero and unset sorts last in either direction", () => {
  const rows=[ticket(1),ticket(2,{urgencyScore:1}),ticket(3,{urgencyScore:100}),ticket(4,{urgencyScore:50})];
  const range=createFilterQuery([createFilterRule({id: crypto.randomUUID(), path:["urgencyScore"],operator:"between",value:[1,50]})]);
  assert.deepEqual(filterTickets(rows,"",range).map(r=>r.ticketNumber),[2,4]);
  assert.deepEqual(filterTickets(rows,"",createFilterQuery([createFilterRule({id: crypto.randomUUID(), path:["urgencyScore"],operator:"unset"})])).map(r=>r.ticketNumber),[1]);
  assert.deepEqual(sortTickets(rows,{field:"urgencyScore",direction:"asc"},[],"en").map(r=>r.ticketNumber),[2,4,3,1]);
  assert.deepEqual(sortTickets(rows,{field:"urgencyScore",direction:"desc"},[],"en").map(r=>r.ticketNumber),[3,4,2,1]);
});

test("the filter count includes each committed rule once, nested ones too, and nothing unfinished", () => {
  const range = (value: unknown) => createFilterRule({ id: crypto.randomUUID(), path: ["urgencyScore"], operator: "between", value });
  const draft = createFilterRule({ id: crypto.randomUUID(), path: ["status"], operator: "", value: undefined });
  const emptyGroup = createFilterQuery();
  const nested = createFilterQuery([rule("tags", ["a"]), createFilterQuery([rule("createdAt", ["2026-09-15", "2026-09-16"]), emptyGroup])]);
  assert.equal(countCommittedRules(createFilterQuery()), 0);
  // Two selected statuses and a two-ended date range each count once.
  assert.equal(countCommittedRules(createFilterQuery([rule("status", ["new", "done"])])), 1);
  assert.equal(countCommittedRules(createFilterQuery([rule("createdAt", ["2026-09-15", "2026-09-16"])])), 1);
  assert.equal(countCommittedRules(nested), 2);
  assert.equal(countCommittedRules(createFilterQuery([draft, rule("status", []), emptyGroup])), 0);
  // A partially edited range neither counts nor narrows the list.
  const partial = createFilterQuery([rule("updatedAt", ["2026-09-15", ""])]);
  assert.equal(countCommittedRules(partial), 0);
  assert.equal(filterTickets([ticket(1)], "", partial).length, 1);
  assert.equal(countCommittedRules(createFilterQuery([range([1, 50]), createFilterRule({ id: crypto.randomUUID(), path: ["urgencyScore"], operator: "unset" })])), 2);
  assert.equal(countCommittedRules(createFilterQuery([{ ...rule("status", ["done"]), negated: true }])), 1);
});

test("unfinished ranges and empty groups do not change a committed OR rule", () => {
  const incomplete = createFilterRule({ id: "urgency", path: ["urgencyScore"], operator: "between", value: [51] });
  const query = createFilterQuery([rule("status", ["new"]), incomplete, createFilterQuery()], "or");
  const rows = [ticket(1), ticket(2, { status: "done" })];
  assert.equal(countCommittedRules(query), 1);
  assert.deepEqual(filterTickets(rows, "", query), [rows[0]]);
});

test("invalid filter ranges keep the original Ticket set and contribute no badge", () => {
  const rows = [ticket(1)];
  for (const [field, value] of [
    ["urgencyScore", [50]], ["urgencyScore", [50, ""]], ["urgencyScore", [NaN, 100]],
    ["urgencyScore", [80, 20]], ["createdAt", ["2026-09-16", "2026-09-15"]],
  ] as const) {
    const query = createFilterQuery([createFilterRule({ id: field, path: [field], operator: "between", value })]);
    assert.equal(countCommittedRules(query), 0);
    assert.equal(filterTickets(rows, "", query), rows);
  }
});

test("sorting by status follows the workflow, not the spelling", () => {
  const rows = (["done", "waiting", "new", "in_progress", "acknowledged"] as const).map((status, index) => ticket(index + 1, { status }));
  const order = (direction: "asc" | "desc") => sortTickets(rows, { field: "status", direction }, [], "en").map(row => row.status);
  assert.deepEqual(order("asc"), ["new", "acknowledged", "in_progress", "waiting", "done"]);
  assert.deepEqual(order("desc"), ["done", "waiting", "in_progress", "acknowledged", "new"]);
});
