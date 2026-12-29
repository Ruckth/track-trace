// Where the form for news and for "It works again" starts, and when Send works.
import assert from "node:assert/strict";
import test from "node:test";
import { noticeReady, noticeWhere } from "../src/features/line/notice-where";

const line = { on: true, reachable: true };
const base = { ending: false, toApp: false, toLine: true, ticked: 1, short: false, noGroups: false };

test("the News page starts on the app alone, and the LINE page on the groups", () => {
  assert.deepEqual(noticeWhere(undefined, line, true), { canLine: true, toApp: true, toLine: false });
  assert.deepEqual(noticeWhere(undefined, line, false), { canLine: true, toApp: false, toLine: true });
  assert.deepEqual(noticeWhere(undefined, { on: true, reachable: false }, false), { canLine: false, toApp: true, toLine: false });
});

test("an ending goes to the groups also while their news still waits to go", () => {
  for (const app of [false, true]) {
    assert.deepEqual(noticeWhere({ app, chats: [{ state: "waiting" }] }, line, true), { canLine: true, toApp: app, toLine: true });
  }
  assert.equal(noticeWhere({ app: true, chats: [{ state: "failed" }] }, line, false).toLine, false);
  assert.equal(noticeWhere({ app: true, chats: [{ state: "sent" }] }, { on: false, reachable: false }, false).toLine, false);
});

test("Send needs the ticked groups and their messages, except for what the app shows of an ending", () => {
  assert.equal(noticeReady(base), true);
  assert.equal(noticeReady({ ...base, ticked: 0 }), false);
  assert.equal(noticeReady({ ...base, short: true }), false);
  assert.equal(noticeReady({ ...base, ending: true, toApp: true, short: true }), true);
  assert.equal(noticeReady({ ...base, ending: true, toApp: true, ticked: 0 }), false);
  assert.equal(noticeReady({ ...base, ending: true, toApp: true, ticked: 0, noGroups: true }), true);
  assert.equal(noticeReady({ ...base, toLine: false, toApp: true, ticked: 0 }), true);
});
