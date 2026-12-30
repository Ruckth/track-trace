import assert from "node:assert/strict";
import test from "node:test";
import { followsEnd } from "../src/features/tickets/chat/chat-place";

const box = (clientHeight: number, scrollTop: number) => ({ clientHeight, scrollTop }) as HTMLElement;

test("a new message takes along only a reader who is at the end, also while the chat is out of sight", () => {
  // Out of sight a box reads 0, whatever was on screen.
  assert.equal(followsEnd(box(0, 0), true), false);
  assert.equal(followsEnd(box(0, 0), false), true);
  assert.equal(followsEnd(box(600, 0), true), true);
  assert.equal(followsEnd(box(600, -1200), false), false);
});
