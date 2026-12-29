import assert from "node:assert/strict";
import test from "node:test";
import type { Id } from "@convex/_generated/dataModel";
import { workspaceStatuses } from "../src/app/workspace-search";
import { firstReads, staffListReads } from "../src/features/tickets/list-reads";
import { BOARD_COLUMNS } from "../src/lib/kanban-board";

const pos = "pos" as Id<"projects">, app = "app" as Id<"projects">;
const projects = [{ _id: pos, key: "POS" }, { _id: app, key: "APP" }];
const read = (pathname: string, search = "", phone = false) => firstReads(pathname, search, phone, projects);
const statuses = (search: string, phone = false) => read("/staff", search, phone)?.lists.map(list => "status" in list ? list.status : "none");

test("a staff address asks for the lists its workspace opens with", () => {
  assert.deepEqual(statuses("?project=POS"), BOARD_COLUMNS);
  assert.deepEqual(read("/staff", "?project=POS")?.lists[0], { projectId: pos, lifecycle: "active", status: "new", assignmentFilter: undefined, customer: undefined });
  assert.equal(read("/staff", "?project=POS")?.showTotals, true);
  // Phones open the queue of active work; a filter or an assignment narrows it.
  assert.deepEqual(statuses("?project=POS", true), ["new", "acknowledged", "in_progress", "waiting"]);
  assert.deepEqual(statuses("?project=POS&filter=done"), ["done"]);
  assert.equal(read("/staff", "?assignment=mine")?.showTotals, false);
  assert.ok(read("/staff", "?assignment=mine")?.lists.every(list => "assignmentFilter" in list && list.assignmentFilter === "mine"));
  // One customer's Tickets, in the Archive too. The totals count everybody's, so they wait outside.
  assert.equal(read("/staff", "?customer=k57cafe")?.showTotals, false);
  for (const search of ["?customer=k57cafe", "?customer=k57cafe&filter=archive"]) {
    assert.ok(read("/staff", search)?.lists.every(list => "customer" in list && list.customer === "k57cafe"));
  }
  // Archive and a table of everything are one list; the archive has no assignment.
  assert.deepEqual(read("/staff", "?filter=archive&assignment=mine")?.lists, [{ projectId: pos, lifecycle: "archived", status: undefined, assignmentFilter: undefined, customer: undefined }]);
  assert.deepEqual(read("/staff", "?view=table&filter=all")?.lists, [{ projectId: pos, lifecycle: "active", status: undefined, assignmentFilter: undefined, customer: undefined }]);
  // A search has its own query, asked once its text settles.
  assert.deepEqual(read("/staff", "?q=printer")?.lists, []);
});

test("a customer address asks for the three home groups", () => {
  assert.deepEqual(read("/customer", "?project=APP")?.lists.map(list => "customerGroup" in list && [list.projectId, list.customerGroup]),
    [[app, "waiting"], [app, "active"], [app, "done"]]);
  assert.equal(read("/customer")?.showTotals, false);
});

test("a linked Ticket is asked for only in the Project its link names", () => {
  assert.deepEqual(read("/staff", "?project=app&ticket=APP-0001")?.ticket, { projectId: app, ticket: "APP-0001" });
  assert.deepEqual(read("/customer/", "?ticket=v57abc&ask=k57")?.ticket, { projectId: pos, ticket: "v57abc" });
  assert.deepEqual([read("/customer", "?ticket=v57abc&ask=k57")?.ask, read("/customer", "?ask=k57")?.ask], ["k57", undefined]);
  // An unknown Project falls back to the first one, without the Ticket.
  assert.deepEqual(read("/staff", "?project=GONE&ticket=GONE-0001"), { ...read("/staff"), ticket: null });
  assert.equal(read("/staff", "?ticket=not%20an%20id")?.ticket, null);
});

test("sign-in pages and accounts without a Project ask for nothing", () => {
  for (const path of ["/", "/staff/login", "/customer/join", "/staffing"]) assert.equal(read(path, "?project=POS&ticket=POS-0001"), null, path);
  assert.equal(firstReads("/staff", "", false, []), null);
});

test("the lanes cover every board column", () => {
  assert.deepEqual([...workspaceStatuses], BOARD_COLUMNS);
  assert.deepEqual(staffListReads("queue", "all", "").enabledLanes, []);
  assert.deepEqual(staffListReads("board", "all", "printer").enabledLanes, []);
});
