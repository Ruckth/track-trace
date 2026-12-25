import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeProjectKey,
  parseTicketReference,
  suggestProjectKey,
  validateProjectName,
} from "../shared/ticket-numbers";
import { formatTicketNumber } from "../shared/ticket-numbers";
import { nextTicketStatus } from "../src/lib/ticket-ui";
import { pickProject } from "../src/lib/projects";

test("formats Ticket references with the required Project key", () => {
  assert.equal(formatTicketNumber(1, "POS"), "POS-0001");
  assert.equal(formatTicketNumber(10_001, "APP"), "APP-10001");
  assert.equal(formatTicketNumber(12, "POS"), "POS-0012");
  for (const ticketNumber of [1, 12, 999, 1000, 10_001, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(parseTicketReference(formatTicketNumber(ticketNumber, "POS")), { projectKey: "POS", ticketNumber });
  }
});

test("parses Ticket references in any case and rejects malformed ones", () => {
  assert.deepEqual(parseTicketReference("POS-0012"), { projectKey: "POS", ticketNumber: 12 });
  assert.deepEqual(parseTicketReference(" pos-0012 "), { projectKey: "POS", ticketNumber: 12 });
  assert.deepEqual(parseTicketReference("TKT-10001"), { projectKey: "TKT", ticketNumber: 10_001 });
  for (const bad of ["7", "POS-12", "P-0012", "1POS-0012", "POS-0000", "TOOLONGKEYX-0001", "POS_0012"]) {
    assert.equal(parseTicketReference(bad), null, bad);
  }
});

test("Project keys and names are validated with stable codes", () => {
  assert.equal(normalizeProjectKey(" pos "), "POS");
  assert.equal(normalizeProjectKey("A1"), "A1");
  for (const bad of ["", "P", "1POS", "PO S", "ABCDEFGHIJK", "PÖS"]) {
    assert.throws(() => normalizeProjectKey(bad), /INVALID_PROJECT_KEY/, bad);
  }
  assert.equal(validateProjectName("  Ease POS "), "Ease POS");
  assert.throws(() => validateProjectName("  "), /REQUIRED_PROJECT_NAME/);
  assert.throws(() => validateProjectName("x".repeat(81)), /PROJECT_NAME_TOO_LONG/);
});

test("suggests a key from a Project name", () => {
  assert.equal(suggestProjectKey("Ease POS Tracking"), "EPT");
  assert.equal(suggestProjectKey("pos"), "POS");
  assert.equal(suggestProjectKey("Warehouse"), "WARE");
  assert.equal(suggestProjectKey("ร้านกาแฟ"), "SHOP", "a name without Latin letters still gets a key");
  assert.equal(suggestProjectKey("ร้านกาแฟ 24"), "SHOP");
  assert.equal(suggestProjectKey("E"), "E", "a name just started is not a Shop");
  assert.equal(suggestProjectKey("  "), "");
});

test("never suggests a key another Project has", () => {
  assert.equal(suggestProjectKey("pos", ["POS"]), "POS2");
  assert.equal(suggestProjectKey("ร้านกาแฟ", ["SHOP", "SHOP2"]), "SHOP3");
  assert.equal(normalizeProjectKey(suggestProjectKey("ร้านกาแฟ", ["SHOP"])), "SHOP2");
});

test("the URL's Project wins, otherwise the first available Project", () => {
  const projects = [{ key: "APP" }, { key: "POS" }];
  assert.equal(pickProject(projects, "POS")?.key, "POS");
  assert.equal(pickProject(projects, "pos")?.key, "POS");
  assert.equal(pickProject(projects, "GONE")?.key, "APP");
  assert.equal(pickProject(projects, null)?.key, "APP");
  assert.equal(pickProject([], "POS"), null);
});

test("advances status without wrapping Done", () => {
  assert.equal(nextTicketStatus("new"), "acknowledged");
  assert.equal(nextTicketStatus("acknowledged"), "in_progress");
  assert.equal(nextTicketStatus("waiting"), "done");
  assert.equal(nextTicketStatus("done"), null);
});
