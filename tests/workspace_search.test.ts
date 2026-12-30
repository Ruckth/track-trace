import assert from "node:assert/strict";
import test from "node:test";
import {
  customerWorkspaceSearch,
  MAX_WORKSPACE_QUERY_LENGTH,
  parseWorkspaceSearch,
  projectWorkspaceSearch,
  resetWorkspaceFilters,
  staffWorkspaceSearch,
  stringifyWorkspaceSearch,
} from "../src/app/workspace-search";

test("staff links restore valid Project, Ticket, search, archive, lane and health", () => {
  assert.deepEqual(
    staffWorkspaceSearch(parseWorkspaceSearch("?project=pos&q=printer&archived=true&lane=in_progress&ticket=bad&panel=health")),
    { project: "POS", q: "printer", archived: true, lane: "in_progress", ticket: "bad", panel: "health" },
  );
});

test("customer links restore their Ticket and drop the old filter and staff-only parameters", () => {
  assert.deepEqual(
    customerWorkspaceSearch(parseWorkspaceSearch("?project=POS&filter=active&ticket=abc123&archived=true&lane=done&panel=health")),
    { project: "POS", ticket: "abc123" },
  );
});

test("a link can name the page shown over its Ticket; it leaves with the Ticket", () => {
  const link = staffWorkspaceSearch(parseWorkspaceSearch("?project=POS&ticket=abc123&page=kh7page"));
  assert.deepEqual(link, { project: "POS", ticket: "abc123", page: "kh7page" });
  assert.equal(stringifyWorkspaceSearch(link), "?project=POS&ticket=abc123&page=kh7page");
  assert.deepEqual(staffWorkspaceSearch({ page: "../x" }), { page: undefined });
  assert.deepEqual(projectWorkspaceSearch(link, "TKT"), { project: "TKT", view: undefined, panel: undefined });
  assert.equal(resetWorkspaceFilters({ ...link, filter: "done" }, "active").page, undefined);
  // What a customer copies for LINE carries one more parameter, which is dropped here.
  assert.deepEqual(customerWorkspaceSearch(parseWorkspaceSearch("?ticket=abc123&page=kh7page&openExternalBrowser=1")), { ticket: "abc123", page: "kh7page" });
});

test("defaults and unusable parameters are omitted without dropping valid siblings", () => {
  assert.equal(
    stringifyWorkspaceSearch(staffWorkspaceSearch({
      project: "POS",
      q: "a".repeat(MAX_WORKSPACE_QUERY_LENGTH + 1),
      archived: "false",
      lane: "unknown",
      ticket: "bad/id",
      panel: "unknown",
    })),
    "?project=POS",
  );
  assert.equal(
    stringifyWorkspaceSearch(customerWorkspaceSearch({ project: "_POS", filter: "archive", ticket: "a".repeat(65) })),
    "",
  );
});

test("an unusable value stays present as undefined, so the router drops the raw one", () => {
  // TanStack Router spreads the validated search over the raw one.
  assert.deepStrictEqual(Object.entries(staffWorkspaceSearch({ project: "1", archived: false, view: null, unknown: "x" })),
    [["project", undefined], ["view", undefined], ["archived", undefined]]);
  assert.deepStrictEqual(Object.entries(customerWorkspaceSearch({ ticket: "a\n", lane: "new" })), [["ticket", undefined]]);
});

test("query text round-trips literally, including JSON-like and localized values", () => {
  for (const q of ["007", "null", "false", '"printer"', '{"look":"up"}', "  เครื่องพิมพ์ + & #  ", "a".repeat(MAX_WORKSPACE_QUERY_LENGTH)]) {
    const search = staffWorkspaceSearch(parseWorkspaceSearch(stringifyWorkspaceSearch({ q })));
    assert.equal(search.q, q);
  }
});


test("staff workflow links retain the result view, status, assignment, and media section", () => {
  assert.deepEqual(
    staffWorkspaceSearch(parseWorkspaceSearch("?project=POS&view=focus&filter=waiting&assignment=mine&section=media&ticket=abc123&lane=new")),
    { project: "POS", view: "focus", filter: "waiting", assignment: "mine", section: "media", ticket: "abc123", lane: "new" },
  );
});

test("customer workflow links retain their search and media section, and old filter links stay harmless", () => {
  assert.deepEqual(
    customerWorkspaceSearch(parseWorkspaceSearch("?q=007&filter=all&section=media&ticket=abc123&view=focus&assignment=mine")),
    { q: "007", section: "media", ticket: "abc123" },
  );
});

test("what lies over a customer's chat is in the address: its details, or the photos in them", () => {
  for (const section of ["details", "media", "reply"] as const) {
    assert.deepEqual(customerWorkspaceSearch(parseWorkspaceSearch(`?project=POS&ticket=abc123&section=${section}`)), { project: "POS", ticket: "abc123", section });
  }
  assert.equal(customerWorkspaceSearch(parseWorkspaceSearch("?ticket=abc123&section=history")).section, undefined);
});

test("customer links restore an open question set", () => {
  assert.deepEqual(customerWorkspaceSearch(parseWorkspaceSearch("?project=POS&ticket=abc123&ask=k57abc")), { project: "POS", ticket: "abc123", ask: "k57abc" });
  assert.equal(customerWorkspaceSearch({ ticket: "abc123", ask: "../x" }).ask, undefined);
  assert.equal("ask" in staffWorkspaceSearch({ ticket: "abc123", ask: "k57abc" }), false);
});

test("Project switches clear the previous Project's selection and result context", () => {
  const previous = staffWorkspaceSearch({
    project: "POS", ticket: "abc123", section: "media", q: "printer", view: "focus",
    filter: "waiting", assignment: "mine", customer: "k57cafe", lane: "waiting", archived: true,
  });
  assert.equal(stringifyWorkspaceSearch(projectWorkspaceSearch(previous, "OPS", "table")), "?project=OPS&view=table");
  assert.equal(stringifyWorkspaceSearch(projectWorkspaceSearch(previous, "OPS")), "?project=OPS");
});

test("clearing filters restores the default status and assignment in one entry and keeps search, view and Archive", () => {
  const open = { project: "POS", q: "printer", view: "queue" as const, lane: "new" as const, ticket: "t1", section: "media" as const };
  assert.deepEqual(resetWorkspaceFilters({ ...open, filter: "done", assignment: "mine" }, "active"),
    { project: "POS", q: "printer", view: "queue", lane: "new", ticket: undefined, section: undefined, page: undefined, step: undefined, archived: undefined, filter: undefined, assignment: undefined, customer: undefined });
  // Assignment alone keeps the open Ticket, as choosing an assignment does.
  assert.deepEqual(resetWorkspaceFilters({ ...open, assignment: "unassigned" }, "active"), { ...open, archived: undefined, filter: undefined, assignment: undefined, customer: undefined });
  // Board defaults to every status, so an explicit Active scope is the applied one.
  assert.equal(resetWorkspaceFilters({ ...open, view: "board", filter: "active" }, "all").filter, undefined);
  assert.equal(resetWorkspaceFilters({ ...open, filter: "active" }, "active").filter, undefined);
  assert.equal(resetWorkspaceFilters({ ...open, archived: true, filter: "new" }, "active").archived, undefined);
  // A customer is a filter everywhere, the Archive too, and only staff have it in their address.
  assert.equal(resetWorkspaceFilters({ ...open, customer: "k57cafe" }, "active").customer, undefined);
  assert.deepEqual(resetWorkspaceFilters({ ...open, filter: "archive", customer: "k57cafe" }, "active"), { ...open, filter: "archive", customer: undefined });
  assert.deepEqual(staffWorkspaceSearch(parseWorkspaceSearch("?project=POS&customer=k57cafe")), { project: "POS", customer: "k57cafe" });
  assert.equal("customer" in staffWorkspaceSearch({ project: "POS", customer: "../x" }) && staffWorkspaceSearch({ project: "POS", customer: "../x" }).customer !== undefined, false);
  assert.equal("customer" in customerWorkspaceSearch(parseWorkspaceSearch("?project=POS&customer=k57cafe")), false);
  const unchanged = [{ ...open }, { ...open, filter: "archive" as const, assignment: "mine" as const }, { ...open, archived: true as const }];
  for (const search of unchanged) assert.equal(resetWorkspaceFilters(search, "active"), search);
});
